import { repoUrl } from '../../scripts/paths.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { buildCatalog, source, publish } from '../../catalog/catalog.mjs';
import { handleRequest } from '../../shared/runtime/http.mjs';

function readItems(folder) {
  const url = new URL('./' + folder + '/', repoUrl);
  return readdirSync(url).filter(file => file.endsWith('.json'))
    .map(file => JSON.parse(readFileSync(new URL(file, url), 'utf8')));
}

const files = { items: readItems('content-v2'), drills: readItems('drills'), bank: readItems('bank') };
const all = Object.values(files).flat();
const graph = 'mt_8b_ch23_002';
const concept = 'mt_8b_ch23_001';
const id = 'math-mt8b-ch23-002-slope-start';
const empty = {
  ...source, manifest: { published: [], replacements: [], unmounted: [] },
  mounts: source.mounts.map(row => ({ ...row, items: [] })),
};

test('空题库仍可从每册、每章、卷面块和领域找到三科全部考点', () => {
  const { subjects, knowledge, paths } = buildCatalog(empty, []);
  assert.equal(Object.keys(knowledge).length, 387);
  for (const [subject, count, edgeCount, cards, courseCount] of [
    ['math', 171, 234, 6, 252], ['physics', 138, 47, 7, 130], ['chemistry', 78, 88, 6, 130],
  ]) {
    const { t, v, d, domains, blocks } = subjects[subject].map_data;
    const ids = Object.keys(t);
    assert.equal(ids.length, count);
    assert.deepEqual(v.flatMap(book => book.chapters.flatMap(ch => ch.points)).sort(), [...ids].sort());
    assert.deepEqual(domains.flatMap(card => card.points).sort(), [...ids].sort());
    assert.deepEqual(blocks.flatMap(block => block.points).sort(), [...ids].sort());
    assert.equal(domains.length, cards);
    assert.equal(d.length, edgeCount);
    assert.equal(Object.values(t).flatMap(p => p.unlocks).length, edgeCount);
    assert.equal(Object.values(t).reduce((sum, p) => sum + p.courseCount, 0), courseCount);
    for (const topic of ids) {
      assert.deepEqual(t[topic].courses, []);
      assert.ok(paths.includes('/knowledge/' + topic));
    }
  }
  assert.equal(Object.values(knowledge).filter(p => p.courseCount).length, 188);
  assert.equal(Object.values(knowledge).filter(p => !p.courseCount).length, 199);
  assert.equal(subjects.math.map_data.blocks.reduce((n, entry) => n + entry.score, 0), 120);
  assert.deepEqual(subjects.math.map_data.v[0].chapters.slice(0, 2).map(c => c.name), ['有理数', '整式']);
  assert.equal(subjects.math.map_data.v[0].chapters[0].points[0], 'mt_7a_ch1_001');
  assert.deepEqual(subjects.physics.tree_subjects.map(s => s.name), ['数学', '物理', '化学']);
  assert.equal(subjects.math.default_view, 'path');
  assert.equal(subjects.chemistry.default_view, 'book');
});

test('保留教材的两条辅助诊断，不把它们并入驾驶舱关系', () => {
  const { subjects, knowledge } = buildCatalog(empty, []);
  const edges = Object.values(subjects).flatMap(s => s.map_data.d);
  assert.equal(edges.filter(e => e.s === 'hard').length, 295);
  assert.equal(edges.filter(e => e.s === 'soft').length, 74);
  assert.deepEqual(subjects.math.map_data.auxiliary.map(e => [e.a, e.b, e.s]).sort(), [
    ['mt_7b_ch8_001', 'mt_9a_ch21_002', 'soft'], ['mt_8b_ch22_001', graph, 'soft'],
  ]);
  assert.ok(!knowledge[graph].pre.includes('mt_8b_ch22_001'));
  assert.ok(knowledge[graph].pre.includes(concept));
  assert.ok(knowledge[concept].unlocks.includes(graph));
});

test('同名点按 ID 独立，后续关系从原始数据读取，悬空、重复和环阻断生成', () => {
  const topics = structuredClone(source.topics);
  const [a, b] = topics;
  a.name = b.name;
  a.unlocks = [];
  const result = buildCatalog({ ...empty, topics }, []);
  assert.equal(result.knowledge[a.id].name, result.knowledge[b.id].name);
  assert.deepEqual(result.knowledge[a.id].unlocks, []);
  assert.throws(() => buildCatalog({ ...empty, topics: [...topics, a] }, []), /重复/);
  a.unlocks = ['missing'];
  assert.throws(() => buildCatalog({ ...empty, topics }, []), /悬空/);
  a.unlocks = [b.id];
  b.unlocks = [a.id];
  assert.throws(() => buildCatalog({ ...empty, topics }, []), /环/);
});

function sample() {
  return {
    ...empty,
    mounts: [{ topic: graph, items: [id], references: [] }],
    manifest: { published: [id], replacements: [], unmounted: [] },
    contents: [{ slot: 'math/2026/1', items: [id] }],
    slices: [{ slot: 'math/2026/1', asset: 'example' }],
  };
}

