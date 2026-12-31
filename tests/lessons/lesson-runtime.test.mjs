import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assemblePractice, createPractice } from '../../shared/runtime/practice.mjs';
import { handleRequest } from '../../shared/runtime/http.mjs';
import { createIdentity } from '../../shared/runtime/identity.mjs';
import { createStagedLessonStore, LESSON_STAGE_SCHEMA } from '../../shared/lessons/staged-lessons.mjs';
import { importLegacyLessons, clientViewHasForbiddenKeys, LessonImportError } from '../../shared/lessons/legacy-lessons.mjs';
import { createLessonRuntime } from '../../shared/lessons/lesson-runtime.mjs';
import paperPractice from '../../catalog/paper-practice.json' with { type: 'json' };

import { part, interactivePart, sha256, syntheticStage } from '../../scripts/browser/synthetic-lessons.mjs';
const base = 'http://localhost';
const userA = crypto.randomUUID();
const userB = crypto.randomUUID();

function buildStage() {
  const manifest = syntheticStage();
  const byId = field => Object.fromEntries(manifest.entries.map(entry => [entry.id, entry[field]]));
  return { store: createStagedLessonStore(manifest), raw: byId('raw'), sha: byId('sha256') };
}

function harness({ withStaged = true, catalog: customCatalog, stage } = {}) {
  const mem = new Map();
  const clockNow = Date.UTC(2027, 2, 1, 8, 0, 0);
  const clock = () => new Date(clockNow);
  const staged = stage ?? (withStaged ? buildStage().store : null);
  const mkPractice = (stagedLessons = staged) => assemblePractice({
    items: [], store: mem, clock, drills: [], bank: [], graphFor: () => undefined, stagedLessons,
  });
  let practice = mkPractice();
  const catalog = customCatalog ?? { papers: { math: [{ year: 2025, slots: [{ number: 2 }, { number: 8 }] }] }, knowledge: {}, summaries: [] };
  async function call(method, path, { user = userA, body, headers = {}, identity } = {}) {
    const h = { 'Content-Type': 'application/json', ...(user ? { 'X-Study': user } : {}), ...headers };
    const res = await handleRequest(new Request(base + path, {
      method, headers: h, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }), practice, catalog, undefined, identity ?? null, 'test');
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, headers: res.headers, data };
  }
  return {
    call, mem, clock, get practice() { return practice; },
    reopen(active) { practice = mkPractice(active); },
  };
}

test('短答加三线必须同时完成，错答可订正，接线记录按学档和版本隔离', () => {
  const id = 'syn-wires', mem = new Map(), partKey = 'a';
  const wiring = { width: 360, height: 280, count: 3, textLabel: '短答', fixed: [], blocks: [],
    terminals: Array.from('ABCDEF', (label, i) => ({ id: label, label, x: i % 2 ? 320 : 40, y: 40 + 100 * Math.floor(i / 2) })) };
  const wires = [['F', 'E'], ['A', 'B'], ['D', 'C']];
  const start = (title = '接线') => {
    const raw = JSON.stringify({ v: 2, id, title, subject: 'physics', source: { exam: '合成' }, stem: { text: '连接' },
      parts: [{ ...part('a', '（1）'), model: { answer: { kind: 'text', input: { wiring }, accept: ['串联', '串接'],
        wiringSolutions: [{ edges: [['A', 'B'], ['C', 'D'], ['E', 'F']] }], text: '私有参考' },
        steps: [{ id: 's', say: '私有步骤' }] } }, part('b', '（2）')] });
    const lessons = createStagedLessonStore({ schema: LESSON_STAGE_SCHEMA, entries: [{ id, raw, sha256: sha256(raw), slot: null }], assets: {} });
    return createLessonRuntime({ lessons, store: mem });
  };
  const rt = start();
  const send = payload => rt.submit(userA, id, { partKey, given: JSON.stringify(payload), result: 'ok' }).view;
  assert.equal(rt.viewFor(userA, id).requiredCount, 2);
  for (const bad of [{ wires }, { text: '串联' }, { text: '已作答', wires }, { text: '串联', wires: wires.slice(1) },
    { text: '串联', wires: [...wires, ['A', 'C']] }, { text: '串联', wires: [...wires.slice(1), ['B', 'A']] }]) {
    assert.equal(send(bad).state.a.attempts, 0);
  }
  const wrong = send({ text: '并联', wires });
  assert.equal(wrong.state.a.lastResult, 'wrong');
  assert.doesNotMatch(JSON.stringify(wrong), /串联|串接|私有|wiringSolutions/);
  assert.equal(send({ text: '串接', wires: [['A', 'B', [180, 200]], ...wires.filter(w => w[0] !== 'A')] }).state.a.lastResult, 'wrong');
  assert.equal(send({ text: '串联', wires: [['A', 'C'], ['B', 'D'], ['E', 'F']] }).state.a.lastResult, 'wrong');
  const saved = send({ text: '串接', wires });
  assert.equal(saved.state.a.independentOk, true);
  assert.equal(saved.doneCount, 1);
  assert.equal(saved.parts[0].referenceAnswer, '私有参考');
  assert.equal(saved.parts[0].steps[0].say, '私有步骤');
  assert.equal(saved.parts[1].steps, undefined);
  assert.deepEqual(JSON.parse(start().viewFor(userA, id).state.a.lastGiven), { text: '串接', wires });
  assert.equal(start().viewFor(userB, id).state.a.attempts, 0);
  assert.equal(start('新版').viewFor(userA, id).state.a.attempts, 0);
});

test('接线 HTTP 只下发底图引用，求助不泄方案，重置拒绝旧提交', async () => {
  const id = 'syn-wire-http', path = '/api/me/lessons/item/' + id, src = 'assets/syn-wire-http/base.png';
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGOoBwAAgQCA05RTSgAAAABJRU5ErkJggg==', 'base64');
  const wiring = { width: 240, height: 240, count: 1, figureId: 'base', fixed: [], blocks: [],
    terminals: ['A','B','C'].map((id,i) => ({ id, label: id, x: 40 + 80*i, y: i === 1 ? 180 : 40 })) };
  const item = { v: 2, subject: 'physics', title: '合成', source: { exam: '合成' }, id,
    stem: { text: '连线', figures: [{ id: 'base', src, alt: '底图' }] },
    parts: [{ ...part('a','（1）'), model: { answer: { kind: 'text', input: { wiring }, text: '专属参考',
      wiringSolutions: [{ edges: [['A','B']] }] }, steps: [{ id: 's', say: '专属讲解' }] } }] };
  const noRef = structuredClone(item);
  noRef.id = 'syn-wire-no-ref';
  delete noRef.parts[0].model.answer.text;
  const stepsOnly = { ...structuredClone(noRef), id: 'syn-wire-steps-only' };
  noRef.parts[0].model.steps = [];
  const refOnly = { ...structuredClone(item), id: 'syn-wire-ref-only' };
  refOnly.parts[0].model.steps = [];
  const h = harness({ stage: createStagedLessonStore(stagedManifestFor([item, noRef, stepsOnly, refOnly], {}, { [src]: bytes })) });
  const other = '/api/me/lessons/item/' + noRef.id;
  const checkRejected = async () => {
    const snapshot = structuredClone(h.mem);
    for (const mode of ['answer', 'step', 'all']) {
      const denied = await h.call('POST', other + '/help', { body: { partKey: 'a', mode } });
      assert.equal(denied.status, 400, mode);
      assert.deepEqual(denied.data, { error: mode === 'answer' ? 'reference-unavailable' : 'steps-unavailable' });
      assert.deepEqual(h.mem, snapshot);
    }
  };
  await checkRejected();
  const rejected = (await h.call('POST', other + '/submit', { body: { partKey: 'a', given: '{"wires":[["A","C"]]}' } })).data;
  assert.equal(rejected.parts[0].hasReferenceAnswer, false);
  assert.equal(rejected.state.a.lastResult, 'wrong');
  await checkRejected();
  const unchanged = (await h.call('GET', other)).data;
  assert.equal(unchanged.revision, rejected.revision);
  assert.deepEqual(unchanged.state.a, rejected.state.a);
  assert.equal(unchanged.state.a.helped, false);
  const corrected = (await h.call('POST', other + '/submit', { body: { partKey: 'a', given: '{"wires":[["A","B"]]}' } })).data;
  assert.equal(corrected.state.a.independentOk, true);
  assert.equal(corrected.state.a.answerRevealed, false);
  assert.equal(corrected.parts[0].steps, undefined);
  const steps = await h.call('POST', '/api/me/lessons/item/' + stepsOnly.id + '/help', { body: { partKey: 'a', mode: 'all' } });
  assert.equal(steps.data.parts[0].steps[0].say, '专属讲解');
  assert.equal(steps.data.parts[0].referenceAnswer, undefined);
  const referencePath = '/api/me/lessons/item/' + refOnly.id;
  await h.call('POST', referencePath + '/submit', { body: { partKey: 'a', given: '{"wires":[["A","C"]]}' } });
  const help = mode => h.call('POST', referencePath + '/help', { body: { partKey: 'a', mode } });
  for (const mode of ['step', 'all']) assert.equal((await help(mode)).status, 400);
  const answer = (await help('answer')).data;
  assert.equal(answer.parts[0].referenceAnswer, '专属参考');
  assert.equal(answer.state.a.unlockedSteps, 0);
  assert.equal(answer.state.a.helped, true);
  const initial = (await h.call('GET', path)).data;
  assert.doesNotMatch(JSON.stringify(initial), /专属|wiringSolutions|edges|base.png/);
  const url = base + '/api/me/lessons/asset/' + initial.parts[0].wiring.assetRef;
  const asset = headers => handleRequest(new Request(url, { headers }), h.practice, {}, undefined, null, 'test');
  assert.equal((await asset({})).status, 401);
  assert.deepEqual(Buffer.from(await (await asset({ 'X-Study': userA })).arrayBuffer()), bytes);
  const headers = { 'X-Study-Revision': String(initial.revision) };
  const send = given => h.call('POST', path + '/submit', { headers, body: { partKey: 'a', given } });
  assert.equal((await send('已作答')).data.state.a.attempts, 0);
  const peer = (action, args) => h.call('POST', path + action, { user: userB, body: { partKey: 'a', ...args } });
  await peer('/submit', { given: '{"wires":[["A","C"]]}' });
  const revealed = (await peer('/help', { mode: 'answer' })).data;
  assert.equal(revealed.state.a.lastResult, 'wrong');
  assert.equal(revealed.state.a.unlockedSteps, 0);
  assert.equal(revealed.state.a.helped, true);
  assert.equal(revealed.parts[0].referenceAnswer, '专属参考');
  assert.equal(revealed.parts[0].steps, undefined);
  assert.equal((await h.call('GET', path, { user: userB })).data.parts[0].referenceAnswer, '专属参考');
  assert.equal((await send('{"wires":[["A","C"]]}')).data.state.a.lastResult, 'wrong');
  const helped = (await h.call('POST', path + '/help', { body: { partKey: 'a', mode: 'step' } })).data;
  assert.equal(helped.parts[0].steps[0].say, '专属讲解');
  assert.doesNotMatch(JSON.stringify(helped), /专属参考|wiringSolutions|edges/);
  const given = '{"wires":[["B","A",[80,80]]]}';
  const saved = (await send(given)).data;
  assert.equal(saved.state.a.lastResult, 'ok');
  assert.equal(saved.state.a.independentOk, false);
  assert.equal(saved.parts[0].referenceAnswer, '专属参考');
  // 重做时末折点与终点重合，响应仍含上一次成功记录，不代表本次被接受。
  const invalid = (await send('{"wires":[["B","A",[40,40]]]}')).data;
  assert.ok(invalid.notice);
  assert.equal(invalid.state.a.lastResult, 'ok');
  assert.equal(invalid.state.a.lastGiven, given);
  assert.equal(invalid.state.a.attempts, saved.state.a.attempts);
  h.reopen();
  assert.equal((await h.call('GET', path)).data.state.a.lastGiven, given);
  assert.equal((await h.call('POST', '/api/reset', { body: {}, headers })).status, 200);
  assert.equal((await send(given)).status, 409);
  assert.equal((await h.call('GET', path)).data.state.a.attempts, 0);
});

test('无步骤时选择、待核和纯讲解分问拒绝空求助，参考仍可单独打开', () => {
  const id = 'syn-zero-steps', mem = new Map();
  const item = { v: 2, id, subject: 'physics', title: '合成', source: { exam: '合成' }, stem: { text: '合成' },
    parts: [part('a', '（1）').model.answer, { kind: 'text', input: { manualReview: true }, text: '示例' },
      { kind: 'text', text: '解释' }].map((answer, i) => ({
      id: 'p' + i, label: '（' + (i + 1) + '）', ask: '合成', model: { answer, steps: [] },
    })) };
  const lessons = createStagedLessonStore(stagedManifestFor([item]));
  const rt = createLessonRuntime({ lessons, store: mem });
  const view = rt.viewFor(userA, id);
  assert.deepEqual(view.parts.map(p => p.mode), ['choice', 'manual-review', 'explain-only']);
  for (const p of view.parts) {
    const snapshot = structuredClone(mem);
    for (const mode of ['step', 'all']) {
      assert.throws(() => rt.help(userA, id, { partKey: p.id, mode }), { code: 'steps-unavailable' });
      assert.deepEqual(mem, snapshot);
    }
    const opened = rt.help(userA, id, { partKey: p.id, mode: 'answer' }).view;
    assert.ok(opened.parts.find(t => t.id === p.id).referenceAnswer);
    assert.equal(opened.state[p.id].unlockedSteps, 0);
    assert.equal(opened.state[p.id].attempts, 0);
    assert.equal(opened.completionEventCount, 0);
  }
});

function manualStage(title = '合成开放作答') {
  const open = id => ({
    id, label: id === 'a' ? '（1）①' : '（1）②', ask: '写下建议',
    model: { answer: { kind: 'text', input: { manualReview: true }, accept: ['已作答', '隔热'], text: '参考例' + id },
      steps: [{ id: 's1', say: '首步' + id }, { id: 's2', say: '次步' + id }] },
  });
  const entries = ['syn-review', 'syn-review-only'].map((id, i) => {
    const raw = JSON.stringify({ v: 2, id, title, subject: 'physics', source: { exam: '2025 合成中考 第 2 题' },
      stem: { text: '合成题干' }, parts: i ? [open('a')] : [open('a'), open('b'), part('c', '（2）', 'B')] });
    return { id, raw, sha256: sha256(raw), slot: null };
  });
  return createStagedLessonStore({ schema: LESSON_STAGE_SCHEMA, entries, assets: {} });
}

test('开放作答运行时只记待核，求助分问隔离，重启恢复并按版本隔离', () => {
  const mem = new Map(), id = 'syn-review';
  const start = title => createLessonRuntime({ lessons: manualStage(title), store: mem });
  const rt = start();
  const initial = rt.viewFor(userA, id);
  assert.equal(initial.requiredCount, 1);
  assert.equal(initial.manualReviewCount, 2);
  assert.equal(initial.explainOnlyCount, 0);
  assert.equal(initial.pendingCount, 0);
  assert.equal(rt.viewFor(userA, 'syn-review-only').requiredCount, 0);
  const saved = rt.submit(userA, id, { partKey: 'a', given: '隔热', result: 'ok' }).view;
  assert.equal(saved.state.a.lastResult, 'pending');
  assert.equal(saved.pendingCount, 1);
  assert.equal(saved.doneCount, 0);
  assert.equal(saved.completionEventCount, 0);
  assert.equal(saved.masteryCounted, false);
  assert.equal(saved.state.a.solved, false);
  assert.equal(saved.state.a.independentOk, false);
  assert.equal(saved.state.a.unlockedSteps, 0);
  assert.doesNotMatch(JSON.stringify(saved), /参考例|首步|次步|已作答/);
  assert.equal(start().viewFor(userA, id).state.a.lastGiven, '隔热');
  assert.equal(start('合成校订').viewFor(userA, id).state.a.attempts, 0);
  assert.equal(rt.viewFor(userA, 'syn-review-only').state.a.lastGiven, null);
  assert.equal(rt.viewFor(userB, id).state.a.lastGiven, null);
  const step = rt.help(userA, id, { partKey: 'a', mode: 'step' }).view;
  assert.equal(step.parts[0].steps.length, 1);
  assert.doesNotMatch(JSON.stringify(step), /次步|首步b|参考例/);
  const answer = rt.help(userA, id, { partKey: 'b', mode: 'answer' }).view;
  assert.equal(answer.parts[1].referenceAnswer, '参考例b');
  assert.equal(answer.parts[1].steps, undefined);
  assert.equal(answer.parts[0].referenceAnswer, undefined);
  const again = rt.submit(userA, id, { partKey: 'a', given: '盖紧' }).view;
  assert.deepEqual(again.state.a.history.map(h => [h.given, h.result, h.assisted]),
    [['隔热', 'pending', false], ['盖紧', 'pending', true]]);
  assert.equal(again.state.a.unlockedSteps, 1);
  assert.equal(again.state.a.answerRevealed, false);
  assert.equal(again.pendingCount, 1);
  const all = rt.help(userA, id, { partKey: 'a', mode: 'all' }).view;
  assert.equal(all.parts[0].steps.length, 2);
  assert.equal(all.completionEventCount, 0);
  const scored = rt.submit(userA, id, { partKey: 'c', given: 'B' }).view;
  assert.equal(scored.doneCount, scored.requiredCount);
  assert.equal(scored.state.c.independentOk, true);
  assert.equal(scored.completionEventCount, 1);
  for (let i = 1; i <= 21; i++) rt.submit(userA, id, { partKey: 'b', given: '调节间距' + i });
  const recent = start().viewFor(userA, id);
  assert.equal(recent.pendingCount, 2);
  assert.equal(recent.state.b.history.length, 20);
  assert.equal(recent.state.b.history[0].given, '调节间距2');
  assert.equal(recent.state.b.lastGiven, '调节间距21');
  assert.equal(recent.state.a.lastGiven, '盖紧');
  assert.equal(recent.completionEventCount, 1);
});

