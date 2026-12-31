import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildArchive } from '../../planner/archive.mjs';
import { scienceSlotShape } from '../../papers/science.mjs';
import { mathSlotShape } from '../../papers/math.mjs';

const date = '2027-01-02';
const before = '2027-01-01T15:59:59.999Z';
const at = '2027-01-01T16:00:00.000Z';
const task = {
  topic: '一次函数', name: '增减性', subject: 'math', level: 'guided',
  due: null, stage: null, status: 'idle', dueItem: null,
  questions: [{ id: 'a' }, { id: 'b' }],
};
const tasks = [task];

function event(id, item_id, action, extra = {}) {
  const detail = ['ok', 'wrong'].includes(action)
    ? { result: action, given: 'A', grading: 'server', grader: 'shared-grade-kernel' }
    : { kind: action };
  return { id, item_id, topic: task.topic, skill: task.name, created_at: at,
    source: item_id === 'b' ? 'retest' : 'practice', ...detail, ...extra };
}

test('北京时间跨日订正和即时复测都计今日完成，只有新题首次独立通过，技能仍未掌握', () => {
  const events = [
    event(1, 'a', 'wrong', { created_at: before, given: 'B' }),
    event(2, 'a', 'step'), event(3, 'a', 'ok'), event(4, 'b', 'ok'), event(5, 'b', 'answer'),
  ];
  const { skills, recent, lastStudy, badges, mistakes, events: dynamic, pointEvents, learningItems,
    suggestedItems, ...counts } = buildArchive({ tasks, events, date });
  assert.deepEqual(counts, { studyDays: 2, streak: 2, todayCompleted: 2,
    attempts: 3, independent: 1, corrected: 1, helped: 2, firstDay: '2027-01-01' });
  assert.equal(buildArchive({ tasks, events: [], date }).firstDay, null);
  assert.equal(skills[0].level, 'guided');
  assert.deepEqual(recent.map(row => row.kind), ['answer', 'attempt', 'attempt', 'step', 'attempt']);
  assert.deepEqual(recent[1], { id: 4, itemId: 'b', name: task.name, at, kind: 'attempt',
    source: 'retest', result: 'ok', given: 'A' });
  assert.equal(buildArchive({ tasks, events, date: '2027-01-03' }).streak, 2);
  assert.equal(buildArchive({ tasks, events, date: '2027-01-04' }).streak, 0);
});

test('先看提示或答案不能独立通过，先求助再错答仍能订正', () => {
  const events = [event(1, 'a', 'hint'), event(2, 'a', 'ok'), event(3, 'b', 'answer'),
    event(4, 'b', 'wrong'), event(5, 'b', 'ok')];
  const archive = buildArchive({ tasks, events, date });
  assert.equal(archive.independent, 0);
  assert.equal(archive.corrected, 1);
  assert.equal(archive.todayCompleted, 2);
  assert.equal(archive.helped, 2);
});

test('只浏览和求助不计学习天数，提示不因重复事件多计', () => {
  const hint = event(2, 'a', 'hint');
  const archive = buildArchive({ tasks, events: [event(1, 'a', 'start'), hint, { ...hint }], date });
  assert.equal(archive.studyDays, 0);
  assert.equal(archive.streak, 0);
  assert.equal(archive.helped, 1);
  assert.equal(archive.recent.length, 1);
  assert.equal(archive.todayCompleted, 0);
});

test('不同考点和技能分开统计，保留缺题和掌握状态', () => {
  const missing = { ...task, name: '解析式', questions: [{ id: 'c' }], level: 'independent',
    stage: 'next', status: 'missing', due: date };
  const other = { ...task, topic: '二次函数', questions: [{ id: 'd' }], level: 'mastered' };
  const events = [event(1, 'a', 'wrong'), event(2, 'c', 'ok', { skill: missing.name }),
    event(3, 'd', 'hint', { topic: other.topic })];
  const { skills } = buildArchive({ tasks: [task, missing, other], events, date });
  assert.deepEqual(skills.map(s => [s.attempts, s.independent, s.helped]), [[1,0,0], [1,1,0], [0,0,1]]);
  assert.deepEqual(skills[1], { topic: task.topic, name: missing.name, level: 'independent',
    stage: 'next', due: date, status: 'missing', attempts: 1, independent: 1, corrected: 0, helped: 0 });
  assert.equal(skills[2].level, 'mastered');
});

