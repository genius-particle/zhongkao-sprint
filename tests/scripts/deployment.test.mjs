import test from 'node:test'
import assert from 'node:assert/strict'
import { cloud } from '../../scripts/deploy.mjs'
import {
  activeVersion, checkAccess, checkBuild, checkOwnership, checkPlan, edgeRedirect,
  rollbackVersion, target,
} from '../../scripts/deployment.mjs'

const email = ['student', 'example.invalid'].join('@')
const workers = { price: 0, state: 'Provisioned', rate_plan: { id: 'workers_free' } }
const access = { price: 0, state: 'Paid', rate_plan: { id: 'teams_free', public_name: 'Cloudflare Zero Trust Free' } }
const zone = { price: 0, state: 'Paid', rate_plan: { id: 'free', scope: 'zone', public_name: 'Cloudflare Free Plan' },
  component_values: [{ value: 1 }] }
const r2 = { price: 0, rate_plan: { id: 'r2_paid', scope: 'account', public_name: 'R2 Paid' } }
const organization = { auth_domain: 'demo.cloudflareaccess.com' }
const providers = [{ type: 'onetimepin', id: 'otp' }]
const site = target({
  account: 'a'.repeat(32), accessApp: crypto.randomUUID(), worker: 'demo-study',
  team: 'demo', audience: 'a'.repeat(64),
  emails: [email], host: 'learn.example.invalid', freePlanConfirmed: true,
})

test('模拟控制面核对首次预检、更新和回退，不向站点发送管理凭据', async () => {
  const current = { id: crypto.randomUUID(), tag: 'current' }
  const previous = { id: crypto.randomUUID(), tag: 'previous', verified: true }
  const state = { ...site, current, previous }
  const root = '/client/v4/accounts/' + site.account + '/'
  const api = 'workers/scripts/' + site.worker
  const app = 'access/apps/' + site.accessApp
  const calls = []
  let active = null
  let scripts = []
  const client = cloud(site, 'synthetic', async (url, init) => {
    assert.equal(url.hostname, 'api.cloudflare.com')
    assert.ok(url.pathname.startsWith(root))
    assert.equal(init.redirect, 'error')
    const path = url.pathname.slice(root.length)
    calls.push(init.method)
    const result = data => Response.json({ success: true, result: data })
    if (init.method === 'POST') {
      assert.equal(path, api + '/deployments')
      assert.deepEqual(JSON.parse(init.body), {
        strategy: 'percentage', versions: [{ version_id: previous.id, percentage: 100 }],
      })
      active = previous
      return result({})
    }
    if (path === 'subscriptions') return result([workers, access])
    if (path === 'access/organizations') return result(organization)
    if (path === 'access/identity_providers') return result(providers)
    if (path === app) return result({ type: 'self_hosted', domain: site.host, id: site.accessApp, aud: site.audience, allowed_idps: ['otp'] })
    if (path === app + '/policies') return result([{ decision: 'allow', include: [{ email: { email } }] }])
    if (path === 'workers/scripts') return result(scripts)
    if (path === 'workers/domains') return result(active
      ? [{ service: site.worker, hostname: site.host, environment: 'production', enabled: true }] : [])
    if (path === api + '/subdomain') return result({ enabled: false, previews_enabled: false })
    if (path === api + '/deployments') {
      if (!active) return Response.json({ errors: [{ code: 10007 }] }, { status: 404 })
      return result({ deployments: [{ versions: [{ version_id: active.id, percentage: 100 }] }] })
    }
    const version = [current, previous].find(v => path === api + '/versions/' + v.id)
    assert.ok(version)
    return result({ id: version.id, annotations: { 'workers/tag': version.tag } })
  }, async () => {})
  await client.inspect(null, 'preflight')
  scripts = [{ id: site.worker }]
  await assert.rejects(client.inspect(null, 'publish'), /占用/)
  active = current
  await assert.rejects(client.inspect(null, 'publish'), /禁止覆盖/)
  await client.inspect(state, 'publish')
  assert.ok(calls.every(method => method === 'GET'))
  await client.rollback(rollbackVersion(state))
  assert.equal(calls.filter(method => method === 'POST').length, 1)
  await assert.rejects(client.inspect(state, 'verify'), /不一致/)
})

test('独立名称、自定义主机和免费计划是发布前提', () => {
  for (const host of ['test.workers.dev', 'foo.pages.dev', 'foo.invalid/path', email, 'localhost']) {
    assert.throws(() => target({ ...site, freePlanConfirmed: true, host }))
  }
  assert.throws(() => target({ ...site, freePlanConfirmed: true, worker: 'zhongkao-sprint' }))
  assert.throws(() => target({ ...site, freePlanConfirmed: false }))
  checkPlan([workers, access])
  for (const rows of [[], [workers], [access], [zone, r2]]) {
    const warnings = []
    checkPlan(rows, message => warnings.push(message))
    assert.match(warnings.at(-1), /订阅未单列/)
  }
})

