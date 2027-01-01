import { repoUrl } from './paths.mjs';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { graphFor } from '../shared/runtime/bank-graphs.mjs';
import { createPractice } from '../shared/runtime/practice.mjs';
import { buildPlan } from '../planner/today.mjs';
import { inMathPilot } from '../planner/pilot.mjs';

function load(folder) {
  const dir = new URL(folder, repoUrl);
  return readdirSync(dir).filter(name => name.endsWith('.json')).sort()
    .map(name => JSON.parse(readFileSync(new URL(name, dir), 'utf8')));
}

const items = load('./content-v2/');
const drills = load('./drills/');
const bank = load('./bank/');
const all = [...items, ...drills, ...bank];
const byId = new Map(all.map(q => [q.id, q]));
const modes = ['all', 'two', 'weekdays', 'browse'];
const dateAt = day => new Date(Date.UTC(2027, 0, day, 3));
const key = q => JSON.stringify([q.subject, q.practice.topic, q.practice.skill]);

function solve(practice, store, user, item) {
  const { id, parts } = item;
  for (const part of parts ?? [item]) {
    const partId = parts && part.id;
    const answer = part.model.answer;
    const given = String(answer.key ?? answer.accept?.[0] ?? answer.expr);
    const before = store.get(user)?.length ?? 0;
    assert.equal(practice.grade({ id, partId, given }, user)?.result, 'ok', id);
    const rows = store.get(user);
    assert.equal(rows.length, before + 1, id);
    const row = rows.at(-1);
    assert.deepEqual([row.item_id, row.part_id, row.grading, row.grader, row.result, row.kind],
      [id, partId, 'server', 'shared-grade-kernel', 'ok', undefined]);
  }
  if (parts) assert.ok(store.get(user).at(-1).complete, id);
}

function shuffled(source, seed) {
  const rows = [...source];
  for (let i = rows.length - 1; i > 0; i--) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const j = Math.floor((seed / 2 ** 32) * (i + 1));
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  return rows;
}