test('过滤不可见、无效、未来和重放记录，不回传隐私和请求标识', () => {
  const first = event(1, 'a', 'wrong', { requestId: 'private', user: 'private', given: 'private' });
  const events = [null, {}, event(2, 'reserved', 'ok'), event(3, 'a', 'ok', { grading: 'self' }),
    event(4, 'a', 'ok', { created_at: 'bad' }), event(5, 'a', 'ok', { created_at: '2027-01-03T00:00:00Z' }),
    event(6, 'a', 'ok', { topic: 'other' }), event(7, 'a', 'hint', { skill: 'other' }),
    event(8, 'a', 'ok', { result: 'unreadable' }), event(9, 'a', 'hint', { source: 'private' }),
    first, { ...first, id: 10 }, event(11, 'a', 'ok'), event(12, 'a', 'ok')];
  const archive = buildArchive({ tasks, events, date });
  assert.deepEqual(archive.recent.map(r => r.id), [11, 1]);
  assert.equal(archive.attempts, 2);
  assert.equal(archive.corrected, 1);
  assert.equal(archive.todayCompleted, 1);
  assert.doesNotMatch(JSON.stringify(archive), /private|reserved|requestId/);
});

test('学习日按北京日切、昨日仍连学，浏览标记与纯计时不产生学习日', () => {
  const eve = '2027-01-01T15:59:59.999Z';   // 北京 1-1 深夜
  const night = '2027-01-01T16:00:00.000Z'; // 北京 1-2 零点
  const wrongRow = { id: 1, item_id: 'a', topic: task.topic, skill: task.name, created_at: eve,
    source: 'practice', result: 'wrong', grading: 'server', grader: 'shared-grade-kernel', given: 'B' };
  const okRow = { ...wrongRow, id: 2, created_at: night, result: 'ok', given: 'C' };
  const points = { points: { kt: { state: 'learning', source: 'manual', updated_at: night } },
    events: [{ ts: night, pid: 'kt', action: 'learning', from: null }] };
  const archive = buildArchive({ tasks, events: [wrongRow, okRow], date: '2027-01-02', points,
    time: { todaySeconds: 90, totalSeconds: 150 } });
  assert.equal(archive.studyDays, 2);
  assert.equal(archive.streak, 2);
  assert.equal(archive.lastStudy, night);
  assert.deepEqual([archive.todaySeconds, archive.totalSeconds], [90, 150]);
  assert.ok(archive.badges.includes('first-corrected'));
  assert.ok(!('user' in archive));
  assert.deepEqual(archive.learningItems, [{ pid: 'kt', name: 'kt' }]);
  assert.deepEqual(archive.pointEvents.map(row => row.pid), ['kt']);
  assert.equal(buildArchive({ tasks, events: [wrongRow, okRow], date: '2027-01-04' }).streak, 0);
});

test('学习记录倒序取最近 50 条，先修提示、加练来源与返回事件不入动态', () => {
  const base = Date.UTC(2027, 0, 1, 0, 0, 0);
  const row = (id, extra = {}) => ({ id, item_id: 'a', topic: task.topic, skill: task.name,
    created_at: new Date(base + id * 1000).toISOString(), source: 'practice',
    result: 'wrong', grading: 'server', grader: 'shared-grade-kernel', given: 'B', ...extra });
  const events = Array.from({ length: 55 }, (_, i) => row(i + 1));
  events.push(row(90, { source: 'prerequisite' }), row(91, { source: 'drill' }),
    row(92, { kind: 'start' }), row(93, { kind: 'hint', source: 'prerequisite' }),
    row(94, { result: 'ok', grading: 'self' }), row(95, { created_at: '2027-01-03T00:00:00Z' }));
  const { events: dynamic, recent } = buildArchive({ tasks, events, date });
  assert.equal(dynamic.length, 50);
  assert.deepEqual(dynamic.map(r => r.id), Array.from({ length: 50 }, (_, i) => 55 - i));
  assert.ok(dynamic.every(r => r.kind === 'attempt' && !['prerequisite', 'drill'].includes(r.source)));
  assert.equal(recent.length, 20);
  // 统计不截断：先修与加练的真实判分仍计入 attempts。
  assert.equal(buildArchive({ tasks, events, date }).attempts, 57);
});

