import assert from 'node:assert/strict';
import test from 'node:test';
import { appendTime, studyTime } from '../../planner/time.mjs';
import { trackActivity } from '../../src/useStudyTime.ts';

const date = '2027-01-01';
const today = Date.parse(date + 'T00:00:00+08:00');
const day = 86400000;

test('只接收近期正整数毫秒区间，单段至多 30 秒，重发不重复写入', () => {
  const row = { id: 'a', start: today - 30000, end: today };
  const rows = appendTime([], { ...row, extra: true }, today);
  assert.deepEqual(rows, [row]);
  assert.deepEqual(appendTime(rows, row, today), rows);
  for (const change of [{ start: row.start - 1 }, { start: today }, { start: today - 0.5 },
    { id: '' }, { end: String(today) }]) {
    assert.equal(appendTime(rows, { ...row, ...change }, today), null);
  }
  assert.equal(appendTime(rows, row, today + 120001), null);
  assert.equal(appendTime(rows, row, today - 5001), null);
  assert.deepEqual(rows, [row]);
});

test('跨题乱序重叠按北京时间切日，累计保留窗口以前的时间', () => {
  const rows = [[0, 10500], [-10000, 5000], [5000, 6000], [10500, 12000],
    [-40 * day, -40 * day + 30000], [day, day + 5000]].map(([a, b], id) =>
    ({ id: String(id), start: today + a, end: today + b }));
  assert.deepEqual(studyTime(rows, [], [], date), { todaySeconds: 12, totalSeconds: 52, pace: {} });
});

function sample(durations, first = today - day) {
  const tasks = [], events = [], rows = [];
  let start = first;
  for (const [i, duration] of durations.entries()) {
    const id = 'q' + i;
    tasks.push({ subject: 'math', questions: [{ id }] });
    for (let n = 0; n < duration * 2; n++) {
      rows.push({ id, start, end: start + 30000 });
      start += 30000;
    }
    events.push({ item_id: id, result: 'ok', grading: 'server', created_at: new Date(start).toISOString() });
    start += 60000;
  }
  tasks.push({ subject: 'math', questions: [{ id: 'next' }, { id: 'other', stage: 'next' }] });
  const read = () => studyTime(rows, events, tasks, date);
  return { tasks, rows, events, read, pace: () => read().pace.next };
}

test('昨天求助过的题属于续做，不能套用新学样本', () => {
  const { events, read } = sample([6, 6, 6]);
  assert.equal(read().pace.next, 0.75);
  events.push({ kind: 'hint', item_id: 'next', created_at: new Date(today - 1000).toISOString() });
  assert.equal(read().pace.next, undefined);
});

test('同科同类取最近九道有效样本的中位数，剔除极值且限制倍率', () => {
  assert.equal(sample([8, 8, 1, 25]).pace(), undefined);
  assert.equal(sample([3, 4, 5]).pace(), 0.75);
  assert.equal(sample([11, 12, 13]).pace(), 1.25);
  assert.equal(sample([6, 7, 8, 10]).pace(), 7.5 / 8);
  assert.equal(sample([6, 6, 6, 6, 6, 9, 9, 9, 9, 9]).pace(), 9 / 8);
  const { tasks, events, read, pace } = sample([7, 7, 7]);
  assert.equal(read().pace.other, undefined);
  tasks[0].subject = 'physics';
  assert.equal(pace(), undefined);
  tasks[0].subject = 'math';
  events[0].grading = 'self';
  assert.equal(pace(), undefined);
});

test('仅用前 30 个完整北京日，跨起点先去重，完成后停留只计入总时长', () => {
  const first = today - 30 * day;
  assert.equal(sample([6, 8, 9], first - day).pace(), undefined);
  assert.equal(sample([6, 8, 9], today).pace(), undefined);
  const { rows, events, read, pace } = sample([8, 6, 9], first);
  rows.push({ id: 'other', start: first - 10000, end: first + 15000 });
  const finish = Date.parse(events[0].created_at);
  rows.push({ id: 'q0', start: finish, end: finish + 30000 });
  events.push({ ...events[0], created_at: new Date(finish + 30000).toISOString() });
  assert.equal(pace(), (480 - 15) / 480);
  assert.equal(read().totalSeconds, 23 * 60 + 40);
});

test('分问仅整题完成采样，跨日订正按剩余问数归一化', () => {
  const { tasks, events, read } = sample([6, 6, 6]);
  for (const task of tasks) {
    const q = task.questions[0];
    q.parts = [{ id: 'a' }, { id: 'b' }];
    for (const part_id of ['a', 'b']) events.push({ item_id: q.id, part_id, grading: 'server',
      created_at: new Date(today - 2 * day).toISOString(), result: part_id === 'a' ? 'ok' : 'wrong' });
  }
  for (const event of events.slice(0, 3)) event.part_id = 'b';
  assert.deepEqual(read().pace, {});
  for (const event of events.slice(0, 3)) event.complete = true;
  assert.equal(read().pace.next, 1);
});

test('相邻操作恰好 30 秒计入，超过一毫秒舍去整段', () => {
  const sent = [], handlers = new Map();
  let time = 0, timer;
  const win = {
    addEventListener: (type, fn) => handlers.set(type, fn),
    removeEventListener: type => handlers.delete(type),
    setTimeout(fn, ms) { timer = { fn, due: time + ms }; },
    clearTimeout() { timer = null; },
    visibilityState: 'visible', hasFocus: () => true,
  };
  const stop = trackActivity(win, win, (...pair) => sent.push(pair), () => time);
  for (time of [0, 30000, 60001, 60051]) {
    if (timer && timer.due <= time) timer.fn();
    handlers.get('keydown')({ isTrusted: true });
  }
  stop();
  assert.deepEqual(sent, [[0, 30000], [60001, 60051]]);
});

test('前台连续操作分段，失焦、隐藏、离页和切题仅结算到末次操作', () => {
  const handlers = new Map(), sent = [];
  const win = {
    addEventListener: (type, fn) => handlers.set(type, fn),
    removeEventListener: type => handlers.delete(type),
    setTimeout() {}, clearTimeout() {}, visibilityState: 'visible', hasFocus: () => true,
  };
  let time = 0;
  const stop = trackActivity(win, win, (...pair) => sent.push(pair), () => time);
  function act(t, props) {
    time = t;
    handlers.get('keydown')({ isTrusted: true, ...props });
  }
  act(20000);
  act(40000);
  act(41000, { repeat: true });
  act(42000, { isTrusted: false });
  handlers.get('blur')();
  act(50000);
  act(81000);
  act(82000);
  win.visibilityState = 'hidden';
  handlers.get('visibilitychange')();
  act(83000);
  win.visibilityState = 'visible';
  act(85000);
  act(86000);
  handlers.get('pagehide')();
  act(88000);
  act(89000);
  stop();
  assert.equal(handlers.size, 0);
  assert.deepEqual(sent, [[0, 30000], [30000, 40000], [81000, 82000], [85000, 86000], [88000, 89000]]);
});
