import { repoUrl } from '../../scripts/paths.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { createPractice } from '../../shared/runtime/practice.mjs';

function load(name) {
  const dir = new URL('./' + name + '/', repoUrl);
  return readdirSync(dir).filter(file => file.endsWith('.json')).sort()
    .map(file => JSON.parse(readFileSync(new URL(file, dir), 'utf8')));
}

const items = load('content-v2');
const drills = load('drills');
const bank = load('bank');
const user = 'multipart';

test('一周复习全题重新判分，历史分问不抵扣，关闭选项仍可完成已开始的复习', () => {
  let day = 1;
  const service = createPractice(items, new Map(), () => new Date(Date.UTC(2027, 0, day)), drills, bank);
  const answer = (id, partId, given) => assert.equal(service.grade({ id, partId, given }, user).result, 'ok');
  answer('phys-motion-basic', 'p1', '3');
  answer('phys-motion-basic', 'p2', '2.4');
  day = 8;
  const state = service.saveSettings(user, { budget: 40, goals: {}, weekly: true });
  const task = state.plan.items.find(row => row.kind === 'weekly');
  assert.equal(state.plan.items[0].kind, 'retest');
  assert.equal(task.minutes, 4);
  assert.equal(task.done, false);
  assert.ok(state.plan.minutes <= 40);
  assert.ok(state.drills.find(d => d.id === task.id).parts.every(q => !q.result));
  answer(task.id, 'p1', '3');
  const next = service.saveSettings(user, { budget: 40, goals: {}, weekly: false });
  assert.equal(next.plan.items.find(q => q.id === task.id).done, false);
  answer(task.id, 'p2', '2.4');
  const after = service.study(user);
  assert.equal(after.plan.items.find(q => q.id === task.id).done, true);
  assert.equal(after.archive.independent, 1);
  assert.equal(after.archive.studyDays, 2);
  assert.equal(after.review.summary.independent, 0);
  assert.equal(after.review.parts.independent, 1);
  assert.equal(after.tasks.find(t => t.dueItem === 'phys-motion-next').level, 'independent');
});

test('预算扩大后完成跨档分问，再调低时保留整题完成归属', () => {
  const service = createPractice(items, new Map(), () => new Date('2027-01-01T02:00:00Z'), drills, bank);
  const change = budget => service.saveSettings(user, { budget, goals: {} });
  change(20);
  const ids = ['math-mt8b-ch23-001-concept-basic', 'chem-classification-basic', 'phys-motion-basic'];
  const answer = (id, given, partId) => assert.equal(service.grade({ id, given, partId }, user).result, 'ok');
  answer(ids[0], 'A');
  answer(ids[1], 'C', 'p1');
  answer(ids[1], 'A', 'p2');
  answer(ids[2], '3', 'p1');
  assert.ok(service.study(user).plan.additional.some(row => row.id === ids[2] && !row.done));
  assert.ok(change(40).plan.items.some(row => row.id === ids[2] && !row.done));
  answer(ids[2], '2.4', 'p2');
  const after = change(20);
  assert.deepEqual(after.budgetHistory.at(-1).completed, ids);
  assert.deepEqual(after.plan.completedExtra.map(row => row.id), [ids[2]]);
  assert.deepEqual(after.plan.additional, []);
  assert.equal(after.archive.todayCompleted, 3);
});

function session() {
  const store = new Map();
  let day = 1;
  const clock = () => new Date(Date.UTC(2027, 0, day - 1, 16));
  const open = () => createPractice(items, store, clock, drills, bank);
  const service = open();
  return {
    on(date) { day = date; },
    study: () => open().study(user),
    grade: (id, partId, given, requestId = randomUUID()) =>
      service.grade({ id, partId, given, requestId }, user),
    help: (id, partId, kind) => service.help({ id, partId, kind }, user),
    count: () => store.get(user)?.length ?? 0,
  };
}

function task(state, id) {
  return state.tasks.find(t => t.questions.some(q => q.id === id));
}

function question(state, id) {
  return task(state, id).questions.find(q => q.id === id);
}

function checkCompletion(state, id, done) {
  const rows = [...state.plan.items, ...state.plan.additional].filter(row => row.id === id);
  assert.deepEqual(rows.map(row => row.done), [done]);
  assert.equal(question(state, id).result === 'ok', done);
  assert.equal(state.archive.todayCompleted, Number(done));
}