export function replay(mode, { shelf = 'expanded', seed = 0, days = 200 } = {}) {
  assert.ok(modes.includes(mode));
  assert.ok(['math', 'pilot', 'expanded'].includes(shelf));
  // 试点的 12 个考点共 24 条技能路径。三条新增路径仍参加完整数学和三科回放。
  const select = source => {
    const rows = shelf === 'expanded' ? source : source.filter(q => q.subject === 'math'
      && (shelf !== 'pilot' || inMathPilot(q.subject, q.practice.topic, q.practice.skill)));
    return seed ? shuffled(rows, seed) : rows;
  };
  const sources = [items, drills, bank].map(select);
  const reserved = sources.flat().filter(q => q.practice.retest_stage);
  if (shelf === 'pilot') {
    assert.equal(new Set(reserved.map(q => q.practice.topic)).size, 12);
    assert.equal(new Set(reserved.map(key)).size, 24);
  }
  const immediate = sources.flat().filter(q => q.practice.purpose === 'retest' && !q.practice.retest_stage);
  const ordinary = new Map(immediate.map(q => [key(q), sources.flat().filter(p =>
    key(p) === key(q) && p.practice.purpose !== 'retest' && !p.practice.recovery)]));
  const user = [shelf, mode, seed].join('-');
  let day = 1;
  const store = new Map();
  const practice = createPractice(sources[0], store, () => dateAt(day), sources[1], sources[2], graphFor);
  const passed = new Set();
  const served = new Set();
  const evidence = new Map();
  const summary = {
    shelf, seed, user, start: dateAt(1).toISOString().slice(0, 10), pool: sources.flat().length,
    debtSlots: 0, fullDebt: 0, fullWithFresh: 0, maxRunWithFresh: 0, falseReview: 0,
    mode, days, activeDays: 0, budget: 40, maxMinutes: 0, overBudget: 0,
    due: 0, unscheduled: 0, avoidable: 0, scheduledUnanswered: 0, overdue: 0, maxDelay: 0,
    skills: 0, mastered: 0, falseMastery: 0, futureLeaks: 0, missing: 0,
    answered: 0, gradedParts: 0, extraDrills: 0, lastAnswerDay: 0, longestStall: 0, exhaustedDays: 0,
  };
  let stall = 0;
  let streak = 0;
  for (; day <= summary.days; day++) {
    const active = mode !== 'weekdays' || ![0, 6].includes(dateAt(day).getUTCDay());
    const study = practice.study(user, active);
    const { tasks, plan, date } = study;
    assert.equal(date, dateAt(day).toISOString().slice(0, 10));
    assert.equal(study.settings.budget, summary.budget);
    const minutes = plan.items.reduce((sum, row) => sum + row.minutes, 0);
    assert.equal(plan.minutes, minutes, date);
    summary.maxMinutes = Math.max(summary.maxMinutes, minutes);
    if (minutes > summary.budget) summary.overBudget++;
    const pending = plan.items.filter(row => !row.done && row.kind !== 'review');
    if (day === 1) summary.firstPlan = pending.map(row => row.id);
    for (const row of plan.items) {
      if (row.kind === 'review' && !passed.has(row.id)) summary.falseReview++;
    }
    if (active) {
      summary.activeDays++;
      const debt = pending.filter(row => served.has(row.id)).length;
      const full = debt > 0 && debt === pending.length;
      const fresh = tasks.some(task => task.questions.some(q => !q.stage && !served.has(q.id)));
      summary.debtSlots += debt;
      if (full) summary.fullDebt++;
      if (full && fresh) summary.fullWithFresh++;
      streak = full && fresh ? streak + 1 : 0;
      summary.maxRunWithFresh = Math.max(summary.maxRunWithFresh, streak);
      for (const row of pending) served.add(row.id);
    } else streak = 0;
    const selected = !active || mode === 'browse' ? [] : pending.slice(0, mode === 'two' ? 2 : Infinity);

    const due = new Set();
    const retestMinutes = pending.reduce((sum, r) => sum + (r.kind === 'retest' ? r.minutes : 0), 0);
    let unrestricted;
    summary.skills = tasks.length;
    summary.mastered = 0;
    for (const task of tasks) {
      const basic = byId.get(task.questions[0].id);
      const proof = evidence.get(key(basic)) ?? {};
      if (task.level === 'mastered') {
        summary.mastered++;
        if (!proof.transfer) summary.falseMastery++;
      }
      if (task.status === 'missing') summary.missing++;
      if (proof.transfer || !proof.practice) {
        assert.equal(task.dueItem, null, date + ' ' + basic.id);
        continue;
      }
      const stage = proof.next ? 'transfer' : 'next';
      const deadline = proof.next ? proof.next + 2 : proof.practice + 1;
      const item = reserved.find(q => key(q) === key(basic) && q.practice.retest_stage === stage);
      assert.ok(item, basic.id);
      if (day < deadline) {
        assert.equal(task.dueItem, null, date + ' ' + basic.id);
        continue;
      }
      assert.equal(task.dueItem, item.id, date + ' ' + basic.id);
      due.add(item.id);
      summary.due++;
      if (day > deadline) summary.overdue++;
      summary.maxDelay = Math.max(summary.maxDelay, day - deadline);
      if (!pending.some(r => r.id === item.id && r.kind === 'retest')) {
        summary.unscheduled++;
        unrestricted ??= buildPlan({ tasks, events: store.get(user) ?? [], date,
          settings: { ...study.settings, budget: Infinity } });
        const candidate = unrestricted.items.find(r => r.id === item.id && r.kind === 'retest');
        assert.ok(candidate, item.id);
        if (retestMinutes + candidate.minutes <= summary.budget) summary.avoidable++;
      } else if (!selected.some(r => r.id === item.id)) summary.scheduledUnanswered++;
    }

    const payload = JSON.stringify([study, practice.today(user)]);
    for (const item of immediate) {
      const ready = ordinary.get(key(item)).every(q => passed.has(q.id));
      const shown = tasks.some(t => t.questions.some(q => q.id === item.id));
      assert.equal(shown, ready, item.id + ' 即时保留题资格');
      if (!ready && (payload.includes(JSON.stringify(item.id)) || payload.includes(JSON.stringify(item.stem.text)))) {
        summary.futureLeaks++;
      }
    }
    for (const q of reserved) {
      if (passed.has(q.id) || due.has(q.id)) continue;
      if (payload.includes(JSON.stringify(q.id)) || payload.includes(JSON.stringify(q.stem.text))) summary.futureLeaks++;
      if (day === 1 || evidence.get(key(q))?.next === day - 1) {
        const input = { id: q.id, partId: q.parts?.[0].id };
        assert.equal(practice.help({ ...input, kind: 'answer' }, user), null, q.id);
        assert.equal(practice.grade({ ...input, given: '1' }, user), null, q.id);
      }
    }
    for (const { id } of selected) {
      const item = byId.get(id);
      assert.ok(!passed.has(id), date + ' 重复作答 ' + id);
      const { retest_stage: stage, purpose } = item.practice;
      if (stage) assert.ok(due.has(id), date + ' 提前作答 ' + id);
      solve(practice, store, user, item);
      passed.add(id);
      const proof = evidence.get(key(item)) ?? {};
      if (stage || purpose === 'practice') proof[stage ?? purpose] ??= day;
      evidence.set(key(item), proof);
      summary.lastAnswerDay = day;
    }
    // 计划外的专项练习不占计划预算。完成本技能基础题后再补齐，以便回放即时保留题。
    const available = study.drills.filter(q => !passed.has(q.id) && evidence.get(key(byId.get(q.id)))?.practice);
    let extra = 0;
    if (active && mode !== 'browse') {
      const limit = mode === 'two' ? 2 - selected.length : 2;
      for (const q of available.slice(0, limit)) {
        solve(practice, store, user, byId.get(q.id));
        passed.add(q.id);
        extra++;
        summary.extraDrills++;
        summary.lastAnswerDay = day;
      }
    }
    const exhausted = summary.mastered === tasks.length && !pending.length && !plan.deferred && !available.length;
    if (exhausted) summary.exhaustedDays++;
    stall = exhausted || selected.length || extra ? 0 : stall + 1;
    summary.longestStall = Math.max(summary.longestStall, stall);
  }
  summary.answered = passed.size;
  summary.served = served.size;
  summary.gradedParts = store.get(user)?.length ?? 0;
  summary.unansweredDueItemDays = summary.unscheduled + summary.scheduledUnanswered;
  return summary;
}