test('考点状态倒序取最近 50 条，坏时间、未来与空考点不入', () => {
  const base = Date.UTC(2027, 0, 1, 0, 0, 0);
  const list = Array.from({ length: 51 }, (_, i) =>
    ({ ts: new Date(base + i * 1000).toISOString(), pid: 'kt' + (i + 1),
      action: i % 2 ? 'weak' : 'learning', from: 'none' }));
  list.push({ ts: 'bad', pid: 'kx', action: 'weak' },
    { ts: '2027-01-03T00:00:00Z', pid: 'ky', action: 'weak' },
    { ts: new Date(base).toISOString(), pid: '', action: 'weak' });
  const { pointEvents } = buildArchive({ tasks, events: [], date, points: { points: {}, events: list } });
  assert.equal(pointEvents.length, 50);
  assert.deepEqual(pointEvents.map(row => row.pid), Array.from({ length: 50 }, (_, i) => 'kt' + (51 - i)));
});

test('仅有旧版错问的技能退出最近 50 条动态后仍保留只读历史', () => {
  const second = { ...task, name: '其他技能', questions: [{ id: 'c' }] };
  const events = [event(1, 'a', 'wrong', { version: 1 }),
    ...Array.from({ length: 50 }, (_, i) => event(i + 2, 'c', 'wrong', { skill: second.name }))];
  const archive = buildArchive({ tasks: [task, second], events, date, versions: new Map([['a', 2]]) });
  assert.equal(archive.events.length, 50);
  assert.ok(archive.events.every(row => row.itemId === 'c'));
  const old = archive.mistakes.find(row => row.name === task.name);
  assert.equal(old?.staleCount, 1);
  assert.equal(old.lastWrong, at);
  assert.deepEqual(old.pending, []);
  assert.ok(!old.href);
});

test('逐问自评题的旧整题错误只保留历史，两问答对也无整题待办', () => {
  const answers = [{ at, given: 'B', result: 'wrong' }];
  const read = () => buildArchive({ tasks, events: [], date, math: { '2024/16': { answers } } });
  assert.deepEqual(read().mistakes[0].pending, []);
  for (const n of [1, 2]) answers.push({ at, given: '第 ' + n + ' 问', result: 'self-right' });
  const archive = read();
  const row = archive.mistakes[0];
  assert.deepEqual(row.pending, []);
  assert.equal(row.staleCount, 1);
  assert.equal(row.correctedCount, 0);
  assert.deepEqual(row.rows.map(r => r.result), ['wrong', 'self-right', 'self-right']);
  assert.equal(archive.events.find(r => r.result === 'wrong').stale, true);
});

test('错问长尾不截断，订正移出待办而历史与计数保留', () => {
  const math = {};
  const keys = [];
  for (const year of [2024, 2025]) for (let n = 1; n <= 23; n++) keys.push(year + '/' + n);
  for (let n = 1; n <= 5; n++) keys.push('2026/' + n); // 51 个真实题位
  for (const key of keys) {
    const shape = mathSlotShape(...key.split('/').map(Number));
    math[key] = { answers: [shape.input === 'solve'
      ? { at, given: '第 ' + shape.parts[0] + ' 问', result: 'self-wrong' }
      : { at, given: 'B', result: 'wrong' }] };
  }
  const archive = buildArchive({ tasks, events: [event(1, 'a', 'wrong'), event(2, 'b', 'wrong')], date, math });
  const paper = archive.mistakes.filter(row => row.type === 'paper');
  assert.equal(paper.length, 51);
  assert.ok(paper.every(row => row.subject === 'math' && row.pending.length === 1 && row.title));
  const skill = archive.mistakes.find(row => row.type === 'skill');
  assert.deepEqual(skill.pending.map(p => p.itemId).sort(), ['a', 'b']);

  math['2024/1'].answers.push({ at: '2027-01-01T17:00:00Z', given: 'B', result: 'ok' });
  const after = buildArchive({ tasks, events: [event(1, 'a', 'wrong'), event(2, 'b', 'wrong')], date, math });
  const fixed = after.mistakes.find(row => row.type === 'paper' && row.year === 2024 && row.number === 1);
  assert.deepEqual(fixed.pending, []);
  assert.equal(fixed.correctedCount, 1);
  assert.deepEqual(fixed.rows.map(row => row.result), ['wrong', 'ok']);
  assert.equal(after.mistakes.filter(row => row.type === 'paper').length, 51);

  const done = buildArchive({ tasks,
    events: [event(1, 'a', 'wrong'), event(2, 'a', 'ok'), event(3, 'b', 'wrong')], date });
  const repaired = done.mistakes.find(row => row.type === 'skill');
  assert.deepEqual(repaired.pending.map(p => p.itemId), ['b']);
  assert.equal(repaired.correctedCount, 1);
});

