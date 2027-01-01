import { repoUrl } from '../../scripts/paths.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { publish } from '../../catalog/catalog.mjs';
import { handleRequest } from '../../shared/runtime/http.mjs';
import { createPractice } from '../../shared/runtime/practice.mjs';
import { buildCockpit } from '../../catalog/cockpit.mjs';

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
  const get = (path, id = user) => handleRequest(new Request('http://localhost/api/' + path,
    { headers: id ? { 'X-Study': id } : {} }), practice, catalog);
  async function read(subject, id) {
    const res = await get('me/subjects/' + subject + '/cockpit', id);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    return res.json();
  }
  const mark = states => store.set('states/' + user, Object.fromEntries(
    Object.entries(states).map(([id, state]) => [id, { state, source: 'manual' }])));
  const post = (body, path = 'me/state', id = user, revision = '0') =>
    handleRequest(new Request('http://localhost/api/' + path, {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(id && { 'X-Study': id }), 'X-Study-Revision': revision },
    }), practice, catalog);
  return { get, post, read, mark, practice, user, at: time => { instant = time; } };
}

test('读取和调整今日计划都保留科目摘要、倒计时与分科分钟', async () => {
  const { get, practice, user } = session();
  const before = await (await get('study')).json();
  const response = await handleRequest(new Request('http://localhost/api/settings', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Study': user },
    body: JSON.stringify({ budget: 20, goals: { physics: { recent: 17, target: 80 } } }),
  }), practice, catalog);
  assert.equal(response.status, 200);
  const after = await response.json();
  assert.deepEqual(after.subjects, before.subjects);
  assert.deepEqual(after.dday, before.dday);
  for (const state of [before, after]) {
    assert.equal(state.dday.days, 1);
    assert.deepEqual(state.subjects.map(s => s.total), [171, 138, 78]);
    assert.equal(state.allocation.reduce((sum, s) => sum + s.minutes, 0), state.plan.minutes);
  }
  assert.equal(after.allocation.find(s => s.id === 'physics').gap, 63);
  assert.deepEqual(await (await get('study')).json(), after);
});

test('两种状态入口都核对身份、学档版本、考点和来源', async () => {
  const { get, post, user, practice } = session();
  const mark = { pid: 'pt_9_ch17_002', st: 'weak' };
  for (const path of ['me/state', 'state']) {
    assert.equal((await get(path, null)).status, 401);
    assert.equal((await post(mark, path, null)).status, 401);
    assert.equal((await get(path + '?account=' + randomUUID())).status, 409);
    assert.equal((await post({ ...mark, account: randomUUID() }, path)).status, 409);
    for (const invalid of [null, { pid: 'constructor' }, { pid: 'fake' }, { st: 'wrong' },
      { source: 'auto' }, { source: 'unknown' }, { account: [] }]) {
      assert.equal((await post(invalid && { ...mark, ...invalid }, path)).status, 400);
    }
    assert.deepEqual((await (await get(path)).json()).states, {});
  }
  assert.equal((await post({ ...mark, account: user }, 'state')).status, 200);
  assert.deepEqual((await (await get('me/state?account=' + user)).json()).states, { [mark.pid]: 'weak' });
  assert.deepEqual((await (await get('me/state', randomUUID())).json()).states, {});
  practice.reset(user);
  assert.equal((await post(mark)).status, 409);
  assert.deepEqual((await (await get('state')).json()).events, []);
});