test('开放作答 HTTP 拒声明和伪造结果，原文修改、身份、重置与旧版本并发', async () => {
  const h = harness({ stage: manualStage() });
  const path = '/api/me/lessons/item/syn-review';
  const submit = (given, extra = {}, opts = {}) => h.call('POST', path + '/submit',
    { body: { partKey: 'a', given, ...extra }, ...opts });
  for (const given of ['  ', '……', '写好了', '已写', '已作答。', '已完成', '我已经写在纸上了', '已作答完了',
    '我写完建议了', '我已完成本题了', '建议，我 已经 写好 了呀！', '我把建议写在草稿纸上啦']) {
    const { data } = await submit(given);
    assert.equal(data.state.a.attempts, 0);
    assert.ok(data.notice);
  }
  assert.equal((await submit('隔热', { result: 'ok' })).status, 400);
  assert.equal((await submit('隔热', { partKey: 'other' })).status, 404);
  assert.equal((await submit('长'.repeat(1025))).status, 400);
  const first = '  我写完建议了：降温\n观察气泡。  ';
  const { data, headers } = await submit(first);
  assert.match(headers.get('cache-control'), /no-store/);
  assert.equal(data.state.a.lastGiven, first);
  assert.equal(data.state.a.lastResult, 'pending');
  const rejected = await submit('我 已 完成 本题 了。');
  assert.equal(rejected.data.state.a.attempts, 1);
  assert.equal(rejected.data.state.a.lastGiven, first);
  assert.equal((await h.call('GET', path + '/frame?part=a&step=0')).status, 404);
  const long = '长'.repeat(1024);
  assert.equal((await submit(long)).data.state.a.attempts, 2);
  assert.equal((await submit('已作答')).data.state.a.lastGiven, long);
  h.reopen();
  const restored = (await h.call('GET', path)).data;
  assert.deepEqual(restored.state.a.history.map(a => a.given), [first, long]);
  assert.equal(restored.state.b.attempts, 0);
  assert.doesNotMatch(JSON.stringify((await h.call('GET', path, { user: userB })).data), /降温|长长/);
  await submit('另一个建议', {}, { user: userB });
  const headersRev = { 'X-Study-Revision': String(restored.revision) };
  assert.equal((await h.call('POST', '/api/reset', { body: {}, headers: headersRev })).status, 200);
  assert.equal((await submit('旧请求', {}, { headers: headersRev })).status, 409);
  for (const [action, fields] of [['position', { step: 0 }], ['help', { mode: 'all' }]]) {
    assert.equal((await h.call('POST', path + '/' + action,
      { headers: headersRev, body: { partKey: 'a', ...fields } })).status, 409);
  }
  const reset = (await h.call('GET', path)).data;
  assert.equal(reset.pendingCount, 0);
  assert.deepEqual(reset.state.a.history, []);
  assert.equal(reset.position, null);
  assert.equal(reset.state.a.unlockedSteps, 0);
  assert.ok(reset.revision > restored.revision);
  const headersNew = { 'X-Study-Revision': String(reset.revision) };
  const retry = await submit('重新写下的建议', {}, { headers: headersNew });
  assert.equal(retry.status, 200);
  assert.equal(retry.data.state.a.lastResult, 'pending');
  for (const [action, fields] of [['help', { mode: 'all' }], ['position', { step: 1 }]]) {
    const next = await h.call('POST', path + '/' + action, { headers: headersNew, body: { partKey: 'a', ...fields } });
    assert.equal(next.status, 200);
    assert.deepEqual(next.data.state.a.history.map(a => a.given), ['重新写下的建议']);
  }
  assert.equal((await h.call('GET', path)).data.positions.a.step, 1);
  assert.equal((await h.call('GET', path, { user: userB })).data.state.a.lastGiven, '另一个建议');
});

test('同一学档重开恢复课片作答，换版独立记录，切回原版保留原进度', async () => {
  const h = harness({ stage: manualStage() });
  const path = '/api/me/lessons/item/syn-review';
  const read = async () => (await h.call('GET', path)).data.state.a;
  const submit = given => h.call('POST', path + '/submit', { body: { partKey: 'a', given } });
  assert.equal((await submit('隔热')).status, 200);
  h.reopen(manualStage());
  assert.equal((await read()).lastGiven, '隔热');
  h.reopen(manualStage('合成校订'));
  assert.equal((await read()).attempts, 0);
  assert.equal((await submit('通风')).data.state.a.lastGiven, '通风');
  h.reopen();
  assert.equal((await read()).lastGiven, '隔热');
});

test('默认未显式装载材料时双端 lesson 路由默认关闭且原样例路由不变', async () => {
  const h = harness({ withStaged: false });
  assert.equal((await h.call('GET', '/api/me/lessons')).status, 404);
  assert.equal((await h.call('GET', '/api/me/lessons/item/syn-ls-multi')).status, 404);
  assert.equal((await h.call('GET', '/api/me/solve/2025/2')).data.legacyLesson, undefined);
  assert.equal((await h.call('GET', '/api/today')).status, 200);
});

test('HTTP 鉴权、原站校验、私有 no-store、跨用户头冲突与历史保留件不直出', async () => {
  const h = harness();
  assert.equal((await h.call('GET', '/api/me/lessons', { user: null })).status, 401);
  assert.equal((await h.call('GET', '/api/me/lessons', { user: 'not-a-uuid' })).status, 400);
  assert.equal((await h.call('POST', '/api/me/lessons/item/syn-ls-multi/submit', {
    body: { partKey: 'pa', given: 'B' }, headers: { origin: 'cross-origin' },
  })).status, 403);

  const ok = await h.call('GET', '/api/me/lessons/item/syn-ls-multi');
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('cache-control'), /private/);
  assert.match(ok.headers.get('cache-control'), /no-store/);
  assert.ok(ok.headers.get('content-security-policy'));

  // 会员会话与 x-study 不一致 -> 409，未登录 cookie 提示访问 -> 401
  const inviteId = crypto.randomUUID(), code = 'synthetic-invite-code-123';
  const digest = sha256(code);
  const ident = createIdentity(h.mem, JSON.stringify([{ id: inviteId, nickname: '合成甲', digest }]));
  const login = await ident.login(new Request(base + '/api/identity/login', { method: 'POST' }), { nickname: '合成甲', invite_code: code });
  const cookie = login.cookie.split(';')[0];
  const mismatch = await h.call('GET', '/api/me/lessons/item/syn-ls-multi', { user: userB, identity: ident, headers: { cookie } });
  assert.equal(mismatch.status, 409);
  const cookieUser = await h.call('GET', '/api/me/lessons/item/syn-ls-multi', { user: null, identity: ident, headers: { cookie } });
  assert.equal(cookieUser.status, 200);

  for (const id of ['math-zx24q11-fenshi-fangcheng-v2', 'math-geo-midpoint-rotate', 'math-zx25q20-area-max', 'not-exist-id']) {
    assert.equal((await h.call('GET', '/api/me/lessons/item/' + id)).status, 404);
  }
});

test('解锁只由服务端记录决定：伪造 unlocked 拒绝、非目标分问保护、答错求助订正与掌握分离、刷新恢复与 reset', async () => {
  const h = harness();
  const first = await h.call('GET', '/api/me/lessons/item/syn-ls-multi');
  assert.equal(first.data.sourceSha256, sha256(buildStage().raw['syn-ls-multi']));
  assert.equal(first.data.parts.every(p => !p.stepsUnlocked && !('steps' in p) && !('referenceAnswer' in p)), true);
  assert.equal(clientViewHasForbiddenKeys(first.data, false), false);

  // 伪造解锁字段被 400 拒绝，且不产生解锁
  assert.equal((await h.call('POST', '/api/me/lessons/item/syn-ls-multi/submit', {
    body: { partKey: 'pa', given: 'B', unlocked: ['pa', 'pb', 'pc'] },
  })).status, 400);
  assert.equal((await h.call('GET', '/api/me/lessons/item/syn-ls-multi')).data.parts.some(p => 'steps' in p), false);

  // 空作答与不可读格式不算错答记录
  assert.equal((await h.call('POST', '/api/me/lessons/item/syn-ls-multi/submit', { body: { partKey: 'pa', given: '   ' } })).data.state.pa.attempts, 0);

  // 错答：记 wrong、不自动揭答案、帧接口 404 锁定
  const wrong = await h.call('POST', '/api/me/lessons/item/syn-ls-multi/submit', { body: { partKey: 'pa', given: 'A' } });
  assert.equal(wrong.data.state.pa.lastResult, 'wrong');
  assert.equal(wrong.data.state.pa.unlockedSteps, 0);
  assert.equal('steps' in wrong.data.parts[0], false);
  assert.equal((await h.call('GET', '/api/me/lessons/item/syn-ls-multi/frame?part=pa&step=0')).status, 404);

  // 求助首步：解锁 1 步，其余分问与非解锁步骤仍保护
  const helped = await h.call('POST', '/api/me/lessons/item/syn-ls-multi/help', { body: { partKey: 'pa', mode: 'step' } });
  assert.equal(helped.data.parts[0].steps.length, 1);
  assert.equal(helped.data.state.pa.helped, true);
  assert.equal(helped.data.state.pa.referenceAnswer, undefined);
  assert.equal('referenceAnswer' in helped.data.parts[0], false);
  assert.equal('steps' in helped.data.parts[1], false);
  assert.equal((await h.call('GET', '/api/me/lessons/item/syn-ls-multi/frame?part=pb&step=0')).status, 404);
  assert.equal((await h.call('GET', '/api/me/lessons/item/syn-ls-multi/frame?part=pa&step=1')).status, 404);
  assert.equal(clientViewHasForbiddenKeys(helped.data, true), false);

  // 求助后答对：正确但不算独立掌握，允许重做独立检验
  const afterOk = await h.call('POST', '/api/me/lessons/item/syn-ls-multi/submit', { body: { partKey: 'pa', given: 'B' } });
  assert.equal(afterOk.data.state.pa.solved, true);
  assert.equal(afterOk.data.state.pa.independentOk, false);
  assert.equal(afterOk.data.state.pa.independentOk && !afterOk.data.state.pa.helped, false);
  assert.equal(clientViewHasForbiddenKeys(afterOk.data, true), false);
  assert.ok(afterOk.data.parts[0].steps.length === 2);

  // 另一分问独立答对：independentOk=true；位置保存与重开恢复
  const p2ok = await h.call('POST', '/api/me/lessons/item/syn-ls-multi/submit', { body: { partKey: 'pb', given: 'B' } });
  assert.equal(p2ok.data.state.pb.independentOk, true);
  await h.call('POST', '/api/me/lessons/item/syn-ls-multi/position', { body: { partKey: 'pa', step: 1 } });
  h.reopen(); // 模拟服务重启/刷新后重读持久层
  const afterReload = await h.call('GET', '/api/me/lessons/item/syn-ls-multi');
  assert.equal(afterReload.data.position.partKey, 'pa');
  assert.equal(afterReload.data.position.step, 1);
  assert.equal(afterReload.data.state.pa.unlockedSteps, 2);
  assert.equal(afterReload.data.state.pa.attempts, 2);

  // 位置步数不可越过服务端解锁上限
  const clamped = await h.call('POST', '/api/me/lessons/item/syn-ls-multi/position', { body: { partKey: 'pc', step: 99 } });
  assert.ok(clamped.data.position.step <= Math.max(0, clamped.data.state.pc.unlockedSteps - 1));

  // 多用户隔离：B 看不到 A 的任何作答或解锁
  // 跨分问步位记忆：pa 在步 1 后切到 pc，再查 pa 的独立步位仍为 1（不退回步 0）
  await h.call('POST', '/api/me/lessons/item/syn-ls-multi/position', { body: { partKey: 'pa', step: 1 } });
  await h.call('POST', '/api/me/lessons/item/syn-ls-multi/position', { body: { partKey: 'pc', step: 0 } });
  const backPos = await h.call('GET', '/api/me/lessons/item/syn-ls-multi');
  assert.equal(backPos.data.positions.pa.step, 1);
  assert.equal(backPos.data.positions.pb.step, 0);

  const userBView = await h.call('GET', '/api/me/lessons/item/syn-ls-multi', { user: userB });
  assert.equal(userBView.data.state.pa.attempts, 0);
  assert.equal(userBView.data.position, null);
  assert.equal(userBView.data.parts.some(p => 'steps' in p), false);

  // reset 清理本用户旧解析记录并抬高 revision，旧 revision 写入被拒 409
  const revBefore = h.practice.revision(userA);
  const resetRes = await h.call('POST', '/api/reset', { body: {}, headers: { 'X-Study-Revision': String(revBefore) } });
  assert.equal(resetRes.status, 200);
  const afterReset = await h.call('GET', '/api/me/lessons/item/syn-ls-multi');
  assert.equal(afterReset.data.state.pa.attempts, 0);
  assert.equal(afterReset.data.position, null);
  assert.equal(afterReset.data.parts.some(p => 'steps' in p), false);
  assert.equal((await h.call('POST', '/api/me/lessons/item/syn-ls-multi/submit', {
    body: { partKey: 'pa', given: 'B' }, headers: { 'X-Study-Revision': String(revBefore) },
  })).status, 409);
});

test('非提交推导单元拒绝强制作答但提供看解析路径，不伪造答对', async () => {
  const h = harness();
  const view0 = (await h.call('GET', '/api/me/lessons/item/syn-ls-explain')).data;
  assert.equal(view0.parts[0].answerable, false);
  assert.equal(view0.parts[0].mode, 'explain-only');
  assert.equal(view0.parts[1].answerable, true);
  assert.equal((await h.call('POST', '/api/me/lessons/item/syn-ls-explain/submit', { body: { partKey: 'e1', given: '2' } })).status, 400);

  await h.call('POST', '/api/me/lessons/item/syn-ls-explain/help', { body: { partKey: 'e1', mode: 'step' } });
  const v1 = (await h.call('GET', '/api/me/lessons/item/syn-ls-explain')).data;
  assert.equal(v1.parts[0].steps.length, 1);
  assert.equal(v1.state.e1.solved, false); // 看解析不算答对
  const v2 = await h.call('POST', '/api/me/lessons/item/syn-ls-explain/help', { body: { partKey: 'e1', mode: 'step' } });
  assert.equal(v2.data.state.e1.viewedComplete, true);
  assert.equal(v2.data.state.e1.solved, false);
  assert.equal(v2.data.state.e1.independentOk, false);
  assert.equal('steps' in v2.data.parts[1], false); // 不提前揭后问讲解
  assert.deepEqual(v2.data.groups.map(g => g.main), ['（3）']);
});

test('7类作图之外的 draw 作图在 HTTP 层可交互预览、判分与错误输入负例', async () => {
  const h = harness();
  const pv = await h.call('POST', '/api/me/lessons/item/syn-ls-draw/preview', { body: { partKey: 'p1', changes: {} } });
  assert.equal(pv.status, 200);
  assert.equal(pv.data.hasBoard, true);
  assert.equal(pv.data.penHandles.length, 1);
  assert.equal(clientViewHasForbiddenKeys(pv.data, false), false);

  const good = await h.call('POST', '/api/me/lessons/item/syn-ls-draw/submit', { body: { partKey: 'p1', given: JSON.stringify({ T: [0, 2] }) } });
  assert.equal(good.data.state.p1.lastResult, 'ok');
  const badJson = await h.call('POST', '/api/me/lessons/item/syn-ls-draw/submit', { body: { partKey: 'p1', given: '{bad' } });
  assert.equal(badJson.data.state.p1.attempts, 1); // 无效图形 JSON 不记错答、不崩溃
  const wrongPos = await h.call('POST', '/api/me/lessons/item/syn-ls-draw/submit', { body: { partKey: 'p1', given: JSON.stringify({ T: [-3, 0] }) } });
  assert.equal(wrongPos.data.state.p1.lastResult, 'wrong');
});