test('真题自评计入学习日但不改独立掌握，分问回链与超纲分问保留历史', () => {
  const math = { '2024/16': { answers: [
    { at: '2027-01-01T08:00:00Z', given: '第 1 问', result: 'self-wrong' },
    { at: '2027-01-01T09:00:00Z', given: '第 2 问', result: 'self-wrong' },
  ], self: { 1: false, 2: false } } };
  const science = [
    { subject: 'physics', year: 2025, number: 4,
      record: { attempts: { p1: 'A' }, right: {}, marks: {}, updatedAt: '2027-01-01T08:00:00Z' } },
    // 化学题位按真实内容形状构造（讲解型/做卷型都覆盖到全部分问）。
    { subject: 'chemistry', year: 2026, number: 9, record: (() => {
      const { parts, mode } = scienceSlotShape('chemistry', 2026, 9);
      return mode === 'paper'
        ? { attempts: {}, right: {}, marks: Object.fromEntries(parts.map(p => [p, 'wrong'])),
          updatedAt: '2027-01-01T08:00:00Z' }
        : { attempts: Object.fromEntries(parts.map(p => [p, 'AB'])), right: {}, marks: {},
          updatedAt: '2027-01-01T08:00:00Z' };
    })() },
  ];
  const events = [event(1, 'a', 'ok')];
  const archive = buildArchive({ tasks, events, date, math, science });
  assert.equal(archive.independent, 1);
  assert.equal(archive.studyDays, 2);
  const entry = archive.mistakes.find(row => row.type === 'paper' && row.year === 2024 && row.number === 16);
  assert.deepEqual(entry.pending.map(p => p.n), [2, 1]);
  const phys = archive.mistakes.find(row => row.type === 'paper' && row.subject === 'physics');
  assert.deepEqual(phys.pending.map(p => p.partId), ['p1']);
  const chem = archive.mistakes.find(row => row.type === 'paper' && row.subject === 'chemistry');
  assert.deepEqual(chem.pending.map(p => p.partId),
    scienceSlotShape('chemistry', 2026, 9).parts);

  // 超纲分问（现卷 2 问，旧记录评过第 3 问）：历史保留，不入待办。
  math['2024/16'].self[3] = false;
  math['2024/16'].answers.push({ at: '2027-01-01T10:00:00Z', given: '第 3 问', result: 'self-wrong' });
  const after = buildArchive({ tasks, events, date, math, science });
  const still = after.mistakes.find(row => row.type === 'paper' && row.year === 2024 && row.number === 16);
  assert.deepEqual(still.pending.map(p => p.n), [2, 1]);
  assert.equal(still.staleCount, 1);
  assert.ok(after.events.some(row => row.n === 3 && row.stale));

  // 订正第 1 问：移出待办，历史与计数保留。
  math['2024/16'].self[1] = true;
  math['2024/16'].answers.push({ at: '2027-01-01T11:00:00Z', given: '第 1 问', result: 'self-right' });
  const done = buildArchive({ tasks, events, date, math, science });
  const repaired = done.mistakes.find(row => row.type === 'paper' && row.year === 2024 && row.number === 16);
  assert.deepEqual(repaired.pending.map(p => p.n), [2]);
  assert.equal(repaired.correctedCount, 1);
});

