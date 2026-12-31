import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replayRecovery } from '../../scripts/recovery.mjs';

const days = replayRecovery();
const slope = 'math-mt8b-ch23-002-slope';
const formula = 'math-mt8b-ch23-002-formula';
const mastered = { level: 'mastered', stage: null, status: 'idle', due: null, dueItem: null };

test('复测失败后当天订正，次日起缺题，不能重派旧题或跳到延迟变式', () => {
  assert.deepEqual(days[1].slope, {
    level: 'independent', stage: 'next', status: 'due', due: '2027-01-02', dueItem: slope + '-next',
  });
  for (const day of days.slice(2, 100)) {
    assert.deepEqual(day.slope, {
      level: 'independent', stage: 'next', status: 'missing', due: '2027-01-03', dueItem: null,
    }, day.date);
  }
});

test('第 101 天补充同阶段未见题，保留原到期日，独立通过两天后才迁移', () => {
  assert.deepEqual(days[100].slope, {
    level: 'independent', stage: 'next', status: 'overdue', due: '2027-01-03', dueItem: 'test-slope-next',
  });
  assert.deepEqual(days[101].slope, {
    level: 'consolidated', stage: 'transfer', status: 'scheduled', due: '2027-04-13', dueItem: null,
  });
  assert.deepEqual(days[102].slope, {
    level: 'consolidated', stage: 'transfer', status: 'due', due: '2027-04-13', dueItem: slope + '-transfer',
  });
  for (const day of days.slice(103)) assert.deepEqual(day.slope, mastered, day.date);
});

test('同知识点另一技能连续缺席八天，回归后从实际作答日重新计时', () => {
  for (const day of days.slice(0, 40)) assert.equal(day.formula.level, 'new', day.date);
  for (const day of days.slice(40, 49)) {
    assert.deepEqual(day.formula, {
      level: 'independent', stage: 'next', status: day.date === '2027-02-10' ? 'due' : 'overdue',
      due: '2027-02-10', dueItem: formula + '-next',
    }, day.date);
  }
  assert.deepEqual(days[49].formula, {
    level: 'consolidated', stage: 'transfer', status: 'scheduled', due: '2027-02-20', dueItem: null,
  });
  assert.deepEqual(days[50].formula, {
    level: 'consolidated', stage: 'transfer', status: 'due', due: '2027-02-20', dueItem: formula + '-transfer',
  });
  for (const day of days.slice(51)) assert.deepEqual(day.formula, mastered, day.date);
});

test('200 天每日计划只排入对应技能的到期复测', () => {
  assert.equal(days.length, 200);
  assert.equal(days.at(-1).date, '2027-07-19');
  const expected = new Map([
    [2, slope + '-next'], [51, formula + '-transfer'],
    [101, 'test-slope-next'], [103, slope + '-transfer'],
  ]);
  for (let day = 41; day <= 49; day++) expected.set(day, formula + '-next');
  for (const [index, day] of days.entries()) {
    const id = expected.get(index + 1);
    assert.deepEqual(day.pending, id ? [id] : [], day.date);
  }
});
