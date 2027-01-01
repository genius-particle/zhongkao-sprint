import { repoPath } from '../../scripts/paths.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { text } from 'node:stream/consumers';
import { dirname, join } from 'node:path';
import { check, files } from '../../scripts/check.mjs';
import { server } from '../../scripts/server.mjs';

test('清单只放行本工作树的 Git 指针，拒绝伪造文件、链接和额外文件', t => {
  mkdirSync(repoPath('.local'), { recursive: true });
  const tmp = mkdtempSync(repoPath('.local/sprint-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 12, retryDelay: 150 }));
  const repo = join(tmp, 'repo');
  const tree = join(tmp, '工作树');
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, 'worktree', 'add', '-q', '--orphan', tree]);
  for (const file of files) {
    mkdirSync(dirname(join(tree, file)), { recursive: true });
    copyFileSync(repoPath(file), join(tree, file));
  }
  check(tree, true);
  assert.throws(() => check(tree), /清单外/);

  const local = join(tree, '.local');
  symlinkSync(join(repo, '.git'), local, 'junction');
  assert.throws(() => check(tree, true), /清单外/);
  unlinkSync(local);

  const extra = join(tree, 'extra');
  writeFileSync(extra, '');
  assert.throws(() => check(tree, true), /清单外/);
  unlinkSync(extra);

  const pointer = join(tree, '.git');
  unlinkSync(pointer);
  writeFileSync(pointer, 'gitdir: ' + join(repo, '.git'));
  assert.throws(() => check(tree, true), /清单外/);
  writeFileSync(pointer, 'fake');
  assert.throws(() => check(tree, true), /清单外/);
  unlinkSync(pointer);
  symlinkSync(join(repo, '.git'), pointer, 'junction');
  assert.throws(() => check(tree, true), /清单外/);
});

let base;
before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

function answer(id, given, headers = {}) {
  return fetch(base + '/api/grade', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ id, given }),
  });
}

test('SQLite 练习接口不直接返回答案和讲解', async () => {
  assert.equal((await fetch(base + '/server.mjs')).status, 404);
  const today = await (await fetch(base + '/api/today')).json();
  assert.deepEqual(today.map(task => task.name), ['辨别一次函数与正比例函数', '由点求解析式', '判断增减性']);
  assert.doesNotMatch(JSON.stringify(today), /"answer"|"steps"|"model"|"note"|"author"/);
  for (const question of today.flatMap(task => task.questions)) {
    assert.equal(question.provenance, '来源：原创练习，八年级下册');
  }
});

test('逐组答错、订正、换题复测，空白不算答错', async () => {
  const today = await (await fetch(base + '/api/today')).json();
  const solutions = { '辨别一次函数与正比例函数': ['A', 'B'], '判断增减性': ['C', '2'], '由点求解析式': ['A', '-5'] };
  for (const task of today) {
    const headers = { 'X-Study': crypto.randomUUID() };
    const [exercise] = task.questions;
    assert.equal(task.questions.length, 1);
    const wrong = await (await answer(exercise.id, 'D')).json();
    assert.equal(wrong.result, 'wrong');
    assert.ok(wrong.steps.length);
    const [first, next] = solutions[task.name];
    assert.equal((await (await answer(exercise.id, 'D', headers)).json()).result, 'wrong');
    assert.equal((await (await answer(exercise.id, first, headers)).json()).result, 'ok');
    for (const file of readdirSync(repoPath('drills'))) {
      const item = JSON.parse(readFileSync(repoPath('drills/' + file)));
      if (item.practice.skill !== task.name) continue;
      const a = item.model.answer;
      const given = String(a.key ?? a.accept?.[0] ?? a.value ?? a.expr);
      assert.equal((await (await answer(item.id, given, headers)).json()).result, 'ok');
    }
    const after = await (await fetch(base + '/api/today', { headers })).json();
    const retest = after.find(row => row.name === task.name).questions[1];
    assert.notEqual(exercise.id, retest.id);
    assert.equal((await answer(retest.id, next)).status, 400);
    assert.equal((await (await answer(retest.id, '', headers)).json()).result, 'unreadable');
    assert.equal((await (await answer(retest.id, next, headers)).json()).result, 'ok');
  }
  assert.equal((await answer('unknown', 'A')).status, 400);
});

function assertHeaders(response, type = 'application/json') {
  assert.equal(response.headers.get('content-type'), type + '; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('content-security-policy'), "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
}

test('SQLite 适配器只处理约定的练习接口', async () => {
  for (const [path, type] of [
    ['/api/today', 'application/json'],
  ]) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    assertHeaders(response, type);
    assert.ok((await response.text()).length);
  }

  for (const [method, path] of [
    ['GET', '/app.mjs'], ['GET', '/'], ['GET', '/api/today?q=1'], ['GET', '/api/today?'], ['GET', '/./api/today'],
    ['GET', '//api/today'], ['GET', '/web/../app.mjs'], ['GET', '/style.css?v=1'],
    ['GET', '/content-v2/math-mt8b-ch23-001-concept-basic.json'],
    ['POST', '/'], ['POST', '/api/today'], ['GET', '/api/grade'], ['TRACE', '/'],
  ]) {
    const response = await new Promise((resolve, reject) => {
      request(base, { method, path }, resolve).on('error', reject).end();
    });
    assert.equal(response.statusCode, 404, method + ' ' + path);
    assert.equal(await text(response), 'null');
  }
});