test('旧 ID 与版本缺失保留历史：不给错误入口，不绑相似题', () => {
  const versions = new Map([['a', 1], ['b', 1]]);
  const events = [
    { id: 1, item_id: 'a', topic: task.topic, skill: task.name, created_at: at, source: 'practice',
      result: 'wrong', grading: 'server', grader: 'shared-grade-kernel', version: 99 },
    { id: 2, item_id: 'b', topic: task.topic, skill: task.name, created_at: at, source: 'retest',
      result: 'wrong', grading: 'server', grader: 'shared-grade-kernel', version: 1 },
    { id: 3, item_id: 'math-old-2024-22', created_at: at, source: 'legacy-import', version: 2,
      result: 'wrong', grading: 'server', grader: 'shared-grade-kernel' },
    { id: 4, item_id: 'slope-reserved-hidden', created_at: at, source: 'practice',
      result: 'wrong', grading: 'server', grader: 'shared-grade-kernel' },
  ];
  const evidence = [
    { topic: 'mt_8b_ch23_002', subject: 'math', year: 2024, number: '22', answeredAt: '2024-06-17 07:30',
      result: 'wrong', given: '9', itemId: 'math/2024/22' },
    { topic: 'mt_8b_ch23_002', subject: 'math', year: 2024, number: '22', answeredAt: '2024-06-18T01:00:00Z',
      result: 'ok', itemId: 'legacy-math-2024-22' },
  ];
  const math = { '2023/20': { answers: [{ at: '2023-06-16T01:00:00Z', given: '5', result: 'wrong' }] } };
  const science = [{ subject: 'physics', year: 2023, number: 5,
    record: { attempts: { p1: 'A' }, right: {}, marks: {}, updatedAt: '2023-06-16T01:00:00Z' } }];
  const archive = buildArchive({ tasks, events, date, math, science, evidence, versions });

  const skill = archive.mistakes.find(row => row.type === 'skill');
  assert.deepEqual(skill.pending.map(p => p.itemId), ['b']);
  assert.equal(skill.staleCount, 1);
  const staleRow = archive.events.find(row => row.id === 1);
  assert.equal(staleRow.stale, true);
  assert.equal(staleRow.version, 99);
  const ghost = archive.events.find(row => row.itemId === 'math-old-2024-22');
  assert.equal(ghost.missing, true);
  assert.equal(ghost.legacy, true);
  assert.equal(ghost.version, 2);
  // 缺失历史分别断言：1 个旧档题号 + 2 个已失效卷面题位（同刻按科目排序后核两项均在）。
  const missingRows = archive.events.filter(row => row.missing);
  assert.deepEqual(missingRows.filter(row => row.itemId).map(row => row.itemId), ['math-old-2024-22']);
  const deadSlots = missingRows.filter(row => row.kind === 'paper')
    .sort((a, b) => (a.subject < b.subject ? -1 : 1));
  assert.deepEqual(deadSlots.map(row => [row.subject, row.year]), [['math', 2023], ['physics', 2023]]);
  assert.ok(!JSON.stringify(archive).includes('slope-reserved-hidden'));
  const lost = archive.mistakes.find(row => row.type === 'missing');
  assert.equal(lost.name, 'math-old-2024-22');
  assert.equal(lost.wrongCount, 1);
  const paper = archive.mistakes.find(row => row.type === 'paper' && row.year === 2024 && row.number === 22);
  assert.equal(paper.migrated, true);
  assert.deepEqual(paper.pending, []);
  assert.deepEqual(paper.rows.map(row => row.ref), ['math/2024/22', 'legacy-math-2024-22']);
  assert.equal(archive.mistakes.find(row => row.type === 'paper' && row.year === 2023 && row.subject === 'math').missing, 'slot');
  assert.equal(archive.mistakes.find(row => row.type === 'paper' && row.year === 2023 && row.subject === 'physics').missing, 'slot');
  assert.equal(archive.attempts, 2);
  assert.ok(!JSON.stringify(archive).includes('refAnswer'));

  // 旧档命中现行题：保留不可点击历史（legacy 标记），只计事件与学习日，不污染当版待订正。
  // 旧版同 ID 的已移除分问（p9）同样保留，不入当版待订正。c 与 a、b 同属一个技能，只产生一份统计。
  const shared = { ...task, questions: [...task.questions, { id: 'c', parts: [{ id: 'p1' }, { id: 'p2' }] }] };
  const mixed = buildArchive({ tasks: [shared], events: [...events,
    { id: 5, item_id: 'c', topic: task.topic, skill: task.name, part_id: 'p1', created_at: at,
      source: 'practice', result: 'wrong', grading: 'server', grader: 'shared-grade-kernel', version: 2 },
    { id: 6, item_id: 'c', topic: task.topic, skill: task.name, part_id: 'p9', created_at: at,
      source: 'legacy-import', result: 'wrong', grading: 'server', grader: 'shared-grade-kernel', version: 1 },
  ], date, math, science, evidence, versions: new Map([['a', 1], ['b', 1], ['c', 2]]) });
  const mergedSkill = mixed.mistakes.find(row => row.type === 'skill');
  assert.deepEqual(mergedSkill.pending.map(p => [p.itemId, p.partId ?? null]),
    [['b', null], ['c', 'p1']]);
  assert.ok(!mergedSkill.pending.some(p => p.partId === 'p9'));
  assert.equal(mergedSkill.staleCount, 1);
  // legacy-import 命中现行题也不进当版统计（attempts 只计 a、b、c 当版三题）。
  assert.equal(mixed.attempts, 3);
  const legacyRow = mixed.events.find(row => row.id === 6);
  assert.equal(legacyRow.legacy, true);
  assert.equal(legacyRow.missing, true);
  assert.equal(legacyRow.version, 1);
  assert.equal(legacyRow.partId, 'p9');
  assert.equal(mixed.events.find(row => row.id === 5).stale, undefined);
});