test('无样例但有原解析的题位：cockpit 带徽标、me/papers 返回原解析而非空态，无库语义不变', async () => {
  const catalog = {
    subjects: { math: { subject_id: 'math', map_data: { t: {}, domains: [], blocks: [], v: [] } } },
    papers: { math: [{ year: 2025, slots: [{ number: 2 }, { number: 6, sample: '合成样例' }, { number: 8 }] }] },
    knowledge: {}, summaries: [],
  };
  const h = harness({ catalog });
  const cockpit = await h.call('GET', '/api/me/subjects/math/cockpit');
  assert.equal(cockpit.status, 200);
  const slots = cockpit.data.papers[0].slots;
  assert.equal(slots.find(s => s.number === 2).legacyLesson.id, 'syn-ls-multi');
  assert.equal(slots.find(s => s.number === 6).legacyLesson, undefined);
  assert.equal(slots.find(s => s.number === 8).legacyLesson, undefined);

  const legacyNoSample = await h.call('GET', '/api/me/papers/math/2025/2');
  assert.equal(legacyNoSample.status, 200);
  assert.equal(legacyNoSample.data.legacyLesson.id, 'syn-ls-multi');
  assert.equal(legacyNoSample.data.stem, undefined, '无样例原解析题位不得伪造样例题面');
  assert.equal(legacyNoSample.data.display, undefined);
  assert.equal((await h.call('GET', '/api/me/papers/math/2025/2/solution')).status, 404);
  assert.equal((await h.call('GET', '/api/me/papers/math/2025/8')).status, 404);
  const sampleOnly = await h.call('GET', '/api/me/papers/math/2025/6');
  assert.equal(sampleOnly.status, 200);
  assert.equal(sampleOnly.data.legacyLesson, undefined);
  assert.ok(sampleOnly.data.stem);

  const off = harness({ withStaged: false, catalog });
  const offCockpit = await off.call('GET', '/api/me/subjects/math/cockpit');
  assert.equal(offCockpit.status, 200);
  assert.equal(offCockpit.data.papers[0].slots.find(s => s.number === 2).legacyLesson, undefined);
  assert.equal((await off.call('GET', '/api/me/papers/math/2025/2')).status, 404);
  assert.equal((await off.call('GET', '/api/me/papers/math/2025/6')).status, 200);
});

test('旧解析视图带驾驶舱样例可用标识，缺样例题位不伪造样例题面', async () => {
  const h = harness();
  const hasSample = await h.call('GET', '/api/me/lessons/item/syn-ls-multi');
  assert.equal(hasSample.data.slot, 'math/2025/2');
  assert.equal(hasSample.data.paperSample, true);
  const noSample = await h.call('GET', '/api/me/lessons/item/syn-ls-explain');
  assert.equal(noSample.data.slot, 'chemistry/2025/4');
  assert.equal(noSample.data.paperSample, false);
});

function scienceCatalog(t) {
  const choice = { title: '合成选择', stem: '选乙', options: ['甲', '乙'], answer: 'B' };
  const self = { title: '合成自评', stem: '（1）甲（2）乙', answer: '（1）一（2）二' };
  // 题目读取器按题位查模块内的原创练习表，测试只在内存中替换并恢复。
  const papers = {};
  for (const subject of ['physics', 'chemistry']) {
    papers[subject] = [2024, 2025].map(year => ({ year, slots: [4, 8, 9].map(number => ({ number })) }));
  }
  for (const [subject, years] of Object.entries(papers)) {
    for (const { year, slots } of years) for (const { number } of slots) {
      replaceSample(`${subject}/${year}/${number}`, subject === 'chemistry' ? self : choice);
    }
  }
  return { papers };

  function replaceSample(key, sample) {
    const previous = Object.getOwnPropertyDescriptor(paperPractice, key);
    t.after(() => {
      if (previous) Object.defineProperty(paperPractice, key, previous);
      else delete paperPractice[key];
    });
    paperPractice[key] = sample;
  }
}

test('理化年份索引按学科年份题号投影徽标，保留样例历史成绩', async t => {
  const catalog = scienceCatalog(t);
  const h = harness({ catalog });
  const clean = harness({ catalog, withStaged: false });
  for (const [subject, alias, number, id, body] of [
    ['physics', 'phys', 8, 'syn-ls-draw', { partId: 'p1', given: 'B' }],
    ['chemistry', 'chem', 4, 'syn-ls-explain', { partId: 'p2', mark: 'wrong' }],
  ]) {
    const path = '/api/me/solve/' + subject + '/2025/' + number;
    for (const client of [clean, h]) {
      assert.equal((await client.call('POST', path, { body })).status, 200);
      client.reopen();
    }
    const badge = (await h.call('GET', path)).data.legacyLesson;
    assert.equal(badge.id, id);
    assert.deepEqual(Object.keys(badge).sort(), ['exactTranscript', 'flagLabels', 'id', 'sourceShort']);
    for (const name of [subject, alias]) {
      const root = '/api/me/solve/' + name;
      const index = await h.call('GET', root);
      const baseline = await clean.call('GET', root);
      assert.equal(index.status, 200);
      assert.equal(baseline.status, 200);
      assert.equal(index.data.latest, 2025);
      for (const year of baseline.data.years) {
        assert.ok(year.slots.every(slot => !Object.hasOwn(slot, 'legacyLesson')));
        if (year.year === 2025) {
          const match = year.slots.find(slot => slot.number === number);
          assert.equal(match.done, 1);
          match.legacyLesson = badge;
        }
        const detail = await h.call('GET', root + '/' + year.year);
        assert.deepEqual(year.slots, detail.data.slots);
      }
      assert.deepEqual(index.data, baseline.data);
    }
  }
});

test('理化样例提交后保留同题位白名单徽标，判分与自评按身份隔离', async t => {
  const catalog = scienceCatalog(t);
  const h = harness({ catalog });
  for (const [subject, alias, number, id, first, second] of [
    ['physics', 'phys', 8, 'syn-ls-draw', { partId: 'p1', given: 'A' }, { partId: 'p1', given: 'B' }],
    ['chemistry', 'chem', 4, 'syn-ls-explain', { partId: 'p1', mark: 'right' }, { partId: 'p2', mark: 'right' }],
  ]) {
    const legacy = '/api/me/lessons/item/' + id;
    const before = await h.call('GET', legacy);
    assert.equal(before.status, 200);
    for (const [name, body] of [[subject, first], [alias, second]]) {
      const path = '/api/me/solve/' + name + '/2025/' + number;
      const { legacyLesson } = (await h.call('GET', path)).data;
      assert.equal(legacyLesson.id, id);
      assert.deepEqual(Object.keys(legacyLesson).sort(), ['exactTranscript', 'flagLabels', 'id', 'sourceShort']);
      const saved = await h.call('POST', path, { body });
      assert.equal(saved.status, 200);
      assert.deepEqual(saved.data.legacyLesson, legacyLesson);
      assert.deepEqual(saved.data, (await h.call('GET', path)).data);
      assert.equal(saved.data.parts.find(p => p.id === body.partId).state, body.given === 'A' ? 'wrong' : 'right');
      const other = (await h.call('GET', path, { user: userB })).data;
      assert.equal(other.done, 0);
      assert.deepEqual(other.legacyLesson, legacyLesson);
    }
    assert.deepEqual((await h.call('GET', legacy)).data, before.data);
  }
  for (const [client, number] of [[h, 9], [harness({ catalog, withStaged: false }), 8]]) {
    const result = await client.call('POST', '/api/me/solve/phys/2025/' + number, { body: { partId: 'p1', given: 'B' } });
    assert.equal(result.status, 200);
    assert.equal(Object.hasOwn(result.data, 'legacyLesson'), false);
  }
});

test('年卷与槽位摘要接入 legacyLesson 徽标，样例成绩命名空间独立', async () => {
  const h = harness();
  const slotDetail = await h.call('GET', '/api/me/solve/2025/2');
  assert.equal(slotDetail.status, 200);
  assert.equal(slotDetail.data.legacyLesson.id, 'syn-ls-multi');
  assert.equal(slotDetail.data.legacyLesson.sourceShort, '真题');
  const slotList = await h.call('GET', '/api/me/solve/2025');
  assert.equal(slotList.status, 200);
  assert.equal(slotList.data.slots.find(s => s.number === 2).legacyLesson.id, 'syn-ls-multi');
  assert.equal(h.practice.lessons.slotSummary('math/2024/8'), null);
  // 作答旧解析不影响年卷样例 history（不同存储键）
  await h.call('POST', '/api/me/lessons/item/syn-ls-multi/submit', { body: { partKey: 'pa', given: 'A' } });
  assert.ok(h.mem.has('lessonRuntime/' + userA));
  assert.equal([...h.mem.keys()].some(k => k.startsWith('solve/')), false);
});

test('校订件继承的出处标记进入运行时摘要与锁定视图徽标', () => {
  const shaOk = 'f'.repeat(64);
  const id = 'syn-runtime-rev21';
  const item = {
    v: 2, id, subject: 'physics', title: '合成校订件', source: { exam: '合成' }, stem: { text: '题干' },
    parts: [{ id: 'a', label: '（1）', ask: '选择', model: {
      answer: { kind: 'choice', key: 'B', text: '选B', options: [{ key: 'A', text: '甲' }, { key: 'B', text: '乙' }], input: {} },
      steps: [{ id: 's', say: '讲解' }] } }],
  };
  const raw = JSON.stringify(item);
  const lessons = importLegacyLessons({
    rawById: { [id]: Buffer.from(raw) }, expectedSha256: { [id]: sha256(raw) },
    slotById: { [id]: 'physics/2026/21' },
    historyById: { [id]: {
      originalId: 'phys-zx26q21-remin-dianzu-guilv', originalSha256: shaOk, version: 2 } },
  });
  const rt = createLessonRuntime({ lessons, store: new Map() });
  assert.deepEqual(rt.slotBadge('physics/2026/21'), {
    id, sourceShort: '真题改编', exactTranscript: false, flagLabels: ['串题改编'] });
  assert.deepEqual(rt.listSummaries().map(s => [s.flagLabels, s.exactTranscript, s.sourceShort]),
    [[['串题改编'], false, '真题改编']]);
});

function stagedManifestFor(items, extraById = {}, assets = {}) {
  return {
    schema: LESSON_STAGE_SCHEMA,
    entries: items.map(it => {
      const raw = JSON.stringify(it);
      return { id: it.id, raw, sha256: sha256(raw), slot: it.slotHint || null,
        ...(extraById[it.id] ? { extraConditions: extraById[it.id] } : {}) };
    }),
    assets: Object.fromEntries(Object.entries(assets).map(([k, b]) => [k, b.toString('base64')])),
  };
}

test('暂存补图在锁定时按顺序可见，原图与选项不变，资产走鉴权，进度按图注、内容和排列隔离', async () => {
  // 三张离线生成的单像素灰度 PNG。
  const [original, dark, light] = [
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGOoBwAAgQCA05RTSgAAAABJRU5ErkJggg==',
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==',
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==',
  ].map(s => Buffer.from(s, 'base64'));
  const id = 'syn-staged-images';
  const p = part('p', '（1）', 'B', '锁定讲解标识');
  p.model.answer.options[0].figure = 'supplemental-1';
  const item = {
    v: 2, id, subject: 'math', title: '合成题图', source: { exam: '合成来源' },
    stem: { text: '合成题干', figures: [{ id: 'supplemental-1', src: 'old.png', alt: '原选项图' }] },
    parts: [p],
  };
  const figure = (png, alt) => ({ src: 'supplementary/' + sha256(png) + '.png', sha256: sha256(png), alt });
  const a = figure(dark, '合成甲'), b = figure(light, '合成乙');
  function load(figures, condition = '合成条件') {
    const manifest = stagedManifestFor([item], { [id]: [{ partLabel: p.label, text: condition }] },
      { 'old.png': original, [a.src]: dark, [b.src]: light });
    if (figures !== undefined) manifest.entries[0].supplementalFigures = figures;
    return createStagedLessonStore(manifest);
  }
  const old = load().clientQuestion(id);
  assert.deepEqual(load([]).clientQuestion(id), old);
  const store = load([a, b]);
  const mem = new Map();
  const practice = createPractice([], mem, undefined, [], [], undefined, {}, store);
  const request = (path, user = userA, method = 'GET') => handleRequest(new Request(base + path, {
    method, headers: user ? { 'X-Study': user } : {}, body: method === 'POST' ? '{}' : undefined,
  }), practice, { papers: {} }, undefined, null, 'test');
  const locked = await (await request('/api/me/lessons/item/' + id)).json();
  assert.equal(locked.id, id);
  assert.equal(locked.sourceSha256, sha256(JSON.stringify(item)));
  assert.deepEqual(locked.stem.figures.map(f => f.alt), ['原选项图', a.alt, b.alt]);
  assert.deepEqual(locked.stem.figures[0], old.stem.figures[0]);
  assert.deepEqual(locked.parts[0].options, old.parts[0].options);
  assert.equal(new Set(locked.stem.figures.map(f => f.id)).size, 3);
  assert.equal(locked.parts[0].stepsUnlocked, false);
  assert.equal(clientViewHasForbiddenKeys(store.clientQuestion(id), false), false);
  assert.doesNotMatch(JSON.stringify(locked), /supplementary\/|old\.png|iVBOR|锁定讲解标识|referenceAnswer|"frame"|"steps"/);
  for (const [i, bytes] of [dark, light].entries()) {
    const fig = locked.stem.figures[i + 1];
    assert.deepEqual(Object.keys(fig).sort(), ['alt', 'assetRef', 'id', 'kind', 'mime']);
    assert.equal(fig.kind, 'asset');
    assert.match(fig.assetRef, /^ra-[a-f0-9]{24}$/);
    const path = '/api/me/lessons/asset/' + fig.assetRef;
    assert.equal((await request(path, null)).status, 401);
    const res = await request(path);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.match(res.headers.get('cache-control'), /no-store/);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes);
  }
  const runtime = lessons => createLessonRuntime({ lessons, store: mem });
  const rt = runtime(store);
  rt.submit(userA, id, { partKey: 'p', given: 'B' });
  assert.equal(rt.viewFor(userB, id).state.p.attempts, 0);
  const key = store.clientQuestion(id).progressKey;
  assert.match(key, /^[a-f0-9]{64}$/);
  for (const other of [load(), load([]), load([b, a]), load([{ ...a, alt: '新图注' }, b]), load([a]), load([a, b], '条件变化')]) {
    assert.notEqual(other.clientQuestion(id).progressKey, key);
    assert.equal(runtime(other).viewFor(userA, id).state.p.attempts, 0);
  }
  assert.notEqual(load([a]).clientQuestion(id).progressKey, load([{ ...b, alt: a.alt }]).clientQuestion(id).progressKey);
  assert.equal(runtime(load([{ alt: a.alt, sha256: a.sha256, src: a.src }, b])).viewFor(userA, id).state.p.attempts, 1);
  rt.submit(userB, id, { partKey: 'p', given: 'A' });
  assert.equal((await request('/api/reset', userA, 'POST')).status, 200);
  assert.equal(rt.viewFor(userA, id).state.p.attempts, 0);
  assert.equal(rt.viewFor(userB, id).state.p.attempts, 1);
});

test('附加条件通用字段：求助前可见且不泄步骤答案，原 SHA/ID 不变，条件变更切换进度命名空间', async () => {
  const item = {
    v: 2, id: 'syn-cond-item', subject: 'math', title: '合成附加条件题',
    source: { exam: '合成来源考试', author: '甲' }, stem: { text: '合成题干（不含条件细则）' },
    parts: [part('c1', '（1）', 'B'), part('c2', '（2）①', 'B'), part('c3', '（2）②', 'B')],
  };
  const rawSha = sha256(JSON.stringify(item));
  const condsA = [{ partLabel: '（2）②', text: '合成附加条件文本甲（x>1）' }];
  const storeA = createStagedLessonStore(stagedManifestFor([item], { [item.id]: condsA }));
  const viewA = storeA.clientQuestion(item.id);
  assert.equal(viewA.id, item.id);
  assert.equal(viewA.sourceSha256, rawSha);
  assert.match(viewA.progressKey, /^[0-9a-f]{64}$/);
  const pA = viewA.parts.find(p => p.label === '（2）②');
  assert.deepEqual(pA.extraConditions, ['合成附加条件文本甲（x>1）']);
  assert.equal('steps' in pA, false);
  assert.equal('referenceAnswer' in pA, false);
  assert.equal(clientViewHasForbiddenKeys(viewA, false), false);

  const mem = new Map();
  const rtA = createLessonRuntime({ lessons: storeA, store: mem });
  rtA.submit(userA, item.id, { partKey: pA.id, given: 'A' });
  assert.equal(rtA.viewFor(userA, item.id).state[pA.id].attempts, 1);

  const condsB = [{ partLabel: '（2）②', text: '合成附加条件文本乙（x>2）' }];
  const storeB = createStagedLessonStore(stagedManifestFor([item], { [item.id]: condsB }));
  const viewB = storeB.clientQuestion(item.id);
  assert.equal(viewB.sourceSha256, rawSha);
  assert.notEqual(viewB.progressKey, viewA.progressKey);
  const rtB = createLessonRuntime({ lessons: storeB, store: mem });
  assert.equal(rtB.viewFor(userA, item.id).state[pA.id].attempts, 0, '附加条件变更后误继承了旧进度');
  const rtA2 = createLessonRuntime({ lessons: storeA, store: mem });
  assert.equal(rtA2.viewFor(userA, item.id).state[pA.id].attempts, 1, '切回同条件未找回原进度');

  for (const bad of [
    [{ partLabel: '不存在标签', text: 'x' }],
    [{ partLabel: '（2）②', text: '   ' }],
    [{ partLabel: '（2）②', text: 'x', extra: 1 }],
  ]) {
    assert.throws(() => createStagedLessonStore(stagedManifestFor([item], { [item.id]: bad })),
      err => err instanceof LessonImportError && err.code === 'E_CONDITION');
  }

  const memHttp = new Map();
  const practice = createPractice([], memHttp, undefined, [], [], undefined, {}, storeA);
  const res = await handleRequest(new Request('http://localhost/api/me/lessons/item/' + item.id, {
    headers: { 'X-Study': userA },
  }), practice, { papers: {} }, undefined, null, 'test');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.parts.find(p => p.id === pA.id).extraConditions, [condsA[0].text]);
  assert.equal(clientViewHasForbiddenKeys(body, false), false);
});

