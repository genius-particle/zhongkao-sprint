import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { repoPath, repoRoot } from './paths.mjs'
import { check } from './check.mjs'
import { checkUpload, measureBuild } from './bundle-budget.mjs'
import { createIdentity } from '../shared/runtime/identity.mjs'
import {
  activeVersion, checkAccess, checkBuild, checkOwnership, checkPlan, DeploymentError,
  edgeRedirect, ensure, rollbackVersion, target,
} from './deployment.mjs'

const [action, confirmation, ...extra] = process.argv.slice(2)
const local = repoPath('.local')
const receipt = join(local, 'deployment-state.json')
const secrets = join(local, 'runtime-secrets.json')
const stat = path => lstatSync(path, { throwIfNoEntry: false })
const json = path => JSON.parse(readFileSync(path, 'utf8'))
const cli = repoPath('node_modules/cf/bin/cf')
let stage = '读取本机配置'

function privateFile(path) {
  const info = stat(path)
  ensure(info?.isFile() && info.nlink === 1, '缺少本机配置或存在链接，请对照私有部署指南检查')
  return json(path)
}

function writeReceipt(state) {
  const temp = receipt + '.' + randomUUID()
  writeFileSync(temp, JSON.stringify(state, null, 2), { mode: 0o600, flag: 'wx' })
  renameSync(temp, receipt)
}

function run(program, args, env) {
  const result = spawnSync(program, args, {
    cwd: repoRoot, env, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 180000, maxBuffer: 16 * 1024 * 1024,
  })
  // 构建器和 CLI 可能回显私有地址、绑定值和路径。
  ensure(result.status === 0, stage + '失败，请核对本机环境和权限，远程操作须先核实结果')
  return result.stdout.trim()
}

function localEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(CF_|CLOUDFLARE_|SPRINT_|VITE_|STUDY_)/i.test(key)))
}

function buildEnv(site, version) {
  return {
    ...localEnv(), CF_SEND_TELEMETRY: 'false', SPRINT_ORIGIN: site.origin, SPRINT_WORKER: site.worker,
    SPRINT_VERSION: version, SPRINT_TEAM: site.team, SPRINT_AUD: site.audience, VITE_PRIVATE_BUILD: '1',
  }
}

function cleanTree() {
  ensure(!stat(join(local, 'lessons')), '请在未暂存私有课片的工作树重建')
  check(repoRoot, true)
}

function releaseCommit() {
  stage = '核对发布源'
  const git = args => run('git', args, localEnv())
  // Windows 自动生成的路由文件可能只因 LF/CRLF 改变时间戳，按 Git 规范化内容核对。
  ensure(!git(['diff', '--name-only', 'HEAD']) && !git(['diff', '--cached', '--name-only'])
    && !git(['ls-files', '--others', '--exclude-standard']), '正式发布需要干净的已提交工作树')
  return git(['rev-parse', 'HEAD'])
}

function build(site, version) {
  stage = '清单检查'
  cleanTree()
  const env = buildEnv(site, version)
  stage = '私有构建'
  run(process.execPath, [repoPath('node_modules/vite/bin/vite.js'), 'build'], env)
  cleanTree()
  stage = '检查构建绑定'
  checkBuild(json(repoPath('.cloudflare/output/v1/workers/default/worker.config.json')), site, version)
  stage = '体积预算'
  run(process.execPath, [repoPath('scripts/bundle-budget.mjs')], env)
  stage = '完整 Worker 体积核算'
  if (action === 'publish') checkUpload(measureBuild(true))
  stage = 'cf 模拟发布'
  run(process.execPath, [cli, 'deploy', '--prebuilt', '--dry-run', '--no-provision'], env)
  console.log('清单、构建绑定、代码预算和本地模拟发布通过。')
  if (action === 'check') console.log('模拟不代表可上线。请运行 pnpm run deploy:size 核算完整 Worker，当前完整题包超限。')
  return env
}

