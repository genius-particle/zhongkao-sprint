import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { server } from '../../scripts/server.mjs';

// 导入宿主使用独立的内存 SQLite，不接触本地学生数据。
let base;
before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api/';
});
after(() => server.close());

async function request(user, path, data, status = 200, headers = {}) {
  const response = await fetch(base + path, {
    headers: { ...(user && { 'x-study': user }), 'content-type': 'application/json', ...headers },
    method: data === undefined ? 'GET' : 'POST', body: JSON.stringify(data),
  });
  assert.equal(response.status, status, path);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return response.json();
}

test('H32–34 数学年卷按学档读取，年份与题号严格匹配，越权和跨源写入被拒绝', async () => {
  const student = crypto.randomUUID();
  for (const path of ['me/solve', 'me/solve/2024', 'me/solve/2024/1']) {
    await request(null, path, undefined, 401);
    await request('member-' + student, path, undefined, 401);
  }
  for (const path of ['2023', '2026/0', '2025/01', '2024/24', '2024/2/solution/1']) {
    await request(student, 'me/solve/' + path, undefined, 404);
  }
  const index = await request(student, 'me/solve');
  assert.deepEqual(index.years.map(y => y.year).sort(), [2024, 2025, 2026]);
  for (const { year } of index.years) {
    const { slots } = await request(student, 'me/solve/' + year);
    assert.deepEqual(slots.map(q => q.number), Array.from({ length: 23 }, (_, i) => i + 1));
    assert.ok(slots.every(q => q.last === null));
  }
  const path = 'me/solve/2024/1';
  await request(student, path + '/answer', { given: 'B' }, 403, { origin: 'http://localhost' });
  await request(student, path + '/answer', { given: 'B' }, 415, { 'content-type': 'text/plain' });
  assert.deepEqual((await request(student, path)).history, []);
});

test('H35 漏选和重复请求只留一次错误，两种入口均受保护，改正后仅本人可读', async () => {
  const a = crypto.randomUUID(), b = crypto.randomUUID();
  const path = 'me/solve/2024/8';
  const draft = { given: 'CA', requestId: crypto.randomUUID() };
  const incomplete = await Promise.all([1, 2].map(() => request(a, path + '/answer', draft)));
  assert.deepEqual(incomplete, [{ result: 'missing' }, { result: 'missing' }]);
  assert.equal((await request(a, path)).history.length, 1);
  await request(a, path + '/answer', { ...draft, given: 'DCA' }, 409);
  const solutions = [path + '/solution', 'me/papers/math/2024/8/solution'];
  for (const url of solutions) await request(a, url, undefined, 403);
  assert.equal((await request(a, 'me/solve/2024')).slots[7].last, 'missing');
  assert.deepEqual(await request(a, path + '/answer', { given: 'DCA' }), { result: 'ok' });
  assert.equal((await request(a, 'me/solve/2024')).slots[7].last, 'ok');
  assert.equal((await request(a, 'me/solve/2025')).slots[7].last, null);
  for (const url of solutions) {
    assert.equal((await request(a, url)).answer, 'ACD');
    await request(b, url, undefined, 403);
  }
  assert.deepEqual((await request(b, path)).history, []);
});

test('H36–37 填空和分问自评按用户持久化，重置后旧页不可回写', async () => {
  const a = crypto.randomUUID(), b = crypto.randomUUID();
  const fill = 'me/solve/2024/11', solve = 'me/solve/2024/16';
  for (const given of ['', '  ', '1/0', null]) await request(a, fill + '/fill', { given }, 400);
  assert.equal((await request(a, fill + '/fill', { given: '2' })).result, 'wrong');
  assert.equal((await request(a, fill + '/fill', { given: '9/3' })).result, 'ok');
  assert.deepEqual((await request(a, fill)).history.map(row => row.given), ['2', '9/3']);
  assert.deepEqual(await request(a, solve + '/solution/1'), { answer: '4' });
  assert.deepEqual((await request(a, solve)).history, []);
  const self = { part: 1, ok: false };
  const graded = await request(a, solve + '/self', self);
  assert.ok(graded.explain);
  await request(a, solve + '/self', self);
  const { parts, history } = await request(a, solve);
  assert.equal(history.length, 1);
  assert.equal(parts[0].explain, graded.explain);
  assert.equal(parts[1].self, null);
  assert.ok(!('answer' in parts[1]) && !('explain' in parts[1]));
  await request(a, 'me/papers/math/2024/16/solution', undefined, 403);
  await request(b, solve + '/self', { part: 2, ok: true });
  await request(a, 'reset', {});
  for (const path of [fill, solve]) assert.deepEqual((await request(a, path)).history, []);
  await request(a, solve + '/self', self, 409);
  await request(a, fill + '/fill', { given: '3' }, 409);
  const revision = (await request(a, 'study')).revision;
  assert.ok(revision > 0);
  await request(a, fill + '/fill', { given: '3' }, 200, { 'x-study-revision': String(revision) });
  assert.deepEqual((await request(b, solve)).parts.map(p => p.self), [null, true]);
});