test('晚到自评不反向改写学档：截止日后自评与订正按学习日过滤', () => {
  const math = { '2024/16': { answers: [
    { at: '2027-01-01T08:00:00Z', given: '第 1 问', result: 'self-wrong' },
    { at: '2027-01-03T08:00:00Z', given: '第 1 问', result: 'self-right' },
    { at: '2027-01-03T09:00:00Z', given: '第 2 问', result: 'self-wrong' },
  ], self: { 1: true, 2: false } } };
  // 截至 1 月 2 日：第 1 问待订正，第 2 问还没做，未来自评不预支也不清错。
  const before = buildArchive({ tasks, events: [], date: '2027-01-02', math });
  const entry = before.mistakes.find(row => row.type === 'paper' && row.year === 2024 && row.number === 16);
  assert.deepEqual(entry.pending.map(p => p.n), [1]);
  assert.deepEqual([entry.wrongCount, entry.correctedCount], [1, 0]);
  // 截至 1 月 3 日：第 1 问已订正，第 2 问待订正。
  const after = buildArchive({ tasks, events: [], date: '2027-01-03', math });
  const now = after.mistakes.find(row => row.year === 2024 && row.number === 16);
  assert.deepEqual(now.pending.map(p => p.n), [2]);
  assert.deepEqual([now.wrongCount, now.correctedCount], [2, 1]);
});

test('旧结构跨日续答升级：旧错问与学习日保留，新订正生效', () => {
  const science = [{ subject: 'physics', year: 2026, number: 22, record: {
    attempts: { p1: 'wrong', p2: 'right' }, right: {}, marks: { p1: 'wrong', p2: 'right' },
    history: [
      { at: '2027-01-01T00:00:00Z', partId: 'p1', mark: 'wrong' },
      { at: '2027-01-02T00:00:00.000Z', partId: 'p2', mark: 'right' }] } }];
  const archive = buildArchive({ tasks, events: [], date: '2027-01-02', science });
  const slot = archive.mistakes.find(row => row.type === 'paper' && row.subject === 'physics');
  assert.deepEqual(slot.pending.map(p => p.partId), ['p1']);
  assert.equal(archive.studyDays, 2);
  assert.ok(archive.events.some(row => row.partId === 'p1' && row.at === '2027-01-01T00:00:00Z'));
});