export function cloud(site, credential, send = fetch, wait = delay) {
  const base = new URL('https:' + '//api.cloudflare.com/client/v4/accounts/' + site.account + '/')
  const script = 'workers/scripts/' + site.worker
  async function request(path, body, allowMissing = false) {
    const result = await send(new URL(path, base), {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    })
    const data = await result.json()
    if (allowMissing && result.status === 404 && data.errors?.some(e => e.code === 10007 || e.code === 10090)) return null
    ensure(result.ok && data.success && data.result != null, stage + '失败，请检查账户、权限和目标')
    ensure(!(data.result_info?.total_pages > 1) || path.includes('/deployments?'), '结果有多页，无法核实全部配置')
    return data.result
  }
  async function active() {
    const deployment = await request(script + '/deployments?per_page=1', undefined, true)
    return deployment === null ? null : activeVersion(deployment)
  }
  async function verifyVersion(version) {
    const info = await request(script + '/versions/' + version.id)
    ensure(info.id === version.id && info.annotations?.['workers/tag'] === version.tag, '云端版本标签与回执不一致')
  }
  async function inspect(state, operation) {
    stage = '核对账户订阅'
    checkPlan(await request('subscriptions'))
    stage = '核对 Access 白名单'
    const app = 'access/apps/' + site.accessApp
    checkAccess(site, await request(app), await request(app + '/policies'),
      await request('access/organizations'), await request('access/identity_providers'))
    stage = '核对 Worker 和域名'
    const domains = await request('workers/domains')
    const assigned = domains.filter(d => d.service === site.worker)
    ensure(assigned.every(d => d.hostname === site.host && !d.previews_enabled), '发现额外的域名或预览入口')
    const bound = assigned.some(d => d.enabled !== false && d.environment === 'production')
    const id = await active()
    checkOwnership(site, state, id)
    if (!id) {
      const scripts = await request('workers/scripts')
      ensure(!assigned.length && scripts.every(row => row.id && row.id !== site.worker),
        '该名称已被占用，不能作为新实例发布')
    }
    if (id) {
      await verifyVersion(state.current)
      const route = await request(script + '/subdomain')
      ensure(route.enabled === false && route.previews_enabled === false, '请关闭默认及预览入口')
    }
    if (operation === 'verify' || operation === 'publish' && id) ensure(bound, '尚未绑定目标域名')
    console.log(bound ? '域名已绑定目标实例。' : '域名未切换，本工具不会修改域名。')
  }
  async function confirm(tag) {
    stage = '核实生效版本'
    for (let i = 0; i < 5; i++) {
      await wait(2000)
      const id = await active()
      if (id) {
        const info = await request(script + '/versions/' + id)
        if (info.id === id && info.annotations?.['workers/tag'] === tag) return { tag, id }
      }
    }
    throw new DeploymentError('尚未核实生效版本，请在控制台核对，勿重复发布')
  }
  async function rollback(previous) {
    stage = '核对回退目标'
    await verifyVersion(previous)
    stage = '回退代码'
    await request(script + '/deployments', {
      strategy: 'percentage', versions: [{ percentage: 100, version_id: previous.id }],
    })
    ensure((await confirm(previous.tag)).id === previous.id, '回退结果待核实')
  }
  return { inspect, confirm, rollback }
}

async function verify(site, state) {
  stage = '核对匿名访问限制'
  for (const path of ['/today', '/api/health', '/manifest.webmanifest']) {
    const response = await fetch(new URL(path, site.origin), {
      redirect: 'manual', signal: AbortSignal.timeout(15000),
    })
    ensure(edgeRedirect(response, site.team), '没有收到预期的 Access 登录跳转，请检查站点保护')
  }
  console.log('匿名访问已被 Access 拦截。')
  ensure(confirmation === state.current.tag, '请在已验证的浏览器打开 /health，确认 status 为 ok 后将 version 作为 verify 参数')
  writeReceipt({ ...state, current: { ...state.current, verified: true } })
  console.log('已登记本次人工健康核验。')
}

async function main() {
  ensure(['check', 'preflight', 'publish', 'verify', 'rollback'].includes(action)
    && !extra.length && (!confirmation || action === 'verify'), '无效的操作或参数')
  ensure(!stat(local) || stat(local).isDirectory(), '私有目录不可使用链接')
  if (action === 'check') {
    build({ worker: 'sprint-dry-run', origin: 'https:' + '//preview.invalid', team: 'demo', audience: 'a'.repeat(64) }, 'dry-run')
    return
  }
  ensure(!process.env.CI && !process.env.GITHUB_ACTIONS && !process.env.GITEA_ACTIONS, '仅限本机操作')
  const site = target(privateFile(join(local, 'deployment.json')))
  const state = stat(receipt) ? privateFile(receipt) : null
  const { CLOUDFLARE_API_TOKEN } = process.env
  ensure(CLOUDFLARE_API_TOKEN, '请在本机进程环境提供 Cloudflare API 令牌')
  const remote = cloud(site, CLOUDFLARE_API_TOKEN)
  if (action === 'publish') {
    const commit = releaseCommit()
    const tag = commit.slice(0, 12) + '-' + randomUUID().slice(0, 8)
    const input = privateFile(secrets)
    ensure(Object.keys(input).length === 1 && typeof input.STUDY_INVITES === 'string', '仅允许邀请摘要配置')
    createIdentity(null, input.STUDY_INVITES)
    const env = build(site, tag)
    await remote.inspect(state, action)
    ensure(!state || state.current.verified, '先核验当前版本再更新')
    stage = '发布前复核'
    cleanTree()
    ensure(releaseCommit() === commit, '构建后工作树发生变化')
    checkUpload(measureBuild(true))
    stage = '发布 Worker'
    const { account: CLOUDFLARE_ACCOUNT_ID } = site
    run(process.execPath, [cli, 'deploy', '--prebuilt', '--no-provision', '--tag', tag, '--secrets-file', secrets],
      { ...env, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN })
    const current = await remote.confirm(tag)
    const { account, host, worker, team, accessApp, audience } = site
    writeReceipt({ account, host, worker, team, accessApp, audience, current, previous: state?.current })
    console.log('新版已生效，请核对域名、Access 并执行站点验收。')
    return
  }
  await remote.inspect(state, action)
  if (action === 'preflight') return console.log('云端配置只读预检通过。未检查上传体积，当前完整题包禁止发布。请另行核实免费用量和备份。')
  ensure(state, '尚无私有发布回执')
  if (action === 'verify') return verify(site, state)
  const previous = rollbackVersion(state)
  await remote.rollback(previous)
  writeReceipt({ ...state, current: previous, previous: state.current })
  console.log('已回退代码，未修改学档和域名。请重新验收。')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => {
  console.error(error instanceof DeploymentError ? error.message : stage + '失败，请核对配置及权限')
  process.exitCode = 1
})