test('题图资产 HTTP 鉴权：无身份 401、有身份 200 私有 no-store，图片字节一致', async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6]);
  const figSrc = 'content/assets/syn-auth/fig.png';
  const item = {
    v: 2, id: 'syn-auth-img', subject: 'math', title: '合成题图题', source: { exam: '合成来源' },
    stem: { text: '带图合成题干', figures: [{ id: 'f1', src: figSrc, alt: '合成图' }] },
    model: { answer: { kind: 'choice', key: 'A', options: [{ key: 'A', text: '甲' }], input: {} }, steps: [{ id: 's', say: '合成讲解' }] },
  };
  const store = createStagedLessonStore(stagedManifestFor([item], {}, { [figSrc]: png }));
  const practice = createPractice([], new Map(), undefined, [], [], undefined, {}, store);
  const ref = store.clientQuestion(item.id).stem.figures[0].assetRef;
  const noAuth = await handleRequest(new Request('http://localhost/api/me/lessons/asset/' + ref), practice, { papers: {} }, undefined, null, 'test');
  assert.equal(noAuth.status, 401);
  const yesAuth = await handleRequest(new Request('http://localhost/api/me/lessons/asset/' + ref, {
    headers: { 'X-Study': userA },
  }), practice, { papers: {} }, undefined, null, 'test');
  assert.equal(yesAuth.status, 200);
  assert.equal(yesAuth.headers.get('content-type'), 'image/png');
  assert.match(yesAuth.headers.get('cache-control') || '', /no-store/);
  assert.equal(yesAuth.headers.get('x-content-type-options'), 'nosniff');
  const bytes = Buffer.from(await yesAuth.arrayBuffer());
  assert.ok(bytes.equals(png));
});

test('缺 label 分问各自独立成组不合并，重名 chip 全局唯一，interaction 覆盖计入 stats 与判分', () => {
  const m = () => ({ kind: 'choice', key: 'B', text: '选B', options: [{ key: 'A', text: '甲' }, { key: 'B', text: '乙' }], input: {} });
  const item = {
    v: 2, id: 'syn-nolabel', subject: 'math', title: '缺标签合成题', source: { exam: '合成来源' }, stem: { text: '题干' },
    parts: [
      { id: 'n1', ask: '无标签甲', model: { answer: m(), steps: [{ id: 's', say: '步骤n1' }] } },
      { id: 'n2', label: '', ask: '无标签乙', model: { answer: m(), steps: [{ id: 's', say: '步骤n2' }] } },
      { id: 'n3', ask: '无标签丙', model: { answer: m(), steps: [{ id: 's', say: '步骤n3' }] } },
      { id: 'd1', label: '同标签', ask: '重甲', model: { answer: m(), steps: [{ id: 's', say: '步骤d1' }] } },
      { id: 'd2', label: '同标签', ask: '重乙', model: { answer: m(), steps: [{ id: 's', say: '步骤d2' }] } },
      { id: 'ix', label: '（8）', ask: '交互覆盖', interaction: { kind: 'text', accept: ['y'], text: 'y', input: {} },
        model: { answer: { kind: 'value', expr: '1' }, steps: [{ id: 's', say: '合成步骤' }] } },
    ],
  };
  const raw = JSON.stringify(item);
  const store = importLegacyLessons({ rawById: { [item.id]: Buffer.from(raw) }, expectedSha256: { [item.id]: sha256(raw) } });
  const v = store.clientQuestion(item.id);
  assert.equal(v.groups.length, 5, '3 个无 label 分问须各自独立成组，加同标签组与（8）组共 5 组');
  const chips = v.groups.flatMap(g => g.items.map(it => it.chip));
  assert.equal(new Set(chips).size, chips.length, '所有 chip 必须唯一');
  assert.equal(store.grade(item.id, 'ix', 'y').result, 'ok');
  const st = store.stats();
  assert.equal(st.activeUnitModes.text, 1);
  assert.equal(st.activeUnitModes.choice, 5);
});

test('作图笔点 dragMove 联动连线几何、预览只用第 0 步不漏末步辅助线、无效参数与帧守卫拒绝', () => {
  const drawModel = {
    board: { range: [[-5, 5], [-5, 5]] },
    points: [{ id: 'O', coord: ['0', '0'] }, { id: 'T', coord: ['1', '1'] }, { id: 'X', coord: ['4', '4'] }],
    scene: [
      { id: 'linkSeg', kind: 'segment', ab: ['O', 'T'] },
      { id: 'helperSeg', kind: 'segment', ab: ['O', 'X'] },
      { id: 'penT', kind: 'point', point: 'T', drag: 'xy', pen: true },
    ],
    steps: [
      { id: 's0', say: '第 0 步初始说明', show: ['linkSeg'] },
      { id: 's1', say: '末步结论含目标值', show: ['linkSeg', 'helperSeg'], bind: { k: 2 } },
    ],
    answer: { kind: 'draw', input: { kind: 'draw' }, strokes: [{ id: 'st', mode: 'dir', points: ['O', 'T'], angle: '45', angleTol: 20, minLen: 0.5 }] },
  };
  const item = { v: 2, id: 'syn-draw-link', subject: 'math', title: '联动作图', source: { exam: '合成' }, stem: { text: '题干' }, model: drawModel };
  const raw = JSON.stringify(item);
  const store = importLegacyLessons({ rawById: { [item.id]: Buffer.from(raw) }, expectedSha256: { [item.id]: sha256(raw) } });

  const p0 = store.clientBoardPreview(item.id, 'p1', {});
  assert.equal(p0.hasBoard, true);
  assert.ok(!('step' in p0), '预览不得携带 step.say');
  assert.equal(p0.nodes.filter(n => n.tag === 'line').length, 1, '预览只显示第 0 步可见连线，不显示末步辅助线');

  const p1 = store.clientBoardPreview(item.id, 'p1', { dragMove: { id: 'T', pos: { x: 2.5, y: 3.5 } } });
  const penAfter = p1.penHandles.find(h => h.point === 'T');
  assert.ok(Math.abs(penAfter.x - 2.5) < 1e-9 && Math.abs(penAfter.y - 3.5) < 1e-9);
  const segAfter = p1.nodes.find(n => n.tag === 'line');
  assert.ok(Math.abs(segAfter.attrs.x2 - penAfter.x) < 1e-9 && Math.abs(-segAfter.attrs.y2 - penAfter.y) < 1e-9,
    '笔点移动后相连线段端点必须同步移动，不能只移动圆点');

  assert.equal(store.clientBoardPreview(item.id, 'p1', { changes: { bad: NaN } }), null);
  assert.equal(store.clientBoardPreview(item.id, 'p1', { dragMove: { id: 'T', pos: { x: 'bad', y: 0 } } }), null);
  assert.equal(store.clientStepFrame(item.id, 'p1', 1.5, { unlocked: ['p1'], stepLimits: { p1: 2 } }), null);
  assert.equal(store.clientStepFrame(item.id, 'p1', -1, { unlocked: ['p1'], stepLimits: { p1: 2 } }), null);
  assert.equal(store.clientStepFrame(item.id, 'p1', 1, { unlocked: ['p1'], stepLimits: { p1: 1 } }), null);
  assert.equal(store.clientStepFrame(item.id, 'p1', 0, { unlocked: 'p1' }), null);
  assert.equal(store.clientStepFrame(item.id, 'p1', 0, { unlocked: ['other'] }), null);
});

const twoPenModel = {
  board: { range: [[-5, 5], [-5, 5]] },
  points: [{ id: 'O', coord: ['0', '0'] }, { id: 'T1', coord: ['1', '0'] }, { id: 'T2', coord: ['0', '1'] }],
  scene: [
    { id: 'seg1', kind: 'segment', ab: ['O', 'T1'] },
    { id: 'seg2', kind: 'segment', ab: ['O', 'T2'] },
    { id: 'penT1', kind: 'point', point: 'T1', drag: 'xy', pen: true },
    { id: 'penT2', kind: 'point', point: 'T2', drag: 'xy', pen: true },
  ],
  steps: [{ id: 'd1', say: '双笔作图讲解句' }],
  answer: { kind: 'draw', input: { kind: 'draw' }, strokes: [
    { id: 'st1', mode: 'dir', points: ['O', 'T1'], angle: '0', angleTol: 5, minLen: 1 },
    { id: 'st2', mode: 'dir', points: ['O', 'T2'], angle: '90', angleTol: 5, minLen: 1 },
  ] },
};
const twoPenItem = () => ({
  v: 2, id: 'syn-draw-two-pen', subject: 'math', title: '双笔合成作图', source: { exam: '合成' },
  stem: { text: '双笔合成题干' }, model: structuredClone(twoPenModel),
});
const importTwoPen = () => {
  const it = twoPenItem();
  const raw = JSON.stringify(it);
  return importLegacyLessons({ rawById: { [it.id]: Buffer.from(raw) }, expectedSha256: { [it.id]: sha256(raw) } });
};
const penAt = (pv, point) => {
  const h = pv.penHandles.find(h => h.point === point);
  assert.ok(h, '缺少笔点 ' + point);
  return h;
};
// 两条线段都以 O 为起点，远端点 x2,-y2 即对应笔点
const segEnd = (pv, pen) => {
  const n = pv.nodes.find(n => n.tag === 'line' &&
    Math.abs(n.attrs.x2 - pen.x) < 1e-9 && Math.abs(-n.attrs.y2 - pen.y) < 1e-9);
  assert.ok(n, '缺少与笔点同帧一致的线段端点');
  return n;
};

test('受控 pens 双笔预览：连续拖与两笔交替不丢第一笔，线段同帧一致，非法输入拒绝', () => {
  const store = importTwoPen();
  const id = 'syn-draw-two-pen';

  const p1 = store.clientBoardPreview(id, 'p1', { pens: { T1: { x: 3, y: 0.1 } } });
  assert.equal(p1.hasBoard, true);
  const h1 = penAt(p1, 'T1');
  assert.ok(Math.abs(h1.x - 3) < 1e-9 && Math.abs(h1.y - 0.1) < 1e-9, '第一笔落点必须生效');
  assert.ok(!('step' in p1));

  // 两笔交替：第二笔移动后第一笔保持已移动位置（旧状红例：dragMove 单笔算会回初始）
  const p2 = store.clientBoardPreview(id, 'p1', { pens: { T1: { x: 3, y: 0.1 }, T2: { x: 0.1, y: 4 } } });
  const k1 = penAt(p2, 'T1'), k2 = penAt(p2, 'T2');
  assert.ok(Math.abs(k1.x - 3) < 1e-9 && Math.abs(k1.y - 0.1) < 1e-9, '第二笔预览不得让第一笔回初始');
  assert.ok(Math.abs(k2.x - 0.1) < 1e-9 && Math.abs(k2.y - 4) < 1e-9);
  // 两条线段端点与笔点同帧一致
  segEnd(p2, k1);
  segEnd(p2, k2);

  // 连续拖动：只更新当前笔，其余笔保持
  const p3 = store.clientBoardPreview(id, 'p1', { pens: { T1: { x: 3, y: 0.1 }, T2: { x: 0.1, y: 4 } }, changes: {} });
  assert.deepEqual([penAt(p3, 'T1').x, penAt(p3, 'T1').y], [k1.x, k1.y]);

  // 边界夹紧按原约束（bounds 内缩 24*unit）
  const bd = p3.bounds;
  const pClamp = store.clientBoardPreview(id, 'p1', { pens: { T1: { x: 99, y: -99 }, T2: { x: -99, y: 99 } } });
  const c1 = penAt(pClamp, 'T1'), c2 = penAt(pClamp, 'T2');
  assert.ok(Math.abs(c1.x - (bd.x1 - 24 * bd.unit)) < 1e-9 && Math.abs(c1.y - (bd.y0 + 24 * bd.unit)) < 1e-9);
  assert.ok(Math.abs(c2.x - (bd.x0 + 24 * bd.unit)) < 1e-9 && Math.abs(c2.y - (bd.y1 - 24 * bd.unit)) < 1e-9);

  // 未带 pens 的预览不受影响（服务端无状态，回初始帧）
  const pBack = store.clientBoardPreview(id, 'p1', {});
  assert.ok(Math.abs(penAt(pBack, 'T1').x - 1) < 1e-9 && Math.abs(penAt(pBack, 'T2').y - 1) < 1e-9);

  // 非法输入：未知键、缺坐标、多余键、非有限数、非对象（含整体与坐标值 null）、与 dragMove 混传
  for (const bad of [
    { pens: { X9: { x: 1, y: 1 } } },
    { pens: { T1: { x: 1 } } },
    { pens: { T1: { x: 1, y: 1, z: 2 } } },
    { pens: { T1: { x: 1, y: NaN } } },
    { pens: { T1: { x: 1, y: null } } },
    { pens: { T1: null } },
    { pens: { T1: { x: '1', y: 1 } } },
    { pens: { T1: [1, 1] } },
    { pens: 'T1' },
    { pens: { T1: { x: 1, y: 1 } }, dragMove: { id: 'T1', pos: { x: 1, y: 1 } } },
  ]) {
    assert.equal(store.clientBoardPreview(id, 'p1', bad), null, JSON.stringify(bad));
  }
});

test('同 ID 换版合成 HTTP：旧进度键拒绝四种操作，当前键与无头请求仍可写入', async () => {
  const { model, ...baseItem } = twoPenItem();
  const item = { ...baseItem, parts: [{ id: 'p1', label: '（1）', ask: '合成分问', model }] };
  const stage = text => createStagedLessonStore(stagedManifestFor([item], {
    [item.id]: [{ partLabel: '（1）', text }],
  }));
  const h = harness({ stage: stage('合成条件甲') });
  const path = '/api/me/lessons/item/' + item.id;
  const old = (await h.call('GET', path)).data;
  h.reopen(stage('合成条件乙'));
  const current = (await h.call('GET', path)).data;
  assert.equal(current.id, old.id);
  assert.equal(current.sourceSha256, old.sourceSha256);
  assert.equal(current.revision, old.revision);
  assert.notEqual(current.progressKey, old.progressKey);

  const revision = { 'X-Study-Revision': String(old.revision) };
  const headersFor = key => ({ ...revision, 'X-Lesson-Progress-Key': key });
  const actions = {
    submit: { partKey: 'p1', given: JSON.stringify({ T1: [1, 1], T2: [2, 1] }) },
    help: { partKey: 'p1', mode: 'step' },
    position: { partKey: 'p1', step: 0 },
    preview: { partKey: 'p1', pens: { T1: { x: 2, y: 1 } } },
  };
  const before = structuredClone(h.mem);
  for (const [action, body] of Object.entries(actions)) {
    for (const key of [old.progressKey, '', 'invalid', current.sourceSha256]) {
      const res = await h.call('POST', path + '/' + action, { body, headers: headersFor(key) });
      assert.equal(res.status, 409, action);
      assert.deepEqual(res.data, { error: 'stale' });
      assert.deepEqual(h.mem, before, action);
    }
  }
  const headers = headersFor(old.progressKey);
  assert.equal((await h.call('POST', path + '/help', { headers, user: null, body: actions.help })).status, 401);
  for (const [action, invalid] of Object.entries({
    submit: { given: 1 }, help: { mode: 'unknown' }, position: { step: -1 }, preview: { step: -1 },
  })) {
    const res = await h.call('POST', path + '/' + action, { headers, body: { partKey: 'p1', ...invalid } });
    assert.equal(res.status, 400, action);
  }
  const wrongRevision = { ...headersFor(current.progressKey), 'X-Study-Revision': String(old.revision + 1) };
  assert.equal((await h.call('POST', path + '/submit', { headers: wrongRevision, body: actions.submit })).status, 409);
  const forged = { ...actions.help, __lessonProgressKey: current.progressKey };
  assert.equal((await h.call('POST', path + '/help', { headers, body: forged })).status, 400);
  assert.equal((await h.call('POST', '/api/me/lessons/item/missing/help', { headers, body: actions.help })).status, 404);
  assert.deepEqual(h.mem, before);
  for (const [requestHeaders, attempts] of [[headersFor(current.progressKey), 1], [revision, 2]]) {
    for (const [action, body] of Object.entries(actions)) {
      const res = await h.call('POST', path + '/' + action, { body, headers: requestHeaders });
      assert.equal(res.status, 200, action);
    }
    assert.equal((await h.call('GET', path)).data.state.p1.attempts, attempts);
  }
});

