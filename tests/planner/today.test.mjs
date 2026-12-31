import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPlan } from '../../planner/today.mjs';

const date = '2027-01-08';
const yesterday = '2027-01-07T15:59:59Z';
const today = '2027-01-07T16:00:00Z';

function task(id, subject = 'math') {
  return { subject, topic: '示例', name: id, dueItem: null, questions: [{ id }] };
}
function pair(id) {
  return { ...task(id), questions: [{ id }, { id: id + '-即时' }] };
}
function event(item_id, result, created_at = today) {
  return { item_id, created_at, ...(result === 'hint' ? { kind: result } : { result }) };
}
function plan(tasks, events = [], budget = 40, goals = {}, pace) {
  return buildPlan({ tasks, events, date, settings: { budget, goals }, pace });
}
const ids = items => items.map(item => item.id);

test('有限预算给跨日未做完的任务留位置，不因新题多而饿死续做', () => {
  const tasks = ['甲', '乙', '丙', '丁', '戊', '欠账', '错题'].map(id => task(id));
  tasks.push({ ...task('复测'), dueItem: '复测' });
  const events = [event('欠账', 'hint', yesterday), event('错题', 'wrong', yesterday),
    event('戊', 'ok'), event('丁', 'ok', '2026-12-31T16:00:00Z')];
  const result = plan(tasks, events);
  assert.deepEqual(ids(result.items), ['戊', '复测', '错题', '甲', '欠账', '丁']);
  assert.equal(result.minutes, 34);
  assert.equal(result.deferred, 2);
});

test('同日作答中的估时沿用当天开始时的类别，次日再转订正', () => {
  const tasks = [task('甲')];
  const inProgress = plan(tasks, [event('甲', 'wrong')], 20, {}, { 甲: 1.25 });
  assert.equal(inProgress.minutes, 10);
  assert.equal(inProgress.items[0].kind, 'correction');
  assert.equal(plan(tasks, [event('甲', 'wrong'), event('甲', 'ok')], 20, {}, { 甲: 1.25 }).minutes, 10);
  assert.equal(plan(tasks, [event('甲', 'wrong', yesterday)], 20, {}, { 甲: 1.25 }).minutes, 8);
});

test('三档预算都先排到期题，并给订正和新学各留一题，重复排程一致', () => {
  const tasks = ['甲', '乙', '丙', '丁', '戊', '己'].map(id => pair(id));
  tasks.push({ ...task('巩固'), dueItem: '巩固', questions: [{ id: '巩固', stage: 'next' }] });
  const events = ['甲', '乙', '丙'].map(id => event(id, 'wrong', yesterday));
  for (const budget of [20, 40, 60]) {
    const result = plan(tasks, events, budget);
    assert.deepEqual(result, plan(tasks, events, budget));
    assert.deepEqual(ids(result.items.slice(0, 3)), ['巩固', '甲', '丁']);
    assert.deepEqual(result.items.slice(0, 3).map(i => i.kind), ['retest', 'correction', 'new']);
    assert.equal(result.minutes, result.items.reduce((sum, i) => sum + i.minutes, 0));
    assert.ok(result.minutes <= budget);
    assert.equal(new Set(ids(result.items)).size + result.deferred, 13);
  }
});

test('常规先于即时，三组练习按实际题量排入，不用即时题抢先填空', () => {
  const tasks = ['甲', '乙', '丙'].map(id => pair(id));
  assert.deepEqual(ids(plan(tasks, [], 60).items), ['甲', '乙', '丙', '甲-即时', '乙-即时', '丙-即时']);
  assert.equal(plan(tasks).minutes, 36);
  assert.equal(plan(tasks).deferred, 1);
  const result = plan([task('甲'), pair('乙')], [event('甲', 'ok')], 20);
  assert.deepEqual(ids(result.items), ['甲', '乙']);
  const short = plan([pair('乙'), task('甲'), task('丙')], [
    event('甲', 'ok'), event('丙', 'wrong', yesterday),
  ], 20);
  assert.deepEqual(ids(short.items), ['甲', '丙']);
  assert.equal(short.deferred, 2);
});