function hidden(s, id) {
  const item = bank.find(q => q.id === id);
  const payload = JSON.stringify(s.study());
  for (const value of [id, item.stem.text, ...item.parts.map(p => p.model.steps.at(-1).say)]) {
    assert.equal(payload.includes(value), false, value);
  }
  const before = s.count();
  assert.equal(s.grade(id, 'p1', '1'), null);
  assert.equal(s.help(id, 'p2', 'answer'), null);
  assert.equal(s.count(), before);
}

for (const [prefix, basic, next, transfer] of [
  ['phys-motion', ['3', '2.4'], ['160', '2'], ['50', '7.5']],
  ['chem-solution', ['80', '15'], ['4', '16'], ['11', '11', '120']],
]) {
  test(prefix + ' 逐问独立通过，隔日巩固后再隔两日完成变式', () => {
    const s = session();
    const base = prefix + '-basic';
    const follow = prefix + '-next';
    const delayed = prefix + '-transfer';

    function complete(id, answers, level, prior, attempts) {
      const before = question(s.study(), id);
      assert.equal(before.parts.length, answers.length);
      for (const [i, given] of answers.entries()) {
        const partId = 'p' + (i + 1);
        assert.deepEqual(s.grade(id, partId, given), { result: 'ok' });
        const state = s.study();
        const done = i + 1 === answers.length;
        checkCompletion(state, id, done);
        assert.equal(state.archive.attempts, attempts + i + 1);
        assert.equal(state.archive.independent, prior + Number(done));
        assert.equal(question(state, id).parts[i].given, given);
        if (!done) {
          assert.equal(task(state, id).level, level);
          assert.equal(task(state, id).dueItem, id === base ? null : id);
        }
      }
      return task(s.study(), id);
    }

    hidden(s, follow);
    hidden(s, delayed);
    const first = complete(base, basic, 'new', 0, 0);
    assert.deepEqual([first.level, first.stage, first.due], ['independent', 'next', '2027-01-02']);
    hidden(s, follow);
    s.on(2);
    assert.equal(task(s.study(), base).dueItem, follow);
    const second = complete(follow, next, 'independent', 1, basic.length);
    assert.deepEqual([second.level, second.stage, second.due], ['consolidated', 'transfer', '2027-01-04']);
    hidden(s, delayed);
    s.on(3);
    hidden(s, delayed);
    assert.equal(s.study().archive.todayCompleted, 0);
    s.on(4);
    assert.equal(task(s.study(), base).dueItem, delayed);
    const last = complete(delayed, transfer, 'consolidated', 2, basic.length + next.length);
    assert.deepEqual([last.level, last.stage, last.due], ['mastered', null, null]);
    const { archive } = s.study();
    const skill = archive.skills.find(row => row.topic === last.topic && row.name === last.name);
    assert.deepEqual([skill.level, skill.independent, skill.attempts, archive.studyDays, archive.streak],
      ['mastered', 3, basic.length + next.length + transfer.length, 3, 1]);
  });
}

test('物理倒序答题跨日完成，巩固题末问错后订正仍缺未见题', () => {
  const s = session();
  const base = 'phys-motion-basic';
  const next = 'phys-motion-next';
  const request = randomUUID();
  assert.deepEqual(s.grade(base, 'p2', '2.4', request), { result: 'ok' });
  s.on(2);
  hidden(s, next);
  assert.deepEqual(s.grade(base, 'p2', '2.4', request), { result: 'ok' });
  assert.equal(s.count(), 1);
  assert.deepEqual(s.grade(base, 'p1', '3'), { result: 'ok' });
  checkCompletion(s.study(), base, true);
  assert.equal(task(s.study(), base).due, '2027-01-03');
  s.on(3);
  assert.deepEqual(s.grade(next, 'p1', '160'), { result: 'ok' });
  assert.deepEqual(s.grade(next, 'p2', '1'), { result: 'wrong' });
  const partial = s.study();
  checkCompletion(partial, next, false);
  assert.equal(question(partial, next).result, 'wrong');
  assert.deepEqual(s.grade(next, 'p2', '2'), { result: 'ok' });
  const state = s.study();
  checkCompletion(state, next, true);
  assert.deepEqual(question(state, next).parts.map(p => p.corrected), [false, true]);
  const { independent, corrected, helped } = state.archive;
  assert.deepEqual([independent, corrected, helped], [1, 1, 0]);
  s.on(4);
  const { level, stage, status, dueItem } = task(s.study(), base);
  assert.deepEqual([level, stage, status, dueItem], ['independent', 'next', 'missing', null]);
  assert.equal(question(s.study(), next).result, 'ok');
  s.on(5);
  hidden(s, 'phys-motion-transfer');
});

