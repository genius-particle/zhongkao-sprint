import { repoPath } from '../../scripts/paths.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { handleRequest } from '../../shared/runtime/http.mjs';
import { createIdentity } from '../../shared/runtime/identity.mjs';
import { createPractice } from '../../shared/runtime/practice.mjs';

const pid = 'pt_9_ch17_002';
const second = 'mt_8b_ch23_002';
const catalog = { knowledge: { [pid]: {}, [second]: {} } };

function setup(bank = []) {
  const people = ['测试甲', '测试乙'].map(nickname => ({ nickname, invite_code: crypto.randomUUID() }));
  const invites = people.map(({ nickname, invite_code }) => ({
    nickname, id: crypto.randomUUID(), digest: createHash('sha256').update(invite_code).digest('hex'),
  }));
  const store = new Map();
  let now = Date.parse('2027-01-01T00:00:00Z');
  const identity = createIdentity(store, JSON.stringify(invites), () => now);
  const service = createPractice([], store, () => new Date(now), [], bank);
  function call(path, cookie = '', body, headers) {
    return handleRequest(new Request('http://localhost/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, ...headers },
      body: JSON.stringify(body),
    }), service, catalog, undefined, identity);
  }
  async function login(index = 0, old = '') {
    const res = await call('identity/login', old, people[index]);
    assert.equal(res.status, 200);
    const full = res.headers.get('set-cookie');
    assert.ok(/HttpOnly/i.test(full) && /SameSite=Strict/i.test(full) && /Max-Age=2592000/i.test(full));
    const cookie = full.split(';')[0];
    const user = await res.json();
    assert.deepEqual(Object.keys(user).sort(), ['nickname', 'role', 'user_id']);
    assert.equal(user.nickname, people[index].nickname);
    assert.deepEqual(await (await call('me', cookie)).json(), user);
    return { cookie, id: user.user_id };
  }
  return { call, login, people, advance: ms => { now += ms; } };
}