test('课件动态：同分钟同类去重，浏览不计学习日，与作答同刻保序合并', () => {
  const lessons = [
    { at: '2027-01-01T16:00:00Z', topic: 'kt_lesson_a', kind: 'start', step: 1 },
    { at: '2027-01-01T16:00:30Z', topic: 'kt_lesson_a', kind: 'start', step: 1 }, // 同分钟同类去重
    { at: '2027-01-01T16:01:00Z', topic: 'kt_lesson_a', kind: 'step', step: 2 },
    { at: '2027-01-01T16:02:00Z', topic: 'kt_lesson_a', kind: 'help', step: 2 },
    { at: '2027-01-02T08:00:00Z', topic: 'kt_lesson_a', kind: 'complete', step: 3 },
    { at: '2027-01-03T08:00:00Z', topic: 'kt_lesson_a', kind: 'step', step: 2 }, // 未来不入
  ];
  const archive = buildArchive({ tasks, events: [], date, lessons });
  assert.deepEqual(archive.events.map(row => [row.kind, row.action, row.step]),
    [['lesson', 'complete', 3], ['lesson', 'help', 2], ['lesson', 'step', 2], ['lesson', 'start', 1]]);
  assert.ok(archive.events.every(row => row.lessonTopic === 'kt_lesson_a' && !('result' in row)));
  assert.equal(archive.studyDays, 0);
  assert.equal(archive.lastStudy, null);

  const mixed = buildArchive({ tasks, events: [event(1, 'a', 'wrong')], date, lessons });
  assert.equal(mixed.events[0].kind, 'lesson');
  assert.equal(mixed.events[0].action, 'complete');
  assert.equal(mixed.events.filter(row => row.kind === 'attempt').length, 1);
  assert.equal(mixed.attempts, 1);
  assert.equal(mixed.studyDays, 1); // 只计作答日
});

test('学习和薄弱分类按真实状态派生，目录外旧考点按 pid 保留', () => {
  const topics = [{ id: 'kt1', name: '一次函数', subject: 'math' }, { id: 'kt2', name: '函数图象', subject: 'math' }];
  const mark = (pid, state, updated_at) => [pid, { state, source: 'manual', updated_at }];
  const points = { points: Object.fromEntries([
    mark('kt1', 'learning', '2027-01-01T10:00:00Z'), mark('kt2', 'weak', '2027-01-01T11:00:00Z'),
    mark('kt3', 'lit', '2027-01-01T12:00:00Z'), mark('old-kt', 'weak', '2027-01-01T13:00:00Z')]), events: [] };
  const archive = buildArchive({ tasks, events: [], date, points, topics });
  assert.deepEqual(archive.learningItems, [{ pid: 'kt1', name: '一次函数', subject: 'math' }]);
  assert.deepEqual(archive.suggestedItems, [{ pid: 'old-kt', name: 'old-kt' }, { pid: 'kt2', name: '函数图象', subject: 'math' }]);

  points.points.kt1 = { state: 'weak', source: 'manual', updated_at: '2027-01-02T10:00:00Z' };
  const moved = buildArchive({ tasks, events: [], date, points, topics });
  assert.deepEqual(moved.learningItems, []);
  assert.ok(moved.suggestedItems.some(row => row.pid === 'kt1'));
});

test('旧结构年卷记录按最后活动时间保留历史，已订正不进错题归集', () => {
  const updatedAt = '2027-01-01T08:00:00Z';
  const science = [{ subject: 'physics', year: 2025, number: 4,
    record: { attempts: { p1: 'B' }, right: { p1: true }, marks: {}, updatedAt } }];
  const archive = buildArchive({ tasks, events: [], date, science });
  assert.deepEqual(archive.mistakes, []);
  assert.equal(archive.events.length, 1);
  assert.equal(archive.events[0].at, updatedAt);
  assert.equal(archive.events[0].result, 'ok');
  assert.equal(archive.studyDays, 1);
});