test('双笔作图合成 HTTP：pens 预览 200、非法 pens 400、预览无存储副作用、按预览结果提交判对', async () => {
  const h = harness({ stage: createStagedLessonStore(stagedManifestFor([twoPenItem()])) });
  const path = '/api/me/lessons/item/syn-draw-two-pen';
  const before = await h.call('GET', path);
  assert.equal(before.status, 200);

  const pv = await h.call('POST', path + '/preview', {
    body: { partKey: 'p1', pens: { T1: { x: 3, y: 0.1 }, T2: { x: 0.1, y: 4 } } },
  });
  assert.equal(pv.status, 200);
  assert.equal(pv.data.penHandles.length, 2);
  const k1 = penAt(pv.data, 'T1'), k2 = penAt(pv.data, 'T2');
  assert.ok(Math.abs(k1.x - 3) < 1e-9 && Math.abs(k2.y - 4) < 1e-9, 'HTTP pens 预览必须保持两笔');

  // 非法 pens 在 HTTP 层拒绝：结构不全（缺 y、坐标值 null、整体坐标 null、非对象、非有限数）
  // 一律 400；未知键由 store 层按本问声明的手柄判 404。整体 pens=null 与坐标值 null 区分开。
  for (const bad of [
    { T1: { x: 1 } }, { T1: { y: 1 } }, { T1: { x: 1, y: NaN } }, { T1: { x: 1, y: null } },
    { T1: null }, { T1: 'bad' }, { T1: [1, 1] }, 'T1', 5,
  ]) {
    const res = await h.call('POST', path + '/preview', { body: { partKey: 'p1', pens: bad } });
    assert.equal(res.status, 400, JSON.stringify(bad));
  }
  assert.equal((await h.call('POST', path + '/preview',
    { body: { partKey: 'p1', pens: { X9: { x: 1, y: 1 } } } })).status, 404, '未声明的笔点键拒绝');
  // pens 与 dragMove、step 混传拒绝
  assert.equal((await h.call('POST', path + '/preview', { body: { partKey: 'p1',
    pens: { T1: { x: 1, y: 1 } }, dragMove: { id: 'T1', pos: { x: 1, y: 1 } } } })).status, 400);
  assert.equal((await h.call('POST', path + '/preview', { body: { partKey: 'p1', step: 0,
    pens: { T1: { x: 1, y: 1 } } } })).status, 400);
  // 旧 dragMove 单笔请求保持兼容
  assert.equal((await h.call('POST', path + '/preview',
    { body: { partKey: 'p1', dragMove: { id: 'T2', pos: { x: -0.5, y: 4 } } } })).status, 200);

  // 预览无存储副作用
  const afterPreview = await h.call('GET', path);
  assert.equal(afterPreview.data.revision, before.data.revision);
  assert.equal(afterPreview.data.state.p1.attempts, 0);

  // 按预览结果提交：两笔同帧位置作为作答，判对
  const given = JSON.stringify(Object.fromEntries(pv.data.penHandles.map(h => [h.point, [h.x, h.y]])));
  const sub = await h.call('POST', path + '/submit', { body: { partKey: 'p1', given } });
  assert.equal(sub.status, 200);
  assert.equal(sub.data.state.p1.lastResult, 'ok');
  assert.equal(sub.data.state.p1.attempts, 1);
  assert.equal(sub.data.doneCount, 1);
});

test('半径拖点合成 HTTP 仅接受已解锁步的数值 changes，不能混传笔点或 dragMove', async () => {
  const p = interactivePart('pi', '（1）');
  Object.assign(p.model, {
    vars: [{ id: 'r', init: 4.5, min: 4.2, max: 4.9, step: 0.05, slider: false }],
    points: [{ id: 'O', coord: ['0', '0'] }, { id: 'R', coord: ['r', '0'] }],
    scene: [{ id: 'pt', kind: 'point', point: 'R', label: 'R', drag: 'radius', var: 'r', center: 'O' }],
  });
  const item = { v: 2, id: 'syn-radius-http', subject: 'math', title: '合成半径', source: { exam: '合成' },
    stem: { text: '合成题干' }, parts: [p] };
  const h = harness({ stage: createStagedLessonStore(stagedManifestFor([item])) });
  const path = '/api/me/lessons/item/' + item.id;
  const preview = (extra = {}) => h.call('POST', path + '/preview',
    { body: { partKey: 'pi', step: 2, changes: { r: 4.71 }, ...extra } });
  assert.equal((await preview()).status, 404);
  assert.equal((await h.call('POST', path + '/help', { body: { partKey: 'pi', mode: 'all' } })).status, 200);
  const before = structuredClone(h.mem);
  const moved = await preview();
  assert.equal(moved.status, 200);
  assert.deepEqual(moved.data.vars, []);
  assert.equal(moved.data.radiusHandles[0].x, 4.7);
  assert.equal((await preview({ dragMove: { id: 'R', pos: { x: 4, y: 1 } } })).status, 400);
  assert.equal((await preview({ pens: { R: { x: 4, y: 1 } } })).status, 400);
  assert.deepEqual(h.mem, before);
});

test('互动讲解步：解锁后才公开安全 vars/measures，带步预览服务端校验、无进度副作用且第0步预览不可绕过', async () => {
  const h = harness({ catalog: { papers: { math: [{ year: 2025, slots: [{ number: 2 }, { number: 9 }, { number: 8 }] }] }, knowledge: {}, summaries: [] } });
  const id = 'syn-ls-interactive';

  // 未解锁：GET /frame 与带步 preview 一律拒绝；另一账户同样被拒
  assert.equal((await h.call('GET', `/api/me/lessons/item/${id}/frame?part=pi&step=2`)).status, 404);
  assert.equal((await h.call('POST', `/api/me/lessons/item/${id}/preview`,
    { body: { partKey: 'pi', step: 2, changes: {} } })).status, 404);
  assert.equal((await h.call('GET', `/api/me/lessons/item/${id}/frame?part=pi&step=2`, { user: userB })).status, 404);
  assert.equal((await h.call('POST', `/api/me/lessons/item/${id}/preview`,
    { body: { partKey: 'pi', step: 2, changes: {} }, user: userB })).status, 404);

  // 第 0 步预览不可被用来获取未解锁互动内容：互动讲解模型直接空板
  const pv0 = await h.call('POST', `/api/me/lessons/item/${id}/preview`, { body: { partKey: 'pi', changes: {} } });
  assert.equal(pv0.status, 200);
  assert.equal(pv0.data.hasBoard, false, '互动讲解模型不得经第0步预览透出未解锁内容');
  assert.ok(!('vars' in pv0.data), '第0步预览不得透出互动 vars');

  // 非法输入在 HTTP 层拒绝：非有限、非法步号、dragMove 混传
  assert.equal((await h.call('POST', `/api/me/lessons/item/${id}/preview`,
    { body: { partKey: 'pi', step: 2, changes: { x: Number.NaN } } })).status, 400);
  assert.equal((await h.call('POST', `/api/me/lessons/item/${id}/preview`,
    { body: { partKey: 'pi', step: -1, changes: {} } })).status, 400);
  assert.equal((await h.call('POST', `/api/me/lessons/item/${id}/preview`,
    { body: { partKey: 'pi', step: 1.5, changes: {} } })).status, 400);
  assert.equal((await h.call('POST', `/api/me/lessons/item/${id}/preview`,
    { body: { partKey: 'pi', step: 2, changes: { x: 3 }, dragMove: { id: 'T', pos: { x: 0, y: 0 } } } })).status, 400);

  // 求助解锁全部步后，互动步 frame 公开安全读数
  const helped = await h.call('POST', `/api/me/lessons/item/${id}/help`, { body: { partKey: 'pi', mode: 'all' } });
  assert.equal(helped.status, 200);
  assert.equal(helped.data.state.pi.unlockedSteps, 3);

  // 定位仅改变阅读位置。当前步号及文案与实际帧一致，不能以不同步的板书替代。
  for (const step of [0, 2, 1, 2]) {
    const pos = await h.call('POST', `/api/me/lessons/item/${id}/position`, { body: { partKey: 'pi', step } });
    assert.equal(pos.status, 200);
    assert.equal(pos.data.progressKey, helped.data.progressKey);
    assert.equal(pos.data.revision, helped.data.revision);
    const current = pos.data.parts.find(p => p.id === 'pi').steps[step];
    const f = await h.call('GET', `/api/me/lessons/item/${id}/frame?part=pi&step=${step}`);
    assert.equal(f.status, 200);
    assert.equal(f.data.index, current.index);
    assert.equal(f.data.step.id, current.id);
    assert.equal(f.data.step.say, current.say);
    assert.equal(Boolean(f.data.interactive), step === 2);
  }

  const frame = await h.call('GET', `/api/me/lessons/item/${id}/frame?part=pi&step=2`);
  assert.equal(frame.status, 200);
  assert.equal(frame.data.step.id, 'pi-i3');
  assert.ok(Array.isArray(frame.data.nodes) && frame.data.nodes.length > 0, '互动步应有板书节点');
  const iv = frame.data.interactive;
  assert(iv, '互动步 frame 应带 interactive 安全读数');
  assert.deepEqual(Object.keys(iv).sort(), ['measures', 'vars']);
  const xv = iv.vars.find(v => v.id === 'x');
  assert(xv, '互动步应公开可调变量 x');
  assert.deepEqual(Object.keys(xv).sort(), ['id', 'label', 'max', 'min', 'step', 'unit', 'value']);
  assert.equal(xv.label, '步长 x');
  assert.equal(xv.unit, '米');
  assert.equal(xv.min, 1);
  assert.equal(xv.max, 6);
  assert.equal(xv.step, 1);
  assert.equal(xv.value, 2);
  assert.equal(iv.vars.some(v => v.id === 'k'), false, 'slider:false 变量不得公开');
  assert.equal(iv.vars.some(v => v.id === 'bad'), false, '非有限 min/max 变量不得公开');
  const len = iv.measures.find(m => m.id === 'len');
  assert(len, '互动步应公开量读数');
  assert.deepEqual(Object.keys(len).sort(), ['id', 'label', 'value']);
  assert.equal(len.label, '线段长');
  assert.ok(Math.abs(len.value - 2) < 1e-9, '量读数应为初值对应数值');
  const frameRaw = JSON.stringify(frame.data);
  assert(!frameRaw.includes('expr') && !frameRaw.includes('answer'), '互动 frame 不得透传表达式或答案');

  // 带步 preview：重算几何与读数，数值按 min/max 处理
  const pv = await h.call('POST', `/api/me/lessons/item/${id}/preview`,
    { body: { partKey: 'pi', step: 2, changes: { x: 999 } } });
  assert.equal(pv.status, 200);
  assert.equal(pv.data.hasBoard, true);
  assert.ok(pv.data.nodes.length > 0);
  const pvx = pv.data.vars.find(v => v.id === 'x');
  assert.equal(pvx.value, 6, '变量数值按 min/max 处理');
  const pvLen = pv.data.measures.find(m => m.id === 'len');
  assert.ok(Math.abs(pvLen.value - 6) < 1e-9, '量读数应随变量联动重算');
  assert.ok(!('step' in pv.data), '带步预览不得透出步骤文案');

  // 拒绝：非法字段（非当前步可调变量）、未标记互动的步
  assert.equal((await h.call('POST', `/api/me/lessons/item/${id}/preview`,
    { body: { partKey: 'pi', step: 2, changes: { bad: 1 } } })).status, 404);
  assert.equal((await h.call('POST', `/api/me/lessons/item/${id}/preview`,
    { body: { partKey: 'pi', step: 2, changes: { k: 1 } } })).status, 404);
  assert.equal((await h.call('POST', `/api/me/lessons/item/${id}/preview`,
    { body: { partKey: 'pi', step: 0, changes: {} } })).status, 404);

  // 无分数与进度副作用：revision、作答与求助记录不变
  const before = await h.call('GET', `/api/me/lessons/item/${id}`);
  await h.call('POST', `/api/me/lessons/item/${id}/preview`,
    { body: { partKey: 'pi', step: 2, changes: { x: 4 } } });
  const after = await h.call('GET', `/api/me/lessons/item/${id}`);
  assert.equal(after.data.revision, before.data.revision, '带步预览不得推进 revision');
  assert.deepEqual(after.data.state.pi, before.data.state.pi, '带步预览不得改作答与求助记录');

  // 普通件：无 interactive 标记的步不公开读数；作图件旧第0步预览行为保持
  await h.call('POST', `/api/me/lessons/item/syn-ls-multi/help`, { body: { partKey: 'pa', mode: 'all' } });
  // 选无 bind 的首步验证：现有合成件的次步 bind 为字符串字面量，frame 在基线即不可渲染（与本次改动无关）
  const plainFrame = await h.call('GET', `/api/me/lessons/item/syn-ls-multi/frame?part=pa&step=0`);
  assert.equal(plainFrame.status, 200);
  assert.equal(plainFrame.data.interactive, undefined, '未标记步不得公开互动读数');
  const drawPv = await h.call('POST', `/api/me/lessons/item/syn-ls-draw/preview`,
    { body: { partKey: (await h.call('GET', `/api/me/lessons/item/syn-ls-draw`)).data.parts[0].id, changes: {} } });
  assert.equal(drawPv.status, 200);
  assert.equal(drawPv.data.hasBoard, true, '作图件旧第0步预览行为保持');
});

test('带步预览按 min/max/step 网格归整：浮点步长、非零 min、数图读数同源且无进度副作用', async () => {
  const h = harness({ catalog: { papers: { math: [{ year: 2025, slots: [{ number: 9 }] }] }, knowledge: {}, summaries: [] } });
  const id = 'syn-ls-interactive';
  const helped = await h.call('POST', `/api/me/lessons/item/${id}/help`, { body: { partKey: 'pi', mode: 'all' } });
  assert.equal(helped.data.state.pi.unlockedSteps, 3);

  // 浮点步长（step 0.3，非零 min 0.5）：2.2 落在网格 0.5 + 6×0.3
  const pv = await h.call('POST', `/api/me/lessons/item/${id}/preview`, { body: { partKey: 'pi', step: 2, changes: { t: 2.2 } } });
  assert.equal(pv.status, 200);
  const t = pv.data.vars.find(v => v.id === 't');
  assert.equal(t.value, 2.3, '浮点步长按网格归整');
  assert.equal(pv.data.measures.find(m => m.id === 'tval').value, 2.3, '读数与变量取同一归整值');
  assert.ok(pv.data.nodes.length > 0, '节点来自同一归整 frame');

  const pvLow = await h.call('POST', `/api/me/lessons/item/${id}/preview`, { body: { partKey: 'pi', step: 2, changes: { t: 0.6 } } });
  assert.equal(pvLow.data.vars.find(v => v.id === 't').value, 0.5, '不足一格向下落回 0.5');
  const pvClamp = await h.call('POST', `/api/me/lessons/item/${id}/preview`, { body: { partKey: 'pi', step: 2, changes: { t: 9.9 } } });
  assert.equal(pvClamp.data.vars.find(v => v.id === 't').value, 2.3, '上限不在网格时取最后一档');
  assert.equal(pvClamp.data.measures.find(m => m.id === 'tval').value, 2.3);
  assert.deepEqual(pvClamp.data.nodes, pv.data.nodes);
  const initial = await h.call('GET', `/api/me/lessons/item/${id}/frame?part=pi&step=2`);
  assert.equal(initial.data.interactive.vars.find(v => v.id === 't').value, 1.1);
  assert.equal(initial.data.interactive.measures.find(m => m.id === 'tval').value, 1.1);
  const reset = await h.call('POST', `/api/me/lessons/item/${id}/preview`, { body: { partKey: 'pi', step: 2, changes: { x: 2 } } });
  assert.equal(reset.data.vars.find(v => v.id === 't').value, 1.1);
  assert.deepEqual(reset.data.nodes, initial.data.nodes);
  assert.notDeepEqual(reset.data.nodes, pv.data.nodes);
  const pvFloor = await h.call('POST', `/api/me/lessons/item/${id}/preview`, { body: { partKey: 'pi', step: 2, changes: { t: 0.1 } } });
  assert.equal(pvFloor.data.vars.find(v => v.id === 't').value, 0.5, '归整后仍按 min 截断');

  // 整数步长 + 非零 min：x=4.4 落在 1+3×1；图上线段长与读数同取归整后的 4
  const pvBoth = await h.call('POST', `/api/me/lessons/item/${id}/preview`,
    { body: { partKey: 'pi', step: 2, changes: { x: 4.4, t: 2.2 } } });
  assert.equal(pvBoth.data.vars.find(v => v.id === 'x').value, 4);
  assert.equal(pvBoth.data.vars.find(v => v.id === 't').value, 2.3);
  assert.equal(pvBoth.data.measures.find(m => m.id === 'len').value, 4, '量读数取同一归整 x');

  // 无进度副作用
  const before = await h.call('GET', `/api/me/lessons/item/${id}`);
  await h.call('POST', `/api/me/lessons/item/${id}/preview`, { body: { partKey: 'pi', step: 2, changes: { x: 4.4, t: 2.2 } } });
  const after = await h.call('GET', `/api/me/lessons/item/${id}`);
  assert.equal(after.data.revision, before.data.revision);
  assert.deepEqual(after.data.state.pi, before.data.state.pi);
});

