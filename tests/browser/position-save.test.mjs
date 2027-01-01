import assert from 'node:assert/strict';
import test from 'node:test';
import { addPendingStart, beginPositionWrite, boundedQueue, endPositionWrite, pendingStartsFor, savePositionLimitMs, waitForStarts } from '../../src/positionSave.ts';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const limit = 40;
const micro = limit + 300;

test('等待上限是明确的正数毫秒', () => {
  assert.equal(typeof savePositionLimitMs, 'number');
  assert.ok(Number.isFinite(savePositionLimitMs) && savePositionLimitMs > 0);
});

test('队列尾拒绝时立即放行：不误报未确认也不泄漏未处理拒绝', async () => {
  let stuck = 0;
  let unhandled = 0;
  const onUnhandled = () => { unhandled += 1 };
  process.on('unhandledRejection', onUnhandled);
  try {
    const bounded = boundedQueue(Promise.reject(new Error('boom')), () => { stuck += 1 }, limit);
    await bounded;
    await wait(micro);
    assert.equal(stuck, 0, '拒绝不得触发超时提示');
    assert.equal(unhandled, 0, '拒绝路径不得泄漏未处理拒绝');
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('队列尾在限内完成时立即放行且不触发未确认提示', async () => {
  let stuck = 0;
  const tail = wait(5).catch(() => {});
  const bounded = boundedQueue(tail, () => { stuck += 1 }, limit);
  await bounded;
  assert.equal(stuck, 0);
  await wait(micro);
  assert.equal(stuck, 0, '限内完成不触发提示');
});

test('队列尾始终未决时按上限中止在途请求并提示一次，迟到完成不再二次提示', async () => {
  let stuck = 0;
  const controller = new AbortController();
  const release = Promise.withResolvers();
  const tail = release.promise.then(() => {}).catch(() => {});
  const bounded = boundedQueue(tail, () => {
    stuck += 1;
    controller.abort();
  }, limit);
  const startedAt = Date.now();
  await bounded;
  const elapsed = Date.now() - startedAt;
  assert.ok(elapsed >= limit - 5 && elapsed < micro, '放行时刻应接近上限');
  assert.equal(stuck, 1);
  assert.equal(controller.signal.aborted, true, '超时回调中止在途请求');
  release.resolve();
  await wait(5);
  assert.equal(stuck, 1, '迟到完成不重复提示');
  await wait(micro);
  assert.equal(stuck, 1);
});

test('放行后的队列尾拒绝不外泄，也不重复提示', async () => {
  let stuck = 0;
  let unhandled = 0;
  const onUnhandled = () => { unhandled += 1 };
  process.on('unhandledRejection', onUnhandled);
  try {
    const release = Promise.withResolvers();
    const tail = release.promise.then(() => {}).catch(() => {});
    const bounded = boundedQueue(tail, () => { stuck += 1 }, limit);
    await bounded;
    release.reject(new Error('late failure'));
    await wait(micro);
    assert.equal(stuck, 1);
    assert.equal(unhandled, 0);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('延迟成功的写入在限内返回逐个结果', async () => {
  const starts = new Set([
    { saving: wait(5).then(() => 'a'), cancel: () => {} },
    { saving: wait(limit / 2).then(() => 'b'), cancel: () => {} },
  ]);
  const waited = await waitForStarts('delayed', starts, limit);
  assert.equal(waited.timedOut, false);
  assert.deepEqual(waited.results.map(result => result.status), ['fulfilled', 'fulfilled']);
  assert.deepEqual(waited.results.map(result => result.value), ['a', 'b']);
});

test('明确失败的写入按拒绝结果返回，不视为超时', async () => {
  const failed = Promise.reject(new Error('failed'));
  failed.catch(() => {});
  const starts = new Set([
    { saving: failed, cancel: () => {} },
    { saving: wait(5), cancel: () => {} },
  ]);
  const waited = await waitForStarts('rejected', starts, limit);
  assert.equal(waited.timedOut, false);
  assert.deepEqual(waited.results.map(result => result.status), ['rejected', 'fulfilled']);
});

test('始终无响应的写入按上限超时，取消在途请求并移出清单', async () => {
  let cancelled = 0;
  addPendingStart('hang', new Promise(() => {}), wait(limit * 2), () => { cancelled += 1 });
  const startedAt = Date.now();
  const waited = await waitForStarts('hang', pendingStartsFor('hang'), limit);
  const elapsed = Date.now() - startedAt;
  assert.equal(waited.timedOut, true);
  assert.deepEqual(waited.results, []);
  assert.ok(elapsed >= limit - 5 && elapsed < micro, '超时时刻应接近上限');
  assert.equal(cancelled, 1, '超时必须取消在途请求');
  assert.equal(pendingStartsFor('hang'), undefined, '超时后本批写入移出清单');
  addPendingStart('hang', wait(limit), wait(limit * 2), () => {});
  assert.ok(pendingStartsFor('hang'), '超时不影响之后新登记的写入');
});

test('超时移出等待开始时的本批写入，保留等待期间新登记的写入', async () => {
  const entryHeld = addPendingStart('during', new Promise(() => {}), wait(limit * 2), () => {});
  const mapped = pendingStartsFor('during');
  const waited = waitForStarts('during', mapped, limit);
  const entryLate = addPendingStart('during', new Promise(() => {}), wait(limit * 3), () => {});
  assert.equal((await waited).timedOut, true);
  const remaining = pendingStartsFor('during');
  assert.equal(remaining?.has(entryHeld), false, '本批写入已移出');
  assert.ok(remaining?.has(entryLate), '等待期间新登记的写入保留');
});

test('同一批写入被多处同时等待时超时都放行且取消保持幂等', async () => {
  const controller = new AbortController();
  addPendingStart('twice', new Promise(() => {}), wait(limit * 2), () => controller.abort());
  const starts = pendingStartsFor('twice');
  const [first, second] = await Promise.all([
    waitForStarts('twice', starts, limit),
    waitForStarts('twice', starts, limit),
  ]);
  assert.equal(first.timedOut, true);
  assert.equal(second.timedOut, true);
  assert.equal(controller.signal.aborted, true);
  assert.equal(pendingStartsFor('twice'), undefined);
});

test('旧集合的迟到释放不得删除新集合的登记', async () => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  addPendingStart('race', first.promise, first.promise, () => {});
  const mapped = pendingStartsFor('race');
  assert.equal((await waitForStarts('race', mapped, limit)).timedOut, true);
  assert.equal(pendingStartsFor('race'), undefined, '超时移出后空档清掉');
  const entrySecond = addPendingStart('race', second.promise, second.promise, () => {});
  const withSecond = pendingStartsFor('race');
  assert.ok(withSecond?.has(entrySecond), '新集合登记在案');
  first.resolve();
  await wait(5);
  assert.equal(pendingStartsFor('race'), withSecond, '旧集合的迟到清理不得删除新集合');
  assert.ok(withSecond.has(entrySecond));
});

test('新的位置写入会中止同一学档仍在途的旧客户端请求', () => {
  const first = beginPositionWrite('writer');
  assert.equal(first.signal.aborted, false);
  const second = beginPositionWrite('writer');
  assert.equal(first.signal.aborted, true, '旧客户端请求已中止；已送达服务端的请求不由此保证');
  assert.equal(second.signal.aborted, false);
  assert.notEqual(first, second);
});

test('写入结束只清理自己仍登记的控制器', () => {
  const first = beginPositionWrite('finish');
  endPositionWrite('finish', first);
  const second = beginPositionWrite('finish');
  assert.equal(first.signal.aborted, false, '已结束的旧控制器不影响新写入');
  assert.equal(second.signal.aborted, false);
  endPositionWrite('finish', first);
  const third = beginPositionWrite('finish');
  assert.equal(second.signal.aborted, true, '旧控制器清理不得移除当前控制器');
  assert.equal(third.signal.aborted, false);
  endPositionWrite('finish', third);
});

test('不同学档的写入互不取消', () => {
  const first = beginPositionWrite('writer-a');
  const second = beginPositionWrite('writer-b');
  assert.equal(first.signal.aborted, false);
  assert.equal(second.signal.aborted, false);
});

test('跨路由清单按学档隔离，释放后清理空档', async () => {
  const first = wait(5);
  const second = wait(10);
  addPendingStart('iso-a', first, first.catch(() => {}), () => {});
  addPendingStart('iso-b', second, second.catch(() => {}), () => {});
  assert.ok(pendingStartsFor('iso-a'));
  assert.ok(pendingStartsFor('iso-b'));
  await wait(20);
  assert.equal(pendingStartsFor('iso-a'), undefined, '释放后清理空档');
  assert.equal(pendingStartsFor('iso-b'), undefined);
});
