import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { progress } from './progress.mjs'

// H1–H37 与历史接口编号一致。退出后再确认旧会话已失效。
export async function checkHttp(root, person) {
  assert(person?.nickname && person.invite_code)
  const user = randomUUID(),
    other = randomUUID()
  const calls = new Set()
  let cookie

  const id = 'phys-motion-basic',
    pid = 'pt_9_ch17_002',
    asset = 'me/assets/' + id + '/v2/track.png'
  async function hit(n, path, body, status = 200, account = user, method = body === undefined ? 'GET' : 'POST') {
    const url = path[0] === '/' ? path : '/api/' + path
    const headers = { 'content-type': 'application/json', origin: root }
    if (account === 'member' && cookie) headers.cookie = cookie
    else if (account && account !== 'member') headers['x-study'] = account
    const r = await fetch(root + url, {
      method,
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(18000),
      redirect: 'manual',
    })
    if (n) calls.add(n)
    if (r.status !== status) throw Error('status ' + r.status + ' vs ' + status)
    if (n > 2) assert.equal(r.headers.get('cache-control'), 'no-store')
    if (n === 3 && r.ok) {
      const value = r.headers.get('set-cookie')
      assert.ok(value && /HttpOnly/i.test(value) && /SameSite=Strict/i.test(value))
      cookie = value.split(';')[0]
    }
    if (n === 25 && r.ok) {
      assert.equal(r.headers.get('content-type'), 'image/png')
      assert.deepEqual([...new Uint8Array(await r.arrayBuffer()).slice(0, 4)], [137, 80, 78, 71])
      return
    }
    const text = await r.text()
    if (r.ok && text) {
      assert.match(r.headers.get('content-type'), /^application\/json/)
      return JSON.parse(text)
    }
  }
  async function run(n, fn) {
    progress('H' + n)
    await fn()
  }
  for (const n of [1, 2])
    await run(n, async () => assert.ok(await hit(n, n === 1 ? 'health' : '/health', undefined, 200, null)))
  await run(3, () => hit(3, 'identity/login', person, 200, null))
  await run(5, async () => {
    const me = await hit(5, 'me', undefined, 200, 'member')
    assert.equal(me.nickname, person.nickname)
  })
  await run(25, () => hit(25, asset, undefined, 200, 'member'))
  await run(4, async () => {
    await hit(4, 'identity/logout', {}, 200, 'member')
    await hit(0, 'me', undefined, 401, 'member')
  })
  await run(6, async () => assert.equal((await hit(6, 'study')).settings.budget, 40))
  await run(7, async () => assert.equal((await hit(7, 'settings', { budget: 20, goals: {} })).settings.budget, 20))
  const goals = { math: { target: 105, recent: 87 } }
  await run(8, async () => {
    assert.deepEqual((await hit(8, 'settings', { budget: 20, goals })).settings.goals, goals)
    assert.deepEqual((await hit(0, 'study')).settings.goals, goals)
  })
  await run(9, async () => assert.ok((await hit(9, 'me/subjects/physics/cockpit')).points[pid]))
  await run(10, async () => assert.ok(await hit(10, 'me/subjects/math/map')))
  await run(11, async () => assert.ok(await hit(11, 'me/knowledge/' + pid)))
  await run(12, async () => assert.ok(Array.isArray((await hit(12, 'me/cockpit/parts')).items)))
  for (const [n, path, st] of [
    [13, 'me/state', 'weak'],
    [16, 'state', 'learning'],
  ]) {
    await run(n + 1, async () => assert.equal((await hit(n + 1, path, { pid, st })).changed, true))
    await run(n, async () => {
      assert.equal((await hit(n, path)).states[pid], st)
      assert.deepEqual((await hit(0, path, undefined, 200, other)).states, {})
    })
    await run(n + 2, async () =>
      assert.equal(
        (
          await hit(n + 2, path + '/merge', {
            items: [{ pid, st: 'lit', ts: '2020-06-01T00:00:00Z' }],
          })
        ).skipped,
        1,
      ),
    )
  }
  await run(19, async () => assert.ok(await hit(19, 'me/items?subject=physics&year=2026')))
  const item = 'me/items/' + id
  await run(20, async () => assert.deepEqual((await hit(20, item)).progress.ids, ['p1', 'p2']))
  await run(24, () => hit(24, item + '/events', { kind: 'start', part_id: 'p1' }))
  const end = Date.now()
  await run(23, () => hit(23, 'time', { id, start: end - 15000, end }))
  const answer = {
    item_id: id,
    part_id: 'p1',
    requestId: randomUUID(),
    given: '4',
    result: 'ok',
  }
  await run(22, async () => assert.equal((await hit(22, item + '/attempts', answer, 201)).result, 'wrong'))
  await run(27, async () =>
    assert.equal(
      (await hit(27, 'me/attempts', { ...answer, requestId: randomUUID(), given: '3' }, 201)).result,
      'ok',
    ),
  )
  await run(26, async () => assert.equal((await hit(26, 'me/attempts')).attempts.length, 2))
  await run(21, async () => assert.deepEqual((await hit(21, item + '/progress')).states, ['ok', null]))
  const snapshot = { schema_v: 'v1', test: 7 }
  await run(29, () => hit(29, 'me/profile', snapshot, 200, user, 'PUT'))
  const solve = 'me/solve/2024/'
  await run(32, async () => assert.equal((await hit(32, 'me/solve')).years.length, 3))
  await run(33, async () => assert.equal((await hit(33, 'me/solve/2024')).slots.length, 23))
  await run(34, async () => assert.deepEqual((await hit(34, solve + '1')).history, []))
  await run(35, async () => assert.equal((await hit(35, solve + '1/answer', { given: 'B' })).result, 'ok'))
  await run(36, async () => assert.equal((await hit(36, solve + '11/fill', { given: 'ｘ＝３' })).result, 'ok'))
  await run(37, async () => assert.ok((await hit(37, solve + '16/self', { part: 1, ok: false })).explain))
  await run(28, async () => assert.deepEqual(await hit(28, 'me/profile'), snapshot))
  let archive
  await run(30, async () => {
    archive = await hit(30, 'me/archive')
    assert.ok(archive.mistakes.length)
  })
  await run(31, async () =>
    assert.ok(JSON.stringify(await hit(31, 'me/profile/archive')) === JSON.stringify(archive)),
  )
  assert.equal(calls.size, 37)
  await hit(0, 'reset', {})
  await hit(0, 'reset', {}, 200, other)
}
