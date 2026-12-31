import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearMarks, project, saveMark, syncMarks } from '../../src/offline.ts';

const user = crypto.randomUUID();
const other = crypto.randomUUID();
const pid = 'pt_9_ch17_002';
const weak = { pid, st: 'weak', source: 'manual' };
const lit = { ...weak, st: 'lit' };
const offline = async () => { throw new TypeError('offline'); };

function setup(t) {
  const storage = Object.create({
    getItem(key) { return this[key] ?? null; },
    setItem(key, value) { this[key] = value; },
    removeItem(key) { delete this[key]; },
  });
  const network = { onLine: false };
  for (const [name, value] of [['localStorage', storage], ['navigator', network]]) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }
  return network;
}

test('断网后的自测不覆盖手动薄弱，清当前账号不动另一队列', async t => {
  const network = setup(t);
  await saveMark(user, 0, weak, offline);
  await saveMark(user, 0, { ...lit, source: 'auto' }, offline);
  await saveMark(other, 0, lit, offline);
  const info = { subject: 'physics', points: { [pid]: { id: pid, pre: [], state: 'none' } }, domains: [], blocks: [] };
  const projected = project(info, user, 0);
  assert.equal(projected.points[pid].state, 'weak');
  assert.equal(projected.progress.weak, 1);
  assert.equal(info.points[pid].state, 'none');
  clearMarks(user);
  network.onLine = true;
  await syncMarks(user, 0, () => assert.fail('已退出学档不能重放'));
  let latest;
  await syncMarks(other, 0, (_, _path, body) => { latest = body.items.at(-1); });
  assert.equal(latest.st, 'lit');
});

test('重连上传期间另一标签修改同一点，新值保留到确认后才清除', async t => {
  const network = setup(t);
  await saveMark(user, 0, weak, offline);
  network.onLine = true;
  const rows = [];
  await syncMarks(user, 0, async (_, _path, body) => {
    rows.push(...body.items);
    network.onLine = false;
    await saveMark(user, 0, lit, offline);
    network.onLine = true;
  });
  await syncMarks(user, 0, (_, _path, body) => { rows.push(...body.items); });
  assert.deepEqual(rows.map(row => row.st), ['weak', 'lit']);
  assert.ok(Date.parse(rows[1].ts) > Date.parse(rows[0].ts));
  await syncMarks(user, 0, () => assert.fail('已确认的记录不应重传'));
});

test('同一毫秒连续修改三次，最后一次优先且回放顺序稳定', async t => {
  const network = setup(t);
  const at = Date.parse('2027-02-01T00:00:00Z');
  t.mock.method(Date, 'now', () => at);
  for (const st of ['weak', 'lit', 'learning']) {
    await saveMark(user, 0, { ...weak, st }, offline);
  }
  network.onLine = true;
  const rows = [];
  await syncMarks(user, 0, (_, _path, body) => { rows.push(...body.items); });
  assert.deepEqual(rows.map(row => row.st), ['weak', 'lit', 'learning']);
  assert.deepEqual(rows.map(row => Date.parse(row.ts)), [at, at + 1, at + 2]);
});

test('损坏的本地缓存和重置前的旧记录不妨碍另一考点重连', async t => {
  const network = setup(t);
  await saveMark(user, 0, weak, offline);
  localStorage.setItem('zhongkao.mark.' + user + '.1.bad', '{');
  localStorage.setItem('zhongkao.mark.' + user + '.1.empty', 'null');
  await saveMark(user, 1, lit, offline);
  network.onLine = true;
  const rows = [];
  await syncMarks(user, 1, (_, _path, body) => { rows.push(...body.items); });
  assert.deepEqual(rows.map(row => row.st), ['lit']);
  assert.deepEqual(Object.keys(localStorage), []);
});
