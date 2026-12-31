import { repoPath } from '../../scripts/paths.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createPractice } from '../../shared/runtime/practice.mjs';
import { handleRequest } from '../../shared/runtime/http.mjs';

function client() {
  const id = crypto.randomUUID(), store = new Map();
  const bank = ['basic', 'retest', 'next'].map(s => JSON.parse(readFileSync(repoPath('bank/phys-motion-' + s + '.json'))));
  return async (route = 'attempts', input, code = input ? 201 : 200, user = id, rev = 0) => {
    const response = await handleRequest(new Request('http://localhost/api/' + (route.startsWith('/') ? route.slice(1) : 'me/' + route), {
      method: input ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(user && { 'x-study': user }), 'x-study-revision': String(rev) },
      body: input && JSON.stringify(input),
    }), createPractice([], store, undefined, [], bank));
    assert.equal(response.status, code, route + ' ' + JSON.stringify(input));
    return response.json();
  };
}

test('逐题与通用作答复算，错题号、分问、未开放题和重放不增加成绩', async () => {
  const request = client();
  const item = 'phys-motion-basic';
  const path = 'items/' + item + '/attempts';
  const answer = { item_id: item, part_id: 'p1', requestId: crypto.randomUUID(), given: '4', result: 'ok', correct: true };
  await request('attempts', undefined, 401, '');
  await request(path, answer, 401, '');
  await request('attempts', { ...answer, item_id: 'phys-motion-next' }, 404);
  await request(path, { ...answer, item_id: 'phys-motion-retest' }, 400);
  await request(path, { ...answer, part_id: 'p3' }, 400);
  await request(path, { ...answer, part_id: '' }, 400);
  await request(path, { ...answer, given: '??' }, 400);
  assert.deepEqual((await request()).attempts, []);
  const saved = await request(path, answer);
  assert.equal(saved.result, 'wrong');
  assert.equal(saved.grading, 'server');
  assert.equal((await request('attempts', answer)).id, saved.attempt_id);
  await request(path, { ...answer, part_id: 'p2' }, 400);
  await request(path, { ...answer, grading: 'self', ok: true }, 400);
  await request('/grade', { id: item, partId: 'p1', given: '4', requestId: answer.requestId }, 200);
  assert.equal((await request()).attempts.length, 1);
  const right = await request('attempts', { item_id: item, part_id: 'p1', given: '3', result: 'wrong' });
  assert.equal(right.result, 'ok');
  const final = await request(path, { part_id: 'p2', given: '2.4' });
  assert.deepEqual(final.progress.states, ['ok', 'ok']);
  assert.equal((await request('/study')).archive.attempts, 3);
  await request('/reset', {}, 200);
  assert.deepEqual((await request()).attempts, []);
  await request(path, answer, 409);
});

test('来源隔离，最近一百次按提交顺序显示，换档后没有他人的记录', async () => {
  const request = client();
  const input = { item_id: 'phys-motion-basic', part_id: 'p1', grading: 'client', correct: true,
    grader: 'shared-grade-kernel', source: 'practice', user_id: crypto.randomUUID() };
  await request('attempts', { ...input, grading: 'other' }, 400);
  const first = await request('attempts', input);
  assert.notEqual(first.user_id, input.user_id);
  const self = await request('items/phys-motion-basic/attempts', { ...input, grading: 'self', ok: false });
  assert.equal(self.result, 'wrong');
  for (const result of ['ok', 'wrong', 'stuck', 'skip']) {
    assert.equal((await request('attempts', { ...input, result })).result, result);
  }
  const rows = (await request()).attempts;
  assert.deepEqual(rows.map(v => v.grading), ['client', 'client', 'client', 'client', 'self', 'client']);
  assert.ok(rows.every(v => v.grader !== 'shared-grade-kernel'));
  assert.equal((await request('/study')).archive.attempts, 0);
  assert.equal((await request('/study')).archive.independent, 0);
  const rid = crypto.randomUUID();
  for (let i = 0; i < 101; i++) {
    await request('attempts', { ...input, given: String(i), requestId: i ? crypto.randomUUID() : rid });
  }
  await request('attempts', { ...input, given: '0', requestId: rid });
  assert.deepEqual((await request()).attempts.map(r => r.given), Array.from({ length: 100 }, (_, i) => String(100 - i)));
  await request('/grade', { id: input.item_id, partId: 'p1', given: '3', requestId: rid }, 400);
  assert.deepEqual((await request('attempts', null, 200, input.user_id)).attempts, []);
});

