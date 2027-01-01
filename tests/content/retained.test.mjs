import { repoUrl } from '../../scripts/paths.mjs';
// 即时保留题按普通专项是否做对开放，独立掌握另算。
// 已有作答的保留题（含延迟题旧档）始终可回看再练；账号、另一技能、重置、重启互不影响。
// next / transfer 仍按原先跨日逻辑推进，不被普通专项未全对额外锁住。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createPractice } from '../../shared/runtime/practice.mjs';

function load(name) {
  const dir = new URL('./' + name + '/', repoUrl);
  return readdirSync(dir).filter(file => file.endsWith('.json')).sort()
    .map(file => JSON.parse(readFileSync(new URL(file, dir), 'utf8')));
}

const items = load('content-v2');
const drills = load('drills');
const bank = load('bank');

const basic = bank.find(q => q.id === 'phys-motion-basic');
const retained = bank.find(q => q.id === 'phys-motion-retest');
const follow = bank.find(q => q.id === 'phys-motion-next');
const delayed = bank.find(q => q.id === 'phys-motion-transfer');

function givenOf(item, partId) {
  const part = item.parts?.find(p => p.id === partId);
  const answer = (part ?? item).model.answer;
  return answer.kind === 'choice' ? answer.key
    : answer.kind === 'text' ? answer.accept[0] : String(answer.value ?? answer.expr);
}

function partsOf(item) {
  return item.parts ? item.parts.filter(p => p.model.answer).map(p => p.id) : [undefined];
}

// 同一考点同一技能下、非复测的普通专项，包含可选加练。
const gradable = q => {
  const answers = q.parts ? q.parts.map(p => p.model?.answer) : [q.model?.answer];
  return answers.every(a => a && ['choice', 'value', 'text', 'symbolic'].includes(a.kind));
};
const skillKey = q => [q.subject, q.practice.topic, q.practice.skill].join('/');
const ordinary = [...items, ...drills, ...bank].filter(q =>
  q.practice.purpose !== 'retest' && q.practice.skill && gradable(q) &&
  skillKey(q) === skillKey(basic));
assert.ok(ordinary.some(q => q.id === 'phys-motion-basic'), 'phys-motion-basic 应计入普通专项');

function completeAll(service, list) {
  for (const item of list) {
    for (const partId of partsOf(item)) {
      const given = givenOf(item, partId);
      assert.equal(service.grade(item.id, partId, given).result, 'ok',
        item.id + '#' + (partId ?? 'main'));
    }
  }
}

function session({ user, store = new Map(), extraBank = [], shelf = bank } = {}) {
  let day = 1;
  const open = () => createPractice(items, store, () => new Date(Date.UTC(2027, 0, day - 1, 16)), drills, [...shelf, ...extraBank]);
  let service = open();
  return {
    store,
    on(date) { day = date; },
    restart() { service = open(); },
    study: () => service.study(user),
    grade: (id, partId, given) => service.grade({ id, partId, given }, user),
    hint: (id, partId) => service.help({ id, partId, kind: 'hint' }, user),
    detail: id => service.detail(user, id),
    reset: () => service.reset(user),
    taskOf: (state, ...ids) => state.tasks.find(t => t.questions.some(q => ids.includes(q.id))),
  };
}

const recoveryAnswers = {
  'phys-motion': (90 + 72) / (18 + 12),
  'phys-power': 900 * 6 / 30,
  'phys-density': 81 / (70 - 40),
  'phys-circuit': 3.6 / 0.15,
  'chem-classification': 'D', // 只有纯铝片仅含一种物质。
  'chem-conservation': (12 - 2) + 7,
  'chem-element': 51 * 54 / 102,
  'chem-solution': 900 / 75,
};

test('化学加练的题面、选项与讲解不提前给出保留题的具体判断或计算', () => {
  const content = id => {
    const { title, stem, model } = bank.find(q => q.id === id);
    return JSON.stringify({ title, stem, model }).replace(/\s/g, '');
  };
  assert.doesNotMatch(content('chem-classification-recovery'), /臭氧|O[₃3]/);
  assert.doesNotMatch(content('chem-conservation-recovery'), /石灰石|碳酸钙|18\.4|6\.6/);
});