test('只有明确求函数的单变量分问可省略左端，其他分问不继承题干的函数要求', async () => {
  const h = harness();
  const submit = (partKey, given) => h.call('POST', '/api/me/lessons/item/syn-ls-algebra/submit', { body: { partKey, given } });
  assert.equal((await submit('alg0', 'x²+7')).data.state.alg0.lastResult, 'ok');
  assert.equal((await submit('alg0', 'y=x²+7')).data.state.alg0.attempts, 1);
  assert.equal((await submit('alg1', 'y＝x²+7')).data.state.alg1.lastResult, 'ok');
  assert.equal((await submit('alg1', 'y=x²+8')).data.state.alg1.lastResult, 'wrong');
  assert.equal((await submit('alg1', 'y＝x²=7')).data.state.alg1.attempts, 2);
});

test('明确求一次、二次函数一般式的表达式时允许函数左端，其他问法仍拒绝', () => {
  const id = 'syn-ls-general-form';
  const quadratic = '3*x^2+7*x-11';
  const linear = '8*x-13';
  const cases = [
    ['利用这些条件求二次函数 $y=3x^2+dx+e$ 的表达式。', quadratic, 'ok'],
    ['根据图像写出一次函数 $y = kx + b$ 的解析式。', linear, 'ok'],
    ['求二次函数 y=ax^{2}-bx+c 的关系式。', quadratic, 'ok'],
    ['求一次函数 $y=kx+b$ 的系数。', linear, 'unreadable'],
    ['求一次函数 $y=kx+b$ 的函数值。', linear, 'unreadable'],
    ['求一次函数 $y=kx+b$ 的表达式中的常数项。', linear, 'unreadable'],
    ['化简二次函数 $y=ax^2+bx+c$ 的表达式。', quadratic, 'unreadable'],
    ['求一次函数 $z=kx+b$ 的表达式。', linear, 'unreadable'],
    ['求一次函数 $y=kt+b$ 的表达式。', linear, 'unreadable'],
    ['求一次函数 $y=kx+mt+b$ 的表达式。', linear, 'unreadable'],
    ['求一次函数 $y=kx=b$ 的表达式。', linear, 'unreadable'],
    ['求一次函数 $y=kx+b 的表达式。', linear, 'unreadable'],
    ['求一次函数 $y=ax^2+bx+c$ 的表达式。', linear, 'unreadable'],
    ['求二次函数 $y=a(x-b)^2+c$ 的表达式。', quadratic, 'unreadable'],
    ['求一次函数 $y=kx+b$ 的表达式。', linear, 'unreadable', ['x', 't']],
  ];
  const raw = JSON.stringify({
    v: 2, id, subject: 'math', title: '合成函数分问', source: { exam: '2025 合成中考 第 15 题' },
    stem: { text: '按各问要求填写。' },
    parts: cases.map(([ask, expr, , vars], i) => ({
      id: 'q' + i, label: '分问' + i, ask,
      model: { answer: { kind: 'symbolic', var: 'x', vars, expr, input: {} }, steps: [{ id: 's' + i, say: '合成讲解' }] },
    })),
  });
  const store = createStagedLessonStore({
    schema: LESSON_STAGE_SCHEMA, entries: [{ id, raw, sha256: sha256(raw), slot: null }], assets: {},
  });
  cases.forEach(([ask, expr, expected], i) => {
    assert.equal(store.grade(id, 'q' + i, 'y=' + expr).result, expected, ask);
  });
  assert.equal(store.grade(id, 'q0', 'y＝3x²+7x-11').result, 'ok');
  assert.equal(store.grade(id, 'q0', 'y=3x²+7x-10').result, 'wrong');
  for (const given of ['z=' + quadratic, 'y=y=' + quadratic, 'y＝' + quadratic + '=0']) {
    assert.equal(store.grade(id, 'q0', given).result, 'unreadable', given);
  }
});

test('普通文本框课堂写法保守归一：√正整数与上标平方可判，y= 前缀仅限明确求函数，歧义形式仍拒绝', async () => {
  const h = harness();
  const valueId = 'syn-ls-plain-value', symId = 'syn-ls-plain-symbolic', twoVarId = 'syn-ls-plain-two-var';

  // value 件（答案 3√2）：等价正例可判
  const ok1 = await h.call('POST', `/api/me/lessons/item/${valueId}/submit`, { body: { partKey: 'p1', given: '3√2' } });
  assert.equal(ok1.data.state.p1.lastResult, 'ok', '3√2 应判对');
  const ok2 = await h.call('POST', `/api/me/lessons/item/${valueId}/submit`, { body: { partKey: 'p1', given: '3*sqrt(2)' } });
  assert.equal(ok2.data.state.p1.lastResult, 'ok', '既有合法写法不受影响');
  // 错值照常记答错
  const wrong = await h.call('POST', `/api/me/lessons/item/${valueId}/submit`, { body: { partKey: 'p1', given: '√2' } });
  assert.equal(wrong.data.state.p1.lastResult, 'wrong');
  // 歧义形式保持 unreadable，不计入作答（lastResult 停留在上次有效作答）
  for (const bad of ['√2.25', '√2x', '√02', '√2 .25', '√2．25', '√2²', '√2 3', 'y=3√2',
    '3.√2', '3．√2', '√2.', '√2^3', '√2**3']) {
    const r = await h.call('POST', `/api/me/lessons/item/${valueId}/submit`, { body: { partKey: 'p1', given: bad } });
    assert.equal(r.data.state.p1.attempts, 3, bad + ' 应保持拒绝且不记学档');
    assert.equal(r.data.state.p1.lastResult, 'wrong', 'unreadable 不覆盖上次有效结果');
  }

  // symbolic 件（答案 x²+3x−4）：正例覆盖上标平方与 y= 前缀
  const sOk1 = await h.call('POST', `/api/me/lessons/item/${symId}/submit`, { body: { partKey: 'p1', given: 'x²+3x-4' } });
  assert.equal(sOk1.data.state.p1.lastResult, 'ok', 'x²+3x-4 应判对');
  const sOk2 = await h.call('POST', `/api/me/lessons/item/${symId}/submit`, { body: { partKey: 'p1', given: 'y=x²+3x-4' } });
  assert.equal(sOk2.data.state.p1.lastResult, 'ok', 'y= 前缀仅对单变量 symbolic 允许');
  const sOk3 = await h.call('POST', `/api/me/lessons/item/${symId}/submit`, { body: { partKey: 'p1', given: '(x+3/2)²-25/4' } });
  assert.equal(sOk3.data.state.p1.lastResult, 'ok', '括号底的上标平方应判对');
  const sOk4 = await h.call('POST', `/api/me/lessons/item/${symId}/submit`, { body: { partKey: 'p1', given: 'x^2+3x-4' } });
  assert.equal(sOk4.data.state.p1.lastResult, 'ok', '既有合法写法不受影响');
  // 拒绝保持：未知左端、多等号、复合幂、多变量式、大小写
  for (const bad of ['z=x²+3x-4', 'y=x²+3x=4', 'x²³', 'x²3', 'x^2²', 'Y=x²+3x-4',
    'x²²', 'x^12²', 'x^ 2²', 'x^(2)²', 'x²^3', 'x² 3', '√2 x', '√2·5']) {
    const r = await h.call('POST', `/api/me/lessons/item/${symId}/submit`, { body: { partKey: 'p1', given: bad } });
    assert.equal(r.data.state.p1.attempts, 4, bad + ' 应保持拒绝且不记学档');
  }
  assert.equal((await h.call('GET', `/api/me/lessons/item/${symId}`)).data.state.p1.attempts, 4, '仅四次有效作答入档');

  // 双变量 symbolic：y= 前缀不得拆（多变量不误收），普通等价式照判
  const tvOk = await h.call('POST', `/api/me/lessons/item/${twoVarId}/submit`, { body: { partKey: 'p1', given: 'x^2 - x*y' } });
  assert.equal(tvOk.data.state.p1.lastResult, 'ok');
  const tvY = await h.call('POST', `/api/me/lessons/item/${twoVarId}/submit`, { body: { partKey: 'p1', given: 'y=x^2' } });
  assert.equal(tvY.data.state.p1.attempts, 1, '多变量单元不拆 y= 前缀，不记学档');
  const tvSq = await h.call('POST', `/api/me/lessons/item/${twoVarId}/submit`, { body: { partKey: 'p1', given: 'x²-x*y' } });
  assert.equal(tvSq.data.state.p1.lastResult, 'ok', '上标平方归一对双变量式同样可用');

  // 非目标范围保持：choice 判分与学档原始 given 不变
  const choice = await h.call('POST', `/api/me/lessons/item/syn-ls-multi/submit`, { body: { partKey: 'pa', given: 'B' } });
  assert.equal(choice.data.state.pa.lastResult, 'ok');
  assert.equal(choice.data.state.pa.lastGiven, 'B', '学档存原始 given');
});

test('私有 literalReading 只比对十进制数字，非法写法不计次，非零小数尾不舍入', () => {
  const id = 'syn-ls-reading';
  const both = { literalReading: true, fullwidthNumber: true };
  const precise = '4.2' + '0'.repeat(15) + '1';
  const specs = [
    ['42', both], ['42', { literalReading: true }], ['0', both],
    ['42', { literalReading: 'true' }], ['42', {}], ['6*7', both], ['-42', both], ['004.200', both],
    ['42e0', both], [precise, both],
  ];
  const raw = JSON.stringify({
    v: 2, id, subject: 'phys', title: '合成读数', source: { exam: '2025 合成中考 第 16 题' },
    stem: { text: '按要求填写。' }, shared: {},
    parts: specs.map(([expr, flags], i) => ({
      id: 'q' + i, label: '分问' + i, ask: '读数',
      model: { answer: { kind: 'value', expr, input: { kind: 'number', ...flags } },
        steps: [{ id: 's' + i, say: '合成讲解' }] },
    })),
  });
  const lessons = createStagedLessonStore({
    schema: LESSON_STAGE_SCHEMA, entries: [{ id, raw, sha256: sha256(raw), slot: null }], assets: {},
  });
  const store = new Map(), start = () => createLessonRuntime({ lessons, store }), rt = start();
  const submit = given => rt.submit(userA, id, { partKey: 'q0', given }).view.state.q0;
  const grade = (i, given) => lessons.grade(id, 'q' + i, given).result;
  const initial = rt.viewFor(userA, id).state.q0;
  assert.deepEqual(rt.viewFor(userA, id).parts.slice(0, 5).map(p => p.literalReading),
    [true, true, true, undefined, undefined]);
  for (const given of ['４ ２', '42\\mathrm{kg}', '4\t2', '4\n2', '42℃', '42 kg', '四十二',
    '6*7', '42/1', '(42)', '42e0', '42.', '.42', '+42', '-42', '42..0', '42。0', '4,2']) {
    assert.equal(grade(0, given), 'unreadable', given);
    assert.deepEqual(submit(given), initial);
  }
  for (const given of ['42.000000000000001', '４２．００１', '41.9999999999999999', '43', '42.' + '0'.repeat(1020) + '1']) {
    assert.equal(submit(given).lastResult, 'wrong', given);
  }
  for (const given of ['042', '42.000', '　０４２．０００ ', '4２.００', '42.' + '0'.repeat(1021)]) {
    assert.equal(submit(given).lastResult, 'ok', given);
    assert.equal(start().viewFor(userA, id).state.q0.lastGiven, given);
  }
  const saved = rt.viewFor(userA, id).state.q0;
  assert.deepEqual(submit('4 2'), saved);
  assert.equal(saved.attempts, 10);
  assert.equal(grade(1, '４２'), 'unreadable');
  assert.equal(grade(1, '42．0'), 'unreadable');
  assert.equal(grade(1, '0042.00'), 'ok');
  assert.equal(grade(2, '００．００'), 'ok');
  assert.equal(grade(2, '0.000000000001'), 'wrong');
  for (const i of [3, 4]) assert.equal(grade(i, '6*7'), 'ok');
  for (const i of [5, 6, 8]) assert.equal(grade(i, '42'), 'unreadable');
  assert.equal(grade(7, '０４．２０'), 'ok');
  assert.equal(grade(7, precise), 'wrong');
  assert.equal(grade(9, '4.2'), 'wrong');
  assert.equal(grade(9, precise + '0'), 'ok');
});

test('私有科学记数法仅在显式标记时启用，HTTP 判分保留原文且学档按用户隔离', async () => {
  const id = 'syn-ls-sci';
  const specs = [
    { expr: '5600', input: { kind: 'number', scientificNotation: true } },
    { expr: '5600', input: { kind: 'number' } },
    { expr: 'mass', input: { kind: 'number', scientificNotation: true } },
    { expr: '5.6', input: { kind: 'number', scientificNotation: true } },
  ];
  const raw = JSON.stringify({
    v: 2, id, subject: 'phys', title: '合成科学记数法', source: { exam: '2025 合成中考 第 16 题' },
    shared: { defs: [{ id: 'mass', expr: '56*100' }] },
    stem: { text: '用科学记数法填写。' },
    parts: specs.map((s, i) => ({
      id: 'q' + i, label: '分问' + i, ask: '换算填写',
      model: { answer: { kind: 'value', expr: s.expr, input: s.input },
        steps: [{ id: 's' + i, say: '合成讲解' }] },
    })),
  });
  const lessons = createStagedLessonStore({
    schema: LESSON_STAGE_SCHEMA, entries: [{ id, raw, sha256: sha256(raw), slot: null }], assets: {},
  });
  const h = harness({ stage: lessons });
  const path = `/api/me/lessons/item/${id}`;
  const submit = (given, part = 'q0', user = userA) =>
    h.call('POST', path + '/submit', { body: { partKey: part, given }, user });

  // 视图：仅显式标记公开单布尔，目标值与判分配置不泄漏。
  const view = (await h.call('GET', path)).data;
  assert.deepEqual(view.parts.map(p => p.scientificNotation), [true, undefined, true, true]);
  assert.ok(!JSON.stringify(view).includes('5600'), '目标值不得下发');

  // 规范形判对且保留提交原文（含首尾空白）。
  const given = ' 5.6 × 10 ^ 3 ';
  const ok1 = await submit(given);
  assert.equal(ok1.data.state.q0.lastResult, 'ok');
  assert.equal(ok1.data.state.q0.lastGiven, given);
  assert.equal(ok1.data.state.q0.history.at(-1).given, given);
  assert.equal(ok1.data.state.q0.history.at(-1).result, 'ok');

  // 识别不判的原数/未规范系数/错值计次可订正；无法识别不计次。
  assert.equal((await submit('5600')).data.state.q0.lastResult, 'wrong');
  assert.equal((await submit('56*10^2')).data.state.q0.attempts, 3);
  assert.equal((await submit('5.6*10^4')).data.state.q0.attempts, 4);
  for (const bad of ['4 2', '5.6*10^3kg', '6*7']) {
    const r = await submit(bad);
    assert.equal(r.data.state.q0.attempts, 4, bad + ' 不计次');
    assert.equal(r.data.notice, '作答格式未能识别，请检查写法后再提交');
  }
  const corrected = await submit('05.60*10^3');
  assert.equal(corrected.data.state.q0.lastResult, 'ok');
  assert.equal(corrected.data.state.q0.attempts, 5);

  // 普通模式保持原样；模型变量目标可判；非正整数目标不判。
  assert.equal((await submit('5.6*10^3', 'q1')).data.state.q1.lastResult, 'ok');
  assert.equal((await submit('5600', 'q1')).data.state.q1.lastResult, 'ok');
  assert.equal((await submit('5.6*10^3', 'q2')).data.state.q2.lastResult, 'ok');
  assert.equal((await submit('5600', 'q2')).data.state.q2.lastResult, 'wrong');
  const blocked = await submit('5.6*10^0', 'q3');
  assert.equal(blocked.data.state.q3.attempts, 0);
  assert.equal(blocked.data.notice, '作答格式未能识别，请检查写法后再提交');

  // 学档按用户隔离：他用户无作答记录。
  const other = (await h.call('GET', path, { user: userB })).data;
  assert.equal(other.state.q0.attempts, 0);
  assert.equal(other.state.q0.lastGiven, null);
});