test('自测只推导拿下，同值换手动来源不记事件，手动优先，撤销后可再自测', async () => {
  const { get, post, read, practice, user } = session();
  const pid = 'pt_9_ch17_002';
  const state = async () => (await get('state')).json();
  const set = async (st, source) => (await post({ pid, st, source })).json();
  const before = practice.study(user);
  assert.deepEqual(await set('lit', 'auto'), { ok: true, changed: true, from: null });
  assert.deepEqual((await state()).manual, {});
  assert.equal((await set('lit', 'auto')).changed, false);
  assert.equal((await set('lit', 'manual')).changed, false);
  assert.deepEqual((await state()).manual, { [pid]: 'lit' });
  assert.equal((await set('lit', 'auto')).changed, false);
  assert.deepEqual((await state()).manual, { [pid]: 'lit' });
  assert.equal((await set('learning')).from, 'lit');
  assert.equal((await set('weak')).from, 'learning');
  assert.equal((await set('lit', 'auto')).changed, false);
  const physics = await read('physics');
  assert.equal(physics.points[pid].state, 'weak');
  assert.equal(physics.points[pid].source, 'manual');
  assert.equal(physics.progress.weak, 1);
  assert.deepEqual((await state()).events.map(e => [e.pid, e.action, e.from]), [
    [pid, 'weak', 'learning'], [pid, 'learning', 'lit'], [pid, 'lit', null],
  ]);
  assert.equal((await set('none')).from, 'weak');
  assert.equal((await read('physics')).progress.weak, 0);
  assert.equal((await set('lit', 'auto')).changed, true);
  assert.deepEqual((await state()).manual, {});
  // 学档只新增考点状态动态；其余含独立状态与 before 完全相等。
  const after = practice.study(user);
  assert.deepEqual({ ...after, archive: { ...after.archive, pointEvents: [] } },
    { ...before, archive: { ...before.archive, pointEvents: [] } });
  // 同一时刻的五条按写入倒序，含来源状态，与 pointSnapshot 一致。
  assert.deepEqual(after.archive.pointEvents.map(row => [row.pid, row.action, row.from]), [
    [pid, 'lit', 'none'], [pid, 'none', 'weak'], [pid, 'weak', 'learning'],
    [pid, 'learning', 'lit'], [pid, 'lit', null],
  ]);
  const snapshot = practice.pointState(user);
  assert.deepEqual(after.archive.pointEvents.map(row => [row.at, row.pid, row.action, row.from]),
    snapshot.events.map(event => [event.ts, event.pid, event.action, event.from]));
  assert.equal(new Set(after.archive.pointEvents.map(row => row.at)).size, 1);
});

test('最近五十次状态迁移按写入顺序倒排，不丢各点现值', async () => {
  const { get, post } = session();
  for (const pid of catalog.knowledgePages.slice(0, 52)) await post({ pid, st: 'learning' });
  const { states, events } = await (await get('me/state')).json();
  assert.equal(Object.keys(states).length, 52);
  assert.deepEqual(events.map(e => e.pid), catalog.knowledgePages.slice(2, 52).reverse());
});

test('科目入口按全目录与题位索引计数，未上架的题位没有可做题号', async () => {
  const { get } = session();
  const { subjects } = await (await get('study')).json();
  assert.deepEqual(subjects.map(s => [s.id, s.total, s.papers.map(p => p.count)]),
    [['math', 171, [23, 23, 23]], ['physics', 138, [24, 24, 24]], ['chemistry', 78, [14, 14, 14]]]);
  for (const { id, papers } of subjects) {
    assert.deepEqual(papers.map(p => p.year), [2026, 2025, 2024]);
    for (const { slots } of (await (await get('me/subjects/' + id + '/cockpit')).json()).papers) {
      assert.deepEqual(slots.map(q => q.number), Array.from({ length: slots.length }, (_, i) => i + 1));
      assert.ok(slots.every(q => !('items' in q)));
    }
  }
});

test('驾驶舱须有学档，兼容学科别名，倒计时按北京时间跨日', async () => {
  const { get, read, at } = session();
  assert.equal((await get('me/subjects/math/cockpit', null)).status, 401);
  assert.equal((await get('me/subjects/unknown/cockpit')).status, 404);
  assert.deepEqual(await read('chem'), await read('chemistry'));
  assert.deepEqual((await read('phys')).dday, { iso: '2027-06-21', days: 1, estimate: true });
  at('2027-06-20T16:00:00Z');
  assert.equal((await read('physics')).dday.days, 0);
  at('2027-06-21T16:00:00Z');
  assert.equal((await read('physics')).dday.days, -1);
  assert.deepEqual((await (await get('study')).json()).dday, { iso: '2027-06-21', days: 0, estimate: true });
});