test('一题挂多点后，知识、驾驶舱、年卷、分问和路径同步派生，两次生成一致', () => {
  const data = sample();
  const item = { ...all.find(item => item.id === id), parts: [{ id: 'p1' }, { id: 'p2' }] };
  const before = buildCatalog(data, [item]);
  data.mounts.push({ topic: concept, items: [id], references: [] });
  const result = buildCatalog(data, [item]);
  assert.equal(JSON.stringify(result), JSON.stringify(buildCatalog(data, [item])));
  assert.deepEqual(before.solveTopics['math/2026/1'], [graph]);
  assert.deepEqual(result.solveTopics['math/2026/1'], [graph, concept]);
  assert.deepEqual(result.knowledge[concept].courses, [id]);
  assert.deepEqual(result.cockpit.math.points.find(p => p.id === concept).courses, [id]);
  assert.deepEqual(result.parts[id], ['p1', 'p2']);
  assert.deepEqual(result.slices['math/2026/1'], ['example']);
  assert.ok(result.paths.includes('/solve/2026/1'));
  assert.ok(result.paths.includes('/item/' + id));
});

test('下架不产生入口，替代链指向已发布的资源，文件存在不自动上架', () => {
  const data = sample();
  data.manifest.published = [];
  const off = buildCatalog(data, all);
  assert.deepEqual(off.knowledge[graph].courses, []);
  assert.deepEqual(off.solveTopics, {});
  assert.deepEqual(off.slices, {});
  assert.ok(!off.paths.some(p => p.startsWith('/item/') || p.startsWith('/solve/')));
  data.manifest.published = [id];
  data.manifest.replacements = [['v1', 'v2'], ['v2', id]];
  data.mounts[0].items = ['v1'];
  data.contents[0].items = ['v2'];
  const updated = buildCatalog(data, all);
  assert.deepEqual(updated.knowledge[graph].courses, [id]);
  assert.deepEqual(updated.solveTopics['math/2026/1'], [graph]);
  assert.deepEqual(updated.paths.filter(p => p.startsWith('/item/')), ['/item/' + id]);
});

test('拦截重复、无归属、跨学科、冲突、替代环及缺失文件', () => {
  const data = sample();
  const record = data.mounts[0];
  const compile = changes => buildCatalog({ ...data, ...changes }, all);
  assert.throws(() => buildCatalog(data, [...all, all[0]]), /重复/);
  assert.throws(() => buildCatalog(data, []), /缺少/);
  assert.throws(() => compile({ manifest: { published: [id, id], replacements: [] } }), /重复/);
  assert.throws(() => compile({ mounts: [] }), /归属/);
  assert.throws(() => compile({ mounts: [], manifest: { ...data.manifest, unmounted: [{ id, reason: ' ' }] } }), /原因/);
  assert.doesNotThrow(() => compile({ mounts: [], manifest: { ...data.manifest, unmounted: [{ id, reason: '单独诊断' }] } }));
  assert.throws(() => compile({ manifest: { ...data.manifest, unmounted: [{ id, reason: '单独诊断' }] } }), /冲突/);
  assert.throws(() => compile({ mounts: [record, record] }), /重复/);
  assert.throws(() => compile({ mounts: [{ ...record, topic: 'pt_9_ch17_002' }] }), /学科/);
  assert.throws(() => compile({ mounts: [{ ...record, topic: 'unknown' }] }), /悬空/);
  for (const replacements of [[['a', 'b'], ['b', 'a']], [['a', 'b'], ['a', id]], [[id, 'a']]]) {
    assert.throws(() => compile({ manifest: { published: [id], replacements } }), /替代/);
  }
});

test('地图仅列可见题，不发复测、答案、历史素材或学情，双宿主共用入口', async () => {
  const { catalog, items, bank, drills } = publish(files);
  assert.ok(Object.keys(catalog.parts).length);
  assert.ok(Object.keys(catalog.figures).length);
  assert.ok(catalog.news.groups.every(group => group.count === group.titles.length));
  assert.equal(items.length + bank.length + drills.length, 223);
  const call = (key, user = randomUUID(), method = 'GET') => handleRequest(
    new Request('http://localhost/api/me/subjects/' + key + '/map',
      { method, headers: user ? { 'X-Study': user } : {} }), null, catalog);
  assert.equal((await call('math', '')).status, 401);
  assert.equal((await call('math', 'bad')).status, 400);
  assert.equal((await call('unknown')).status, 404);
  assert.equal((await call('constructor')).status, 404);
  assert.equal((await call('math', randomUUID(), 'POST')).status, 404);
  for (const [key, name] of [['math', 'math'], ['physics', 'physics'], ['phys', 'physics'],
    ['chem', 'chemistry'], ['chemistry', 'chemistry']]) {
    const response = await call(key);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const map = await response.json();
    assert.equal(map.subject_id, name);
    assert.deepEqual(map.knowledge_page_ids, Object.keys(map.map_data.t));
    assert.doesNotMatch(JSON.stringify(map), /"answer"|"steps"|"model"|"stem"|"references"|"events"/);
    assert.deepEqual(map, await (await call(name)).json());
  }
  const visible = Object.values(catalog.knowledge).flatMap(p => p.courses);
  assert.deepEqual(visible.sort(), all.filter(i => i.practice.purpose !== 'retest').map(i => i.id).sort());
});