test('不泄露锁定内容与答案，请求标识与隐私不入档', () => {
  const math = { '2024/16': { answers: [{ at, given: '第 1 问', result: 'self-wrong' }], self: { 1: false } } };
  const archive = buildArchive({ tasks,
    events: [event(1, 'a', 'ok', { requestId: 'trace', user: 'me', given: 'private' })], date, math });
  assert.doesNotMatch(JSON.stringify(archive), /refAnswer|"explain"|requestId|"user"|private/);
  assert.equal(archive.skills[0].attempts, 1);
});

test('分问待订正一对一错各自成立，过期分问只计一次，迁移记录收偏移时间', () => {
  const math = { '2024/16': { answers: [
    { at: '2027-01-01T08:00:00Z', given: '第 1 问', result: 'self-wrong' },
    { at: '2027-01-01T09:00:00Z', given: '第 2 问', result: 'self-wrong' },
  ], self: { 1: false, 2: false, 3: false } } };
  const first = buildArchive({ tasks, events: [], date, math });
  const entry = first.mistakes.find(row => row.type === 'paper' && row.year === 2024 && row.number === 16);
  assert.deepEqual(entry.pending.map(p => p.n), [2, 1]);

  // 仅订正一问：另一问的最初记录保留，待订正只少这一问。
  math['2024/16'].self[2] = true;
  math['2024/16'].answers.push({ at: '2027-01-01T10:00:00Z', given: '第 2 问', result: 'self-right' });
  const second = buildArchive({ tasks, events: [], date, math });
  const repaired = second.mistakes.find(row => row.year === 2024 && row.number === 16);
  assert.deepEqual(repaired.pending.map(p => p.n), [1]);
  assert.equal(repaired.correctedCount, 1);
  assert.ok(repaired.rows.some(row => row.n === 2 && row.result === 'self-wrong'));
  // 过期分问（映射与历史同时在）只计一次。
  assert.equal(repaired.staleCount, 1);

  // 理化同题两问一对一错、仅订正其一：另一问不受影响。
  const science = [{ subject: 'physics', year: 2026, number: 22,
    record: { attempts: {}, right: {}, marks: { p1: 'wrong', p2: 'right' }, history: [
      { at: '2027-01-01T08:00:00Z', partId: 'p1', mark: 'wrong' },
      { at: '2027-01-01T09:00:00Z', partId: 'p2', mark: 'right' }] } }];
  const two = buildArchive({ tasks, events: [], date, science });
  const slot = two.mistakes.find(row => row.type === 'paper' && row.subject === 'physics');
  assert.deepEqual(slot.pending.map(p => p.partId), ['p1']);
  assert.equal(slot.wrongCount, 1);
  science[0].record.marks.p1 = 'right';
  science[0].record.history.push({ at: '2027-01-01T10:00:00Z', partId: 'p1', mark: 'right' });
  const done = buildArchive({ tasks, events: [], date, science });
  const settled = done.mistakes.find(row => row.type === 'paper' && row.subject === 'physics');
  assert.deepEqual(settled.pending, []);
  assert.equal(settled.correctedCount, 1);

  // 迁移记录收北京偏移 ISO，不产生待订正也不计入 localRows。
  const offset = buildArchive({ tasks, events: [], date, evidence: [
    { topic: 'mt_8b_ch23_002', subject: 'math', year: 2024, number: '22',
      answeredAt: '2024-06-17T07:30:00+08:00', result: 'wrong', itemId: 'math/2024/22' }] });
  const migrated = offset.mistakes.find(row => row.type === 'paper' && row.year === 2024);
  assert.equal(migrated.migrated, true);
  assert.deepEqual(migrated.pending, []);
  assert.equal(offset.events.at(-1).at, '2024-06-16T23:30:00.000Z');
});

test('同一时刻按服务端顺序倒排最近 20 条，统计保留全部作答', () => {
  const events = Array.from({ length: 23 }, (_, i) => event(i + 1, 'a', 'wrong'));
  const archive = buildArchive({ tasks, events, date });
  assert.equal(archive.attempts, 23);
  assert.equal(archive.studyDays, 1);
  assert.equal(archive.todayCompleted, 0);
  assert.deepEqual(archive.recent.map(row => row.id), Array.from({ length: 20 }, (_, i) => 23 - i));
});