test('使用帮助的首问与后问分别重算，整题完成不计独立通过', async () => {
  const request = client();
  const item_id = 'phys-motion-basic';
  await request('attempts', { item_id, part_id: 'p1', assisted: true, given: '3' });
  await request('attempts', { item_id, part_id: 'p2', given: '2.4' });
  const { archive, tasks, review } = await request('/study');
  assert.equal(archive.independent, 0);
  assert.equal(archive.todayCompleted, 1);
  assert.equal(tasks[0].level, 'guided');
  assert.equal(review.summary.independent, 0);
  assert.equal(review.parts.independent, 0);
  assert.equal(review.parts.completed, 1);
});

test('作图仅按笔点判方向、长度和接线，辅助点与客户端答案声明不能替代', async () => {
  const request = client();
  await request('items/lab-force', undefined, 401, '');
  const before = await request('items/lab-force');
  assert.doesNotMatch(JSON.stringify(before), /strokes|angleTol|explanation/);
  const draw = (id, points, code) => request('items/lab-' + id + '/attempts', { given: JSON.stringify(points), correct: true }, code);
  await draw('force', { A: [0, -3] }, 400);
  await draw('force', { P: [1] }, 400);
  await draw('force', { P: ['1', -2] }, 400);
  await draw('force', { P: [{ toString: null }, -2] }, 400);
  await draw('force', { P: [0, -1000] }, 400);
  assert.equal((await request()).attempts.length, 0);
  for (const [point, result] of [
    [[0, 3], 'wrong'], [[0, -1.99], 'wrong'], [[0, -2], 'ok'], [[0.2, -3], 'ok'], [[0.3, -3], 'wrong'],
  ]) assert.equal((await draw('force', { A: [1, 1], P: point })).result, result);
  for (const [point, result] of [
    [[2, -2], 'ok'], [[2.2, -2], 'ok'], [[2, -2.24], 'ok'], [[2, -2.26], 'wrong'], [[-2, -2], 'wrong'],
  ]) assert.equal((await draw('wire', { P: point })).result, result);
  assert.equal((await request('items/lab-wire')).last.result, 'wrong');
  assert.equal((await request('items/lab-wire', undefined, 200, crypto.randomUUID())).last, undefined);
});

test('选择、多解、文字、极值、数值容差与符号等价共用服务端判分', async () => {
  const request = client();
  for (const [id, right, wrong, invalid] of [
    ['choice', ['CA', 'ac'], ['B', 'A'], ['?', 'AA']],
    ['roots', ['3,-2', '-2，3'], ['3', '-3,2'], ['', '3,', 'abc', '3/0,2']],
    ['text', ['二氧化碳', ' 二氧化碳气体 '], ['氧气'], [' ']],
    ['area', ['16', '4^2'], ['4'], ['-+?']],
    ['value', ['1/3', '0.334'], ['0.335'], ['3/0', 'abc']],
    ['symbol', ['2*x+6', '2(x+3)'], ['2*x+3', '2.0*(x+3)'], ['2*(', '2.0*(', '3.14+?']],
  ]) {
    const submit = (given, status) => request('attempts', { item_id: 'lab-' + id, given }, status);
    for (const given of right) assert.equal((await submit(given)).result, 'ok', id + given);
    for (const given of wrong) assert.equal((await submit(given)).result, 'wrong', id + given);
    const before = (await request()).attempts.length;
    for (const given of invalid) await submit(given, 400);
    assert.equal((await request()).attempts.length, before);
  }
});

