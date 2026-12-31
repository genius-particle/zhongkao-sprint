import { test } from 'node:test';
import assert from 'node:assert/strict';
import { masteryFor } from '../../planner/mastery.mjs';
import { KNOWLEDGE, RETEST_STAGES } from '../../planner/sample.mjs';

const drills = [...KNOWLEDGE.line.practice, ...KNOWLEDGE.line.retest].map(p => ({
  id: p.item_id, practice: { ...p, retest_stage: RETEST_STAGES[p.item_id] },
}));

function attempt(item_id, day, result = 'ok') {
  return {
    id: day, item_id, result, grading: 'server', grader: 'shared-grade-kernel',
    source: 'practice', created_at: date(day) + 'T01:00:00Z',
  };
}

function date(day) {
  return '2026-05-0' + day;
}

function replay(day, attempts, events = []) {
  return masteryFor(drills, [...events, ...attempts], date(day));
}

const first = attempt('practice', 1);
const next = attempt('next', 2);

test('首次独立答对后，隔日巩固，再过两天用新题验证掌握', () => {
  const start = replay(1, [first]);
  assert.equal(start.level, 'independent');
  assert.equal(start.status, 'scheduled');
  assert.equal(start.due, date(2));
  assert.equal(replay(2, [first]).task.item_id, 'next');
  const later = replay(2, [first, next]);
  assert.equal(later.level, 'consolidated');
  assert.equal(later.due, date(4));
  assert.equal(replay(3, [first, next]).task, null);
  assert.equal(replay(4, [first, next]).task.item_id, 'transfer');
  const end = replay(4, [first, next, attempt('transfer', 4)]);
  assert.equal(end.level, 'mastered');
  assert.equal(end.due, null);
});

test('提前见过的变式不再作为新题，缺题时保留巩固状态', () => {
  const state = replay(4, [first, next, attempt('transfer', 3)]);
  assert.equal(state.level, 'consolidated');
  assert.equal(state.status, 'missing');
  assert.equal(state.task, null);
});

test('看提示再答对不计独立通过', () => {
  const hint = { id: 1, kind: 'hint', item_id: 'practice', created_at: first.created_at };
  const state = replay(1, [first], [hint]);
  assert.equal(state.level, 'guided');
  assert.equal(state.due, null);
});

test('延迟变式看过答案后答对，也不算掌握', () => {
  const transfer = attempt('transfer', 4);
  const answer = { id: 1, kind: 'answer', item_id: 'transfer', created_at: transfer.created_at };
  const state = replay(4, [first, next, transfer], [answer]);
  assert.equal(state.level, 'consolidated');
  assert.equal(state.status, 'missing');
});

test('隔日答错后，次日只能用另一道题补测', () => {
  const history = [first, attempt('next', 2, 'wrong')];
  assert.equal(replay(2, history).due, date(3));
  assert.equal(replay(3, history).task.item_id, 'retry');
  assert.equal(replay(3, [...history, attempt('retry', 3)]).level, 'consolidated');
});

test('同一题订正成功只计跟练', () => {
  const state = replay(2, [attempt('practice', 1, 'wrong'), attempt('practice', 2)]);
  assert.equal(state.level, 'guided');
  assert.equal(state.due, null);
});