test('独立 R2 只告警，拦截付费、试用或冲突套餐', () => {
  const warnings = []
  checkPlan([workers, access, r2], warning => warnings.push(warning))
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /R2/)
  assert.throws(() => checkPlan(null))
  for (const row of [{ ...zone, price: 1 }, { ...workers, price: 5 }, { ...access, state: 'Cancelled' }, { ...access, state: 'Trial' },
    { ...access, component_values: [{ price: 1 }] },
    { price: 0, rate_plan: { id: 'workers_paid', public_name: 'R2 Paid' } },
    { price: 0, rate_plan: { id: 'teams_trial', public_name: 'Zero Trust Free' } },
    { price: 0, rate_plan: { id: 'unknown' } }, {}]) {
    assert.throws(() => checkPlan([workers, access, row]))
  }
})

test('Access 禁止目录级应用、放行所有人和白名单外邮箱', () => {
  const app = { type: 'self_hosted', id: site.accessApp, domain: site.host, aud: site.audience, allowed_idps: ['otp'] }
  const allow = { decision: 'allow', include: [{ email: { email } }] }
  checkAccess(site, app, [allow], organization, providers)
  assert.throws(() => checkAccess(site, app, [allow], {}, providers), /组织/)
  assert.throws(() => checkAccess(site, app, [allow], organization, []), /验证码/)
  assert.throws(() => checkAccess(site, { ...app, allowed_idps: ['otp', 'extra'] }, [allow], organization, providers))
  assert.throws(() => checkAccess(site, { ...app, domain: site.host + '/api' }, [allow], organization, providers))
  for (const policies of [[], [allow, { ...allow, decision: 'bypass' }],
    [allow, { ...allow, include: [{ everyone: {} }] }],
    [{ ...allow, include: [{ email: { email: 'other' + email } }] }]]) {
    assert.throws(() => checkAccess(site, app, policies, organization, providers), /家庭邮箱/)
  }
  const redirect = host => Response.redirect('https:' + '//' + host + '/cdn-cgi/access/login/site')
  assert.ok(edgeRedirect(redirect('demo.cloudflareaccess.com'), site.team))
  assert.ok(!edgeRedirect(redirect('team.cloudflareaccess.com'), site.team))
  assert.ok(!edgeRedirect(redirect('demo.cloudflareaccess.com.invalid'), site.team))
  assert.ok(!edgeRedirect(new Response('ok'), site.team))
})

test('仅允许本机回执对应的单一生效版本和已验证回退目标', () => {
  const id = crypto.randomUUID()
  const status = percentage => ({ deployments: [{ versions: [{ version_id: id, percentage }] }] })
  assert.equal(activeVersion(status(100)), id)
  assert.throws(() => activeVersion(status(80)))
  checkOwnership(site, null, null)
  assert.throws(() => checkOwnership(site, null, id))
  const state = { ...site, current: { id }, previous: { id: crypto.randomUUID() } }
  checkOwnership(site, state, id)
  assert.throws(() => checkOwnership({ ...site, account: 'b'.repeat(32) }, state, id))
  assert.throws(() => checkOwnership(site, state, crypto.randomUUID()))
  assert.throws(() => rollbackVersion(state))
  state.previous.verified = true
  assert.equal(rollbackVersion(state).id, state.previous.id)
})

test('构建拒绝额外资源、跨实例存储和公开预览入口', () => {
  const sqlite = { type: 'durable-object', storage: 'sqlite' }
  const output = {
    name: site.worker, workersDev: false, previewUrls: false, compatibilityDate: '2026-12-01',
    compatibilityFlags: [], manifest: { mainModule: 'index.js' }, exports: { Study: sqlite, PartReports: sqlite },
    env: {
      STUDY: { type: 'durable-object', worker: site.worker, exportName: 'Study' },
      PART_REPORTS: { type: 'durable-object', worker: site.worker, exportName: 'PartReports' },
      STUDY_INVITES: { type: 'secret' }, APP_VERSION: { type: 'text', value: 'demo' },
      SITE_ORIGIN: { type: 'text', value: site.origin },
      ACCESS_TEAM: { type: 'text', value: site.team }, ACCESS_AUD: { type: 'text', value: site.audience },
    },
  }
  checkBuild(output, site, 'demo')
  for (const patch of [{ workersDev: true }, { previewUrls: true }, { routes: [] },
    { env: { ...output.env, EXTRA: { type: 'bucket' } } }]) {
    assert.throws(() => checkBuild({ ...output, ...patch }, site, 'demo'))
  }
  output.env.STUDY.worker = 'legacy'
  assert.throws(() => checkBuild(output, site, 'demo'))
})