test('原创精确分数题：提交数据开不了练习口径，小数判错后订正取精确式，对照单元照旧', async () => {
  const bank = readdirSync(repoPath('bank')).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(repoPath('bank/' + f), 'utf8')));
  const exactItems = bank.filter(item => (item.parts ?? [item]).some(p => p.model?.answer?.input?.exact === true));
  assert.equal(exactItems.length, 8);
  const control = bank.find(item => !item.parts && item.model?.answer?.kind === 'value' &&
    !item.model.answer.input.exact && item.model.answer.input.placeholder?.includes('分数'));
  assert.ok(control);
  const store = new Map();
  const service = createPractice([], store, undefined, [], bank);
  const call = async (route, input, who, code = 200) => {
    const response = await handleRequest(new Request('http://localhost/api/' + (route === 'attempts' ? 'me/attempts' : route), {
      method: input ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(who && { 'x-study': who }) },
      body: input && JSON.stringify(input),
    }), service);
    assert.equal(response.status, code, route + ' ' + JSON.stringify(input));
    return response.json();
  };
  // 只对当日对学习者可见的题提交（与真实入口一致）
  const user = crypto.randomUUID();
  const visible = new Set((await call('study', undefined, user)).tasks.flatMap(t => t.questions)
    .concat((await call('study', undefined, user)).drills).map(q => q.id));
  const item = exactItems.find(row => visible.has(row.id));
  assert.ok(item, '精确分数题应在对当日可见');
  const a = (item.parts ?? [item])[0].model.answer;
  const rid = () => crypto.randomUUID();
  // 小数与近似展开判错；提交体里带 practice 字段开不开不了也关不掉练习口径
  for (const extra of [{}, { practice: false }, { practice: true }]) {
    assert.equal((await call('grade', { id: item.id, given: String(a.value), requestId: rid(), ...extra }, user)).result, 'wrong');
  }
  // 空白仍按原口径读出不来不记学档；超长 400
  assert.equal((await call('grade', { id: item.id, given: '' }, user)).result, 'unreadable');
  await call('grade', { id: item.id, given: a.expr.padStart(33) }, user, 400);
  assert.equal((await call('attempts', undefined, user)).attempts.length, 3);
  // 求助只记求助事件，不动判分记录
  assert.ok(await call('help', { id: item.id, kind: 'hint' }, user));
  assert.equal((await call('attempts', undefined, user)).attempts.length, 3);
  // 错后订正取精确式记对；换账户无这些记录
  assert.equal((await call('grade', { id: item.id, given: a.expr, requestId: rid(), practice: false }, user)).result, 'ok');
  assert.equal((await call('attempts', undefined, user)).attempts.length, 4);
  assert.deepEqual((await call('attempts', undefined, crypto.randomUUID())).attempts, []);
  // 对照单元（普通可用分数题）在练习口径下行为不变，提交体开不开练习字段都一样；
  // 答对后不能再交不同作答（既有规则），故对/错样本分账户验证
  if (visible.has(control.id)) {
    const ca = control.model.answer;
    const wrongUser = crypto.randomUUID();
    assert.equal((await call('grade', { id: control.id, given: String(ca.value + 1), requestId: rid() }, wrongUser)).result, 'wrong');
    assert.equal((await call('grade', { id: control.id, given: String(ca.value), requestId: rid(), practice: true }, wrongUser)).result, 'ok');
    const okUser = crypto.randomUUID();
    assert.equal((await call('grade', { id: control.id, given: ca.expr, requestId: rid(), practice: true }, okUser)).result, 'ok');
    assert.equal((await call('grade', { id: control.id, given: String(ca.value), requestId: rid() }, okUser)).result, 'ok');
  }
});