test('H36 填空前缀与单位：正确别名判对，错写判错，历史原文保存且可订正', async () => {
  // 同一组 14 例：前 9 正、后 5 反
  const cases = [
    [2024, 11, 'x = 3', 'ok'], [2025, 12, '30 Ω', 'ok'], [2025, 14, '10.5 m', 'ok'],
    [2026, 12, '60', 'ok'], [2025, 11, '−23 元', 'ok'], [2025, 12, '30 欧姆', 'ok'],
    [2025, 14, '10.5米', 'ok'], [2026, 12, '60本', 'ok'], [2025, 12, '30', 'ok'],
    [2025, 12, '30 m', 'wrong'], [2024, 11, 'y=3', 'wrong'], [2026, 12, '61 本', 'wrong'],
    [2025, 14, '10.5 cm', 'wrong'], [2025, 12, '30 ΩΩ', 'wrong'],
  ];
  for (const [year, number, given, want] of cases) {
    const user = crypto.randomUUID(), question = `me/solve/${year}/${number}`;
    assert.deepEqual(await request(user, question + '/fill', { given }), { result: want }, given);
    const { history } = await request(user, question);
    assert.deepEqual(history.map(h => [h.given, h.result]), [[given, want]]); // 原文入历史
  }
  // 其余 10 个无别名填空题位：等价数值照旧判对，单位/杂项不被剥离
  const plain = [
    [2024, 12, '(−1, 2)', 'ok'], [2024, 12, '(−1, 2)米', 'wrong'],
    [2024, 13, '20.0', 'ok'], [2024, 13, '20米', 'wrong'],
    [2024, 14, '6', 'ok'], [2024, 14, '6m', 'wrong'],
    [2024, 15, '4', 'ok'], [2024, 15, '4米', 'wrong'],
    [2025, 13, '乙', 'ok'], [2025, 13, '甲', 'wrong'],
    [2025, 15, '14', 'ok'], [2025, 15, '14本', 'wrong'],
    [2026, 11, '3x(2x−3)', 'ok'], [2026, 11, 'x(6x−9)', 'wrong'],
    [2026, 13, '0.6', 'ok'], [2026, 13, '2/5', 'wrong'],
    [2026, 14, '12', 'ok'], [2026, 14, '12m', 'wrong'],
    [2026, 15, '4', 'ok'], [2026, 15, '4Ω', 'wrong'],
  ];
  for (const [year, number, given, want] of plain) {
    assert.deepEqual(
      await request(crypto.randomUUID(), `me/solve/${year}/${number}/fill`, { given }),
      { result: want }, given);
  }
  // 别名大小写补例：X、M、小写 ω 判错；全角小写折半与无别名题位的原归一不受影响
  const letter = [
    [2024, 11, 'X=3', 'wrong'], [2025, 14, '10.5 M', 'wrong'], [2025, 12, '30 ω', 'wrong'],
    [2024, 11, 'ｘ＝３', 'ok'], [2026, 11, '3X(2X−3)', 'ok'],
  ];
  for (const [year, number, given, want] of letter) {
    assert.deepEqual(
      await request(crypto.randomUUID(), `me/solve/${year}/${number}/fill`, { given }),
      { result: want }, given);
  }
  // 句号只去一次与 Ω 兼容补例：句中句号、双句号不再因二次去句号误判 ok
  const stops = [
    [2025, 12, '30。Ω', 'wrong'], [2025, 12, '30。。', 'wrong'], [2025, 12, '30。欧姆。', 'wrong'],
    [2025, 12, '30 \u2126', 'ok'], [2025, 12, '30 Ω。', 'ok'],
  ];
  for (const [year, number, given, want] of stops) {
    assert.deepEqual(
      await request(crypto.randomUUID(), `me/solve/${year}/${number}/fill`, { given }),
      { result: want }, given);
  }
  // 零分母不可判 400 且不入历史；带前缀/单位同样适用
  for (const [year, number, given] of
    [[2024, 11, '1/0'], [2024, 11, 'x=1/0'], [2025, 12, '30/0 Ω'], [2026, 12, '60/0本']]) {
    const user = crypto.randomUUID();
    await request(user, `me/solve/${year}/${number}/fill`, { given }, 400);
    assert.deepEqual((await request(user, `me/solve/${year}/${number}`)).history, []);
  }
  // 防抖回放、带单位订正、ok 锁定、解析解锁与账户隔离
  const user = crypto.randomUUID(), rid = 'fill-unit-1', path = 'me/solve/2025/12/fill';
  assert.deepEqual(await request(user, path, { given: '30 m', requestId: rid }), { result: 'wrong' });
  await request(user, path, { given: '30 Ω', requestId: rid }, 409); // 同 id 异答是冲突
  assert.deepEqual(await request(user, path, { given: '30 m', requestId: rid }), { result: 'wrong' });
  assert.deepEqual(await request(user, path, { given: '30 Ω' }), { result: 'ok' });
  await request(user, path, { given: '30 欧姆' }, 409); // 已对锁定
  assert.equal((await request(user, 'me/solve/2025/12/solution')).answer, '30');
  assert.deepEqual((await request(user, 'me/solve/2025/12')).history.map(h => [h.given, h.result]),
    [['30 m', 'wrong'], ['30 Ω', 'ok']]);
  const stranger = crypto.randomUUID();
  assert.equal((await request(stranger, 'me/solve/2025/12')).history.length, 0);
  await request(stranger, 'me/solve/2025/12/solution', undefined, 403);
});
