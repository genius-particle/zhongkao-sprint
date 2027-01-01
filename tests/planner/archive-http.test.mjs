import { repoUrl } from '../../scripts/paths.mjs';
// A06 H28–H31：v1 快照读写与动态存档路由测试。
// 全部使用合成请求与会话身份，不使用真实学档，此处不覆盖跨身份成员联验。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { publish } from '../../catalog/catalog.mjs';
import { handleRequest } from '../../shared/runtime/http.mjs';
import { createPractice } from '../../shared/runtime/practice.mjs';
import { knowledgeDetail, paperLinks } from '../../planner/detail.mjs';
import paperPractice from '../../catalog/paper-practice.json' with { type: 'json' };

function load(folder) {
  const url = new URL('./' + folder + '/', repoUrl);
  return readdirSync(url).filter(name => name.endsWith('.json'))
    .map(name => JSON.parse(readFileSync(new URL(name, url), 'utf8')));
}

const { catalog, items, drills, bank } = publish({
  items: load('content-v2'), drills: load('drills'), bank: load('bank'),
});

function session() {
  const user = randomUUID();
  const store = new Map();
  let instant = '2027-06-20T15:59:59Z';
  const practice = createPractice(items, store, () => new Date(instant), drills, bank);
  const request = (method, path, body, headers = {}) => handleRequest(new Request('http://localhost/api/' + path, {
    method,
    ...(body !== undefined && {
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...headers },
    }),
    ...(body === undefined && Object.keys(headers).length && { headers }),
  }), practice, catalog);
  const get = (path, id = user) => request('GET', path, undefined,
    Object.keys(id ? { 'X-Study': id } : {}).length ? { 'X-Study': id } : {});
  const put = (body, path = 'me/profile', id = user, extra = {}) => request('PUT', path, body,
    { ...(id && { 'X-Study': id }), 'X-Study-Revision': '0', ...extra });
  const grade = () => practice.grade({ id: 'math-mt8b-ch23-001-concept-basic', given: 'A' }, user);
  return { get, put, request, practice, user, store, grade, at: time => { instant = time; } };
}

test('只做专项或只做先修短题，两种学档接口与首屏动态一致且换档隔离', async () => {
  for (const [source, id, given] of [
    ['drill', 'math-mt8b-ch23-002-intercept-start', '-2'],
    ['prerequisite', 'math-mt8b-ch23-001-constant-term-check', 'A'],
  ]) {
    const { get, practice, user } = session();
    const { result } = practice.grade({ id, given }, user);
    const initial = practice.study(user).archive;
    assert.deepEqual(initial.events.map(row => [row.source, row.itemId, row.result]), [[source, id, result]]);
    for (const path of ['me/archive', 'me/profile/archive']) {
      const data = await (await get(path)).json();
      assert.deepEqual(data.events, initial.events);
      assert.deepEqual(data.recent, initial.events);
      assert.deepEqual((await (await get(path, randomUUID())).json()).events, []);
    }
  }
});

test('只看课产生课件动态，不计学习日与独立成绩', async () => {
  const { practice, get, user } = session();
  assert.ok(practice.lesson(user, { topic: 'mt_8b_ch23_001', kind: 'start', step: 1 }));
  const archive = await (await get('me/archive')).json();
  assert.deepEqual(archive.events.map(row => row.kind), ['lesson']);
  assert.deepEqual(archive.recent, archive.events);
  assert.deepEqual([archive.attempts, archive.independent, archive.studyDays], [0, 0, 0]);
  assert.deepEqual((await (await get('me/archive', randomUUID())).json()).events, []);
});

test('H30/H31 空档读取不展示计划、不写轮换', async () => {
  const { get, store, user } = session();
  for (const path of ['me/archive', 'me/profile/archive']) {
    assert.equal((await get(path)).status, 200);
    assert.ok(!store.has('shown/' + user));
  }
});

