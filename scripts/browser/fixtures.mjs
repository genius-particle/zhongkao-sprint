import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { repoPath } from '../paths.mjs'
import { createStagedLessonStore } from '../../shared/lessons/staged-lessons.mjs'
import { localOrigin } from './common.mjs'
import { elapsed } from './progress.mjs'
import { buildForChecks, hostFailure, isolated, mounted, requireEmpty, withHost } from './managed-hosts.mjs'
import { checkLesson } from './fixture-check.mjs'
import { browserStage } from './synthetic-lessons.mjs'

export function checkBundle(entries, bundles, present) {
  assert.equal(entries.length, 8)
  assert(bundles.length)
  for (const entry of entries) assert.equal(bundles.some(source => source.includes(entry.id)), present)
}

function build(entries, present) {
  if (!present) requireEmpty(repoPath('.local/lessons'))
  buildForChecks(!present)
  const dir = repoPath('.cloudflare/output/v1/workers/default/bundle')
  const bundles = readdirSync(dir, { recursive: true })
    .filter(name => name.endsWith('.js')).map(name => readFileSync(join(dir, name), 'utf8'))
  checkBundle(entries, bundles, present)
}

export async function rehearse(report, {
  mount = mounted, compile = build, hostRunner = withHost, check = checkLesson, fail = () => {},
} = {}) {
  const first = browserStage()
  const second = browserStage(2)
  const profiles = new Map(['Node', 'Worker'].map(host => [host, { account: crypto.randomUUID() }]))
  for (const manifest of [first, second]) {
    assert.equal(manifest.entries.length, 8)
    createStagedLessonStore(manifest)
  }
  async function both(stage) {
    for (const [host, profile] of profiles) {
      const phase = name => report(stage + '/' + name, host)
      phase('启动宿主')
      await hostRunner(host, async port => {
        phase(stage === 'mount' ? '课片接口与浏览器启动' : '课片接口')
        try {
          const key = await check(localOrigin(port), profile.account, stage, profile.key,
            viewport => report(stage + '/页面交互', host, viewport.width + '×' + viewport.height))
          if (stage === 'mount') profile.key = key
        } catch (error) {
          fail(error)
          throw error
        }
        phase('关闭宿主')
      }, phase, stage === 'empty', {
        fail(error, name, ms) {
          if (name) phase(name)
          fail(error, ms)
        },
      })
      report(stage, host, '全部', '通过')
    }
  }
  async function version(manifest, label, stages) {
    report('挂载' + label)
    await mount(manifest, async () => {
      try {
        report('构建' + label)
        await compile(manifest.entries, true)
        for (const stage of stages) await both(stage)
      } catch (error) {
        // 在卸载前记录首个失败，卸载错误单独归到下一个阶段。
        fail(error)
        throw error
      } finally {
        report('卸载' + label)
      }
    })
  }
  try {
    await version(first, '第一版', ['mount', 'restart'])
    await version(second, '第二版', ['version'])
  } catch (error) {
    fail(error)
    throw error
  } finally {
    report('还原空构建')
    try {
      await compile(first.entries, false)
      await both('empty')
    } finally {
      if (compile === build) {
        report('还原公开真题构建')
        requireEmpty(repoPath('.local/lessons'))
        buildForChecks(false)
      }
    }
  }
}

export async function runFixtures(emit, { isolate = isolated, ...deps } = {}) {
  let current
  let started
  const reported = new Set()
  const fail = (error, elapsedMs = elapsed(started)) => {
    if (error instanceof AggregateError && error.errors.every(item => reported.has(item))) return
    if (!reported.has(error)) emit({ ...current, status: '失败', ...hostFailure(error), elapsedMs })
    reported.add(error)
  }
  const report = (stage, host = '双端', viewport = '无', status = '执行') => {
    started = performance.now()
    current = { host, scenario: 'fixtures', viewport, stage, round: '首跑', status }
    emit(current)
  }
  report('隔离检查')
  try {
    await isolate(async () => {
      try {
        await rehearse(report, { ...deps, fail })
      } catch (error) {
        fail(error)
        throw error
      } finally {
        report('清理')
      }
    }, undefined, (name, error, ms) => {
      report('清理/' + name)
      fail(error, ms)
    })
    report('清理', '双端', '无', '通过')
    return true
  } catch (error) {
    if (current.status !== '失败') fail(error)
    return false
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ok = await runFixtures(row => {
    if (row.status === '失败') console.error(JSON.stringify(row))
    else console.log(JSON.stringify(row))
  })
  if (!ok) process.exitCode = 1
}