test('全科、领域、教材和卷面落到同一批考点，数学共享分值只计一次', async () => {
  const { read } = session();
  for (const [id, counts, scores] of [
    ['math', [52, 27, 17, 55, 10, 10], [24, 42, 42, 12]],
    ['physics', [23, 22, 20, 18, 28, 13, 14], [6, 13, 12, 6, 21, 14, 8]],
    ['chem', [9, 15, 17, 12, 11, 14], [14, 13, 7, 6, 6, 4]],
  ]) {
    const data = await read(id);
    const expected = Object.keys(data.points).sort();
    assert.deepEqual(data.domains.map(d => d.n), counts);
    assert.deepEqual(data.blocks.map(b => b.score), scores);
    for (const groups of [data.domains, data.blocks, data.books.flatMap(v => v.chapters)]) {
      assert.deepEqual(groups.flatMap(g => g.points).sort(), expected);
    }
    assert.equal(data.progress.total, expected.length);
    assert.doesNotMatch(JSON.stringify(data), /-retest|-(transfer|next)["-]|"answer"|"given"/);
  }
});

test('电学同一考点从建议复习变为就绪，自评按学科与用户隔离，重置可清除', async () => {
  const { read, mark, practice, user } = session();
  const target = 'pt_9_ch15_006';
  const pre = 'pt_9_ch15_007';
  const physics = await read('physics');
  assert.equal(physics.next, null);
  assert.equal(physics.domains.find(d => d.name === '电学').suggested, 'pt_9_ch17_002');
  assert.equal(physics.points[target].ready, false);
  mark({ [pre]: 'lit', [target]: 'weak', pt_9_ch17_002: 'learning', mt_8b_ch23_001: 'lit' });
  const changed = await read('physics');
  assert.deepEqual(changed.progress, { total: 138, lit: 1, weak: 1, learning: 1 });
  assert.equal(changed.points[target].ready, true);
  assert.equal(changed.domains.find(d => d.name === '电学').progress.weak, 1);
  assert.equal(changed.skills.mastered, 0);
  assert.deepEqual(await read('physics', randomUUID()), physics);
  practice.reset(user);
  assert.deepEqual(await read('physics'), physics);
});

test('下一站只推荐可看课件，先就绪，再按先修总数与可解锁数找缺口', async () => {
  const { read, mark } = session();
  const math = await read('math');
  assert.deepEqual(math.next, { id: 'mt_9a_ch25_001', mode: 'go' });
  assert.equal(math.points.mt_7b_ch9_001.lesson, false);
  assert.ok(math.points.mt_7b_ch9_001.courses.length);
  const chem = await read('chem');
  assert.deepEqual(chem.next, { id: 'ct_9a_ch4_008', mode: 'gap' });
  const lit = ids => mark(Object.fromEntries(ids.map(id => [id, 'lit'])));
  lit([...chem.points.ct_9a_ch5_001.pre, ...chem.points.ct_9a_ch4_008.pre]);
  assert.deepEqual((await read('chem')).next, { id: 'ct_9a_ch5_001', mode: 'go' });
  lit(Object.keys(chem.points));
  assert.equal((await read('chem')).next, null);
});

test('跨日独立通过只更新技能，不自动点亮整科考点', async () => {
  const { read, mark, practice, user, at } = session();
  mark({ ct_9a_ch2_002: 'weak' });
  const snapshot = await read('chem');
  for (const [day, stage] of [[20, 'basic'], [21, 'next'], [23, 'transfer']]) {
    at('2027-06-' + day + 'T12:00:00Z');
    const id = 'chem-classification-' + stage;
    for (const part of bank.find(item => item.id === id).parts) {
      assert.equal(practice.grade({ id, partId: part.id, given: part.model.answer.key }, user).result, 'ok');
    }
    const current = await read('chem');
    assert.deepEqual(current.progress, snapshot.progress);
    assert.equal(current.skills.mastered, stage === 'transfer' ? 1 : 0);
  }
});

test('下一站与知识页使用同一份课件，课件可脱离练习库阅读', async () => {
  const map = structuredClone(catalog.subjects.math);
  for (const point of Object.values(map.map_data.t)) point.courses = [];
  const emptyBank = buildCockpit(map, [], '2027-06-20', {}, []);
  assert.deepEqual(emptyBank.next, { id: 'mt_9a_ch25_001', mode: 'go' });
  assert.ok(emptyBank.points[emptyBank.next.id].example);
  const { get, read } = session();
  for (const subject of ['math', 'physics', 'chemistry']) {
    const { points } = await read(subject);
    for (const p of Object.values(points)) {
      const detail = await (await get('me/knowledge/' + p.id)).json();
      assert.equal(p.concept, detail.concept, p.id);
      assert.equal(p.goal, detail.goal, p.id);
      assert.equal(p.lesson, Boolean(detail.lesson?.steps.length), p.id);
      assert.equal(p.example, detail.lesson?.steps[0], p.id);
      assert.equal(Object.hasOwn(p, 'hint'), false, p.id);
      if (detail.lesson) assert.ok(!JSON.stringify(p).includes(detail.lesson.hint), p.id);
    }
  }
});