test('活动只按服务器判分计学习日，与反馈同源，不产生普通练习计数、错问或订正', async () => {
  const { request, user, get, practice, at } = session();
  const post = async input => {
    const res = await request('POST', 'me/attempts', { item_id: 'lab-area', ...input }, { 'X-Study': user });
    assert.equal(res.status, 201);
    return res.json();
  };
  const read = async () => (await get('me/archive')).json();
  for (const grading of ['client', 'self']) await post({ grading, given: '4', result: 'wrong', source: 'activity' });
  assert.equal((await read()).studyDays, 0);
  const wrong = { given: '4', requestId: randomUUID() };
  assert.equal((await post(wrong)).result, 'wrong');
  const first = await read();
  assert.equal(first.studyDays, 1);
  assert.equal(first.lastStudy, '2027-06-20T15:59:59.000Z');
  assert.equal(first.feedback.streak, 1);
  assert.ok(first.feedback.badges.find(b => b.key === 'first').unlocked);
  assert.deepEqual(first.feedback, practice.study(user, false).feedback);
  at('2027-06-20T16:00:01Z');
  await post(wrong);
  assert.equal((await read()).studyDays, 1);
  assert.equal((await post({ given: '16' })).result, 'ok');
  const next = await read();
  assert.deepEqual([next.studyDays, next.streak, next.feedback.streak], [2, 2, 2]);
  assert.deepEqual([next.attempts, next.independent, next.corrected, next.todayCompleted], [0, 0, 0, 0]);
  assert.deepEqual(next.mistakes, []);
  at('2027-06-20T15:59:59Z');
  assert.deepEqual(await read(), first);
  practice.reset(user);
  at('2027-06-20T16:01:00Z');
  assert.equal((await read()).studyDays, 0);
});

test('真实三科考点错问使用题页 part 参数', async () => {
  const { request, get, user } = session();
  for (const [subject, number, pid] of [
    ['physics', 22, 'pt_8b_ch10_001'], ['math', 17, 'mt_7b_ch10_004'], ['chemistry', 14, 'ct_9a_ch5_005'],
  ]) {
    const math = subject === 'math';
    const path = math ? '2026/17/self' : subject + '/2026/' + number;
    const body = math ? { part: 2, ok: false } : { partId: 'p2', mark: 'wrong' };
    const res = await request('POST', 'me/solve/' + path, body, { 'X-Study': user });
    assert.equal(res.status, 200);
    const detail = await (await get('me/knowledge/' + pid)).json();
    const id = 'paper-' + subject + '-2026-' + number;
    assert.equal(detail.mistakes.find(m => m.id === id)?.href,
      math ? '/solve/2026/17?part=2' : '/item/' + id + '?part=p2');
  }
});

test('学档首屏与同步的三科错问、设置回包和订正历史一致，按用户隔离', async () => {
  const { request, get, user } = session();
  const post = async (path, body) => {
    const response = await request('POST', path, body, { 'X-Study': user });
    assert.equal(response.status, 200);
    return response.json();
  };
  await post('me/solve/2026/17/self', { part: 2, ok: false });
  for (const path of ['physics/2026/22', 'chemistry/2026/14']) {
    await post('me/solve/' + path, { partId: 'p2', mark: 'wrong' });
  }
  const study = await (await get('study')).json();
  const { mistakes } = await (await get('me/archive')).json();
  assert.deepEqual(study.archive.mistakes, mistakes);
  assert.equal(mistakes.length, 3);
  for (const [subject, href, part, pid] of [
    ['math', '/solve/2026/17', 2, 'mt_7b_ch10_004'],
    ['physics', '/item/paper-physics-2026-22', 'p2', 'pt_8b_ch10_001'],
    ['chemistry', '/item/paper-chemistry-2026-14', 'p2', 'ct_9a_ch5_005'],
  ]) {
    const row = mistakes.find(m => m.subject === subject);
    assert.ok(row.pids.includes(pid));
    assert.deepEqual([row.href, row.part, row.corrected], [href, part, false]);
    assert.deepEqual(row.pending.map(p => p.href), [href + '?part=' + part]);
  }
  assert.deepEqual((await post('settings', study.settings)).archive.mistakes, mistakes);
  const other = randomUUID();
  assert.deepEqual((await (await get('study', other)).json()).archive.mistakes, []);
  assert.deepEqual((await (await get('me/archive', other)).json()).mistakes, []);

  await post('me/solve/2026/17/self', { part: 2, ok: true });
  const history = (await (await get('study')).json()).archive.mistakes;
  assert.deepEqual(history, (await (await get('me/archive')).json()).mistakes);
  const math = history.find(m => m.subject === 'math');
  assert.deepEqual([math.href, math.pending, math.corrected, math.correctedCount], ['/solve/2026/17', [], true, 1]);
});