test('私有 value 仅显式 fullwidthNumber 归一全角数字和小数点，保留提交原文', () => {
  const id = 'syn-ls-fullwidth';
  const raw = JSON.stringify({
    v: 2, id, subject: 'math', title: '合成数值', source: { exam: '2025 合成中考 第 16 题' },
    stem: { text: '按各问要求填写。' }, shared: {},
    parts: [true, false, undefined, 'true', 1].map((fullwidthNumber, i) => ({
      id: 'q' + i, label: '分问' + i, ask: '求值',
      model: { answer: { kind: 'value', expr: '42', input: { kind: 'number', tol: 0, fullwidthNumber } },
        steps: [{ id: 's' + i, say: '合成讲解' }] },
    })),
  });
  const lessons = createStagedLessonStore({
    schema: LESSON_STAGE_SCHEMA, entries: [{ id, raw, sha256: sha256(raw), slot: null }], assets: {},
  });
  const store = new Map(), start = () => createLessonRuntime({ lessons, store });
  const rt = start();
  for (const given of ['４２', '042', '42.000', '０４２．０００', '4２．00', '４２.０']) {
    const state = rt.submit(userA, id, { partKey: 'q0', given }).view.state.q0;
    assert.equal(state.lastResult, 'ok', given);
    assert.equal(start().viewFor(userA, id).state.q0.lastGiven, given);
  }
  for (const given of ['４２．０００１', '４１', '４３']) assert.equal(lessons.grade(id, 'q0', given).result, 'wrong');
  for (const given of ['４２℃', '４２kg', '４１＋１', '４２。０']) assert.equal(lessons.grade(id, 'q0', given).result, 'unreadable');
  for (const key of ['q1', 'q2', 'q3', 'q4']) {
    assert.equal(lessons.grade(id, key, '４２').result, 'unreadable');
    assert.equal(lessons.grade(id, key, '42').result, 'ok');
  }
});

test('精确圆周率 HTTP 求助后订正保留原文并隔离学档', async () => {
  const id = 'syn-ls-pi';
  const raw = JSON.stringify({
    v: 2, id, subject: 'math', title: '合成圆周率', source: { exam: '2025 合成中考 第 16 题' },
    stem: { text: '求精确值。' },
    model: {
      answer: { kind: 'value', expr: 'pi/7', text: '合成答案', input: { exact: true, noDecimalLiterals: true } },
      steps: [{ id: 's1', say: '先约分' }, { id: 's2', say: '再核对' }],
    },
  });
  const stage = createStagedLessonStore({
    schema: LESSON_STAGE_SCHEMA, entries: [{ id, raw, sha256: sha256(raw), slot: null }], assets: {},
  });
  const h = harness({ stage });
  const path = '/api/me/lessons/item/' + id;
  const submit = async (given, user = userA) =>
    (await h.call('POST', path + '/submit', { user, body: { partKey: 'p1', given } })).data;
  const hidden = view => assert.doesNotMatch(JSON.stringify(view), /pi\/7|合成答案|noDecimalLiterals|"exact"/);
  hidden((await h.call('GET', path)).data);
  assert.equal((await submit('pi*pi/(7*pi)')).state.p1.attempts, 0);
  const wrong = await submit(String(Math.PI / 7));
  hidden(wrong);
  assert.equal(wrong.state.p1.lastResult, 'wrong');
  for (const raw of [
    'pi/7\\mathrm {+1}', 'pi\\text{0}/7', 'pi/7\\te\\rightxt{x}',
    'pi/7*0^0', 'pi/7*(sqrt(8)-2*sqrt(2))^(1/3-2/6)',
    '2*0^0', 'pi/7*1.0*0^0', '2.00*((pi-pi)^(-0))', '2+abs((0.5-1/2)^0)',
    '+'.repeat(65) + '2+0^0', '0^0+' + '+'.repeat(65) + '2', '+'.repeat(65) + '2+1^0',
    '√1+'.repeat(128) + '0^0', '√1+'.repeat(127) + '1234567^0',
  ]) {
    const rejected = await submit(raw);
    hidden(rejected);
    assert.equal(rejected.notice, '作答格式未能识别，请检查写法后再提交');
    assert.deepEqual(rejected.state.p1, wrong.state.p1);
  }
  const help = await h.call('POST', path + '/help', { body: { partKey: 'p1', mode: 'step' } });
  hidden(help.data);
  assert.equal(help.data.parts[0].steps.length, 1);
  const given = ' 2 × pi / 14 ';
  const corrected = (await submit(given)).state.p1;
  assert.equal(corrected.lastResult, 'ok');
  assert.equal(corrected.attempts, 2);
  assert.equal(corrected.helped, true);
  assert.equal(corrected.independentOk, false);
  assert.equal((await h.call('GET', path)).data.state.p1.lastGiven, given);
  const other = (await submit('pi/7', userB)).state.p1;
  assert.equal(other.attempts, 1);
  assert.equal(other.independentOk, true);
});

test('私有 exactRational HTTP 判分：舍入尾数判错可订正，不可读不计次，求助与进度隔离且判据不下发', async () => {
  const id = 'syn-ls-rational';
  const raw = JSON.stringify({
    v: 2, id, subject: 'math', title: '合成有理数', source: { exam: '2025 合成中考 第 16 题' },
    stem: { text: '用精确值作答。' }, shared: {},
    parts: [
      { id: 'q0', label: '分问0', ask: '用精确值作答', model: { answer: { kind: 'value', expr: '7/8',
        input: { kind: 'expr', placeholder: '填写精确值', exactRational: true } },
        steps: [{ id: 's0', say: '合成讲解' }] } },
      { id: 'q1', label: '分问1', ask: '普通填写', model: { answer: { kind: 'value', expr: '7/8',
        input: { kind: 'expr', placeholder: '填写数值', tol: 0 } },
        steps: [{ id: 's1', say: '合成讲解' }] } },
      { id: 'q2', label: '分问2', ask: '求助后订正', model: { answer: { kind: 'value', expr: '7/8',
        input: { kind: 'expr', placeholder: '填写精确值', exactRational: true } },
        steps: [{ id: 's2', say: '合成讲解' }] } },
    ],
  });
  const lessons = createStagedLessonStore({
    schema: LESSON_STAGE_SCHEMA, entries: [{ id, raw, sha256: sha256(raw), slot: null }], assets: {},
  });
  const h = harness({ stage: lessons });
  const path = '/api/me/lessons/item/' + id;
  const submit = (given, part = 'q0', user = userA) =>
    h.call('POST', path + '/submit', { body: { partKey: part, given }, user });

  // 视图不下发判据与目标值。
  const view = (await h.call('GET', path)).data;
  assert.ok(!JSON.stringify(view).includes('exactRational'), '判据不下发');
  assert.ok(!JSON.stringify(view).includes('7/8'), '目标值不下发');

  // 等值写法判对且保留提交原文。
  const given = ' (7/8)*3/3 ';
  const ok1 = await submit(given);
  assert.equal(ok1.data.state.q0.lastResult, 'ok');
  assert.equal(ok1.data.state.q0.lastGiven, given);

  // 被浮点舍掉的尾数判错可订正；不可读不计次。
  assert.equal((await submit('0.875000000000000000000001')).data.state.q0.lastResult, 'wrong');
  assert.equal((await submit('(7/8)+1/10000000000000000000')).data.state.q0.attempts, 3);
  for (const bad of ['4/0', '(7/8)\\mathrm{+1}', '(7/8)*0^0']) {
    const r = await submit(bad);
    assert.equal(r.data.state.q0.attempts, 3, bad + ' 不计次');
    assert.equal(r.data.notice, '作答格式未能识别，请检查写法后再提交');
  }
  // 求助后订正（q2 首答即错）：进度带 helped，订正不再算独立答对；他人作答独立。
  assert.equal((await submit('0.876', 'q2')).data.state.q2.lastResult, 'wrong');
  const help = await h.call('POST', path + '/help', { body: { partKey: 'q2', mode: 'step' } });
  assert.equal(help.data.state.q2.helped, true);
  const corrected = (await submit('0.875+0.2-0.1-0.1', 'q2')).data.state.q2;
  assert.equal(corrected.lastResult, 'ok');
  assert.equal(corrected.attempts, 2);
  assert.equal(corrected.helped, true);
  assert.equal(corrected.independentOk, false);
  const other = (await submit('7/8', 'q2', userB)).data.state.q2;
  assert.equal(other.attempts, 1);
  assert.equal(other.independentOk, true);
  // q0 独立答对后求助标记不追溯：首答已算独立。
  assert.equal((await h.call('GET', path)).data.state.q0.independentOk, true);

  // 普通分问保持浮点容差判分，不受新判据影响。
  assert.equal((await submit('0.875000000000000000000001', 'q1')).data.state.q1.lastResult, 'ok');
});

test('私有 exactRational HTTP 七类入口判对，数字内空白不计次，超界目标装载拒绝', async () => {
  const id = 'syn-ls-rational-forms';
  const raw = JSON.stringify({
    v: 2, id, subject: 'math', title: '合成有理数入口', source: { exam: '2025 合成中考 第 16 题' },
    stem: { text: '用精确值作答。' }, shared: {},
    parts: [
      { id: 'q0', label: '分问0', ask: '用精确值作答', model: { answer: { kind: 'value', expr: '1/2',
        input: { kind: 'expr', placeholder: '填写精确值', exactRational: true } },
        steps: [{ id: 's0', say: '合成讲解' }] } },
      { id: 'q1', label: '分问1', ask: '普通填写', model: { answer: { kind: 'value', expr: '1/2',
        input: { kind: 'expr', placeholder: '填写数值', tol: 0 } },
        steps: [{ id: 's1', say: '合成讲解' }] } },
    ],
  });
  const lessons = createStagedLessonStore({
    schema: LESSON_STAGE_SCHEMA, entries: [{ id, raw, sha256: sha256(raw), slot: null }], assets: {},
  });
  const h = harness({ stage: lessons });
  const path = '/api/me/lessons/item/' + id;
  const submit = (given, part = 'q0') =>
    h.call('POST', path + '/submit', { body: { partKey: part, given }, user: userA });

  for (const given of ['1÷2', '0.25×2', '0.25·2', '\\frac{1}{2}', '(1/4)2', '2(1/4)', '\\left(1/2\\right)']) {
    assert.equal((await submit(given)).data.state.q0.lastResult, 'ok', given);
  }
  assert.equal((await submit('1/2')).data.state.q0.attempts, 8);
  for (const bad of ['1 2/24', '0. 5', '1/2\\text{+1}']) {
    const r = await submit(bad);
    assert.equal(r.data.state.q0.attempts, 8, bad + ' 不计次');
    assert.equal(r.data.notice, '作答格式未能识别，请检查写法后再提交');
  }
  assert.equal((await submit('1 2/24', 'q1')).data.state.q1.lastResult, 'ok', '普通题不受新模式约束');

  // 超界目标：装载与质检一致按字段拒绝。
  const bound = JSON.stringify({
    v: 2, id: 'syn-ls-rational-bound', subject: 'math', title: '合成超界有理数',
    source: { exam: '2025 合成中考 第 16 题' },
    stem: { text: '用精确值作答。' },
    model: { answer: { kind: 'value', expr: '1/' + '9'.repeat(617),
      input: { kind: 'expr', placeholder: '填写精确值', exactRational: true } },
      steps: [{ id: 's', say: '合成讲解' }] },
  });
  let err;
  try {
    createStagedLessonStore({
      schema: LESSON_STAGE_SCHEMA,
      entries: [{ id: 'syn-ls-rational-bound', raw: bound, sha256: sha256(bound), slot: null }], assets: {},
    });
  } catch (e) { err = e; }
  assert.ok(err instanceof LessonImportError, '超界目标必须拒绝');
  assert.equal(err.code, 'E_RATIONAL_TARGET');
});

test('私有 exactRational HTTP 定界符成对才判对，单向命令不可读不计次，普通题不受影响', async () => {
  const id = 'syn-ls-rational-delimit';
  const raw = JSON.stringify({
    v: 2, id, subject: 'math', title: '合成有理数定界', source: { exam: '2025 合成中考 第 16 题' },
    stem: { text: '用精确值作答。' }, shared: {},
    parts: [
      { id: 'q0', label: '分问0', ask: '用精确值作答', model: { answer: { kind: 'value', expr: '1/2',
        input: { kind: 'expr', placeholder: '填写精确值', exactRational: true } },
        steps: [{ id: 's0', say: '合成讲解' }] } },
      { id: 'q1', label: '分问1', ask: '普通填写', model: { answer: { kind: 'value', expr: '1/2',
        input: { kind: 'expr', placeholder: '填写数值', tol: 0 } },
        steps: [{ id: 's1', say: '合成讲解' }] } },
    ],
  });
  const lessons = createStagedLessonStore({
    schema: LESSON_STAGE_SCHEMA, entries: [{ id, raw, sha256: sha256(raw), slot: null }], assets: {},
  });
  const h = harness({ stage: lessons });
  const path = '/api/me/lessons/item/' + id;
  const submit = (given, part = 'q0') =>
    h.call('POST', path + '/submit', { body: { partKey: part, given }, user: userA });

  for (const given of ['\\left(1/2\\right)', '\\left(1\\right)÷\\left(2\\right)',
    '\\left(\\frac{1}{2}\\right)', '\\left(\\left(1/2\\right)\\right)']) {
    assert.equal((await submit(given)).data.state.q0.lastResult, 'ok', given);
  }
  for (const bad of ['1\\left2/24', '0.\\right5', '0\\left.5', '1/2\\right']) {
    const r = await submit(bad);
    assert.equal(r.data.state.q0.attempts, 4, bad + ' 不计次');
    assert.equal(r.data.notice, '作答格式未能识别，请检查写法后再提交');
  }
  const corrected = (await submit('\\left(1/4\\right)2')).data.state.q0;
  assert.equal(corrected.lastResult, 'ok');
  assert.equal(corrected.attempts, 5);
  // 普通分问保持共享入口原行为。
  assert.equal((await submit('1\\left2/24', 'q1')).data.state.q1.lastResult, 'ok');
});

test('双开精确值 HTTP 定界符成对才判对，单向命令不计次，单开与普通不受影响', async () => {
  const id = 'syn-ls-strict-delimit';
  const raw = JSON.stringify({
    v: 2, id, subject: 'math', title: '合成双开定界', source: { exam: '2025 合成中考 第 16 题' },
    stem: { text: '用精确值作答。' }, shared: {},
    parts: [
      { id: 'q0', label: '分问0', ask: '用精确值作答', model: { answer: { kind: 'value', expr: '1/2',
        input: { kind: 'expr', exact: true, noDecimalLiterals: true } },
        steps: [{ id: 's0', say: '合成讲解' }] } },
      { id: 'q1', label: '分问1', ask: '仅单开精确', model: { answer: { kind: 'value', expr: '1/2',
        input: { kind: 'expr', exact: true } },
        steps: [{ id: 's1', say: '合成讲解' }] } },
      { id: 'q2', label: '分问2', ask: '普通填写', model: { answer: { kind: 'value', expr: '1/2',
        input: { kind: 'expr', tol: 0 } },
        steps: [{ id: 's2', say: '合成讲解' }] } },
    ],
  });
  const lessons = createStagedLessonStore({
    schema: LESSON_STAGE_SCHEMA, entries: [{ id, raw, sha256: sha256(raw), slot: null }], assets: {},
  });
  const h = harness({ stage: lessons });
  const path = '/api/me/lessons/item/' + id;
  const submit = (given, part = 'q0') =>
    h.call('POST', path + '/submit', { body: { partKey: part, given }, user: userA });

  for (const given of ['\\left(1/2\\right)', '\\left(\\left(1/2\\right)\\right)',
    '\\left(1+2\\right)÷6']) {
    assert.equal((await submit(given)).data.state.q0.lastResult, 'ok', given);
  }
  for (const bad of ['1\\left2/24', '0.\\right5', '\\left(1/2\\right]', '\\left\\left(1/2\\right)']) {
    const r = await submit(bad);
    assert.equal(r.data.state.q0.attempts, 3, bad + ' 不计次');
    assert.equal(r.data.notice, '作答格式未能识别，请检查写法后再提交');
  }
  assert.equal((await submit('\\left((1/4)2\\right)')).data.state.q0.lastResult, 'ok');
  assert.equal((await submit('1\\left2/24', 'q1')).data.state.q1.lastResult, 'ok', '单开不受新闸影响');
  assert.equal((await submit('0\\left.5', 'q2')).data.state.q2.lastResult, 'ok', '普通不受新闸影响');
});

