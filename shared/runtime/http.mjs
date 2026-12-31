import { subjectId } from '../../catalog/catalog.mjs';
import { sessionValue } from './identity.mjs';
import { itemAssets } from './item-assets.mjs';
import { LessonRuntimeError } from '../lessons/lesson-runtime.mjs';
import product from '../../product.config.json' with { type: 'json' };
import { reply } from './http-reply.mjs';
import { lessonReply, lessonRoute, writeLesson } from './http-lessons.mjs';
import { handleMathPaper, handlePaperSample, handleSciencePaper } from './http-papers.mjs';
import { handleArchive, readProfile, studyReply } from './http-profile.mjs';

export { reply };

export function isApiPath(pathname) {
  return pathname === '/api' || pathname.startsWith('/api/');
}

function healthVersion(override) {
  return typeof override === 'string' && override.trim() ? override.trim() : (product.version || 'dev');
}

async function readBody(request, limit) {
  if (request.headers.get('content-type') !== 'application/json') return reply(415);
  if (!request.body) return reply(400);
  try {
    const decoder = new TextDecoderStream('utf-8', { ignoreBOM: true });
    let body = '';
    for await (const part of request.body.pipeThrough(decoder)) {
      body += part;
      if (body.length > limit) return reply(413);
    }
    return body;
  } catch {
    return reply(400);
  }
}

async function readInput(request, limit) {
  const text = await readBody(request, limit);
  if (text instanceof Response) return text;
  try {
    return JSON.parse(text);
  } catch {
    return reply(400);
  }
}

function identityReply({ status, body, cookie }) {
  const response = reply(status, body);
  if (cookie) response.headers.set('Set-Cookie', cookie);
  return response;
}