test('判分区分格式错误、请求过长和媒体类型错误，长度按解码后的字符串计算', async () => {
  const id = 'math-mt8b-ch23-001-concept-basic';
  const body = JSON.stringify({ id, given: 'A'.padEnd(32), note: '题' }).padEnd(2048);
  for (const [status, payload, type = 'application/json'] of [
    [415, body, 'text/plain'], [415, body, 'application/json; charset=utf-8'],
    [400, '{'], [400, 'null'], [400, '\uFEFF' + JSON.stringify({ id, given: 'A' })],
    [400, JSON.stringify({ id, given: 1 })],
    [400, JSON.stringify({ id, given: 'A'.padEnd(33) })], [413, body + ' '], [200, body],
  ]) {
    const response = await fetch(base + '/api/grade', {
      method: 'POST', headers: { 'Content-Type': type }, body: payload,
    });
    assert.equal(response.status, status);
    assertHeaders(response);
    const data = await response.json();
    if (status === 200) assert.equal(data.result, 'ok');
    else assert.equal(data, null);
  }
});

test('理化加练独立判分，刷新后保留推荐和跨日安排', async () => {
  const headers = { 'X-Study': crypto.randomUUID(), 'Content-Type': 'application/json' };
  const task = async () => (await (await fetch(base + '/api/study', { headers })).json())
    .tasks.find(t => t.questions[0].id === 'phys-motion-basic');
  for (const [partId, given, expected] of [['p1', '9', 'wrong'], ['p1', '3', 'ok'], ['p2', '2.4', 'ok']]) {
    const response = await fetch(base + '/api/grade', {
      method: 'POST', headers, body: JSON.stringify({ id: 'phys-motion-basic', partId, given }),
    });
    assert.equal((await response.json()).result, expected);
  }
  assert.equal((await task()).recoveryId, 'phys-motion-recovery');
  assert.equal((await task()).questions[1].id, 'phys-motion-retest');
  assert.equal((await (await answer('phys-motion-recovery', '5.4', headers)).json()).result, 'ok');
  const after = await task();
  assert.equal(after.stage, 'next');
  assert.equal(after.level, 'independent');
  assert.ok(!after.questions.some(q => q.stage));
});

test('本地 SQLite 接口分开保存计划设置和学习记录', async () => {
  const headers = { 'Content-Type': 'application/json', 'X-Study': crypto.randomUUID() };
  const study = async () => (await fetch(base + '/api/study', { headers })).json();
  const post = (path, body) => fetch(base + '/api/' + path, {
    method: 'POST', headers, body: JSON.stringify(body),
  });
  assert.equal((await study()).settings.budget, 40);
  const settings = { budget: 60, goals: { chemistry: { target: 50 } } };
  assert.equal((await post('settings', settings)).status, 200);
  const item = (await study()).plan.items[0];
  await post('grade', { id: item.id, given: 'A' });
  const after = await study();
  assert.equal(after.archive.attempts, 1);
  assert.equal(after.plan.items.length, 7);
  assert.deepEqual(new Set(after.plan.items.map(i => i.subject)), new Set(['math', 'physics', 'chemistry']));
  assert.deepEqual(after.settings, settings);
  await post('reset', {});
  assert.equal((await study()).archive.attempts, 0);
  assert.deepEqual((await study()).settings, settings);
});

test('重置学档使旧页面的时长、位置和讲解请求失效，作答编号不复用', async () => {
  const user = crypto.randomUUID();
  const headers = { 'X-Study': user, 'Content-Type': 'application/json' };
  const study = async () => (await fetch(base + '/api/study', { headers })).json();
  const post = (path, data, revision = 0) => fetch(base + '/api/' + path, {
    method: 'POST', headers: { ...headers, 'X-Study-Revision': String(revision) }, body: JSON.stringify(data),
  });
  const id = 'math-mt8b-ch23-002-slope-basic';
  const attempt = snapshot => snapshot.tasks.flatMap(t => t.questions).find(q => q.id === id).attemptId;
  const end = Date.now();
  const span = { id, start: end - 15000, end };
  assert.equal((await post('position', { id })).status, 200);
  assert.equal((await post('time', span)).status, 200);
  assert.equal((await study()).archive.studyDays, 0);
  assert.equal((await post('explain', { id, mode: 'hint' })).status, 200);
  assert.equal((await post('position', { id, step: 1 })).status, 400);
  await post('grade', { id, given: 'A' });
  const step = { id, mode: 'step', attemptId: attempt(await study()) };
  assert.equal((await post('explain', step)).status, 200);
  assert.equal((await post('position', { id, step: 2 })).status, 200);
  assert.equal((await study()).resume.step, 2);
  assert.equal((await post('reset', {})).status, 200);
  const { revision } = await study();
  assert.ok(revision > 0);
  assert.equal((await post('grade', { id, given: 'B' }, revision)).status, 200);
  for (const [path, payload] of Object.entries({
    position: { id }, time: span, grade: { id, given: 'B' }, explain: step, reset: {},
  })) assert.equal((await post(path, payload)).status, 409, path);
  assert.equal((await post('explain', step, revision)).status, 400);
  const fresh = await study();
  assert.ok(attempt(fresh) > step.attemptId);
  assert.equal(fresh.archive.attempts, 1);
  assert.equal(fresh.archive.helped, 0);
  assert.equal(fresh.resume, null);
  assert.equal(fresh.time.totalSeconds, 0);
});
