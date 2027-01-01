import { repoUrl } from '../../scripts/paths.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { publish } from '../../catalog/catalog.mjs';
import concepts from '../../catalog/concepts.json' with { type: 'json' };
import lessons from '../../catalog/lessons.json' with { type: 'json' };
import { createPractice } from '../../shared/runtime/practice.mjs';
import { handleRequest } from '../../shared/runtime/http.mjs';

function read(folder) {
  const dir = new URL('./' + folder + '/', repoUrl);
  return readdirSync(dir).filter(f => f.endsWith('.json'))
    .map(f => JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
}
const { items, drills, bank, catalog } = publish({ items: read('content-v2'), drills: read('drills'), bank: read('bank') });
const graph = 'mt_8b_ch23_002';
const user = randomUUID();
const path = '/api/me/knowledge/';
const lesson = '/api/lesson';
function fixture() {
  let now = new Date('2027-03-03T01:00:00Z');
  const practice = createPractice(items, new Map(), () => now, drills, bank);
  const send = (path, body, id = user) => handleRequest(new Request('http://localhost' + path, {
    method: body ? 'POST' : 'GET', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(id && { 'X-Study': id }) },
  }), practice, catalog);
  const get = async topic => (await send(path + topic)).json();
  return { practice, send, get, advance() { now = new Date(+now + 86400000); } };
}

test('知识详情逐点核对教材、概念、目标、关系与公开练习，匿名及越界请求被拒', async () => {
  const { send, get, practice } = fixture();
  assert.equal((await send(path + graph, undefined, '')).status, 401);
  assert.equal((await send(path + 'constructor')).status, 404);
  const ids = catalog.knowledgePages;
  assert.deepEqual(Object.keys(concepts).sort(), [...ids].sort());
  assert.deepEqual(Object.keys(lessons).sort(), practice.study(user).knowledge.topics.map(t => t.id).sort());
  const hidden = [...items, ...drills, ...bank].filter(i => i.practice.retest_stage);
  for (const id of ids) {
    const entry = await get(id);
    const point = catalog.knowledge[id];
    assert.equal(entry.id, id);
    assert.ok(entry.concept && entry.goal && entry.vol && entry.domain);
    assert.deepEqual(entry.before.map(p => p.id), [...point.pre, ...point.auxiliary]);
    assert.deepEqual(entry.after.map(p => p.id), point.unlocks);
    assert.ok([...entry.before, ...entry.after].every(p => p.name));
    assert.deepEqual([...entry.practice, ...entry.related].map(d => d.id).sort(), [...point.courses].sort());
    if (entry.lesson) assert.ok(entry.lesson.hint && entry.lesson.steps.length >= 2);
    const raw = JSON.stringify(entry);
    assert.ok(!hidden.some(i => raw.includes(i.id)));
  }
});

test('只有关联短题时，作答不改变任何专项技能', async () => {
  const { get, practice } = fixture();
  const point = 'mt_7b_ch9_001';
  const first = await get(point);
  assert.equal(first.practice.length, 0);
  assert.equal(first.related.length, 1);
  const before = practice.study(user).tasks;
  assert.equal(practice.grade({ id: first.related[0].id, given: 'A' }, user).result, 'ok');
  assert.deepEqual(practice.study(user).tasks, before);
  assert.deepEqual((await get(point)).masteries, {});
});

test('看课、步进、求助和完成只改变本人接触证据，重置后拒绝旧进度', async () => {
  const { practice, send, get } = fixture();
  const before = practice.study(user);
  const record = (kind, step) => send(lesson, { topic: graph, kind, step });
  assert.equal((await record('complete', 3)).status, 400);
  assert.equal((await send(lesson, { topic: 'mt_7b_ch9_001', kind: 'start', step: 1 })).status, 400);
  for (const [kind, step] of [['start', 1], ['help', 1], ['step', 2], ['step', 3], ['complete', 3]]) {
    assert.equal((await record(kind, step)).status, 200);
    assert.equal((await get(graph)).progress.step, step);
  }
  const after = practice.study(user);
  assert.deepEqual(after.tasks, before.tasks);
  // 课件动作进入学档动态：五条按写入倒序，题号与真实步号对应。
  const expected = [['complete', 3], ['step', 3], ['step', 2], ['help', 1], ['start', 1]]
    .map(([action, step]) => ({ action, step, lessonTopic: graph, name: graph, kind: 'lesson',
      at: '2027-03-03T01:00:00.000Z' }));
  assert.deepEqual(after.archive.events, expected);
  assert.deepEqual(after.archive.recent, expected);
  // 除两份同源动态外，整份学档与看课前全等。
  assert.deepEqual({ ...after.archive, events: [], recent: [] }, before.archive);
  assert.equal(after.knowledge.lessons[graph].completed, true);
  assert.equal(after.knowledge.lessons[graph].helped, true);
  const other = practice.study(randomUUID());
  assert.deepEqual(other.knowledge.lessons, {});
  assert.deepEqual(other.archive.events, []);
  assert.deepEqual(other.archive.recent, []);
  practice.reset(user);
  assert.equal((await record('start', 1)).status, 409);
  assert.deepEqual(practice.study(user).knowledge.lessons, {});
  assert.deepEqual(practice.study(user).archive.events, []);
  assert.deepEqual(practice.study(user).archive.recent, []);
});

test('同考点技能分开排期，错题可定位，跨日仅返回已开放的复测', async () => {
  const { practice, get, advance } = fixture();
  const slope = 'math-mt8b-ch23-002-slope-basic';
  const intercept = 'math-mt8b-ch23-002-intercept-basic';
  assert.equal(practice.grade({ id: slope, given: 'C' }, user).result, 'ok');
  assert.equal(practice.grade({ id: intercept, given: '-2' }, user).result, 'wrong');
  const { masteries, mistakes } = await get(graph);
  assert.equal(masteries['判断增减性'].due, '2027-03-04');
  assert.equal(masteries['判断增减性'].dueItem, null);
  assert.equal(masteries['辨认截距与平移'].level, 'guided');
  assert.equal(masteries['辨认截距与平移'].due, null);
  assert.equal(mistakes[0].id, intercept);
  advance();
  const next = await get(graph);
  assert.equal(next.masteries['判断增减性'].dueItem, 'math-mt8b-ch23-002-slope-next');
  assert.equal(next.masteries['辨认截距与平移'].dueItem, null);
});
