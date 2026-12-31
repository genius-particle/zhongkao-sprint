import assert from 'node:assert/strict'
import test from 'node:test'
import { accessRequired, accessRestored, resumeAccess, studyFetch, waitingForAccess } from '../../src/studyFetch.ts'

test('站点认证与学档 401 分开，恢复只检查健康状态，不重放作答', async t => {
  const original = globalThis.window
  globalThis.window = new EventTarget()
  t.after(() => {
    if (original) globalThis.window = original
    else delete globalThis.window
  })
  const events = []
  for (const name of [accessRequired, accessRestored]) window.addEventListener(name, () => events.push(name))
  const calls = []
  let reply = new Response('null', { status: 401, headers: { 'Content-Type': 'application/json' } })
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    calls.push(path)
    assert.equal(options.redirect, 'manual')
    assert.equal(options.cache, 'no-store')
    assert.equal(options.mode, 'same-origin')
    return reply
  })
  assert.equal((await studyFetch('/api/me', {})).status, 401)
  assert.equal(events.length, 0)
  reply = { type: 'opaqueredirect', headers: new Headers() }
  await assert.rejects(studyFetch('/api/grade', { method: 'POST' }), TypeError)
  assert.equal(waitingForAccess, true)
  reply = new Response('login', { status: 403, headers: { 'Content-Type': 'text/html' } })
  await assert.rejects(resumeAccess())
  assert.equal(waitingForAccess, true)
  reply = Response.json({ status: 'ok' })
  await resumeAccess()
  assert.equal(waitingForAccess, false)
  assert.deepEqual(events, [accessRequired, accessRequired, accessRestored])
  assert.deepEqual(calls, ['/api/me', '/api/grade', '/api/health', '/api/health'])
})
