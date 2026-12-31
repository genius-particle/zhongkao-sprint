import { repoUrl } from '../../scripts/paths.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createPractice } from '../../shared/runtime/practice.mjs';
import { collectibles, studyFeedback } from '../../planner/feedback.mjs';

const at = day => new Date(Date.UTC(2027, 0, day)).toISOString();
const graded = (id, day, extra = {}) => ({ item_id: id, grading: 'server', grader: 'shared-grade-kernel',
  result: 'ok', created_at: at(day), ...extra });
const load = name => JSON.parse(readFileSync(new URL('./bank/' + name + '.json', repoUrl), 'utf8'));

test('徽章沿用旧版第一天、连续三天、今日达标', () => {
  assert.deepEqual(collectibles(3, 2, 5, at(1)), [
    { key: 'first', label: '第一天', unlocked: true, have: 1, goal: 1 },
    { key: 'streak3', label: '连续三天', unlocked: true, have: 3, goal: 3 },
    { key: 'all', label: '今日达标', unlocked: false, have: 2, goal: 5 },
  ]);
  // 空清单不给今日达标。
  assert.deepEqual(collectibles(0, 0, 0, null), [
    { key: 'first', label: '第一天', unlocked: false, have: 0, goal: 1 },
    { key: 'streak3', label: '连续三天', unlocked: false, have: 0, goal: 3 },
  ]);
});

test('非空清单全部完成才亮今日达标，回看讲解不计入，首达只按已持久化记录展示', () => {
  const plan = { items: [{ id: 'a', kind: 'practice', done: true }, { id: 'b', kind: 'review', done: true }] };
  const fresh = studyFeedback({ events: [graded('a', 2)], date: '2027-01-02', plan });
  // 读取不造首达时间：没有持久化记录时如实返回 null，徽章仍按当前清单点亮。
  assert.equal(fresh.firstGoal, null);
  assert.deepEqual(fresh.badges.find(b => b.key === 'all'),
    { key: 'all', label: '今日达标', unlocked: true, have: 1, goal: 1 });
  // 只剩回看讲解的清单等于无事可做，不得奖。
  const reviewOnly = studyFeedback({ events: [], date: '2027-01-02',
    plan: { items: [{ id: 'b', kind: 'review', done: true }] } });
  assert.equal(reviewOnly.firstGoal, null);
  assert.equal(reviewOnly.badges.some(b => b.key === 'all'), false);
  // 未全部完成不亮灯。
  const pending = studyFeedback({ events: [], date: '2027-01-02',
    plan: { items: [{ id: 'a', kind: 'practice', done: false }] } });
  assert.equal(pending.firstGoal, null);
  assert.deepEqual(pending.badges.find(b => b.key === 'all'),
    { key: 'all', label: '今日达标', unlocked: false, have: 0, goal: 1 });
  // 已持久化的首达记录钉住首次：扩预算后的更大清单也不改首次值。
  const saved = { at: at(1), minutes: 20, total: 2 };
  const pinned = studyFeedback({ events: [], date: '2027-01-02', plan: { items: [
    { id: 'a', kind: 'practice', done: true }, { id: 'b', kind: 'practice', done: true },
    { id: 'c', kind: 'practice', done: true }, { id: 'd', kind: 'practice', done: true }] },
    goal: saved });
  assert.equal(pinned.firstGoal, saved);
  assert.deepEqual(pinned.badges.find(b => b.key === 'all'),
    { key: 'all', label: '今日达标', unlocked: true, have: 2, goal: 2 });
});

test('连学按北京时间判分日累计，求助日不算，未来事件不计', () => {
  const events = [graded('a', 1), { ...graded('b', 2), result: 'wrong' }, graded('c', 3),
    { item_id: 'd', kind: 'hint', created_at: at(3) }];
  const streaked = studyFeedback({ events, date: '2027-01-03', plan: { items: [] } });
  assert.equal(streaked.streak, 3);
  assert.equal(streaked.badges.find(b => b.key === 'streak3').unlocked, true);
  assert.equal(streaked.badges.find(b => b.key === 'first').unlocked, true);
  // 断一天后连学中断，只剩今天。
  const gap = studyFeedback({ events: [graded('a', 1), graded('b', 2), graded('c', 4)],
    date: '2027-01-04', plan: { items: [] } });
  assert.equal(gap.streak, 1);
  assert.equal(gap.badges.find(b => b.key === 'streak3').have, 1);
  // 只有求助或自评没有服务端判分不算学习日，首日徽章不亮。
  const helped = studyFeedback({ events: [{ item_id: 'a', kind: 'hint', created_at: at(1) },
    { item_id: 'b', result: 'ok', grading: 'self', created_at: at(1) }],
    date: '2027-01-01', plan: { items: [] } });
  assert.equal(helped.streak, 0);
  assert.equal(helped.badges.find(b => b.key === 'first').unlocked, false);
  // 明天的记录不能预支今天的连学。
  const future = studyFeedback({ events: [graded('a', 5)], date: '2027-01-04', plan: { items: [] } });
  assert.equal(future.streak, 0);
  assert.equal(future.badges.find(b => b.key === 'first').unlocked, false);
});

