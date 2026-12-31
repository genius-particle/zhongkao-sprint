import { fromMathField, gradeItemAnswer, gradeSolveSelf } from '../grade.mjs';
import { activities } from './activities.mjs';
import { requiredPart } from './player.mjs';

export function evaluateAnswer(model, given) {
  const limit = model.answer.kind === 'draw' ? 1024 : model.answer.kind === 'symbolic' ? 128 : 32;
  if (typeof given !== 'string' || given.length > limit) return null;
  if (model.answer.kind === 'draw') {
    let points;
    try { points = JSON.parse(given); } catch { return { result: 'unreadable' }; }
    const range = model.board?.range;
    for (const stroke of model.answer.strokes) {
      const tip = points?.[stroke.points[1]];
      if (range && Array.isArray(tip) && tip.some((v, i) => !Number.isFinite(v) || !range[i] || v < range[i][0] || v > range[i][1])) {
        return { result: 'unreadable' };
      }
    }
  }
  if (model.answer.kind === 'choice') {
    const choice = fromMathField(given).toUpperCase();
    if (!/^[A-D]{1,3}$/.test(choice) || new Set(choice).size !== choice.length) return { result: 'unreadable' };
  }
  // 普通练习判分入口：value+input.exact 的原创精确分数分问按练习口径收精确分数、
  // 拒小数与近似写法。开关在代码里给定，学生提交的数据带不进来；无此标记的单元
  // 与旧件行为零变化。
  return gradeItemAnswer(model, given, { practice: true });
}

function report(grading, input) {
  if (grading === 'self' && typeof input.ok === 'boolean') return gradeSolveSelf(input.ok);
  if (['ok', 'wrong', 'stuck', 'skip'].includes(input.result)) return input.result;
  if (grading === 'client' && typeof input.correct === 'boolean') return input.correct ? 'ok' : 'wrong';
  return null;
}

function normalRow({ id, item_id, part_id, source, grading, grader, result, given, created_at, assisted }) {
  return { id, item_id, part_id, source, grading, grader, result, given, created_at, assisted: !!assisted };
}

export function practiceAttempts(store, clock, visibleItem, submit, detail) {
  const extras = user => store.get('attempts/' + user) ?? [];
  const history = user => store.get(user) ?? [];

  function list(user) {
    const events = history(user);
    const other = extras(user);
    const attempts = [];
    let i = events.length, j = other.length;
    while ((i || j) && attempts.length < 100) {
      if (j && other[j - 1].after >= i) attempts.push(other[--j].row);
      else {
        const e = events[--i];
        if (e.result) attempts.push(normalRow(e));
      }
    }
    return { attempts };
  }

  function save(user, pathId, input) {
    const id = pathId ?? input?.item_id;
    const bad = { status: 400 };
    if (!input || typeof id !== 'string' || !id || ['item_id', 'id'].some(k => input[k] !== undefined && input[k] !== id)) return bad;
    const activity = activities.get(id);
    const item = activity ?? visibleItem(user, id);
    if (!item) return { status: 404 };
    const { grading = 'server', given, part_id: partId } = input;
    const requestId = input.requestId ?? input.request_id;
    if (!['client', 'self', 'server'].includes(grading) ||
        (input.partId !== undefined && input.partId !== partId) ||
        (input.request_id !== undefined && input.request_id !== requestId) ||
        (requestId !== undefined && (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId))) ||
        (given !== undefined && (typeof given !== 'string' || given.length > 1024))) return bad;
    if (item.parts ? !item.parts.some(p => p.id === partId && requiredPart(p)) : partId != null) return bad;
    const server = grading === 'server';
    const events = history(user);
    const rows = extras(user);
    const previous = requestId && rows.find(r => r.requestId === requestId);
    const ref = 'cw:' + id + '#' + (partId || 'main');
    const response = row => ({ status: 201, data: { ok: true, stored: true, id: row.id, attempt_id: row.id,
      item_id: id, user_id: user, ref, grading, result: row.result, assisted: !!row.assisted,
      ...(activity && server && { explanation: activity.explanation }) } });

    if (server && !activity) {
      if (previous) return bad;
      const checked = submit(user, { id, partId: partId ?? undefined, given, requestId, assisted: input.assisted === true });
      if (!checked) return bad;
      if (checked.result === 'unreadable') return { status: 400, data: { error: 'unreadable' } };
      const events = history(user).filter(e => e.result && e.item_id === id);
      const row = events.findLast(e => e.part_id === (partId ?? undefined) && (!requestId || e.requestId === requestId))
        ?? events.findLast(e => e.part_id === (partId ?? undefined));
      const reply = response(row);
      if (item.parts) {
        const { ids, states, count, total, next } = detail(user, id, true);
        reply.data.progress = { ids, states, count, total, next };
      }
      return reply;
    }

    if (requestId && events.some(e => e.requestId === requestId)) return bad;
    const result = server ? evaluateAnswer(activity.model, given)?.result : report(grading, input);
    if (!result) return bad;
    if (result === 'unreadable') return { status: 400, data: { error: 'unreadable' } };
    if (previous) {
      const r = previous.row;
      return r.item_id === id && r.part_id === partId && r.grading === grading &&
        r.given === given && r.result === result ? response(r) : bad;
    }
    const row = { id: crypto.randomUUID(), item_id: id, part_id: partId, ref, source: server ? 'activity' : grading,
      grading, grader: server ? 'shared-grade-kernel' : grading, given, result, created_at: clock().toISOString() };
    store.set('attempts/' + user, [...rows, { after: events.length, requestId, row }]);
    return response(row);
  }

  function activity(user, id) {
    const activity = activities.get(id);
    if (!activity) return null;
    const last = extras(user).findLast(r => r.row.item_id === id && r.row.grading === 'server')?.row;
    return { ...activity.question, last: last && { result: last.result, given: last.given, explanation: activity.explanation } };
  }

  // 列表只展示最近 100 条，学习日需要读取全部服务端活动判分。
  const activityTimes = user => extras(user).flatMap(({ row }) =>
    row?.source === 'activity' && row.grading === 'server' && row.grader === 'shared-grade-kernel' &&
    activities.has(row.item_id) && ['ok', 'wrong'].includes(row.result) ? [row.created_at] : []);

  return { list, save, activity, activityTimes, used: (user, requestId) => extras(user).some(r => r.requestId === requestId),
    reset: user => store.delete('attempts/' + user) };
}