function fullReplay() {
  const scenarios = [];
  const seedsWithDistinctFirstPlans = [1, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14, 15, 16, 19, 20, 21, 22, 23, 27, 28];
  for (const shelf of ['pilot', 'math', 'expanded']) {
    for (const mode of modes) {
      const runs = seedsWithDistinctFirstPlans.map(seed => replay(mode, { shelf, seed }));
      for (const run of runs) {
        const label = run.user;
        assert.equal(run.start, '2027-01-01', label);
        assert.equal(run.days, 200, label);
        assert.equal(run.skills, { pilot: 24, math: 27, expanded: 35 }[shelf], label);
        assert.equal(run.mastered, mode === 'browse' ? 0 : run.skills, label);
        assert.equal(run.overdue, run.unansweredDueItemDays, label);
        assert.equal(run.due - run.unansweredDueItemDays, 2 * run.mastered, label);
        for (const metric of ['missing', 'falseMastery', 'falseReview', 'overBudget', 'futureLeaks', 'avoidable']) {
          assert.equal(run[metric], 0, label + ' ' + metric);
        }
      }
      const firstPlans = new Set(runs.map(run => JSON.stringify(run.firstPlan))).size;
      assert.equal(firstPlans, runs.length, shelf + ' 首日计划出现重复');
      const totals = {};
      for (const metric of ['answered', 'fullDebt', 'fullWithFresh', 'falseReview', 'falseMastery',
        'overBudget', 'overdue', 'avoidable', 'futureLeaks', 'missing', 'mastered', 'unansweredDueItemDays']) {
        totals[metric] = runs.reduce((sum, run) => sum + run[metric], 0);
      }
      scenarios.push({ shelf, mode, firstPlans, totals, runs });
    }
  }
  return scenarios;
}

if (import.meta.main) {
  const result = process.argv.includes('--full') ? fullReplay() : modes.map(mode => replay(mode));
  console.log(JSON.stringify(result, null, 2));
}