test('首次延迟变式只认首次独立 mastered 证据，即时保留与求助不算', () => {
  const bank = ['phys-motion-basic', 'phys-motion-retest', 'phys-motion-next', 'phys-motion-transfer',
    'phys-density-basic', 'phys-density-retest', 'phys-density-next', 'phys-density-transfer'].map(load);
  let day = 1;
  const service = createPractice([], new Map(), () => new Date(Date.UTC(2027, 0, day)), [], bank);
  const learner = crypto.randomUUID();
  const transfer = () => service.study(learner).feedback.firstTransfer;
  const answer = (id, partId, given) => service.grade({ id, partId, given }, learner).result;

  // 第一天独立通过基础题：还没有任何迁移证据。
  assert.equal(answer('phys-motion-basic', 'p1', '3'), 'ok');
  assert.equal(answer('phys-motion-basic', 'p2', '2.4'), 'ok');
  assert.equal(transfer(), null);
  // 第二天即时保留（next 阶段）通过只是巩固，不算迁移。
  day = 2;
  assert.equal(answer('phys-motion-next', 'p1', '160'), 'ok');
  assert.equal(answer('phys-motion-next', 'p2', '2'), 'ok');
  assert.equal(transfer(), null);
  // 第四天 transfer 阶段到期，独立通过即首次迁移，跨日证据按事件日期展示。
  day = 4;
  assert.equal(answer('phys-motion-transfer', 'p1', '50'), 'ok');
  assert.equal(transfer(), null);
  assert.equal(answer('phys-motion-transfer', 'p2', '7.5'), 'ok');
  assert.deepEqual(transfer(), { date: '2027-01-04', skill: '计算平均速度',
    title: '接力赛的目标时间', itemId: 'phys-motion-transfer' });
  // 同一学档另一技能更晚 mastered，首次事件保持不变。
  assert.equal(answer('phys-density-basic', 'p1', '0.9'), 'ok');
  assert.equal(answer('phys-density-basic', 'p2', '27'), 'ok');
  day = 5;
  assert.equal(answer('phys-density-next', 'p1', '24'), 'ok');
  assert.equal(answer('phys-density-next', 'p2', '2.25'), 'ok');
  day = 7;
  assert.equal(answer('phys-density-transfer', 'p1', '80'), 'ok');
  assert.equal(answer('phys-density-transfer', 'p2', '16'), 'ok');
  assert.deepEqual(transfer(), { date: '2027-01-04', skill: '计算平均速度',
    title: '接力赛的目标时间', itemId: 'phys-motion-transfer' });

  // 求助后的 transfer 通过不算独立迁移。
  const helped = crypto.randomUUID();
  const helpedTransfer = () => service.study(helped).feedback.firstTransfer;
  day = 1;
  assert.equal(service.grade({ id: 'phys-motion-basic', partId: 'p1', given: '3' }, helped).result, 'ok');
  assert.equal(service.grade({ id: 'phys-motion-basic', partId: 'p2', given: '2.4' }, helped).result, 'ok');
  day = 2;
  assert.equal(service.grade({ id: 'phys-motion-next', partId: 'p1', given: '160' }, helped).result, 'ok');
  assert.equal(service.grade({ id: 'phys-motion-next', partId: 'p2', given: '2' }, helped).result, 'ok');
  day = 4;
  assert.ok(service.help({ id: 'phys-motion-transfer', partId: 'p2', kind: 'hint' }, helped));
  assert.equal(service.grade({ id: 'phys-motion-transfer', partId: 'p1', given: '50' }, helped).result, 'ok');
  assert.equal(service.grade({ id: 'phys-motion-transfer', partId: 'p2', given: '7.5' }, helped).result, 'ok');
  assert.equal(helpedTransfer(), null);

  // 基础题就看提示只能走 guided，下阶段与跨日变式都被服务端锁住，永远到不了 mastered。
  const guided = crypto.randomUUID();
  day = 1;
  assert.ok(service.help({ id: 'phys-density-basic', partId: 'p1', kind: 'hint' }, guided));
  assert.equal(service.grade({ id: 'phys-density-basic', partId: 'p1', given: '0.9' }, guided).result, 'ok');
  assert.equal(service.grade({ id: 'phys-density-basic', partId: 'p2', given: '27' }, guided).result, 'ok');
  day = 2;
  assert.equal(service.grade({ id: 'phys-density-next', partId: 'p1', given: '24' }, guided), null);
  assert.equal(service.grade({ id: 'phys-density-transfer', partId: 'p1', given: '80' }, guided), null);
  assert.equal(service.study(guided).feedback.firstTransfer, null);
});