test('服务端迁移的同号年卷只保留动态和历史，无待办或回链', async () => {
  const { practice, user, get } = session();
  const row = { topic: 'mt_8b_ch23_002', subject: 'math', year: 2024, number: '22',
    answeredAt: '2024-06-17T07:30:00Z', result: 'wrong', given: '9', itemId: 'math/2024/22' };
  assert.equal(practice.syncPapers(user, { papers: [row] }).papers.length, 1);
  const archive = await (await get('me/archive')).json();
  assert.equal(archive.events[0].migrated, true);
  assert.deepEqual(archive.mistakes[0].pending, []);
  assert.equal(archive.mistakes[0].href, null);
  assert.deepEqual((await (await get('study')).json()).archive.mistakes, archive.mistakes);
});

test('学档首屏与同步均保留缺题、仅失效分问的只读边界，混合记录只链接有效分问', async () => {
  const { store, user, get } = session();
  store.set('solve/' + user, {
    '2023/20': { answers: [{ at: '2023-06-16T01:00:00Z', result: 'wrong' }] },
    '2026/17': { self: { 99: false } },
    '2024/16': { self: { 1: false, 99: false } },
  });
  const rows = (await (await get('study')).json()).archive.mistakes;
  assert.deepEqual(rows, (await (await get('me/archive')).json()).mistakes);
  for (const number of [20, 17]) {
    const row = rows.find(m => m.number === number);
    assert.deepEqual([row.href, row.pid, row.pids, row.pending], [null, null, [], []]);
  }
  const mixed = rows.find(m => m.number === 16);
  assert.equal(mixed.staleCount, 1);
  assert.deepEqual(mixed.pending.map(p => p.href), ['/solve/2024/16?part=1']);
});

test('H28 空快照 404，匿名 401，非法学号 400', async () => {
  const { get } = session();
  assert.equal((await get('me/profile', null)).status, 401);
  assert.equal((await get('me/profile', 'not-a-uuid')).status, 400);
  const empty = await get('me/profile');
  assert.equal(empty.status, 404);
  assert.deepEqual(await empty.json(), { error: 'not found' });
});

test('H29 PUT 有效 v1 JSON 返回 ok，GET 读回本人原快照，body.user_id 不改存储主体', async () => {
  const { get, put } = session();
  const snapshot = { nick: '演示', user_id: randomUUID(), plan: { budget: 40 }, points: {} };
  const saved = await put(snapshot);
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { ok: true });
  const readback = await get('me/profile');
  assert.equal(readback.status, 200);
  assert.equal(readback.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await readback.json(), snapshot);
  // 其他账户没有快照，跨账户隔离。
  assert.equal((await get('me/profile', randomUUID())).status, 404);
});

test('H29 PUT 沿用 POST 防线：类型 415、坏 JSON 400、超限 413、跨源 403、旧版本 409', async () => {
  const { request, put, store, user } = session();
  const plain = await request('PUT', 'me/profile', '{"nick":"演示"}', { 'X-Study': user, 'X-Study-Revision': '0', 'Content-Type': 'text/plain' });
  assert.equal(plain.status, 415);
  assert.equal((await request('PUT', 'me/profile', '{"nick":', {
    'X-Study': user, 'X-Study-Revision': '0',
  })).status, 400);
  const big = await request('PUT', 'me/profile', '{"pad":"' + 'x'.repeat(2100) + '"}', {
    'X-Study': user, 'X-Study-Revision': '0',
  });
  assert.equal(big.status, 413);
  const evil = await put({ nick: '演示' }, 'me/profile', user, { Origin: 'http://127.0.0.1:1234' });
  assert.equal(evil.status, 403);
  store.set('revision/' + user, 5);
  assert.equal((await put({ nick: '演示' }, 'me/profile', user, { 'X-Study-Revision': '0' })).status, 409);
  assert.equal((await put({ nick: '演示' }, 'me/profile', user, { 'X-Study-Revision': '5' })).status, 200);
});

