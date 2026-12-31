import { reply } from './http-reply.mjs';

export function lessonReply(status, value) {
  const res = reply(status, value);
  res.headers.set('Cache-Control', 'private, no-store');
  return res;
}

// 读取直接返回响应，写请求先交回入口复查会话与版本。
export function lessonRoute(request, url, svc, user) {
  if (request.method === 'GET' && url.pathname === '/api/me/lessons') {
    return lessonReply(200, { items: svc.listSummaries().map(s => ({
      id: s.id, slot: s.slot, subject: s.subject, sourceShort: s.sourceShort,
      ...(s.originalExam ? { originalExam: true } : {}),
      flagLabels: s.flagLabels, exactTranscript: s.exactTranscript,
    })) });
  }
  const assetM = /^\/api\/me\/lessons\/asset\/(ra-[0-9a-f]{24})$/.exec(url.pathname);
  if (request.method === 'GET' && assetM) {
    const a = svc.getAsset(assetM[1]);
    if (!a || !/^image\/(png|jpeg|webp)$/.test(a.mime)) return lessonReply(404, { error: 'asset-not-found' });
    return new Response(a.bytes, { status: 200, headers: {
      'Content-Type': a.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'same-origin',
    } });
  }
  const slotM = /^\/api\/me\/lessons\/slot\/(math|chemistry|physics)\/(\d{4})\/(\d+)$/.exec(url.pathname);
  if (request.method === 'GET' && slotM) {
    const s = svc.slotSummary(slotM[1] + '/' + slotM[2] + '/' + Number(slotM[3]));
    return lessonReply(s ? 200 : 404, s ?? { error: 'lesson-not-found' });
  }
  const frameM = /^\/api\/me\/lessons\/item\/([a-z0-9-]+)\/frame$/.exec(url.pathname);
  if (request.method === 'GET' && frameM) {
    const part = url.searchParams.get('part') ?? '';
    const stepRaw = url.searchParams.get('step') ?? '';
    const step = /^\d+$/.test(stepRaw) ? Number(stepRaw) : -1;
    const bf = svc.stepFrame(user, frameM[1], part, step);
    return lessonReply(bf ? 200 : 404, bf ?? { error: 'step-locked' });
  }
  const itemM = /^\/api\/me\/lessons\/item\/([a-z0-9-]+)(?:\/(submit|help|position|preview))?$/.exec(url.pathname);
  if (!itemM) return lessonReply(404, { error: 'not-found' });
  const [, lessonId, action] = itemM;
  if (!action && request.method === 'GET') {
    const view = svc.viewFor(user, lessonId);
    return lessonReply(view ? 200 : 404, view ?? { error: 'lesson-not-found' });
  }
  if (!action || request.method !== 'POST') return lessonReply(405, { error: 'method-not-allowed' });
  return { lessonId, action };
}

export function writeLesson(request, svc, user, { lessonId, action }, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return lessonReply(400, { error: 'bad-body' });
  const allowedKeys = {
    submit: ['partKey', 'given'], help: ['partKey', 'mode'],
    position: ['partKey', 'step'], preview: ['partKey', 'changes', 'dragMove', 'pens', 'step'],
  }[action];
  if (Object.keys(body).some(k => !allowedKeys.includes(k))) return lessonReply(400, { error: 'unexpected-field' });
  if (typeof body.partKey !== 'string' || body.partKey.length < 1 || body.partKey.length > 40) {
    return lessonReply(400, { error: 'bad-part-key' });
  }
  let preview;
  if (action === 'preview') {
    const changes = body.changes ?? {};
    const finiteNums = obj => Object.values(obj).every(v => typeof v === 'number' && Number.isFinite(v));
    if (!changes || typeof changes !== 'object' || Array.isArray(changes) ||
        Object.keys(changes).length > 40 || !finiteNums(changes)) {
      return lessonReply(400, { error: 'bad-changes' });
    }
    const dm = body.dragMove ?? null;
    if (dm !== null) {
      if (typeof dm !== 'object' || Array.isArray(dm) || Object.keys(dm).some(k => k !== 'id' && k !== 'pos') ||
          typeof dm.id !== 'string' || dm.id.length > 40 || !dm.pos || typeof dm.pos !== 'object' ||
          Object.keys(dm.pos).some(k => k !== 'x' && k !== 'y') || !finiteNums(dm.pos)) {
        return lessonReply(400, { error: 'bad-changes' });
      }
    }
    // 受控笔点状态：缺省或整体为 null 表示未携带（合法空操作）；非空时键为笔点 id，
    // 值须恰含有限 x/y 两键——单个手柄值整体为 null（typeof null === 'object'，须先挡
    // falsy 再取键）、坐标值 null、缺键、数组、非对象或非有限数均按结构非法 400；
    // 与 dragMove 不得混传。键是否为本问声明的 pen 手柄由 store 层按题目校验（未声明 404）。
    const pens = body.pens ?? null;
    if (pens !== null) {
      if (typeof pens !== 'object' || Array.isArray(pens) || Object.keys(pens).length > 40 ||
          Object.entries(pens).some(([k, v]) => !k || k.length > 40 || !v || typeof v !== 'object' ||
            Array.isArray(v) || Object.keys(v).length !== 2 || !('x' in v) || !('y' in v) || !finiteNums(v)) ||
          dm !== null) {
        return lessonReply(400, { error: 'bad-changes' });
      }
    }
    // 可选 step 只用于带步互动预览：必须是合法非负整数步号，且不得与 dragMove/pens 混传。
    let step;
    if (body.step !== undefined) {
      if (!Number.isInteger(body.step) || body.step < 0 || dm !== null || pens !== null) return lessonReply(400, { error: 'bad-step' });
      step = body.step;
    }
    preview = { changes, dragMove: dm, pens, step };
  }
  const progressKey = request.headers.get('X-Lesson-Progress-Key');
  if (progressKey !== null) {
    // 保持运行时的参数错误优先级，不能为校验旧请求而先执行写操作。
    if (action === 'submit' && (typeof body.given !== 'string' || body.given.length > 1024)) {
      return lessonReply(400, { error: 'bad-given' });
    }
    if (action === 'help' && !['step', 'all', 'answer'].includes(body.mode)) {
      return lessonReply(400, { error: 'bad-help-mode' });
    }
    if (action === 'position' && (!Number.isInteger(body.step) || body.step < 0)) {
      return lessonReply(400, { error: 'bad-position' });
    }
    const view = svc.viewFor(user, lessonId);
    if (!view) return lessonReply(404, { error: 'lesson-not-found' });
    if (progressKey !== (view.progressKey || view.sourceSha256)) return lessonReply(409, { error: 'stale' });
  }
  let result;
  if (action === 'submit') result = svc.submit(user, lessonId, body);
  else if (action === 'help') result = svc.help(user, lessonId, body);
  else if (action === 'position') result = svc.savePosition(user, lessonId, body);
  else result = { view: svc.preview(user, lessonId, body.partKey, preview) };
  if (result.view === null) return lessonReply(404, { error: 'not-found' });
  return lessonReply(200, result.view);
}