for (const [prefix, answer] of Object.entries(recoveryAnswers)) {
  test(prefix + ' 旧档订正或跟练后用新题取得独立成绩，跨日复测分阶段开放', () => {
    const [base, extra, immediate, next, transfer] = ['basic', 'recovery', 'retest', 'next', 'transfer']
      .map(suffix => bank.find(q => q.id === prefix + '-' + suffix));
    assert.equal(skillKey(extra), skillKey(base));
    assert.equal(extra.practice.purpose, 'practice');
    assert.equal(extra.practice.grading, 'server');
    assert.equal(extra.practice.retest_stage, undefined);
    assert.equal(extra.practice.recovery, true);
    assert.ok([base, immediate, next, transfer].every(q => q.stem.text !== extra.stem.text));
    const store = new Map();
    const shelf = bank.filter(q => !q.practice.recovery);
    for (const user of ['wrong', 'help', 'clean']) {
      const old = session({ user, store, shelf });
      if (user === 'wrong') {
        assert.equal(old.grade(base.id, 'p1', prefix === 'chem-classification' ? 'A' : '999').result, 'wrong');
      }
      if (user === 'help') assert.ok(old.hint(base.id, 'p1').steps.length);
      completeAll(old, [base]);
      const s = session({ user, store });
      const task = () => s.taskOf(s.study(), base.id);
      assert.ok(s.detail(immediate.id));
      assert.equal(s.detail(next.id), null);
      assert.equal(s.hint(transfer.id, 'p1'), null);
      if (user === 'clean') {
        assert.equal(task().level, 'independent');
        assert.equal(task().recoveryId, undefined);
        s.on(2);
        assert.equal(task().dueItem, next.id);
        continue;
      }
      completeAll(s, [immediate]);
      s.on(3);
      s.restart();
      assert.equal(task().level, 'guided');
      assert.equal(task().recoveryId, extra.id);
      assert.equal(s.grade(next.id, 'p1', '1'), null);
      assert.equal(s.grade(extra.id, undefined, String(answer)).result, 'ok');
      s.restart();
      assert.equal(task().level, 'independent');
      assert.equal(task().due, '2027-01-04');
      assert.equal(task().recoveryId, undefined);
      s.on(4);
      assert.equal(task().dueItem, next.id);
      completeAll(s, [next]);
      s.on(5);
      assert.equal(s.detail(transfer.id), null);
      s.on(6);
      assert.equal(task().dueItem, transfer.id);
      completeAll(s, [transfer]);
      assert.equal(task().level, 'mastered');
    }
    const other = session({ user: 'other', store });
    assert.equal(other.detail(immediate.id), null);
    assert.equal(other.grade(extra.id, undefined, extra.model.answer.kind === 'choice' ? 'A' : '999').result, 'wrong');
    assert.ok(other.hint(base.id, 'p1'));
    completeAll(other, [base, extra, extra, immediate]);
    other.restart();
    other.on(8);
    const exhausted = other.taskOf(other.study(), base.id);
    assert.equal(exhausted.recoveryId, null);
    assert.equal(exhausted.level, 'guided');
    assert.equal(exhausted.due, null);
    assert.equal(other.detail(next.id), null);
  });
}

function assertLocked(s, id, leaks) {
  const state = s.study();
  const task = s.taskOf(state, basic.id, id);
  assert.ok(task, '普通专项任务应存在');
  assert.equal(task.questions.some(q => q.id === id), false, '锁定时不出题');
  assert.equal(task.dueItem, null);
  assert.equal(s.grade(id, undefined, 'B'), null, '锁定时不判分');
  assert.equal(s.detail(id), null, '锁定时不可打开');
  const payload = JSON.stringify(state);
  for (const text of leaks) assert.equal(payload.includes(text), false, '不应泄露：' + text);
  return state;
}

const retainedLeaks = [retained.id, retained.stem.text,
  ...retained.parts.flatMap(p => p.model.steps.map(step => step.say))];