test('H30/H31 动态别名随时一致、空档可读、no-store，不凭空构造达标', async () => {
  const { get, grade, practice, user } = session();
  for (const path of ['me/archive', 'me/profile/archive']) {
    const empty = await get(path);
    assert.equal(empty.status, 200);
    assert.equal(empty.headers.get('cache-control'), 'no-store');
    const data = await empty.json();
    assert.equal(data.attempts, 0);
    assert.equal(data.independent, 0);
    assert.deepEqual(data.badges, []);
    assert.equal(data.lastStudy, null);
    assert.equal(data.mistakes.length, 0);
  }
  assert.equal(grade().result, 'ok');
  // 年卷错问回链：pid 只取 selfTests 明确映射，math 回题位路由，订正状态随作答更新。
  const wrong = { given: paperPractice['math/2026/1'].answer === 'B' ? 'A' : 'B', requestId: 'link-same' };
  assert.equal(practice.mathPaper(catalog, user, 'POST', '/api/me/solve/2026/1/answer', wrong).data.result, 'wrong');
  const a = await (await get('me/archive')).json();
  const b = await (await get('me/profile/archive')).json();
  assert.deepEqual(a, b);
  assert.equal(a.attempts, 1);
  assert.equal(a.independent, 1);
  const paper = a.mistakes.find(row => row.type === 'paper');
  assert.equal(paper.pid, 'mt_7a_ch1_010');
  assert.equal(paper.href, '/solve/2026/1');
  assert.equal(paper.wrong_count, 1);
  assert.equal(paper.corrected, false);
  assert.equal(a.nick, '');
  assert.equal(a.first_transfer, null);
});

test('快照与动态分离：写快照不改学档，改学档不改快照', async () => {
  const { get, put, grade } = session();
  const snapshot = { nick: '演示', savedAt: '2027-06-20' };
  assert.equal((await put(snapshot)).status, 200);
  assert.equal(grade().result, 'ok');
  assert.deepEqual(await (await get('me/profile')).json(), snapshot);
  const archive = await (await get('me/archive')).json();
  assert.equal(archive.attempts, 1);
  assert.ok(!JSON.stringify(archive).includes('演示'));
  assert.equal((await put({ nick: '更新' })).status, 200);
  assert.deepEqual(await (await get('me/archive')).json(), archive);
});

test('重置清当前账户快照与学情，不误删身份；重启后仍可读回', async () => {
  const { get, put, practice, store, user, grade } = session();
  const snapshot = { nick: '演示' };
  assert.equal((await put(snapshot)).status, 200);
  assert.equal(grade().result, 'ok');
  practice.reset(user);
  assert.equal((await get('me/profile')).status, 404);
  assert.equal((await get('me/archive')).status, 200);
  assert.equal((await (await get('me/archive')).json()).attempts, 0);
  // 学号仍是本人可用（身份未删），旧 revision 拒绝继续写。
  assert.equal((await put(snapshot, 'me/profile', user, { 'X-Study-Revision': '0' })).status, 409);
  assert.equal((await put(snapshot, 'me/profile', user,
    { 'X-Study-Revision': String(practice.revision(user)) })).status, 200);
  // 重启（同一存储重建服务）后快照与动态还原。
  const revived = createPractice(items, store, () => new Date('2027-06-20T15:59:59Z'), drills, bank);
  const request = (method, path) => handleRequest(new Request('http://localhost/api/' + path, {
    method,
    ...(method === 'GET' && { headers: { 'X-Study': user } }),
  }), revived, catalog);
  assert.deepEqual(await (await request('GET', 'me/profile')).json(), snapshot);
  assert.equal((await request('GET', 'me/profile/archive')).status, 200);
});