test('缩短预算单列当天已完成和进行中，恢复预算不丢记录', () => {
  const tasks = ['甲', '乙', '丙', '丁', '戊', '己'].map(id => task(id));
  const events = [event('丁', 'hint'), event('戊', 'wrong'), event('甲', 'ok'),
    event('乙', 'ok'), event('丙', 'ok')];
  const full = plan(tasks, events, 60);
  const small = plan(tasks, events, 20);
  assert.deepEqual(ids(small.items), ['甲', '乙']);
  assert.equal(small.minutes, 16);
  assert.deepEqual(ids(small.completedExtra), ['丙']);
  assert.deepEqual(ids(small.activeExtra), ['丁', '戊']);
  assert.equal(small.deferred, 1);
  assert.equal(full.items.filter(i => i.done).length, 3);
  assert.deepEqual(plan(tasks, events, 60), full);
});

test('已完成后先排到期复测，进行中超额时不再填入即时题', () => {
  const tasks = [task('甲'), task('乙'), { ...task('变式'), dueItem: '变式' }, pair('丙')];
  const events = [event('甲', 'ok'), event('乙', 'hint'), event('丙', 'ok', yesterday)];
  const result = plan(tasks, events, 20);
  assert.deepEqual(ids(result.items), ['甲', '变式']);
  assert.deepEqual(ids(result.activeExtra), ['乙']);
  assert.equal(result.deferred, 1);
  assert.deepEqual(ids(plan(tasks, events).items), ['甲', '变式', '乙', '丙-即时']);
});

test('按北京时间区分订正、求助与今日完成，重复事件不重复排题', () => {
  const tasks = [pair('甲'), task('乙'), task('丙')];
  const events = [event('甲', 'wrong', yesterday), event('甲', 'ok'), event('甲', 'ok'),
    event('甲-即时', 'ok'), event('乙', 'hint', yesterday), event('丙', 'ok', yesterday)];
  const result = plan(tasks, events);
  assert.deepEqual(result.items.map(i => [i.id, i.kind, i.done]), [
    ['甲', 'correction', true], ['甲-即时', 'practice', true], ['乙', 'practice', false],
  ]);
  assert.doesNotMatch(result.items[1].reason, /掌握/);
  assert.equal(plan([task('甲')], [event('甲', 'wrong', yesterday), event('甲', 'ok', yesterday)]).items.length, 0);
});

test('缺题或尚未到期时不生成复测，已见复测可订正，已完成复测当天保留', () => {
  const empty = { minutes: 0, items: [], completedExtra: [], activeExtra: [], additional: [], deferred: 0 };
  const tasks = [{ ...task('甲'), status: 'missing', questions: [{ id: '甲', stage: 'transfer' }] }];
  assert.deepEqual(plan([], []), empty);
  assert.deepEqual(plan(tasks, [event('不可见', 'ok')]), empty);
  assert.equal(plan(tasks, [event('甲', 'wrong', yesterday)]).items[0].kind, 'correction');
  const [item] = plan(tasks, [event('甲', 'ok')]).items;
  assert.equal(item.kind, 'retest');
  assert.equal(item.done, true);
});

test('满一周的普通题仅供回看，不要求重交，跨日复测不循环派发', () => {
  const tasks = [task('甲'), task('乙'), { ...task('丙'), questions: [{ id: '丙', stage: 'next' }] }];
  const weekAgo = '2026-12-31T16:00:00Z';
  const result = plan(tasks, [event('甲', 'ok', weekAgo), event('乙', 'ok', '2027-01-01T16:00:00Z'),
    event('丙', 'ok', weekAgo)]);
  assert.deepEqual(ids(result.items), ['甲']);
  assert.equal(result.items[0].kind, 'review');
  assert.equal(result.items[0].done, true);
  assert.match(result.items[0].reason, /回看/);
  assert.equal(result.minutes, 0);
});

test('按各科满分折算目标差距，保留科内顺序，目标不影响复测优先级', () => {
  const tasks = [task('数'), task('物甲', 'physics'), task('物乙', 'physics'), task('化', 'chemistry')];
  const goals = { math: { recent: 60, target: 90 }, physics: { recent: 20, target: 60 },
    chemistry: { recent: 0, target: 50 } };
  assert.deepEqual(ids(plan(tasks, [], 20, goals).items), ['化', '物甲']);
  assert.deepEqual(ids(plan(tasks, [], 20, { physics: { target: 80 } }).items), ['数', '物甲']);
  assert.deepEqual(ids(plan(tasks, [], 40, { physics: { recent: 0, target: 80 } }).items)
    .filter(id => id.startsWith('物')), ['物甲', '物乙']);
  tasks.push({ ...task('复测'), dueItem: '复测' });
  assert.deepEqual(ids(plan(tasks, [], 20, goals).items), ['复测', '化']);
});

