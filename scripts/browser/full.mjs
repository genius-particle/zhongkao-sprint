import { fork } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { repoPath, repoRoot } from '../paths.mjs'
import { isValidPort } from './common.mjs'
import { buildForChecks, checkRoot, isolated, newEvidence, requireEmpty, withHost } from './managed-hosts.mjs'
import { validStage } from './progress.mjs'

export const scenarios = [
  'http', 'routes', 'pwa', 'navigation', 'cockpit', 'activity', 'exam', 'math-paper', 'science-paper',
  'player', 'skill', 'archive', 'today', 'ui', 'first',
]

export function options(args) {
  const retry = args.at(-1) === '--retry'
  const ports = retry ? args.slice(0, -1) : args
  if (!ports.length) return { retry }
  const [n, node, w, worker] = ports
  if (ports.length !== 4 || n !== '--node-port' || w !== '--worker-port' ||
    !isValidPort(node) || !isValidPort(worker) || Number(node) === Number(worker)) throw Error('双端参数错误')
  return { retry, ports: { Node: node, Worker: worker } }
}

export function launch(scenario, port, invite, notify, {
  start = fork, evidence = newEvidence, timeout = scenario === 'first' ? 1800000 : 600000,
} = {}) {
  const web = ['http', 'routes', 'pwa'].includes(scenario)
  const file = web ? 'web-check' : scenario === 'first' ? 'first-draft' : scenario + '-check'
  const env = { ...process.env, CHECK_BANK: '1' }
  delete env.STUDY_INVITES
  delete env.STUDY_TEST_INVITES
  if (invite && (scenario === 'http' || scenario === 'player')) env.STUDY_TEST_INVITES = JSON.stringify([invite])
  const shots = evidence()
  for (const key of ['MATH', 'SCIENCE', 'EXAM', 'ARCHIVE', 'ACTIVITY', 'COCKPIT', 'NAV', 'PLAYER', 'SKILL', 'TODAY', 'FIRST']) {
    env[key + '_EVIDENCE'] = shots.path
  }
  return new Promise(resolve => {
    const child = start(join(import.meta.dirname, file + '.mjs'), [String(port), scenario], {
      cwd: repoRoot, windowsHide: true, env, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    })
    let failed = false
    const timer = setTimeout(() => { failed = true; child.kill() }, timeout)
    child.on('message', notify)
    child.once('error', () => { failed = true })
    child.once('close', code => {
      clearTimeout(timer)
      resolve(!failed && code === 0)
    })
  }).finally(() => shots.remove())
}

const screens = new Map([[1220, '1220×814'], [814, '814×1220'], [375, '375×814']])
export async function runSuite({ ports, retry, invite }, report, run = launch, hostRunner = withHost) {
  let clean = true
  for (const host of ['Node', 'Worker']) {
    const batch = async port => {
      const failed = []
      async function attempt(scenario, round) {
        const widths = new Set()
        let stage = '启动'
        let viewport = scenario === 'http' ? '无' : scenario === 'first' ? screens.get(1220) : '未进入'
        let completed = false
        const record = status => report({ host, scenario, viewport, stage, round, status })
        record('开始')
        try {
          const ok = await run(scenario, port, invite, message => {
            if (!validStage(message?.stage)) return
            stage = message.stage
            if (screens.has(message.width)) {
              viewport = screens.get(message.width)
              widths.add(viewport)
            }
            if (stage === '跨日重启') completed = true
            record('执行')
          })
          if (ok && (scenario !== 'first' || completed)) {
            viewport = [...widths].join('、') || viewport
            stage = '完成'
            record('通过')
            return
          }
        } catch {
          stage = '子进程或清理'
        }
        clean = false
        record('失败')
        if (round === '首跑') failed.push(scenario)
      }
      for (const scenario of scenarios) await attempt(scenario, '首跑')
      if (retry) for (const scenario of failed) await attempt(scenario, '重试')
    }
    if (ports) await batch(ports[host])
    else {
      try {
        await hostRunner(host, batch, undefined, true)
      } catch {
        clean = false
        report({ host, scenario: 'full', viewport: '无', stage: '宿主启停', round: '首跑', status: '失败' })
      }
    }
  }
  return clean
}

let setup = '参数'
async function main() {
  const config = options(process.argv.slice(2))
  setup = '隔离检查'
  const report = row => console.log(JSON.stringify(row))
  const run = async invite => {
    if (!await runSuite({ ...config, invite }, report)) process.exitCode = 1
  }
  if (config.ports) {
    checkRoot(repoPath('.local'))
    requireEmpty(repoPath('.local/lessons'))
    mkdirSync(repoPath('.local'), { recursive: true })
    setup = '合成邀请'
    const [person] = JSON.parse(process.env.STUDY_TEST_INVITES || '[]')
    if (!person?.nickname?.startsWith('合成') || !person.invite_code) throw Error('需要专用合成邀请')
    await run({ nickname: person.nickname, invite_code: person.invite_code })
  } else {
    const invite = { nickname: '合成验收', invite_code: crypto.randomUUID() }
    await isolated(async () => {
      try {
        setup = '构建空包'
        buildForChecks(true)
        await run(invite)
      } finally {
        setup = '还原公开真题构建'
        requireEmpty(repoPath('.local/lessons'))
        buildForChecks(false)
        setup = '清理'
      }
    }, invite, name => { setup = '清理/' + name })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error(JSON.stringify({ host: '双端', scenario: 'full', viewport: '无', stage: setup, round: '首跑', status: '失败' }))
    process.exitCode = 1
  })
}