test('H29 合法假值不判缺档，原文逐字节读回且响应类型为 application/json', async () => {
  const { get, put } = session();
  assert.equal((await get('me/profile')).status, 404); // 无记录 404，有记录的假值不算缺档
  for (const value of [null, false, 0, '']) {
    assert.equal((await put(JSON.stringify(value))).status, 200);
    const readback = await get('me/profile');
    assert.equal(readback.status, 200);
    assert.equal(readback.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.deepEqual(await readback.json(), value);
  }
  assert.equal((await put([1, 2, { three: 3 }])).status, 200);
  assert.deepEqual(await (await get('me/profile')).json(), [1, 2, { three: 3 }]);
  // 原文逐字节读回：大整数、内部空格与首尾空白都不经数值往返。
  assert.equal((await put('{"n":9007199254740993}')).status, 200);
  assert.equal(await (await get('me/profile')).text(), '{"n":9007199254740993}');
  assert.equal((await put('{"n": 1,  "user_id": "not-owner"}')).status, 200);
  assert.equal(await (await get('me/profile')).text(), '{"n": 1,  "user_id": "not-owner"}');
  assert.equal((await put(' \n[3.0,  9e2]\n')).status, 200);
  const blank = await get('me/profile');
  assert.equal(blank.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(await blank.text(), ' \n[3.0,  9e2]\n');
});

test('年卷只读历史不做回链或考点绑定：纯迁移、缺题位、仅失效分问与无映射反例', () => {
  const topic = 'mt_test_topic';
  const linkCatalog = {
    knowledge: { [topic]: { id: topic, subject: 'math', name: '合成考点', vol: '七上', domain: '数',
      pre: [], auxiliary: [], unlocks: [], courses: [] } },
    papers: { math: [{ year: 2026, slots: [
      { number: 1, selfTests: ['synthetic-other'] },
      { number: 16, selfTests: [topic] },
      { number: 17, selfTests: [topic] },
      { number: 18, selfTests: [] },
    ] }] },
  };
  const at = '2026-12-12T00:00:00.000Z';
  const base = { type: 'paper', subject: 'math', year: 2026, title: '合成题',
    wrongCount: 1, correctedCount: 0, staleCount: 0, lastWrong: at };
  const rawMistakes = [
    { ...base, key: 'm', number: 1, migrated: true, migratedWrongs: 1, wrongCount: 0, pending: [] },
    { ...base, key: 'missing', number: 99, missing: 'slot', pending: [] },
    { ...base, key: 'absent', number: 100, pending: [{ at, n: 1 }] },
    { ...base, key: 'stale', number: 17, wrongCount: 0, staleCount: 2, pending: [] },
    { ...base, key: 'stale-rows', number: 17, pending: [{ at, n: 99, stale: true }] },
    { ...base, key: 'mixed', number: 16, migratedCount: 2, wrongCount: 1,
      pending: [{ at, n: 2 }, { at, n: 99, stale: true }] },
    { ...base, key: 'no-map', number: 18, pending: [{ at, n: 1 }] },
  ];
  const [migrated, missing, slotAbsent, staleOnly, staleRows, mixed] = paperLinks(linkCatalog, rawMistakes);
  for (const row of [migrated, missing, slotAbsent, staleOnly, staleRows]) {
    assert.ok(!row.href);
    assert.ok(!row.pid);
    assert.deepEqual(row.pids, []);
  }
  assert.equal(migrated.migrated, true);
  assert.equal(missing.missing, 'slot');
  assert.equal(staleOnly.staleCount, 2);
  assert.deepEqual(mixed.pids, [topic]);
  assert.deepEqual(mixed.pending.map(row => [row.n, row.href]), [[2, '/solve/2026/16?part=2']]);

  const detail = knowledgeDetail(linkCatalog, topic, {
    knowledge: { topics: [], lessons: {} }, tasks: [], drills: [],
    archive: { skills: [], mistakes: rawMistakes },
  }, []);
  assert.deepEqual(detail.mistakes.map(row => [row.href, row.part, row.count, row.corrected]),
    [['/solve/2026/16?part=2', '2', 1, false]]);
});