test('少一问不解锁即时保留题，普通专项补齐才开放题面与判分', () => {
  const s = session({ user: 'retain14' });
  assertLocked(s, retained.id, retainedLeaks);

  // 多问计全部：第 1 问对、第 2 问缺，仍不解锁。
  assert.equal(s.grade(basic.id, 'p1', '3').result, 'ok');
  assertLocked(s, retained.id, retainedLeaks);

  // 第 2 问答错未订正，同样不解锁。
  assert.equal(s.grade(basic.id, 'p2', '9').result, 'wrong');
  assertLocked(s, retained.id, retainedLeaks);

  // 订正补齐后开放：题面可见、可判分。
  assert.equal(s.grade(basic.id, 'p2', '2.4').result, 'ok');
  const open = s.study();
  const task = s.taskOf(open, basic.id, retained.id);
  assert.equal(task.dueItem, null);
  const shown = task.questions.find(q => q.id === retained.id);
  assert.equal(shown.text, retained.stem.text);
  assert.deepEqual(shown.parts.map(p => p.id), ['p1', 'p2']);
  assert.deepEqual(s.grade(retained.id, 'p1', '9'), { result: 'wrong' });
  assert.deepEqual(s.grade(retained.id, 'p1', '3'), { result: 'ok' });
  assert.deepEqual(s.grade(retained.id, 'p2', '2.25'), { result: 'ok' });
  const answered = s.taskOf(s.study(), basic.id, retained.id).questions.find(q => q.id === retained.id);
  assert.deepEqual(answered.parts.map(p => p.given), ['3', '2.25']);
  assert.deepEqual(answered.parts.map(p => p.corrected), [true, false]);
});

test('重启保留旧档，即时保留题可回看再练，换号与重置互不影响', () => {
  const s = session({ user: 'retain14' });
  completeAll(s, ordinary);
  assert.deepEqual(s.grade(retained.id, 'p1', '3'), { result: 'ok' });
  assert.deepEqual(s.grade(retained.id, 'p2', '2.25'), { result: 'ok' });

  // 重启（同存储新建服务）后旧档可回看，次日可再练。
  s.on(2);
  s.restart();
  const again = s.taskOf(s.study(), basic.id, retained.id).questions.find(q => q.id === retained.id);
  assert.deepEqual(again.parts.map(p => [p.given, p.result]), [['3', 'ok'], ['2.25', 'ok']]);
  assert.deepEqual(s.grade(retained.id, 'p1', '3'), { result: 'ok' });
  assert.deepEqual(s.grade(retained.id, 'p2', '2.25'), { result: 'ok' });

  // 换号独立：另一账号无普通专项作答，拿不到题面也判不了分。
  const other = session({ user: 'retain14b', store: s.store });
  other.on(2);
  assertLocked(other, retained.id, retainedLeaks);

  // 重置后本账号回到锁定态，旧作答不再可见。
  s.reset();
  const cleared = s.taskOf(s.study(), basic.id, retained.id);
  assert.equal(cleared.questions.some(q => q.id === retained.id), false);
  assert.equal(s.grade(retained.id, 'p1', '3'), null);
});

test('即时通过不顶替延迟变式，next 与 transfer 仍按跨日逻辑开放，旧档可回看', () => {
  const s = session({ user: 'retain14' });
  completeAll(s, ordinary);
  completeAll(s, [retained]);

  // 即时保留题全对不解锁延迟题：第 1 天 next、transfer 都不可见。
  const first = s.study();
  assert.equal(s.taskOf(first, basic.id, retained.id, follow.id, delayed.id).questions
    .some(q => [follow.id, delayed.id].includes(q.id)), false);

  // 第 2 天 next 到期开放；transfer 仍未到期。
  s.on(2);
  const second = s.study();
  assert.equal(s.taskOf(second, basic.id).dueItem, follow.id);
  assert.ok(s.taskOf(second, basic.id).questions.some(q => q.id === follow.id));
  assert.equal(s.taskOf(second, basic.id).questions.some(q => q.id === delayed.id), false);
  assert.equal(s.grade(follow.id, 'p1', '160').result, 'ok');
  assert.equal(s.grade(follow.id, 'p2', '2').result, 'ok');

  // 第 3 天 transfer 不可提前。
  s.on(3);
  assert.equal(s.taskOf(s.study(), basic.id).questions.some(q => q.id === delayed.id), false);

  // 第 4 天 transfer 开放，已答过的 next 旧档仍可回看。
  s.on(4);
  const fourth = s.study();
  assert.equal(s.taskOf(fourth, basic.id).dueItem, delayed.id);
  const history = s.taskOf(fourth, basic.id).questions.find(q => q.id === follow.id);
  assert.deepEqual(history.parts.map(p => [p.given, p.result]), [['160', 'ok'], ['2', 'ok']]);
  assert.equal(s.grade(delayed.id, 'p1', '50').result, 'ok');
  assert.equal(s.grade(delayed.id, 'p2', '7.5').result, 'ok');
  const done = s.taskOf(s.study(), basic.id);
  assert.equal(done.dueItem, null);
  assert.equal(done.level, 'mastered');
});

