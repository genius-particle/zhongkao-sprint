import test from 'node:test'
import assert from 'node:assert/strict'
import { accessVerifier } from '../../shared/runtime/access.mjs'

test('私有站点仅接受已签名、本应用且未过期的邮箱身份，复用公钥', async () => {
  const algo = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
  const pair = await crypto.subtle.generateKey({
    ...algo, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]),
  }, false, ['sign', 'verify'])
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey)
  const env = { SITE_ORIGIN: 'https:' + '//demo.invalid', ACCESS_TEAM: 'demo', ACCESS_AUD: 'demo-app' }
  const iss = 'https:' + '//demo.cloudflareaccess.com'
  let loads = 0
  const verify = accessVerifier(async (url, options) => {
    assert.equal(url, iss + '/cdn-cgi/access/certs')
    assert.equal(options.redirect, 'manual')
    loads++
    return Response.json({ keys: [{ ...jwk, kid: 'test' }] })
  })
  const now = Math.floor(Date.now() / 1000)
  const encode = object => Buffer.from(JSON.stringify(object)).toString('base64url')
  async function signed(overrides = {}) {
    const header = encode({ alg: 'RS256', kid: 'test' })
    const payload = encode({ iss, type: 'app', aud: [env.ACCESS_AUD], email: 'synthetic', exp: now + 600, ...overrides })
    const data = header + '.' + payload
    const signature = await crypto.subtle.sign(algo, pair.privateKey, Buffer.from(data))
    return new Request(env.SITE_ORIGIN, {
      headers: { 'Cf-Access-Jwt-Assertion': data + '.' + Buffer.from(signature).toString('base64url') },
    })
  }
  assert.equal(await verify(new Request(env.SITE_ORIGIN), env), false)
  const request = await signed()
  assert.equal(await verify(request, {}), false)
  assert.equal(await verify(request, { ...env, SITE_ORIGIN: 'other' }), false)
  assert.equal(await verify(request, env), true)
  for (const changes of [{ aud: ['other'] }, { exp: now - 1 }, { nbf: now + 90 }, { iss: 'other' }, { email: null }]) {
    assert.equal(await verify(await signed(changes), env), false)
  }
  assert.equal(loads, 1)
  const offline = accessVerifier(async () => { throw new Error('offline') })
  assert.equal(await offline(request, env), false)
  const redirected = accessVerifier(async () => Response.redirect(env.SITE_ORIGIN))
  assert.equal(await redirected(request, env), false)
})