export async function handleRequest(request, practice, catalog, reports, identity, version) {
  const url = new URL(request.url);
  if (request.method === 'GET' && (url.pathname === '/health' || url.pathname === '/api/health')) {
    return reply(200, { status: 'ok', version: healthVersion(version) });
  }
  const path = url.href.slice(url.origin.length);
  const expected = request.headers.get('x-study');
  const origin = request.headers.get('origin');
  if ((request.method === 'POST' || request.method === 'PUT') && origin && origin !== url.origin) return reply(403);
  if (identity && request.method === 'POST' && path === '/api/identity/login') {
    const input = await readInput(request, 2048);
    if (input instanceof Response) return input;
    return identityReply(await identity.login(request, input));
  }
  const member = identity && await identity.current(request);
  if (member && expected !== null && expected !== member.user_id) return reply(409);
  if (identity && request.method === 'POST' && path === '/api/identity/logout') {
    return identityReply(await identity.logout(request));
  }
  if (path === '/api/me' && request.method === 'GET') return member ? reply(200, member) : reply(401);
  if (!member && (sessionValue(request) || expected?.startsWith('member-'))) return reply(401);
  const user = member?.user_id ?? expected;
  const stale = () => user && (request.headers.get('x-study-revision') ?? '0') !== String(practice.revision(user));
  const assets = '/api/me/assets/';
  if (request.method === 'GET' && path.startsWith(assets)) {
    if (!member) return reply(401);
    const asset = itemAssets.get(path.slice(assets.length));
    const item = asset && practice.detail(user, asset.id);
    if (!item || item.version !== asset.version ||
        !item.materials?.some(m => m.id === asset.material)) return reply(404);
    return new Response(asset.bytes(), { headers: {
      'Content-Type': 'image/png', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
    } });
  }
  if (!member && user !== null && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(user)) return reply(400);
  const merge = url.pathname === '/api/me/state/merge' || url.pathname === '/api/state/merge';
  const isState = url.pathname === '/api/me/state' || url.pathname === '/api/state';
  if (isState || merge) {
    if (!user) return reply(401);
    if (url.searchParams.getAll('account').some(id => id !== user)) return reply(409);
    if (isState && request.method === 'GET') return reply(200, practice.pointState(user));
  }
  if (request.method === 'GET' && path === '/api/today') return reply(200, practice.today(user));
  if (/^\/api\/me\/solve(?:$|\/\d)/.test(path)) {
    if (!user) return reply(401);
    if (!['GET', 'POST'].includes(request.method)) return reply(405);
    let body;
    if (request.method === 'POST') {
      body = await readInput(request, 2048);
      if (body instanceof Response) return body;
      if (member && !(await identity.current(request))) return reply(401);
      if ((request.headers.get('x-study-revision') ?? '0') !== String(practice.revision(user))) return reply(409);
    }
    return handleMathPaper(practice, catalog, user, request.method, path, body);
  }
  const paper = /^\/api\/me\/papers\/(math|physics|chemistry)\/(\d{4})\/([1-9]\d*)(\/solution)?$/.exec(path);
  if (request.method === 'GET' && paper) {
    if (!user) return reply(401);
    return handlePaperSample(practice, catalog, user, paper);
  }
  // 课片接口使用内置真题或显式覆盖的清单；仅活跃原 ID，历史保留件与样例隔离；所有解锁均由服务端记录决定。
  if (url.pathname === '/api/me/lessons' || url.pathname.startsWith('/api/me/lessons/')) {
    if (!user) return lessonReply(401, { error: 'unauthenticated' });
    const svc = practice.lessons;
    if (!svc?.enabled) return lessonReply(404, { error: 'lessons-unavailable' });
    try {
      const route = lessonRoute(request, url, svc, user);
      if (route instanceof Response) return route;
      if (stale()) return lessonReply(409, { error: 'stale' });
      const body = await readInput(request, 8192);
      if (body instanceof Response) return body;
      if (member && !(await identity.current(request))) return lessonReply(401, { error: 'unauthenticated' });
      if (stale()) return lessonReply(409, { error: 'stale' });
      return writeLesson(request, svc, user, route, body);
    } catch (error) {
      if (error instanceof LessonRuntimeError) return lessonReply(error.status, { error: error.code });
      throw error;
    }
  }
  const map = /^\/api\/me\/subjects\/([a-z]+)\/(map|cockpit)$/.exec(path);
  if (request.method === 'GET' && map) {
    if (!user) return reply(401);
    const id = subjectId(map[1]);
    if (!id) return reply(404);
    if (map[2] === 'map') return reply(200, catalog.subjects[id]);
    const data = practice.cockpit(user, catalog.subjects[id], catalog.papers[id]);
    // 显式离线装载后，卷面题位随 cockpit 一并带上来源徽标；未装载时保持原响应不变。
    if (!practice.lessons?.enabled || !Array.isArray(data?.papers)) return reply(200, data);
    return reply(200, { ...data, papers: data.papers.map(paper => ({
      ...paper,
      slots: Array.isArray(paper.slots) ? paper.slots.map(slot => {
        const badge = practice.lessons.slotBadge(id + '/' + paper.year + '/' + slot.number);
        return badge ? { ...slot, legacyLesson: badge } : slot;
      }) : paper.slots,
    })) });
  }
  async function syncParts(changed) {
    if (!reports || !user) return;
    try {
      await practice.syncParts(user, catalog.reportItems, reports, changed);
    } catch {
      // 个人作答已经保存。下次读取学档或看板时重发这份摘要。
      console.warn('分问统计暂未更新');
    }
  }
  if (request.method === 'GET' && path === '/api/me/cockpit/parts') {
    if (!user) return reply(401);
    if (!reports) return reply(503);
    try {
      await practice.syncParts(user, catalog.reportItems, reports, false);
      return reply(200, await reports.read());
    } catch {
      return reply(503);
    }
  }
  if (request.method === 'GET' && path === '/api/study') {
    if (!user) return reply(400);
    await syncParts(false);
    return studyReply(practice.study(user), catalog);
  }
  const point = /^\/api\/me\/knowledge\/([a-z0-9_]+)$/.exec(path);
  if (request.method === 'GET' && point) {
    if (!user) return reply(401);
    if (!Object.hasOwn(catalog.knowledge, point[1])) return reply(404);
    return reply(200, practice.knowledge(user, catalog, point[1]));
  }
  const attempts = /^\/api\/me\/(?:items\/([a-z0-9_-]+)\/)?attempts$/.exec(path);
  if (attempts && !user) return reply(401);
  if (attempts && !attempts[1] && request.method === 'GET') return reply(200, practice.attempts.list(user));
  const item = /^\/api\/me\/items\/([a-z0-9_-]+)(?:\/(progress|events))?$/.exec(path);
  if (item && !user) return reply(401);
  if (item && request.method === 'GET' && item[2] !== 'events') {
    const detail = practice.detail(user, item[1], item[2] === 'progress')
      ?? (!item[2] && practice.attempts.activity(user, item[1]));
    return reply(detail ? 200 : 404, detail);
  }
  // 理化年卷：/api/me/solve/... 与带 subject+year 的 /api/me/items 清单。
  // 其余 items 路径已在上方按原口径处理，此处不拦截。
  const science = /^\/api\/me\/solve\/(.+)$/.exec(url.pathname);
  if (science || url.pathname === '/api/me/items') {
    if (!user) return reply(401);
    if (!science && request.method === 'GET') {
      if (!url.search) return reply(200, { items: practice.ordinaryItems(user) });
      if (url.searchParams.getAll('subject').length !== 1 || url.searchParams.getAll('year').length !== 1
          || !/^\d{4}$/.test(url.searchParams.get('year'))) return reply(400);
    }
    let input = {};
    if (request.method === 'POST') {
      if (stale()) return reply(409);
      input = await readInput(request, 2048);
      if (input instanceof Response) return input;
      if (member && !(await identity.current(request))) return reply(401);
      if (stale()) return reply(409);
    }
    const response = handleSciencePaper(practice, catalog, user, request.method, path, science, input);
    if (response) return response;
  }
  // H28–H31 v1 快照与动态存档：快照存已验证 JSON 原文（避免大数精度丢失），只存本人不参与判分；
  // 缺档看存储行而非真值，动态实时聚合并保留旧字段映射；两别名同源同值，均 no-store。
  if (path === '/api/me/profile') {
    if (!user) return reply(401);
    if (request.method === 'GET') return readProfile(practice, user);
    if (request.method === 'PUT') {
      const raw = await readBody(request, 2048);
      if (raw instanceof Response) return raw;
      try {
        JSON.parse(raw);
      } catch {
        return reply(400);
      }
      if (member && !(await identity.current(request))) return reply(401);
      if (stale()) return reply(409);
      return practice.saveProfile(user, raw) ? reply(200, { ok: true }) : reply(400);
    }
  }
  if (request.method === 'GET' && (path === '/api/me/archive' || path === '/api/me/profile/archive')) {
    if (!user) return reply(401);
    return handleArchive(practice, user, catalog, member);
  }
  if (user && request.method === 'POST' && path === '/api/reset') {
    if (stale()) return reply(409);
    practice.reset(user);
    await syncParts(true);
    return reply(200);
  }
  if (request.method === 'POST' && path === '/api/lesson' && !user) return reply(401);
  const actions = new Map([
    ['/api/lesson', input => practice.lesson(user, input)],
    ['/api/grade', input => practice.grade(input, user)],
    ['/api/help', input => practice.help(input, user)],
    ['/api/settings', input => practice.saveSettings(user, input)],
    ['/api/time', input => practice.time(user, input)],
    ['/api/position', input => practice.position(user, input)],
    ['/api/explain', input => practice.explainAttempt(user, input)],
  ]);
  if (isState) actions.set(path, input => practice.mark(user, catalog, input));
  if (merge) actions.set(path, input => practice.mergeMarks(user, catalog, input));
  if (item?.[2] === 'events') actions.set(path, input => practice.event(user, item[1], input));
  if (request.method !== 'POST' || (!attempts && !actions.has(path))) return reply(404);
  const input = await readInput(request, merge ? 65536 : 2048);
  if (input instanceof Response) return input;
  if (member && !(await identity.current(request))) return reply(401);
  if (stale()) return reply(409);
  if (attempts) {
    const { status, data } = practice.attempts.save(user, attempts[1], input);
    if (data?.grading === 'server') await syncParts(true);
    return reply(status, data);
  }
  if ((isState || merge) && input?.account !== undefined) {
    if (typeof input.account !== 'string') return reply(400);
    if (input.account !== user) return reply(409);
  }
  const result = await actions.get(path)(input);
  if (result && (item?.[2] === 'events' || ['/api/grade', '/api/position', '/api/help', '/api/explain'].includes(path))) {
    await syncParts(true);
  }
  if (result && path === '/api/settings') return studyReply(result, catalog);
  return reply(result ? 200 : 400, result);
}