test('位图必须由有效会话读取，题号、版本、可见性均由服务端核实', async () => {
  const path = 'me/assets/phys-motion-basic/v2/track.png';
  const empty = setup();
  assert.equal((await empty.call(path, (await empty.login()).cookie)).status, 404);
  const { readFileSync } = await import('node:fs');
  const { call, login } = setup(['basic', 'retest', 'next'].map(id =>
    JSON.parse(readFileSync(repoPath('bank/phys-motion-' + id + '.json')))));
  assert.equal((await call(path)).status, 401);
  assert.equal((await call(path, '', undefined, { 'X-Study': crypto.randomUUID() })).status, 401);
  const { cookie } = await login();
  for (const wrong of ['phys-motion-next/v2/track.png', 'phys-motion-basic/v1/track.png',
    'phys-motion-basic/v2/unknown.png', 'phys-motion-basic%2Fv2%2Ftrack.png']) {
    assert.equal((await call('me/assets/' + wrong, cookie)).status, 404);
  }
  const response = await call(path, cookie);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(Buffer.from(await response.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
  await call('identity/logout', cookie, {});
  assert.equal((await call(path, cookie)).status, 401);
});

test('邀请匹配才登录，会话 30 天到期，退出后读写均需重新登录', async () => {
  const { call, login, advance, people } = setup();
  assert.equal((await call('identity/login', '', { ...people[0], nickname: people[1].nickname })).status, 401);
  assert.equal((await call('identity/login', '', {})).status, 400);
  assert.equal((await call('identity/login', '', people[0], { Origin: 'http://localhost:8888' })).status, 403);
  const { id, cookie } = await login();
  const mark = { pid, st: 'weak' };
  assert.equal((await call('me/state', '', mark, { 'X-Study': id })).status, 401);
  assert.equal((await call('me/state', cookie, mark)).status, 200);
  assert.equal((await call('identity/logout', cookie, {})).status, 200);
  const renewed = await login();
  assert.equal(renewed.id, id);
  advance(30 * 86400000 - 1);
  assert.equal((await call('me', renewed.cookie)).status, 200);
  advance(1);
  for (const expired of [cookie, renewed.cookie]) {
    for (const path of ['me', 'study', 'state', 'me/state']) {
      assert.equal((await call(path, expired)).status, 401);
    }
    assert.equal((await call('me/state', expired, mark)).status, 401);
    assert.equal((await call('state/merge', expired, { items: [] })).status, 401);
  }
});

test('换人后旧标签的期望身份不能读写新学档，两份邀请与演示互相隔离', async () => {
  const { call, login } = setup();
  const a = await login();
  const mark = { pid, st: 'weak', account: a.id };
  assert.equal((await call('state', a.cookie, mark)).status, 200);
  const b = await login(1, a.cookie);
  assert.equal((await call('me', a.cookie)).status, 401);
  const stale = { 'X-Study': a.id };
  for (const path of ['me', 'study', 'state', 'me/state']) {
    assert.equal((await call(path, b.cookie, undefined, stale)).status, 409);
  }
  assert.equal((await call('reset', b.cookie, {}, stale)).status, 409);
  assert.equal((await call('identity/logout', b.cookie, {}, stale)).status, 409);
  assert.equal((await call('me/state?account=' + a.id, b.cookie)).status, 409);
  assert.equal((await call('me/state/merge?account=' + a.id, b.cookie, { items: [] })).status, 409);
  assert.equal((await call('state', b.cookie, mark)).status, 409);
  assert.equal((await call('state/merge', b.cookie, { account: a.id, items: [] })).status, 409);
  assert.deepEqual((await (await call('state', b.cookie)).json()).states, {});
  const demo = { 'X-Study': crypto.randomUUID() };
  assert.equal((await call('state', b.cookie, undefined, demo)).status, 409);
  assert.deepEqual((await (await call('state', '', undefined, demo)).json()).states, {});
  const again = await login();
  assert.deepEqual((await (await call('state', again.cookie)).json()).states, { [pid]: 'weak' });
});

test('两设备按编辑时刻重放，撤回和来源有效，无效、同刻、旧值均跳过，重置丢弃旧队列', async () => {
  const { call, login } = setup();
  const a = await login(), b = await login();
  const at = offset => new Date(Date.parse('2027-01-01T00:00:00Z') + offset).toISOString();
  const merge = (cookie, items, legacy = false, revision = '0') => call(legacy ? 'state/merge' : 'me/state/merge',
    cookie, { items, account: a.id }, { 'X-Study-Revision': revision });
  const weak = { pid, st: 'weak', ts: at(-2000) };
  assert.equal((await merge(a.cookie, [weak, { ...weak, pid: 'missing' }])).status, 400);
  const read = async () => (await call('state', a.cookie)).json();
  assert.deepEqual((await read()).states, {});
  assert.deepEqual(await (await merge(a.cookie, [weak])).json(), { applied: 1, skipped: 0 });
  const batch = [{ ...weak, st: 'lit', ts: at(-500) }, { ...weak, pid: second, ts: at(-1500) },
    { ...weak, ts: 'no-time' }, { ...weak, ts: at(-1500) }, { ...weak, ts: at(86400000) }];
  assert.deepEqual(await (await merge(b.cookie, batch, true)).json(), { applied: 2, skipped: 3 });
  assert.deepEqual(await (await merge(b.cookie, batch)).json(), { applied: 0, skipped: 5 });
  const snapshot = await read();
  assert.deepEqual(snapshot.manual, { [pid]: 'lit', [second]: 'weak' });
  assert.equal(snapshot.events.length, 3);
  assert.deepEqual(await (await merge(a.cookie, [{ ...weak, st: 'none', ts: at(-100) }])).json(), { applied: 1, skipped: 0 });
  assert.deepEqual(await (await merge(b.cookie, [{ ...weak, ts: at(-200) }])).json(), { applied: 0, skipped: 1 });
  assert.equal((await read()).states[pid], 'none');
  assert.equal((await call('reset', a.cookie, {})).status, 200);
  assert.equal((await merge(b.cookie, [weak])).status, 409);
  assert.deepEqual((await read()).states, {});
  assert.equal((await merge(a.cookie, [weak], false, '1')).status, 200);
});

test('离线重放按北京时间解释无时区日期，自测不覆盖手动标记，换来源不重复记账', async () => {
  const { call, login } = setup();
  const { cookie } = await login();
  const rows = [
    { pid, st: 'lit', source: 'auto', ts: '2026-12-31 23:59:50' },
    { pid, st: 'lit', source: 'manual', ts: '2026-12-31T15:59:51Z' },
    { pid, st: 'weak', source: 'manual', ts: '2026-12-31T23:59:52+08:00' },
    { pid, st: 'lit', source: 'auto', ts: '2026-12-31T23:59:53+08:00' },
    { pid: second, st: 'weak', ts: '2026-02-30 13:20:00' },
  ];
  assert.deepEqual(await (await call('me/state/merge', cookie, { items: rows })).json(), { applied: 3, skipped: 2 });
  const result = await (await call('me/state', cookie)).json();
  assert.deepEqual(result.manual, { [pid]: 'weak' });
  assert.equal(result.events.length, 2);
});

test('受邀账号的分问统计按同组汇总，演示学档看不到邀请组样本', async t => {
  const people = ['测试甲', '测试乙'].map(nickname => ({ nickname, invite_code: crypto.randomUUID() }));
  const previous = process.env.STUDY_INVITES;
  process.env.STUDY_INVITES = JSON.stringify(people.map(({ nickname, invite_code }) => ({
    nickname, id: crypto.randomUUID(), digest: createHash('sha256').update(invite_code).digest('hex'),
  })));
  t.after(() => {
    if (previous === undefined) delete process.env.STUDY_INVITES;
    else process.env.STUDY_INVITES = previous;
  });
  const { server } = await import('../../scripts/server.mjs');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  async function send(path, headers, body) {
    const res = await fetch(base + path, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...headers },
    });
    assert.equal(res.status, 200);
    return res;
  }
  async function login(person) {
    const res = await send('identity/login', {}, person);
    return { Cookie: res.headers.get('set-cookie').split(';')[0] };
  }
  const [a, b] = await Promise.all(people.map(login));
  await send('position', a, { id: 'phys-motion-basic', partId: 'p1' });
  const reports = 'me/cockpit/parts';
  assert.equal((await (await send(reports, b)).json()).ready, true);
  assert.equal((await (await send(reports, { 'X-Study': crypto.randomUUID() })).json()).ready, false);
});
