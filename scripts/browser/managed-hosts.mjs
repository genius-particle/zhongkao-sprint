import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import {
  lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { repoPath, repoRoot } from '../paths.mjs'
import { localOrigin } from './common.mjs'
import { elapsed, failureKind } from './progress.mjs'

const stat = path => lstatSync(path, { throwIfNoEntry: false, bigint: true })
const local = repoPath('.local')
const cloud = repoPath('.cloudflare')
const state = join(cloud, 'state')
const database = join(local, 'demo.sqlite')
const lessons = join(local, 'lessons')
const vars = join(local, '.dev.vars')

export function checkRoot(path) {
  const info = stat(path)
  if (info) assert(info.isDirectory() && !info.isSymbolicLink())
}

export function requireEmpty(path) {
  assert(!stat(path), '验收位置已经占用')
}

export function preflight() {
  checkRoot(local)
  checkRoot(cloud)
  checkRoot(join(cloud, 'output'))
  for (const dir of [repoRoot, local]) {
    if (stat(dir)) assert(!readdirSync(dir).some(name => /^\.(?:dev\.vars|env)(?:\.|$)/i.test(name)))
  }
  for (const path of [lessons, state, database, ...['-journal', '-wal', '-shm'].map(s => database + s)]) {
    requireEmpty(path)
  }
  assert(!process.env.STUDY_INVITES && !process.env.STUDY_TEST_INVITES)
}

function ownership(path) {
  const original = stat(path)
  return () => {
    const current = stat(path)
    assert(current && !current.isSymbolicLink() && current.dev === original.dev && current.ino === original.ino)
    if (current.isFile()) assert.equal(current.nlink, 1n)
  }
}

// Windows 上 SQLite 句柄可能稍晚才释放。每次重试都重新核对原目录或文件的身份。
export async function retryBusy(remove, wait = delay) {
  const delays = [100, 200, 400, 800, 1600, 2000]
  for (let i = 0; ; i++) {
    try {
      return await remove()
    } catch (error) {
      if (i === delays.length || !['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes(error.code)) throw error
      await wait(delays[i])
    }
  }
}

function directoryRemoval(parent, path) {
  const verify = ownership(path)
  return () => {
    checkRoot(parent)
    verify()
    rmSync(path, { recursive: true })
    requireEmpty(path)
  }
}

export function newEvidence() {
  checkRoot(local)
  const path = mkdtempSync(join(local, 'full-'))
  const remove = directoryRemoval(local, path)
  return { path, remove: () => retryBusy(remove) }
}

// 对清单和临时邀请摘要同时核对文件身份及内容，出错时保留现场。
export function ownFile(path, contents) {
  writeFileSync(path, contents, { flag: 'wx', mode: 0o600 })
  const verify = ownership(path)
  return () => {
    verify()
    assert(readFileSync(path).equals(Buffer.from(contents)))
    unlinkSync(path)
  }
}

export async function mounted(manifest, run) {
  checkRoot(local)
  mkdirSync(lessons)
  const verify = ownership(lessons)
  let remove
  await withCleanup(async () => {
    remove = ownFile(join(lessons, 'manifest.json'), JSON.stringify(manifest))
    await run()
  }, [['卸载课片', () => {
    checkRoot(local)
    verify()
    remove?.()
    // 目录暂时占用时只重试空目录删除，绝不再删除同名文件。
    remove = undefined
    checkRoot(local)
    verify()
    rmdirSync(lessons)
  }]])
}

export async function withCleanup(run, cleanup, onFailure = () => {}) {
  const errors = []
  try {
    await run()
  } catch (error) {
    errors.push(error)
  }
  for (const [name, remove] of cleanup.reverse()) {
    const started = performance.now()
    try {
      await retryBusy(remove)
    } catch (error) {
      errors.push(error)
      onFailure(name, error, elapsed(started))
    }
  }
  if (errors.length === 1) throw errors[0]
  if (errors.length) throw new AggregateError(errors, '验收或清理失败')
}

export async function isolated(run, invite, onFailure = () => {}) {
  preflight()
  mkdirSync(local, { recursive: true })
  mkdirSync(cloud, { recursive: true })
  const cleanup = []
  await withCleanup(async () => {
    mkdirSync(state)
    cleanup.push(['Worker 状态', directoryRemoval(cloud, state)])
    writeFileSync(database, '', { flag: 'wx' })
    const verifyDatabase = ownership(database)
    cleanup.push(['SQLite', () => {
      checkRoot(local)
      verifyDatabase()
      unlinkSync(database)
    }])
    if (invite) {
      const digest = createHash('sha256').update(invite.invite_code).digest('hex')
      const rows = [{ id: crypto.randomUUID(), nickname: invite.nickname, digest }]
      const remove = ownFile(vars, "STUDY_INVITES='" + JSON.stringify(rows) + "'\n")
      cleanup.push(['合成邀请', () => { checkRoot(local); remove() }])
    }
    await run()
  }, cleanup, onFailure)
}

async function availablePort() {
  const socket = createServer()
  socket.listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const { port } = socket.address()
  await new Promise((resolve, reject) => socket.close(err => err ? reject(err) : resolve()))
  return port
}

export const vite = repoPath('node_modules/vite/bin/vite.js')

export async function stopHost(child, closed, timeout = 15000) {
  if (child.exitCode !== null || child.signalCode) {
    const code = await closed
    if (code !== 0) throw Object.assign(Error('宿主未正常关闭'), { exitCode: code })
    return code
  }
  // Vite 收到标准输入结束事件后会 await server.close()，其中包含 Miniflare.dispose()。
  let forced = false
  const timer = setTimeout(() => {
    if (child.exitCode === null && !child.signalCode) {
      forced = true
      child.kill()
    }
  }, timeout)
  try {
    child.stdin.end()
    const code = await closed
    if (forced) throw new DOMException('宿主未正常关闭', 'TimeoutError')
    if (code !== 0) throw Object.assign(Error('宿主未正常关闭'), { exitCode: code })
  } finally {
    clearTimeout(timer)
  }
}

export async function checkHealth(origin, phase, timeout = 15000) {
  phase('健康检查')
  const health = await fetch(origin + '/health', { redirect: 'manual', signal: AbortSignal.timeout(timeout) })
  const code = health.status
  if (code !== 200) {
    phase(Number.isInteger(code) && code >= 100 && code <= 599 ? '健康检查/HTTP ' + code : '健康检查/状态码无效')
    assert.fail('健康检查未返回 200')
  }
  phase('健康检查/解析')
  const body = await health.json()
  if (body?.status !== 'ok') {
    phase('健康检查/状态字段不符')
    assert.fail('健康状态字段不符')
  }
}

export function buildForChecks(empty) {
  const result = spawnSync(process.execPath, [vite, 'build'], {
    cwd: repoRoot, windowsHide: true, stdio: 'ignore', timeout: 600000,
    env: { ...process.env, SPRINT_EMPTY_EXAMS: empty ? '1' : '0' },
  })
  if (result.error) throw result.error
  assert.equal(result.status, 0)
}

// 严格端口，必须先收到本子进程的监听通知，不能把碰巧已在运行的服务当作测试宿主。
export async function withHost(host, run, phase = () => {}, empty = false, {
  start = spawn, allocate = availablePort, timeout = 60000, healthTimeout, fail = () => {},
} = {}) {
  phase('分配端口')
  const port = await allocate()
  const origin = localOrigin(port)
  const args = host === 'Node' ? [repoPath('scripts/server.mjs')] :
    [vite, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort']
  phase('等待监听')
  // 两个宿主都通过 Vite preview 启动。非交互管道须恢复读取才能收到 end。
  const child = start(process.execPath, ['--import', 'data:text/javascript,process.stdin.resume()', ...args], {
    cwd: repoRoot, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...process.env, SPRINT_EMPTY_EXAMS: empty ? '1' : '0', PORT: String(port), NO_COLOR: '1', CI: 'false' },
  })
  const ready = Promise.withResolvers()
  let tail = ''
  child.stdout.on('data', data => {
    tail = (tail + data).replace(/\x1b\[[\d;]*m/g, '').slice(-2048)
    if (tail.includes(origin + '/')) ready.resolve()
  })
  const closed = new Promise(resolve => child.once('close', resolve))
  child.once('error', ready.reject)
  child.stdin.once('error', ready.reject)
  // 监听后 ready 已兑现。独立记录退出，仍等当前检查收尾并保留它自己的错误。
  let exited
  function onExit(code) {
    exited = Object.assign(Error('宿主退出'), { exitCode: code })
    fail(exited)
    ready.reject(exited)
  }
  child.once('exit', onExit)
  const timer = setTimeout(() => ready.reject(new DOMException('启动超时', 'TimeoutError')), timeout)
  await withCleanup(async () => {
    try {
      await ready.promise
      clearTimeout(timer)
      if (exited) throw exited
      await checkHealth(origin, phase, healthTimeout)
      if (exited) throw exited
      phase('宿主运行')
      await run(port)
      if (exited) throw exited
      assert.equal(child.exitCode, null)
      assert.equal(child.signalCode, null)
    } catch (error) {
      if (error !== exited) fail(error)
      throw error
    } finally {
      // 进入主动关闭后由 stopHost 核对 close，避免重复记录退出。
      child.off('exit', onExit)
    }
  }, [['关闭宿主', async () => {
    clearTimeout(timer)
    if (exited) await closed
    else await stopHost(child, closed)
  }]], (name, error, ms) => fail(error, name, ms))
}

export function hostFailure(error) {
  const exitCode = error?.exitCode
  return Number.isInteger(exitCode) ? { kind: '异常退出', exitCode } : { kind: failureKind(error) }
}

// 保留监听或健康检查的首败，关闭失败另记，不转发异常正文。
export async function diagnosticHost(host, scenario, run, report, empty, runner = withHost) {
  let stage = '启动宿主'
  let started = performance.now()
  let failed = false
  const row = (status, name, ms, details) => report({
    host, scenario, viewport: '无', round: '首跑', stage: name, status, elapsedMs: ms, ...details,
  })
  function phase(name) {
    if (!/^(?:分配端口|等待监听|健康检查(?:\/(?:HTTP [1-5]\d\d|状态码无效|解析|状态字段不符))?|宿主运行|关闭宿主)$/.test(name)) return
    if (name === '健康检查' || name === '宿主运行') row('通过', stage, elapsed(started))
    if (!name.startsWith('健康检查/')) started = performance.now()
    stage = name
    row('执行', stage, 0)
  }
  function fail(error, name = stage, ms = elapsed(started)) {
    failed = true
    row('失败', name, ms, hostFailure(error))
  }
  try {
    // 公开包 Worker 首次请求需装载整包，监听就绪时可能尚未完成。
    const healthTimeout = host === 'Worker' && scenario === 'public' && !empty ? 120000 : undefined
    await runner(host, run, phase, empty, { fail, healthTimeout })
  } catch (error) {
    if (!failed) fail(error)
  }
  return !failed
}