test('两种严格模式 HTTP 相邻因子括号交叉不可读不计次，普通与单开全判对', async () => {
  const id = 'syn-ls-strict-adjacent';
  const raw = JSON.stringify({
    v: 2, id, subject: 'math', title: '合成相邻因子定界', source: { exam: '2025 合成中考 第 16 题' },
    stem: { text: '用精确值作答。' }, shared: {},
    parts: [
      { id: 'q0', label: '分问0', ask: '用精确值作答', model: { answer: { kind: 'value', expr: '1/2',
        input: { kind: 'expr', exactRational: true } },
        steps: [{ id: 's0', say: '合成讲解' }] } },
      { id: 'q1', label: '分问1', ask: '双开精确', model: { answer: { kind: 'value', expr: '1/2',
        input: { kind: 'expr', exact: true, noDecimalLiterals: true } },
        steps: [{ id: 's1', say: '合成讲解' }] } },
      { id: 'q2', label: '分问2', ask: '仅单开精确', model: { answer: { kind: 'value', expr: '1/2',
        input: { kind: 'expr', exact: true } },
        steps: [{ id: 's2', say: '合成讲解' }] } },
      { id: 'q3', label: '分问3', ask: '普通填写', model: { answer: { kind: 'value', expr: '1/2',
        input: { kind: 'expr', tol: 0 } },
        steps: [{ id: 's3', say: '合成讲解' }] } },
    ],
  });
  const lessons = createStagedLessonStore({
    schema: LESSON_STAGE_SCHEMA, entries: [{ id, raw, sha256: sha256(raw), slot: null }], assets: {},
  });
  const h = harness({ stage: lessons });
  const path = '/api/me/lessons/item/' + id;
  const submit = (given, part = 'q0') =>
    h.call('POST', path + '/submit', { body: { partKey: part, given }, user: userA });

  for (const given of ['\\left(1\\right)*(1/2)', '(1)*\\left(1/2\\right)',
    '\\left(1\\right)·\\left(1/2\\right)', '(\\left(1/2\\right))']) {
    assert.equal((await submit(given)).data.state.q0.lastResult, 'ok', given);
  }
  for (const bad of ['\\left(1)*(1/2\\right)', '(1\\right)*\\left(1/2)',
    '\\left(1/2\\right)*\\left(1', '\\left((1/2\\right))']) {
    const r = await submit(bad);
    assert.equal(r.data.state.q0.attempts, 4, bad + ' 不计次');
    assert.equal(r.data.notice, '作答格式未能识别，请检查写法后再提交');
    assert.equal((await submit(bad, 'q1')).data.state.q1.attempts, 0, bad + ' 双开同样不计次');
  }
  // 单开与普通保持共享入口原行为。
  for (const [part, given] of [['q2', '\\left(1)*(1/2\\right)'], ['q3', '\\left(1)*(1/2\\right)'],
    ['q3', '(1\\right)*\\left(1/2)']]) {
    assert.equal((await submit(given, part)).data.state[part].lastResult, 'ok', part + ' ← ' + given);
  }
});

test('私有数值题仅在 exact 与 noDecimalLiterals 同时开启时限制近似写法', () => {
  const id = 'syn-ls-exact-form';
  const strict = { exact: true, noDecimalLiterals: true };
  const cases = [
    ['sqrt(7)', strict], ['5/7', strict], ['10/7', strict],
    ['1/8', { exact: true }], ['1/8', { noDecimalLiterals: true }], ['5/7', { exact: true }],
    ['5', strict], ['sqrt(7)', { exact: true }], ['1/50', strict], ['0', strict],
    ['ratio', strict], ['sqrt(25/49)', strict], ['sqrt(7)-2', strict],
    ['(sqrt(7)-2)^2', strict], ['1/8', strict], ['-4', strict],
    ['abs(2-sqrt(7))', strict], ['5+sin(0)', strict], ['twice', strict],
    ['area', strict], ['26457513110645907/10^16-sqrt(7)', strict],
  ];
  const raw = JSON.stringify({
    v: 2, id, subject: 'math', title: '合成精确式', source: { exam: '2025 合成中考 第 16 题' },
    shared: {
      defs: [{ id: 'ratio', expr: '(3+2)/7' }, { id: 'twice', expr: '2*ratio' }],
      measures: [{ id: 'area', expr: 'twice*ratio' }],
    },
    stem: { text: '按各问要求填写。' },
    parts: cases.map(([expr, input], i) => ({
      id: 'q' + i, label: '分问' + i, ask: '求值',
      model: { answer: { kind: 'value', expr, input }, steps: [{ id: 's' + i, say: '合成讲解' }] },
    })),
  });
  const store = createStagedLessonStore({
    schema: LESSON_STAGE_SCHEMA, entries: [{ id, raw, sha256: sha256(raw), slot: null }], assets: {},
  });
  const grade = (i, given) => store.grade(id, 'q' + i, given);
  assert.deepEqual([
    grade(0, '26457513110645907/100^8').result,
    grade(12, '6457513110645907/10000000000000000').result,
    grade(0, 'sqrt(7)+100000000-100000000').result,
  ], ['wrong', 'wrong', 'ok']);
  for (const [i, given] of [
    [0, '7/sqrt(7)'], [0, 'sqrt(7/4)*2'], [0, 'sqrt(28)-sqrt(7)'],
    [12, '3/(sqrt(7)+2)'], [12, 'sqrt(63)/3-2'], [12, '(sqrt(28)-4)/2'],
    [13, '11-4*sqrt(7)'], [13, '9*(sqrt(7)+2)^(-2)'],
    [14, '2^-3'], [14, '1/(2^3)'], [15, '-2^2'], [6, 'sqrt(100/4)'],
    [6, '2^2^2-11'], [6, '(sqrt(7)+2)*(sqrt(7)-2)+2'],
  ]) assert.equal(grade(i, given).result, 'ok', given);
  for (const [i, given] of [
    [0, 'sqrt(7)+1/100^8'], [12, '3/(sqrt(7)+2)+1/10^17'],
    [13, '11-4*sqrt(7)+1/10^18'], [6, 'sqrt(25+1/10^16)'],
  ]) assert.equal(grade(i, given).reason, 'approx', given);
  // 共享容差内的相消可以复核，超出共享容差则不得翻案。
  assert.equal(grade(0, 'sqrt(7)+1000000000000-1000000000000').result, 'ok');
  const outside = 'sqrt(7)+100000000000000-100000000000000';
  for (const i of [0, 7]) assert.equal(grade(i, outside).result, 'wrong');
  for (const [i, given] of [
    [0, 'abs(sqrt(7)+100000000-100000000)'], [0, 'abs(-sqrt(7))'],
    [12, 'abs(2-sqrt(7))'], [12, 'abs(sqrt(7)-2)'], [12, 'abs(abs(-2)-sqrt(7))'],
    [12, 'abs(-3/(sqrt(7)+2))'], [9, 'abs(sqrt(7)-sqrt(7))'], [6, 'abs(-5)'],
    [16, 'sqrt(7)-2'], [18, '10/7'], [6, '5*((3/3)^308)^308'],
    [19, '50/49'], [20, 'abs(sqrt(7)-26457513110645907/10^16)'],
    [20, 'abs(26457513110645907/10^16-sqrt(7))'],
  ]) assert.equal(grade(i, given).result, 'ok', given);
  for (const [i, given] of [
    [12, 'abs(6457513110645907/10^16)'], [1, 'abs(7142857142857143/10^16)'],
    [6, 'abs(5+1/10^16)'], [6, 'abs(5.0)'], [18, '14285714285714286/10^16'],
    [20, '0'],
  ]) assert.deepEqual(grade(i, given), { result: 'wrong', reason: 'approx' }, given);
  // 超限、独立根式、未支持的函数或目标不能据浮点巧合记分。
  const mem = new Map();
  const rt = createLessonRuntime({ lessons: store, store: mem });
  for (const [i, given] of [
    [6, '('.repeat(70) + '5' + ')'.repeat(70)], [6, '5*1^99999999'],
    [6, '5+((1001/1000)^308-(1001/1000)^308)'], [6, '5+sin(1/10^16)'],
    [6, '5+sqrt(2)/10^16+sqrt(3)/10^16'], [6, 'abs(5+sin(0))'], [17, '5'],
  ]) {
    const partKey = 'q' + i;
    assert.equal(grade(i, given).result, 'unreadable', given);
    const { view } = rt.submit(userA, id, { partKey, given });
    assert.equal(view.state[partKey].attempts, 0);
    assert.equal(view.state[partKey].independentOk, false);
  }
  assert.equal(mem.size, 0);
  assert.equal(grade(17, '6').result, 'wrong');
  assert.equal(grade(7, '26457513110645907/100^8').result, 'ok');
  for (const [i, value] of [Math.sqrt(7), 5 / 7, 10 / 7].entries()) {
    for (const given of [String(value), '((' + value + '))', value + '+0', value * 10 + '×10^{-1}']) {
      assert.deepEqual(grade(i, given), { result: 'wrong', reason: 'approx' }, given);
    }
    assert.notEqual(grade(i, value.toExponential()).result, 'ok');
  }
  for (const given of ['√7', 'sqrt(28)/2', '7^(1/2)', '\\sqrt{7}']) assert.equal(grade(0, given).result, 'ok');
  assert.equal(grade(0, '(26457513110645907×10^{-16})').reason, 'approx');
  assert.equal(grade(0, 'sqrt(700)*10^(-1)').result, 'ok');
  const scaled = [
    '26457513110645907×(10^{-16})',
    '(((26457513110645907))×(((10)^((-16)))))',
    '((10^(-(16)))×(26457513110645907))',
  ];
  for (const given of scaled) {
    assert.deepEqual(grade(0, given), { result: 'wrong', reason: 'approx' }, given);
    assert.equal(grade(7, given).result, 'ok', given);
  }
  for (const given of ['5×10^(-0)', '50×10^(-1)', '((500)×((10)^(-02)))', '10^(-1)×50']) {
    assert.equal(grade(6, given).result, 'ok', given);
  }
  assert.equal(grade(8, '(5×10)^(-1)').result, 'ok');
  assert.equal(grade(9, '0×10^(-12)').result, 'ok');
  assert.equal(grade(0, '((sqrt(700))×((10)^(-1)))').result, 'ok');
  assert.equal(grade(0, '(5×10^(-1))*sqrt(28)').result, 'ok');
  for (const [i, given] of [
    [0, '26457513/10000000'], [1, '7142857/10000000'], [2, '142857143/100000000'],
    [1, '7142857142857143/10000000000000000'], [1, '1-2857142857142857/10000000000000000'],
    [1, '7142857142857143/10^16'], [6, '5+1/10000000000000000'],
    [0, '26457513110645907/10000000000000000'], [10, '7142857142857143/10000000000000000'],
    [12, '6457513/10000000'],
  ]) assert.equal(grade(i, given).result, 'wrong', given);
  assert.equal(grade(5, '7142857/10000000').result, 'ok');
  assert.equal(grade(0, 'sqrt(63)/3').result, 'ok');
  assert.equal(grade(1, '((2+3)*2)/(7+7)').result, 'ok');
  assert.equal(grade(1, '-(-5)/7').result, 'ok');
  assert.equal(grade(10, '5/7').result, 'ok');
  assert.equal(grade(11, '5/7').result, 'ok');
  assert.equal(grade(12, 'sqrt(63)/3-2').result, 'ok');
  for (const given of ['10/14', '\\frac{5}{7}', '1-2/7']) assert.equal(grade(1, given).result, 'ok');
  assert.equal(grade(2, '20/14').result, 'ok');
  assert.equal(grade(0, '√8').result, 'wrong');
  assert.equal(grade(1, '1.2+').result, 'unreadable');
  assert.equal(grade(1, '').result, 'unreadable');
  for (const i of [3, 4]) assert.equal(grade(i, '0.125').result, 'ok');
  assert.equal(grade(5, String(5 / 7)).result, 'ok');
  assert.doesNotMatch(JSON.stringify(store.clientQuestion(id)), /noDecimalLiterals/);
});

test('原题署名登记只在缺作者时进入运行时视图并带原题署名标记，进度与历史标识保持', () => {
  const id = 'syn-attr-rt';
  const item = { v: 2, id, subject: 'math', title: '合成署名题（2025 合成中考 第 21 题）',
    source: { exam: '2025 合成中考 第 21 题' }, stem: { text: '合成题干署名' },
    parts: [part('p1', '（1）')] };
  const raw = JSON.stringify(item);
  const sha = sha256(raw);
  const slot = 'math/2025/21';
  const mk = withAttr => createStagedLessonStore({
    schema: LESSON_STAGE_SCHEMA,
    entries: [{ id, raw, sha256: sha, slot,
      ...(withAttr ? { attribution: { slot, id, sha256: sha, author: '登记署名丁' } } : {}) }],
    assets: {},
  });
  const mem = new Map();
  const beforeRt = createLessonRuntime({ lessons: mk(false), store: mem });
  const beforePlain = beforeRt.viewFor(userA, id);
  assert.ok(!('author' in beforePlain.source), '无署名旧件保持旧行为');
  assert.ok(!('attributionAuthor' in beforePlain.source));
  const submitted = beforeRt.submit(userA, id, { partKey: 'p1', given: 'B' });
  assert.equal(submitted.view.state.p1.lastResult, 'ok');
  const before = submitted.view;

  // 同一份原件换成带署名登记的装载：进度、进度键与历史标识全部保持。
  const afterRt = createLessonRuntime({ lessons: mk(true), store: mem });
  const after = afterRt.viewFor(userA, id);
  assert.equal(after.source.author, '登记署名丁');
  assert.equal(after.source.attributionAuthor, true, '补充署名带原题署名标记');
  assert.equal(after.state.p1.solved, true);
  assert.equal(after.state.p1.independentOk, true);
  assert.equal(after.progressKey, before.progressKey);
  assert.equal(after.sourceSha256, sha);
  assert.deepEqual(Object.keys(after.source), ['exam', 'author', 'attributionAuthor']);

  // 原件已有作者且登记一致：保留旧署名展示，不带标记、不覆盖。
  const own = { ...structuredClone(item), id: 'syn-attr-rt2',
    title: '合成署名题二（2025 合成中考 第 22 题）', source: { exam: '2025 合成中考 第 22 题', author: '原件署名' } };
  const ownRaw = JSON.stringify(own);
  const ownSha = sha256(ownRaw);
  const ownSlot = 'math/2025/22';
  const ownStore = createStagedLessonStore({
    schema: LESSON_STAGE_SCHEMA,
    entries: [{ id: own.id, raw: ownRaw, sha256: ownSha, slot: ownSlot,
      attribution: { slot: ownSlot, id: own.id, sha256: ownSha, author: '原件署名' } }],
    assets: {},
  });
  const ownView = createLessonRuntime({ lessons: ownStore, store: new Map() }).viewFor(userA, own.id);
  assert.equal(ownView.source.author, '原件署名');
  assert.ok(!('attributionAuthor' in ownView.source));

  // 绑定字段错配在装载即拒绝，且不回显署名原文。
  let message = '';
  try {
    createStagedLessonStore({
      schema: LESSON_STAGE_SCHEMA,
      entries: [{ id, raw, sha256: sha, slot,
        attribution: { slot, id: 'syn-other', sha256: sha, author: '登记署名丁' } }],
      assets: {},
    });
  } catch (err) {
    message = err.message;
    assert.equal(err.code, 'E_ATTRIBUTION');
  }
  assert.ok(message && !message.includes('登记署名丁'));
});

test('同 ID 重复条目涉及署名登记一律固定消息拒绝，完全未登记旧清单保持旧行为', () => {
  const id = 'syn-attr-dup';
  const item = { v: 2, id, subject: 'math', title: '合成重复署名题（2025 合成中考 第 23 题）',
    source: { exam: '2025 合成中考 第 23 题' }, stem: { text: '合成题干重复' },
    parts: [part('p1', '（1）')] };
  const raw = JSON.stringify(item);
  const sha = sha256(raw);
  const slot = 'math/2025/23';
  const valid = { slot, id, sha256: sha, author: '登记署名卯' };
  const entry = extra => ({ id, raw, sha256: sha, slot, ...extra });
  const load = entries => createStagedLessonStore({ schema: LESSON_STAGE_SCHEMA, entries, assets: {} });
  // 四例涉及署名登记的重复：先登记后无登记、反序、attribution:null 后合法、两条均合法。
  const duplicateCases = [
    [entry({ attribution: valid }), entry()],
    [entry(), entry({ attribution: valid })],
    [entry({ attribution: null }), entry({ attribution: valid })],
    [entry({ attribution: valid }), entry({ attribution: valid })],
  ];
  const messages = new Set();
  for (const entries of duplicateCases) {
    try { load(entries); assert.fail('应拒绝涉及署名登记的重复条目'); }
    catch (err) { messages.add(err.message); }
  }
  assert.equal(messages.size, 1, '拒绝消息固定');
  assert.equal(messages.values().next().value, '暂存条目 id 重复且涉及署名登记');
  // 对照：完全未登记的重复条目保持旧行为（覆盖放行），且装载结果与单条一致。
  const dupPlain = load([entry(), entry()]);
  const single = load([entry()]);
  assert.equal(dupPlain.clientQuestion(id).sourceSha256, sha);
  assert.deepEqual(dupPlain.clientQuestion(id).source, single.clientQuestion(id).source);
  assert.ok(!('attributionAuthor' in dupPlain.clientQuestion(id).source));
});
