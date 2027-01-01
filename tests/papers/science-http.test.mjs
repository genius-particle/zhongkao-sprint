import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { server } from '../../scripts/server.mjs';

// 演示学档标识按段拼接，避免在源码里写完整字面量。
const demo = [8, 4, 4, 4, 12].map(len => '1'.repeat(len)).join('-');
const headers = { 'Content-Type': 'application/json', 'x-study': demo };

let base;
before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

const get = (path, extra = {}) => fetch(base + path, { headers: { ...headers, ...extra } });
const post = (path, body, extra = {}) =>
  fetch(base + path, { method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(body) });

test('理化接口要求学档标识', async () => {
  assert.equal((await fetch(base + '/api/me/solve/physics')).status, 401);
  assert.equal((await fetch(base + '/api/me/items?subject=physics&year=2026')).status, 401);
});

test('E07：无年份跳最新，三学年卷齐全，chem 别名一致', async () => {
  const phys = await (await get('/api/me/solve/physics')).json();
  assert.equal(phys.latest, 2026);
  assert.deepEqual(phys.years.map(y => y.year), [2026, 2025, 2024]);
  assert.ok(phys.years.every(y => y.slots.length === 24 && y.status === 'none'));
  const chem = await (await get('/api/me/solve/chem')).json();
  assert.ok(chem.years.every(y => y.slots.length === 14));
  const alias = await (await get('/api/me/solve/chem/2026')).json();
  const full = await (await get('/api/me/solve/chemistry/2026')).json();
  assert.deepEqual(alias, full);
  assert.equal((await get('/api/me/solve/physics/2019')).status, 404);
});

test('H19：无筛选时仅列普通题，理化年卷按 subject 和 year 成对筛选', async () => {
  const ok = await get('/api/me/items?subject=physics&year=2026');
  assert.equal(ok.status, 200);
  const data = await ok.json();
  assert.equal(data.items.length, 24);
  assert.ok(data.items.every(i => ['none', 'partial', 'fix', 'done'].includes(i.status) && i.required >= 1));
  assert.equal((await get('/api/me/items?subject=physics')).status, 400);
  const ordinary = await (await get('/api/me/items')).json();
  assert.equal(ordinary.items.length, 126);
  const ids = new Set(ordinary.items.map(item => item.item_id));
  assert.equal(ids.size, 126);
  for (const prefix of ['chem-classification', 'chem-conservation', 'chem-element', 'chem-solution',
    'phys-circuit', 'phys-density', 'phys-motion', 'phys-power']) {
    assert.ok(ids.has(prefix + '-recovery'), prefix);
    for (const stage of ['retest', 'next', 'transfer']) assert.ok(!ids.has(prefix + '-' + stage), prefix);
  }
  assert.ok(ordinary.items.every(item => !('answer' in item) && item.part_count >= 1));
  for (const query of ['subject=chem&year=2025&year=2026', 'subject=phys&year=2026.0', 'year=2024']) {
    assert.equal((await get('/api/me/items?' + query)).status, 400);
  }
  for (const [subject, alias, count] of [['physics', 'phys', 24], ['chemistry', 'chem', 14]]) {
    for (const year of [2024, 2025, 2026]) {
      const list = await (await get('/api/me/items?subject=' + alias + '&year=' + year)).json();
      assert.equal(list.items.length, count);
      assert.deepEqual(list, await (await get('/api/me/items?subject=' + subject + '&year=' + year)).json());
      list.items.forEach((item, i) => {
        assert.equal(item.item_id, ['paper', subject, year, i + 1].join('-'));
        assert.equal(item.subject, alias);
        assert.equal(item.part_count, item.required);
        assert.equal(item.answered_count, 0);
      });
    }
  }
  const chem = await (await get('/api/me/items?subject=chem&year=2024')).json();
  assert.equal(chem.items.length, 14);
});

test('原始 items 路径和 math 不被理化接口拦截', async () => {
  assert.equal((await get('/api/me/items/does-not-exist')).status, 404);
  assert.equal((await post('/api/me/items?subject=physics&year=2026', {})).status, 404);
  assert.equal((await get('/api/me/solve/math')).status, 404);
});

test('作答受身份与 revision 校验，讲解在做完才开放，客观题不提前给答案', async () => {
  const study = await (await get('/api/study')).json();
  const rev = { 'x-study-revision': String(study.revision) };
  const fresh = await (await get('/api/me/solve/physics/2025/4')).json();
  assert.equal(fresh.mode, 'explain');
  assert.equal(fresh.explain, null);
  assert.equal(fresh.parts.find(p => p.id === 'p1').refAnswer, null);
  // 客观题拒绝自评标记，作答按服务端判分
  assert.equal((await post('/api/me/solve/physics/2025/4', { partId: 'p1', mark: 'right' }, rev)).status, 400);
  const wrong = await (await post('/api/me/solve/physics/2025/4', { partId: 'p1', given: 'A' }, rev)).json();
  assert.equal(wrong.parts.find(p => p.id === 'p1').state, 'wrong');
  assert.equal(wrong.parts.find(p => p.id === 'p1').refAnswer, 'B');
  const ok = await post('/api/me/solve/physics/2025/4', { partId: 'p1', given: 'B' }, rev);
  assert.equal(ok.status, 200);
  const done = await ok.json();
  assert.equal(done.status, 'done');
  assert.ok(done.explain);
  // 旧 revision 被拒绝
  assert.equal((await post('/api/me/solve/physics/2026/22', { partId: 'p1', mark: 'right' },
    { 'x-study-revision': '999' })).status, 409);
});

test('做卷型自评计入进度，重置同时清除理化记录', async () => {
  const study = await (await get('/api/study')).json();
  const rev = { 'x-study-revision': String(study.revision) };
  const slot = await (await post('/api/me/solve/physics/2026/22', { partId: 'p1', mark: 'right' }, rev)).json();
  assert.equal(slot.mode, 'paper');
  assert.equal(slot.status, 'partial');
  // 自评型作答前即可按问看示范答案
  assert.ok(slot.parts.find(p => p.id === 'p1').refAnswer.includes('150 N'));
  const list = await (await get('/api/me/items?subject=physics&year=2026')).json();
  assert.equal(list.items.find(i => i.number === 22).status, 'partial');
  const year = await (await get('/api/me/solve/physics/2026')).json();
  assert.equal(year.status, 'partial');
  // GET 响应携带的 revision 与 /api/study 一致，重置后凭 GET 同步新 revision 即可继续作答。
  assert.equal(year.revision, study.revision);
  assert.equal((await post('/api/reset', {}, rev)).status, 200);
  const after = await (await get('/api/me/solve/physics/2026/22')).json();
  assert.equal(after.status, 'none');
  const cleaned = await (await get('/api/me/solve/physics/2026')).json();
  assert.equal(cleaned.status, 'none');
  const nextStudy = await (await get('/api/study')).json();
  assert.ok(nextStudy.revision > study.revision);
  assert.equal(cleaned.revision, nextStudy.revision);
  // 旧 revision 的写操作被拒；用 GET 同步到的新 revision 即可继续作答。
  assert.equal((await post('/api/me/solve/physics/2026/22', { partId: 'p1', mark: 'right' }, rev)).status, 409);
  const redo = await post('/api/me/solve/physics/2026/22', { partId: 'p1', mark: 'right' },
    { 'x-study-revision': String(nextStudy.revision) });
  assert.equal(redo.status, 200);
  assert.equal((await redo.json()).status, 'partial');
});