// ---- 合成档：覆盖「普通专项多题」「同点另一技能」「next 不被普通专项额外锁住」----

function synth(id, skill, purpose, { stage, parts, order = 1 } = {}) {
  const choice = () => ({
    answer: { kind: 'choice', key: 'B', options: [{ key: 'A', text: '甲' }, { key: 'B', text: '乙' }] },
    steps: [{ say: '看条件' }],
  });
  const item = {
    id, subject: 'math',
    source: { exam: '原创', books: ['math-8-down'], author: '作者' },
    practice: { topic: 't-synth', skill, purpose, difficulty: 'basic', order,
      ...(stage && { retest_stage: stage }) },
    stem: { text: '合成题干·' + id },
    ...(parts ? { parts: parts.map((_part, i) => ({ id: 'p' + (i + 1), label: '第' + (i + 1) + '问', ask: '选' + id + '之' + (i + 1), model: choice() })) }
      : { model: choice() }),
  };
  return item;
}

function synthetic() {
  return [
    synth('sA-basic', '技能甲', 'practice', { parts: ['一', '二'] }),
    synth('sA-extra', '技能甲', 'practice', { order: 2 }),
    synth('sA-retest', '技能甲', 'retest', { order: 3 }),
    synth('sA-next', '技能甲', 'retest', { stage: 'next', order: 4 }),
    synth('sA-transfer', '技能甲', 'retest', { stage: 'transfer', order: 5 }),
    synth('sB-basic', '技能乙', 'practice'),
    synth('sB-retest', '技能乙', 'retest', { order: 2 }),
  ];
}

test('同点另一技能独立，普通专项未全对不额外锁 next，补齐后才开即时保留题', () => {
  const s = session({ user: 'synth', extraBank: synthetic() });

  // 技能甲第 1 题全对、另一道普通专项答错未订正；技能乙完全没做。
  assert.equal(s.grade('sA-basic', 'p1', 'B').result, 'ok');
  assert.equal(s.grade('sA-basic', 'p2', 'B').result, 'ok');
  assert.equal(s.grade('sA-extra', undefined, 'A').result, 'wrong');

  // 第 2 天 next 按原先跨日逻辑到期，不被普通专项未全对额外锁住。
  s.on(2);
  s.restart();
  const second = s.study();
  const taskA = s.taskOf(second, 'sA-basic', 'sA-retest');
  assert.equal(taskA.dueItem, 'sA-next', 'next 到期应可见');
  assert.ok(taskA.questions.some(q => q.id === 'sA-next'), 'next 不被普通专项额外锁住');

  // 即时保留题仍锁定：另一道普通专项未订正。
  assert.equal(taskA.questions.some(q => q.id === 'sA-retest'), false);
  assert.equal(s.grade('sA-retest', undefined, 'B'), null);

  // 同点另一技能不受影响：技能乙的保留题仍锁，技能甲的作答不解锁技能乙。
  const taskB = s.taskOf(second, 'sB-basic', 'sB-retest');
  assert.equal(taskB.questions.some(q => q.id === 'sB-retest'), false);
  assert.equal(s.grade('sB-retest', undefined, 'B'), null);

  // 补齐最后一道普通专项后，技能甲即时保留题开放且可判分。
  assert.equal(s.grade('sA-extra', undefined, 'B').result, 'ok');
  const open = s.taskOf(s.study(), 'sA-basic', 'sA-retest');
  assert.ok(open.questions.some(q => q.id === 'sA-retest'));
  assert.deepEqual(s.grade('sA-retest', undefined, 'B'), { result: 'ok' });

  // 练完即时保留题不提前解锁 transfer。
  assert.equal(s.taskOf(s.study(), 'sA-basic').questions.some(q => q.id === 'sA-transfer'), false);
});