test('物理错答、讲解和订正只影响本问，跨日重放保留原判分', () => {
  const s = session();
  const id = 'phys-motion-basic';
  const request = randomUUID();
  assert.deepEqual(s.grade(id, 'p1', '2.4', request), { result: 'wrong' });
  assert.equal(s.grade(id, 'p2', '2.4', request), null);
  assert.equal(s.grade(id, 'p1', '3', request), null);
  assert.equal(s.help(id, 'p2', 'step'), null);
  const { steps } = s.help(id, 'p1', 'step');
  assert.ok(steps.length);
  assert.deepEqual(s.grade(id, 'p1', '3'), { result: 'ok' });
  const partial = s.study();
  checkCompletion(partial, id, false);
  assert.equal(partial.archive.corrected, 0);
  const [a, b] = question(partial, id).parts;
  assert.deepEqual([a.given, a.corrected, a.steps], ['3', true, steps]);
  assert.deepEqual([b.given, b.corrected, b.steps], [undefined, false, undefined]);
  assert.deepEqual(s.grade(id, 'p2', '2.4'), { result: 'ok' });
  const state = s.study();
  checkCompletion(state, id, true);
  const { attempts, independent, corrected, helped, recent } = state.archive;
  assert.deepEqual([attempts, independent, corrected, helped], [3, 0, 1, 1]);
  assert.deepEqual(recent.map(e => [e.partId, e.label, e.result ?? e.kind]), [
    ['p2', '第2问', 'ok'], ['p1', '第1问', 'ok'], ['p1', '第1问', 'step'], ['p1', '第1问', 'wrong'],
  ]);
  s.on(2);
  assert.deepEqual(s.grade(id, 'p1', '2.4', request), { result: 'wrong' });
  assert.equal(s.count(), 4);
  const refreshed = s.study();
  assert.equal(question(refreshed, id).result, 'ok');
  assert.equal(refreshed.archive.todayCompleted, 0);
  assert.equal(task(refreshed, id).level, 'guided');
  hidden(s, 'phys-motion-next');
});

for (const kind of ['hint', 'answer']) {
  test('化学首问独立答对，第二问查看 ' + kind + ' 后完成不排跨日', () => {
    const s = session();
    const id = 'chem-classification-basic';
    for (const partId of [undefined, 'p3']) {
      assert.equal(s.grade(id, partId, 'C'), null);
      assert.equal(s.help(id, partId, kind), null);
    }
    assert.equal(s.count(), 0);
    assert.deepEqual(s.grade(id, 'p1', 'C'), { result: 'ok' });
    const { model } = bank.find(q => q.id === id).parts[1];
    const expected = { steps: [kind === 'hint' ? model.steps[0].say : model.answer.text] };
    assert.deepEqual(s.help(id, 'p2', kind), expected);
    assert.deepEqual(s.help(id, 'p2', kind), expected);
    const [a, b] = question(s.study(), id).parts;
    assert.deepEqual([a.help, a.steps, b.help, b.steps], [undefined, undefined, kind, expected.steps]);
    assert.deepEqual(s.grade(id, 'p2', 'A'), { result: 'ok' });
    const state = s.study();
    checkCompletion(state, id, true);
    const { independent, corrected, helped } = state.archive;
    assert.deepEqual([independent, corrected, helped], [0, 0, 1]);
    assert.equal(task(state, id).level, 'guided');
    s.on(2);
    hidden(s, 'chem-classification-next');
  });
}

test('倒序作答不泄露前问答案，前问完成后再开放完整解答', () => {
  const s = session();
  const id = 'phys-density-basic';
  assert.equal(s.help(id, 'p2', 'answer'), null);
  assert.equal(s.grade(id, 'p2', '-4').result, 'wrong');
  assert.equal(s.help(id, 'p2', 'step'), null);
  assert.equal(s.count(), 1);
  assert.ok(s.help(id, 'p2', 'hint').steps.length);
  assert.equal(s.grade(id, 'p1', '0.9').result, 'ok');
  assert.ok(s.help(id, 'p2', 'step').steps.length > 1);
});
