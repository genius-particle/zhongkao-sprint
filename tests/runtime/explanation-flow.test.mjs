import { repoUrl, repoPath } from '../../scripts/paths.mjs';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { assemblePractice, createPractice } from '../../shared/runtime/practice.mjs';
import { handleRequest } from '../../shared/runtime/http.mjs';

const dir = new URL('./content-v2/', repoUrl);
const items = readdirSync(dir).filter(file => file.endsWith('.json'))
  .map(file => JSON.parse(readFileSync(new URL(file, dir), 'utf8')));
const slope = 'math-mt8b-ch23-002-slope-';
const id = slope + 'next';
const transfer = slope + 'transfer';
const user = 'student-one';
const hint = { id, mode: 'hint' };
const step = attemptId => ({ id, mode: 'step', attemptId });

test('讲解接口只允许本人本问最近一次判分，拒绝改变作答和越权参数', async () => {
  const store = new Map();
  const student = crypto.randomUUID();
  const bank = readdirSync(repoPath('bank')).filter(name => name.endsWith('.json'))
    .map(name => JSON.parse(readFileSync(repoPath('bank/' + name))));
  const practice = createPractice(items, store, undefined, [], bank);
  const id = 'phys-motion-basic';
  const send = (body, account = student) => handleRequest(new Request('http://localhost/api/explain', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Study': account },
    body: JSON.stringify(body),
  }), practice);
  const submit = given => practice.grade({ id, partId: 'p1', given }, student);
  assert.equal(submit('4').result, 'wrong');
  const old = store.get(student).at(-1).id;
  assert.equal(submit('5').result, 'wrong');
  const input = { id, partId: 'p1', mode: 'step', attemptId: store.get(student).at(-1).id };
  const before = structuredClone(store.get(student));
  for (const params of [{ partId: 'p2' }, { attemptId: old }, { given: '3' }, { result: 'ok' },
    { mode: 'submit' }, { id: 'phys-motion-transfer' }, { user: student }, { provider: 'invalid' }]) {
    assert.equal((await send({ ...input, ...params })).status, 400);
  }
  assert.equal((await send(input, crypto.randomUUID())).status, 400);
  assert.deepEqual(store.get(student), before);
  const response = await send(input);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const output = await response.json();
  assert.equal(output.source, 'standard');
  assert.ok(output.steps.length);
  assert.deepEqual(store.get(student).filter(e => e.result), before);
  assert.equal(store.get(student).at(-1).kind, 'step');
});

function session() {
  const store = new Map();
  const calls = [];
  const open = day => assemblePractice({
    items, store, drills: [], bank: [], graphFor: () => undefined,
    clock: () => new Date(Date.UTC(2027, 0, day - 1, 16)),
    explanation: {
      enabled: true,
      generate(input) {
        calls.push(structuredClone(input));
        return { kind: input.mode === 'hint' ? 'compare-points' : 'negative-slope' };
      },
    },
  });
  const first = open(1);
  assert.deepEqual(first.grade({ id: slope + 'basic', given: 'C' }, user), { result: 'ok' });
  return { store, calls, open, first, second: open(2) };
}

function task(service) {
  return service.today(user).find(t => t.name === '判断增减性');
}

function wrong(service) {
  assert.deepEqual(service.grade({ id, given: 'A' }, user), { result: 'wrong' });
  return step(task(service).questions.find(q => q.id === id).attemptId);
}

test('未到期不能按题号获取提示或详解，第 2 天提示不泄题且重试只记一次求助', async () => {
  const { store, calls, first, second, open } = session();
  const before = structuredClone(store);
  assert.equal(task(first).due, '2027-01-02');
  assert.equal(task(second).dueItem, id);
  for (const request of [hint, step(1)]) {
    assert.equal(await first.explainAttempt(user, request), null);
    assert.equal(await second.explainAttempt(user, { ...request, id: transfer }), null);
  }
  assert.equal(await second.explainAttempt(user, step(1)), null);
  assert.equal(await second.explainAttempt(user, { ...hint, attemptId: 1 }), null);
  assert.deepEqual(store, before);
  assert.deepEqual(calls, []);

  const output = await second.explainAttempt(user, hint);
  assert.deepEqual(output, { source: 'fixture', steps: ['从左到右看这两个点：当 $x$ 从 $2$ 变到 $6$，纵坐标怎样变化？'] });
  assert.deepEqual(await open(2).explainAttempt(user, hint), output);
  assert.deepEqual(calls, [{ mode: 'hint' }]);
  assert.deepEqual(store.get(user).map(e => e.kind), [undefined, 'hint']);
  assert.equal(second.grade({ id, given: 'B' }, user).result, 'ok');
  assert.equal(task(open(3)).level, 'independent');
  assert.equal(task(open(3)).stage, 'next');
});

