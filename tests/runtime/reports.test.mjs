import assert from 'node:assert/strict';
import test from 'node:test';
import { server } from '../../scripts/server.mjs';
import { newsIndex, newsTitle } from '../../catalog/news.mjs';

test('资讯按组统计，空组仍可显示，日期徽标和多段标题分开', () => {
  const news = newsIndex({ date: '2026-12-27', groups: [
    { name: '复习指南', titles: ['读题', '2026-10-10-数学-自测'] },
    { name: '其他', date: '2026-09-27', titles: [] },
  ] });
  assert.equal(news.date, '2026-12-27');
  assert.deepEqual(news.groups.map(g => [g.name, g.count, g.date]), [
    ['复习指南', 2, '2026-12-27'], ['其他', 0, '2026-09-27'],
  ]);
  assert.deepEqual(newsTitle('读题'), { title: '读题' });
  assert.deepEqual(newsTitle('2026-10-10-数学-自测'), { badge: '2026-10-10', title: '数学 · 自测' });
});

test('分问看板需要本机学档，合并两份样本，重发、清空和不可见题不改写个人成绩', async t => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  const a = crypto.randomUUID(), b = crypto.randomUUID();
  const id = 'phys-motion-basic', path = 'me/cockpit/parts';
  async function request(user, route, body, status = 200) {
    const response = await fetch(base + route, {
      method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
      headers: { 'Content-Type': 'application/json', ...(user && { 'X-Study': user }) },
    });
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  }
  await request(null, path, null, 401);
  await request('invalid', path, null, 400);
  await request(a, path, {}, 404);
  const first = await request(a, path);
  assert.equal(first.ready, false);
  assert.deepEqual(first.items, []);
  for (const subject of ['math', 'physics', 'chemistry', 'chem']) {
    const prefix = 'me/subjects/' + subject;
    const map = await request(a, prefix + '/map');
    const cockpit = await request(a, prefix + '/cockpit');
    assert.equal(map.has_part_data, true);
    assert.equal(cockpit.hasPartData, subject !== 'physics');
  }
  const question = async () => {
    const data = await request(b, path);
    const raw = JSON.stringify(data);
    for (const privateValue of [a, b, 'given', 'answer', 'steps', 'phys-motion-next', 'phys-motion-transfer', 'phys-motion-retest']) {
      assert.equal(raw.includes(privateValue), false);
    }
    return data.items.find(row => row.item === id);
  };
  await request(a, 'position', { id: 'phys-motion-transfer', partId: 'p1' }, 400);
  const p1 = { id, partId: 'p1' }, p2 = { id, partId: 'p2' };
  const events = 'me/items/' + id + '/events';
  await request(a, events, { kind: 'start', part_id: 'units' });
  assert.equal((await request(b, path)).ready, false);
  await request(a, events, { kind: 'start', part_id: 'p1' });
  const read = await question();
  assert.equal(read.entered_item, 1);
  assert.equal(read.parts.length, 2);
  assert.equal(read.parts[0].completed, 0);
  assert.equal(read.uncovered_total, 0);
  await request(a, 'position', p1);
  await request(a, 'position', p1);
  await request(b, 'position', p1);
  const wrong = { ...p1, given: '2.4', requestId: crypto.randomUUID() };
  await request(a, 'grade', wrong);
  await request(a, 'grade', wrong);
  await request(a, 'grade', { ...p1, given: '3' });
  await request(a, 'position', p2);
  const partial = await question();
  assert.equal(partial.entered_item, 2);
  assert.equal(partial.parts[0].attempts, 2);
  assert.equal(partial.parts[0].correct, 1);
  assert.equal(partial.parts[0].arrival, '50.0%');
  assert.equal(partial.parts[1].entered_part, 1);
  assert.equal(partial.parts[1].completion, '0.0%');
  await request(a, 'grade', { ...p2, given: '2.4' });
  assert.equal((await question()).parts[1].completion, '100.0%');
  assert.equal((await request(b, 'study')).archive.attempts, 0);
  await request(a, 'reset', {});
  assert.equal((await question()).entered_item, 1);
  assert.equal((await question()).parts[0].attempts, 0);
  await request(b, 'reset', {});
  assert.equal((await request(a, path)).ready, false);
});