test('缩短预算按首次完成时间保留原有作答，不按题库顺序挤掉先做的题', () => {
  const result = plan(['甲', '乙', '丙'].map(id => task(id)),
    ['丙', '甲', '乙'].map(id => event(id, 'ok')), 20);
  assert.deepEqual(ids(result.items), ['丙', '甲']);
  assert.deepEqual(ids(result.completedExtra), ['乙']);
});

test('加练从求助到订正都不占目标学科或到期复测名额，来源只在当天有效', () => {
  const tasks = [task('数'), task('物', 'physics'), { ...task('复测'), dueItem: '复测' }];
  const goals = { physics: { recent: 20, target: 80 } };
  const before = plan(tasks, [], 20, goals);
  assert.deepEqual(ids(before.items), ['复测', '物']);
  const events = [];
  for (const result of ['hint', 'wrong', 'ok']) {
    events.push({ ...event('加练', result), planSource: 'extra' });
    const { additional, ...rest } = plan([...tasks, task('加练', 'physics')], events, 20, goals);
    assert.deepEqual({ ...rest, additional: [] }, before);
    assert.deepEqual(ids(additional), ['加练']);
    assert.equal(additional[0].done, result === 'ok');
  }
  const next = plan([task('加练')], [{ ...event('加练', 'wrong', yesterday), planSource: 'extra' }]);
  assert.deepEqual(next.additional, []);
  assert.equal(next.items[0].kind, 'correction');
});

test('首次整题完成决定来源，同秒重答和预算往返不混淆加练与调整前完成', () => {
  const tasks = ['加练', '甲', '乙', '丙'].map(id => task(id));
  tasks[3].questions[0].parts = [{ id: 'a' }, { id: 'b' }];
  const events = [
    { ...event('加练', 'ok'), planSource: 'extra' },
    { ...event('加练', 'ok'), planSource: 'planned' },
    event('甲', 'ok'), { ...event('乙', 'ok'), planSource: 'planned' },
    { ...event('丙', 'ok'), part_id: 'a', planSource: 'extra' },
    { ...event('丙', 'ok'), part_id: 'b', complete: true, planSource: 'planned' },
    { ...event('丙', 'ok'), part_id: 'b', complete: true, planSource: 'extra' },
  ];
  const small = plan(tasks, events, 20);
  assert.deepEqual(ids(small.items), ['甲', '乙']);
  assert.deepEqual(ids(small.completedExtra), ['丙']);
  assert.deepEqual(small.additional, [{ id: '加练', name: '加练', subject: 'math', kind: 'new',
    minutes: 8, done: true, reason: '今天已完成首次练习' }]);
  const large = plan(tasks, events, 40);
  assert.deepEqual(ids(large.items), ['甲', '乙', '丙']);
  assert.deepEqual(large.completedExtra, []);
  assert.deepEqual(large.additional, small.additional);
  assert.deepEqual(plan(tasks, events, 20), small);
});

test('先按剩余问数加时再乘题号倍率，完成后恢复当天问数，回看仍免费', () => {
  const multi = task('多问');
  multi.questions[0].parts = ['a', 'b', 'c', 'd'].map(id => ({ id }));
  const events = [{ ...event('多问', 'ok', yesterday), part_id: 'a' },
    { ...event('多问', 'wrong', yesterday), part_id: 'b' }];
  const estimate = () => plan([multi], events, 20, {}, { 多问: 1.25 }).minutes;
  assert.equal(estimate(), 10);
  events.push({ ...event('多问', 'ok'), part_id: 'b' });
  assert.equal(estimate(), 9);
  events.push({ ...event('多问', 'ok'), part_id: 'c' },
    { ...event('多问', 'ok'), part_id: 'd', complete: true });
  assert.equal(estimate(), 10);
  assert.equal(plan([multi], [event('多问', 'ok', '2026-12-31T16:00:00Z')], 20, {}, { 多问: 1.25 }).minutes, 0);
});

test('校准后按实际分钟控制预算，到期多问复测优先，超时新题顺延', () => {
  const due = { ...task('复测'), dueItem: '复测',
    questions: [{ id: '复测', stage: 'next', parts: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }] };
  const result = plan([task('快'), task('普通'), due], [], 20, {}, { 快: 0.75, 复测: 1.25 });
  assert.deepEqual(result.items.map(i => [i.id, i.minutes]), [['复测', 10], ['快', 6]]);
  assert.equal(result.minutes, 16);
  assert.equal(result.deferred, 1);
});
