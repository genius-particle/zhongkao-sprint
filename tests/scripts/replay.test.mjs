import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replay } from '../../scripts/replay.mjs';

// 200 天内的题次与期末存量分开核算。周末缺席时照常审计计划。
for (const mode of ['all', 'two', 'weekdays', 'browse']) {
  test('200 天真实题库回放 ' + mode, () => {
    const run = replay(mode);
    assert.equal(run.days, 200);
    assert.equal(run.activeDays, mode === 'weekdays' ? 142 : 200);
    assert.ok(run.maxMinutes > 0 && run.maxMinutes <= 40);
    assert.equal(run.overBudget, 0);
    assert.equal(run.falseReview, 0);
    assert.equal(run.falseMastery, 0);
    assert.equal(run.futureLeaks, 0);
    assert.equal(run.missing, 0);
    assert.equal(run.avoidable, 0, '剩余复测时间足够却推迟到期题');
    assert.equal(run.overdue, run.unansweredDueItemDays, '每次未做应在次日重新到期');
    assert.equal(run.skills, 35);
    assert.equal(run.mastered, mode === 'browse' ? 0 : run.skills);
    assert.equal(run.due - run.unansweredDueItemDays, 2 * run.mastered);
    assert.equal(run.answered - run.extraDrills, 4 * run.mastered);
    assert.equal(run.gradedParts - run.extraDrills, mode === 'browse' ? 0 : 186);
    if (mode === 'browse') {
      assert.equal(run.served, run.skills, '只浏览不解锁即时保留题');
      assert.equal(run.fullWithFresh, 0);
      assert.equal(run.lastAnswerDay, 0);
      assert.equal(run.longestStall, run.days);
      assert.equal(run.due, 0);
      assert.equal(run.exhaustedDays, 0);
      return;
    }
    assert.equal(run.served, run.answered - run.extraDrills);
    assert.ok(run.extraDrills > 0);
    assert.ok(run.lastAnswerDay < run.days);
    assert.equal(run.exhaustedDays, run.days - run.lastAnswerDay);
    assert.equal(run.longestStall, mode === 'weekdays' ? 2 : 0);
    if (mode === 'two') {
      assert.ok(run.lastAnswerDay >= Math.ceil(run.answered / 2));
      assert.ok(run.debtSlots > 0);
    } else {
      assert.equal(run.fullDebt, 0);
      if (mode === 'all') assert.equal(run.scheduledUnanswered, 0);
      else assert.ok(run.scheduledUnanswered > 0 && run.maxDelay >= 2);
    }
  });
}

test('固定数学题库按种子复现，并分别建立学档', () => {
  const run = seed => replay('browse', { shelf: 'math', seed, days: 2 });
  const first = run(1);
  assert.equal(first.skills, 27);
  assert.deepEqual(first, run(1));
  const second = run(2);
  assert.notEqual(first.user, second.user);
  assert.notDeepEqual(first.firstPlan, second.firstPlan);
});

test('试点与扩展样本分开统计，不把数学新路径并入历史基线', () => {
  for (const [shelf, skills, pool] of [['pilot', 24, 179], ['math', 27, 191], ['expanded', 35, 223]]) {
    const result = replay('browse', { shelf, seed: 3, days: 2 });
    assert.equal(result.start, '2027-01-01');
    assert.equal(result.skills, skills);
    assert.equal(result.pool, pool);
    assert.equal(result.mastered, 0);
    assert.equal(result.answered, 0);
  }
});