test('只接受本人本题最新的服务端作答，拒绝冒用、错版和客户端补传的判分', async () => {
  const { store, calls, first, second } = session();
  const request = wrong(second);
  const other = 'student-two';
  first.grade({ id: slope + 'basic', given: 'C' }, other);
  assert.equal(second.today(other).find(t => t.name === '判断增减性').dueItem, id);
  const before = structuredClone(store);
  assert.equal(await second.explainAttempt(other, request), null);
  for (const input of [hint, step(1), { id, mode: 'step' }, { ...request, partId: 'a' },
    { ...request, id: transfer }, { ...request, id: slope + 'basic' },
    { ...request, given: 'A' }, { ...request, result: 'wrong' }]) {
    assert.equal(await second.explainAttempt(user, input), null);
  }
  assert.deepEqual(store, before);
  const attempt = store.get(user).at(-1);
  for (const patch of [{ grading: 'client' }, { version: attempt.version + 1 }]) {
    store.set(user, [...before.get(user).slice(0, -1), { ...attempt, ...patch }]);
    const snapshot = structuredClone(store);
    assert.equal(await second.explainAttempt(user, request), null);
    assert.deepEqual(store, snapshot);
  }
  assert.deepEqual(calls, []);
});

test('第 2 天错选增大后仅传模式，跨日重试复用讲解，订正不提升掌握或提前开放迁移题', async () => {
  const { store, calls, second, open } = session();
  const request = wrong(second);
  const attempts = structuredClone(store.get(user));
  const output = await second.explainAttempt(user, request);
  assert.equal(output.source, 'fixture');
  assert.match(output.reason, /选了“增大”/);
  assert.match(output.steps.join(''), /-2.*负数.*减小/);
  assert.match(output.next, /横坐标/);
  assert.deepEqual(store.get(user).slice(0, -1), attempts);
  assert.equal(store.get(user).at(-1).kind, 'step');
  const saved = structuredClone(store);
  const third = open(3);
  assert.deepEqual(await third.explainAttempt(user, request), output);
  assert.deepEqual(store, saved);
  const question = task(third).questions.find(q => q.id === id);
  assert.deepEqual([question.result, question.help, question.reason, question.steps, question.next],
    ['wrong', 'step', output.reason, output.steps, output.next]);
  assert.equal(third.grade({ id, given: 'B' }, user).result, 'ok');
  assert.equal(await third.explainAttempt(user, request), null);
  const state = task(third);
  assert.deepEqual([state.level, state.stage, state.status, state.dueItem], ['independent', 'next', 'missing', null]);
  assert.doesNotMatch(JSON.stringify(state), /slope-transfer|水温/);
  assert.equal(await third.explainAttempt(user, { id: transfer, mode: 'hint' }), null);
  const latest = state.questions.find(q => q.id === id).attemptId;
  assert.deepEqual(await third.explainAttempt(user, step(latest)), {
    source: 'standard', steps: items.find(item => item.id === id).model.steps.map(s => s.say),
  });
  assert.deepEqual(calls, [{ mode: 'step' }]);
});

test('限额用尽后 step 降级到标准讲解，学档不记 AI 讲解且重试不再耗额', async () => {
  const store = new Map();
  const calls = [];
  const open = day => createPractice(items, store, () => new Date(Date.UTC(2027, 0, day - 1, 16)),
    [], [], undefined, { enabled: true, limit: 1,
      generate(input) { calls.push(structuredClone(input));
        return { kind: input.mode === 'hint' ? 'compare-points' : 'negative-slope' }; } });
  const first = open(1);
  assert.deepEqual(first.grade({ id: slope + 'basic', given: 'C' }, user), { result: 'ok' });
  const second = open(2);
  assert.match((await second.explainAttempt(user, hint)).steps[0], /从左到右/);
  const request = wrong(second);
  const standard = { source: 'standard', steps: items.find(item => item.id === id).model.steps.map(s => s.say) };
  assert.deepEqual(await second.explainAttempt(user, request), standard);
  assert.deepEqual(calls, [{ mode: 'hint' }]);
  const record = store.get(user).at(-1);
  assert.equal(record.kind, 'step');
  assert.equal('explanation' in record, false);
  const saved = structuredClone(store);
  assert.deepEqual(await second.explainAttempt(user, request), standard);
  assert.deepEqual(store, saved);
  assert.deepEqual(calls, [{ mode: 'hint' }]);
});

test('生成期间订正或重置后不写回旧讲解', async () => {
  for (const reset of [false, true]) {
    const { store, calls, second } = session();
    const pending = second.explainAttempt(user, wrong(second));
    assert.deepEqual(calls, [{ mode: 'step' }]);
    if (reset) second.reset(user);
    else assert.equal(second.grade({ id, given: 'B' }, user).result, 'ok');
    const before = structuredClone(store);
    assert.equal(await pending, null);
    assert.deepEqual(store, before);
  }
});
