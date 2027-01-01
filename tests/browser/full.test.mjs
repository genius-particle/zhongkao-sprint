import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { EventEmitter } from 'node:events'
import { reportTable } from '../../planner/parts.mjs'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { repoPath } from '../../scripts/paths.mjs'
import { launch, options, runSuite, scenarios } from '../../scripts/browser/full.mjs'
import { papers, runPublic } from '../../scripts/browser/public-smoke.mjs'
import { checkHttp } from '../../scripts/browser/http-check.mjs'
import { routes } from '../../scripts/browser/routes-check.mjs'
import { checkBundle, rehearse, runFixtures } from '../../scripts/browser/fixtures.mjs'
import { checkLesson } from '../../scripts/browser/fixture-check.mjs'
import { createStagedLessonStore } from '../../shared/lessons/staged-lessons.mjs'
import { browserStage, sha256 } from '../../scripts/browser/synthetic-lessons.mjs'
import {
  checkHealth, checkRoot, diagnosticHost, ownFile, requireEmpty, retryBusy, stopHost, withCleanup, withHost,
} from '../../scripts/browser/managed-hosts.mjs'
import { checkPosition, bounded } from '../../scripts/browser/position-check.mjs'
import { publish } from '../../catalog/catalog.mjs'
import { createIdentity } from '../../shared/runtime/identity.mjs'
import { handleRequest } from '../../shared/runtime/http.mjs'
import { assemblePractice } from '../../shared/runtime/practice.mjs'
import { graphFor } from '../../shared/runtime/bank-graphs.mjs'

const pair = ['--node-port', '4317', '--worker-port', '4328']

test('公开包两端使用隔离宿主，三科九卷共 183 个不同链接，每科抽查一题', async () => {
  assert.equal(new Set(papers.map(p => p.path)).size, 9)
  assert.equal(new Set(papers.flatMap(p => p.links)).size, 183)
  assert.deepEqual(papers.filter(p => p.sample).map(p => p.links[p.sample.number - 1]), [
    '/solve/2024/1', '/item/paper-physics-2026-20', '/item/paper-chemistry-2024-11',
  ])
  const events = []
  const rows = []
  const ok = await runPublic(row => rows.push(row), {
    isolate: async run => { events.push('隔离'); await run(); events.push('清理') },
    hostRunner: async (host, run, _, empty) => {
      assert.equal(empty, false)
      events.push(host)
      await run(host === 'Node' ? 4317 : 4328)
    },
    launch: run => run({}),
    check: async (_, origin) => events.push(origin),
  })
  assert(ok)
  assert.deepEqual(events, ['隔离', 'Node', 'http://127.0.0.1:4317', 'Worker', 'http://127.0.0.1:4328', '清理'])
  assert.deepEqual(rows.map(r => r.links), [183, 183])
})

test('监听超时、健康检查解析失败与关闭失败分别保留，日志无响应与地址', async t => {
  const rows = []
  t.mock.method(globalThis, 'fetch', async () => new Response('不可披露'))
  const ok = await runSuite(options([]), row => rows.push(row), assert.fail,
    (host, run, phase, empty, deps) => withHost(host, run, phase, empty, {
      ...deps, timeout: 5, allocate: () => 4317,
      start: () => {
        const child = Object.assign(new EventEmitter(), {
          stdin: new EventEmitter(), stdout: new EventEmitter(), exitCode: null, signalCode: null,
        })
        child.stdin.end = () => child.emit('close', 3)
        if (host === 'Worker') queueMicrotask(() => child.stdout.emit('data', 'http://127.0.0.1:4317/?不可披露'))
        return child
      },
    }))
  assert(!ok)
  assert.deepEqual(rows.filter(r => r.status === '失败').map(r => [r.host, r.stage, r.kind]), [
    ['Node', '等待监听', '超时'], ['Node', '关闭宿主', '异常退出'],
    ['Worker', '健康检查/解析', '解析'], ['Worker', '关闭宿主', '异常退出'],
  ])
  assert.deepEqual(rows.filter(r => r.stage === '关闭宿主').map(r => r.exitCode), [3, 3])
  assert(rows.every(r => Number.isInteger(r.elapsedMs) && r.elapsedMs >= 0))
  assert.doesNotMatch(JSON.stringify(rows), /不可披露|127\.0\.0\.1/)
})

function simulatedHost(onStart) {
  return (host, run, phase, empty, deps) => withHost(host, run, phase, empty, {
    ...deps, allocate: () => 4317,
    start() {
      const child = Object.assign(new EventEmitter(), {
        stdin: new EventEmitter(), stdout: new EventEmitter(), exitCode: null, signalCode: null,
      })
      const exit = code => {
        child.exitCode = code
        child.emit('exit', code)
        child.emit('close', code)
      }
      child.stdin.end = () => exit(0)
      queueMicrotask(() => onStart(exit, () => child.stdout.emit('data', 'http://127.0.0.1:4317/?不可披露')))
      return child
    },
  })
}

test('仅公开包 Worker 冷启动允许健康检查等待 120 秒，各场景只请求一次', async t => {
  const timeout = t.mock.method(AbortSignal, 'timeout', () => new AbortController().signal)
  const probe = t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 'ok' }))
  const runner = simulatedHost((_, listen) => listen())
  for (const [host, scenario, empty, budget] of [
    ['Worker', 'public', false, 120000], ['Node', 'public', false, 15000],
    ['Worker', 'full', true, 15000], ['Worker', 'fixtures', false, 15000],
  ]) {
    const before = probe.mock.callCount()
    assert(await diagnosticHost(host, scenario, async () => {}, () => {}, empty, runner))
    assert.equal(probe.mock.callCount(), before + 1)
    assert.equal(probe.mock.calls[before].arguments[0], 'http://127.0.0.1:4317/health')
    assert.deepEqual(timeout.mock.calls[before].arguments, [budget])
    assert.equal(probe.mock.calls[before].arguments[1].signal, timeout.mock.calls[before].result)
  }
})

test('监听后异常退出保留退出码与并发故障，正常关闭不报错', async t => {
  for (const during of ['健康检查', '运行', '正常关闭']) {
    const rows = []
    let exit
    const probe = t.mock.method(globalThis, 'fetch', async () => {
      if (during === '健康检查') {
        exit(7)
        throw Object.assign(Error('不可披露'), { code: 'ECONNRESET' })
      }
      return Response.json({ status: 'ok' })
    })
    const ok = await diagnosticHost('Node', 'public', async () => {
      if (during === '运行') exit(7)
    }, row => rows.push(row), false, simulatedHost((stop, listen) => { exit = stop; listen() }))
    probe.mock.restore()
    assert.equal(ok, during === '正常关闭')
    const failures = rows.filter(r => r.status === '失败')
    assert.deepEqual(failures.filter(r => r.kind === '异常退出').map(r => r.exitCode), ok ? [] : [7])
    assert.equal(failures.length, during === '健康检查' ? 2 : ok ? 0 : 1)
    if (during === '健康检查') assert(failures.some(r => r.stage === '健康检查' && r.kind === '连接'))
    assert.doesNotMatch(JSON.stringify(rows), /不可披露|127\.0\.0\.1/)
  }
})

test('合成专项在监听前退出保留一次整数退出码，恢复成功不覆盖失败', async () => {
  const rows = []
  const ok = await runFixtures(row => rows.push(row), {
    isolate: run => run(), mount: (_, run) => run(), compile: () => {}, check: async () => {},
    hostRunner: (host, run, phase, empty, deps) => empty ? run(4317) :
      simulatedHost(exit => exit(7))(host, run, phase, empty, deps),
  })
  assert(!ok)
  assert.deepEqual(rows.filter(r => r.status === '失败').map(r => [r.host, r.stage, r.kind, r.exitCode]),
    [['Node', 'mount/等待监听', '异常退出', 7]])
})

test('收尾发现已退出的宿主时核对关闭码', async () => {
  await assert.rejects(stopHost({ exitCode: 7 }, Promise.resolve(7)), { exitCode: 7 })
  assert.equal(await stopHost({ exitCode: 0 }, Promise.resolve(0)), 0)
})

test('首稿异常退出与清理失败分别记录，子进程错误和未知消息不透传', async () => {
  const rows = []
  const ok = await runSuite(options(pair), row => rows.push(row), async (name, port, invite, notify, deps) => {
    if (name !== 'first') return true
    return launch(name, port, invite, notify, {
      ...deps,
      evidence: () => ({ path: '不可披露', remove: () => { throw Error('不可披露') } }),
      start: () => {
        const child = new EventEmitter()
        queueMicrotask(() => {
          child.emit('message', { stage: '全库' })
          child.emit('message', { failure: '不可披露' })
          if (port === pair[1]) child.emit('error', Object.assign(Error('不可披露'), { code: 'ENOENT' }))
          else child.emit('message', { failure: '断言' })
          child.emit('close', 7)
        })
        return child
      },
    })
  })
  assert(!ok)
  assert.deepEqual(rows.filter(r => r.status === '失败').map(r => [r.stage, r.source, r.kind, r.exitCode]), [
    ['全库', '子进程', 'ENOENT', 7], ['全库', '清理截图', '执行', undefined],
    ['全库', '子进程', '断言', 7], ['全库', '清理截图', '执行', undefined],
  ])
  assert.doesNotMatch(JSON.stringify(rows), /不可披露/)
})

test('双端参数拒绝重复、越界、错序和隐式重试', () => {
  for (const args of [pair.slice(0, 2), [...pair, '--retry', '--retry'], [...pair, '1'],
    ['--worker-port', '1', '--node-port', '2'], ...['0', '65536', '4317', '1/'].map(p => [...pair.slice(0, 3), p])]) {
    assert.throws(() => options(args))
  }
  assert.deepEqual(options([]), { retry: false })
  assert.deepEqual(options(pair), { retry: false, ports: { Node: '4317', Worker: '4328' } })
  assert.equal(new Set(routes).size, 19)
  assert.equal(new Set(scenarios).size, 15)
})

test('首跑两端各 15 组，显式重试只跑失败项，重试通过仍保留失败退出和脱敏记录', async () => {
  const rows = []
  let once = true
  const ok = await runSuite(options([...pair, '--retry']), row => rows.push(row), async (name, port, _, notify) => {
    notify({ stage: '页面', width: 814 })
    notify({ stage: '不可披露', width: '不可披露' })
    if (name === 'first') notify({ stage: '跨日重启' })
    if (once && name === 'today' && port === pair[3]) {
      once = false
      throw Error('不可披露')
    }
    return true
  }, assert.fail)
  assert.equal(ok, false)
  assert.doesNotMatch(JSON.stringify(rows), /不可披露/)
  for (const host of ['Node', 'Worker']) {
    assert.deepEqual(rows.filter(r => r.host === host && r.round === '首跑' && r.status === '开始')
      .map(r => r.scenario), scenarios)
  }
  assert.deepEqual(rows.filter(r => ['通过', '失败'].includes(r.status) && r.scenario === 'today')
    .map(r => [r.host, r.round, r.status, r.viewport]), [
    ['Node', '首跑', '通过', '814×1220'], ['Worker', '首跑', '失败', '814×1220'], ['Worker', '重试', '通过', '814×1220'],
  ])
})

test('自动完整回归在两端显式使用空包以覆盖缺题与自编样例', async () => {
  const hosts = []
  const ok = await runSuite(options([]), () => {}, async (name, _, __, notify) => {
    if (name === 'first') notify({ stage: '跨日重启' })
    return true
  }, async (host, batch, _, empty) => {
    hosts.push([host, empty])
    await batch(host === 'Node' ? 4317 : 4328)
  })
  assert.equal(ok, true)
  assert.deepEqual(hosts, [['Node', true], ['Worker', true]])
})

test('不自动重试，首稿未实际完成跨日回放时禁止报通过', async () => {
  for (const complete of [true, false]) {
    const rows = []
    const ports = []
    assert.equal(await runSuite(options(pair), row => rows.push(row), async (name, port, _, notify) => {
      ports.push(port)
      if (name === 'first' && complete) notify({ stage: '跨日重启' })
      return true
    }), complete)
    assert.deepEqual(ports, [...Array(15).fill(pair[1]), ...Array(15).fill(pair[3])])
    assert.equal(rows.filter(r => r.status === '开始').length, 30)
  }
})

test('37 项检查接入共享请求处理器和内存学档，缺少合成邀请直接失败', async t => {
  const read = folder => readdirSync(repoPath(folder)).map(name => JSON.parse(readFileSync(repoPath(folder, name))))
  const { catalog, items, drills, bank } = publish({ items: read('content-v2'), drills: read('drills'), bank: read('bank') })
  const store = new Map()
  const person = { nickname: '合成访客', invite_code: crypto.randomUUID() }
  const identity = createIdentity(store, JSON.stringify([{
    id: crypto.randomUUID(), nickname: person.nickname, digest: sha256(person.invite_code),
  }]))
  const practice = assemblePractice({ items, drills, bank, graphFor, store })
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const reports = reportTable((sql, ...args) => db.prepare(sql).all(...args), catalog.reportItems)
  const origin = 'http://127.0.0.1:4317'
  const mock = t.mock.method(globalThis, 'fetch', (url, init) => {
    assert.equal(new URL(url).origin, origin)
    return handleRequest(new Request(url, init), practice, catalog, reports, identity)
  })
  await assert.rejects(checkHttp(origin))
  assert.equal(mock.mock.callCount(), 0)
  await checkHttp(origin, person)
  assert(mock.mock.callCount() >= 37)
})

test('合成课片逐项核对摘要、资源、两版差异与构建残留', () => {
  const { entries, assets } = browserStage()
  assert.equal(new Set(entries.map(e => e.id)).size, 8)
  assert.equal(Object.keys(assets).length, 2)
  for (const entry of entries) assert.equal(sha256(entry.raw), entry.sha256)
  assert.notEqual(browserStage(2).entries[0].sha256, entries[0].sha256)
  checkBundle(entries, entries.map(e => e.id), true)
  checkBundle(entries, ['空构建'], false)
  assert.throws(() => checkBundle(entries, [], false))
  assert.throws(() => checkBundle(entries, [entries[0].id], false))
  assert.throws(() => checkBundle(entries, [entries[0].id], true))
})

test('内存课片同版重开保留作答，改版拒绝四类旧请求，卸载后返回缺页', async t => {
  const account = crypto.randomUUID()
  const store = new Map()
  const origin = 'http://localhost'
  const reopen = version => assemblePractice({
    items: [], drills: [], bank: [], graphFor, store,
    stagedLessons: version ? createStagedLessonStore(browserStage(version)) : null,
  })
  let practice = reopen(1)
  t.mock.method(globalThis, 'fetch', (url, init) =>
    handleRequest(new Request(url, init), practice, { knowledge: {} }, undefined, null, 'test'))
  const key = await checkLesson(origin, account, 'version', 'a'.repeat(64))
  practice = reopen(1)
  await checkLesson(origin, account, 'restart', key)
  await assert.rejects(checkLesson(origin, account, 'version', key))
  practice = reopen(2)
  const next = await checkLesson(origin, account, 'version', key)
  assert.notEqual(next, key)
  practice = reopen()
  await checkLesson(origin, account, 'empty')
})

test('已存在的普通文件不会当成隔离目录、空位置或临时文件覆盖', () => {
  const path = repoPath('tests/browser/full.test.mjs')
  assert.throws(() => checkRoot(path))
  assert.throws(() => requireEmpty(path))
  assert.throws(() => ownFile(path, ''), { code: 'EEXIST' })
})

test('先结束输入并等宿主退出，超时才终止子进程且不能报通过', async () => {
  for (const hung of [false, true]) {
    const closed = Promise.withResolvers()
    const actions = []
    const child = {
      exitCode: null, signalCode: null,
      stdin: { end() {
        actions.push('结束输入')
        if (!hung) queueMicrotask(() => closed.resolve(0))
      } },
      kill() {
        actions.push('终止')
        closed.resolve(null)
      },
    }
    const stopping = stopHost(child, closed.promise, 5)
    if (hung) await assert.rejects(stopping, /未正常关闭/)
    else await stopping
    assert.deepEqual(actions, hung ? ['结束输入', '终止'] : ['结束输入'])
  }
})

test('首稿超时先等子进程关闭，再回收本轮截图与回放共用目录', async () => {
  const actions = []
  const path = crypto.randomUUID()
  const ok = await launch('first', 4317, undefined, () => {}, {
    evidence: () => ({ path, remove: async () => actions.push('回收') }),
    timeout: 5,
    start: (_, args, { env }) => {
      assert.equal(args[1], 'first')
      assert.equal(env.FIRST_EVIDENCE, path)
      const child = new EventEmitter()
      child.kill = () => {
        actions.push('超时')
        queueMicrotask(() => {
          actions.push('关闭')
          child.emit('close', null)
        })
      }
      return child
    },
  })
  assert.equal(ok, false)
  assert.deepEqual(actions, ['超时', '关闭', '回收'])
})

test('短暂占用有限重试，每次重新进入所有权检查，身份不符立即停止', async () => {
  const busy = Object.assign(Error('占用'), { code: 'EBUSY' })
  const waits = []
  let checks = 0
  await retryBusy(() => {
    if (++checks < 3) throw busy
  }, ms => waits.push(ms))
  assert.equal(checks, 3)
  assert.deepEqual(waits, [100, 200])
  await assert.rejects(retryBusy(() => { throw busy }, ms => waits.push(ms)), { code: 'EBUSY' })
  assert.equal(waits.length, 8)
  await assert.rejects(retryBusy(() => { throw Error('身份改变') }, assert.fail), /身份改变/)
})

test('Worker 重启健康探测只请求一次，区分 HTTP 状态、解析和字段错误且不回显响应', async t => {
  let response
  const probe = t.mock.method(globalThis, 'fetch', (url, options) => {
    assert.equal(url, 'http://127.0.0.1:4328/health')
    assert.equal(options.redirect, 'manual')
    return response
  })
  for (const [code, body, expected] of [
    [503, '不可披露', 'HTTP 503'],
    [302, '不可披露', 'HTTP 302'],
    [200, '不可披露', '解析'],
    [200, JSON.stringify({ status: '不可披露' }), '状态字段不符'],
    [200, 'null', '状态字段不符'],
    [200, JSON.stringify({ status: 'ok' }), null],
  ]) {
    response = new Response(body, { status: code, statusText: 'PrivateReason' })
    const rows = []
    const before = probe.mock.callCount()
    let workerStarts = 0
    const ok = await runFixtures(row => rows.push(row), {
      isolate: run => run(),
      mount: (_, run) => run(),
      compile: () => {},
      hostRunner: async (host, run, phase) => {
        if (host === 'Worker' && ++workerStarts === 2) await checkHealth('http://127.0.0.1:4328', phase)
        await run(host === 'Node' ? 4317 : 4328)
      },
      check: async () => {},
    })
    assert.equal(probe.mock.callCount() - before, 1)
    assert.equal(ok, expected === null)
    assert.deepEqual(rows.filter(r => r.status === '失败').map(r => [r.host, r.stage]),
      expected ? [['Worker', 'restart/健康检查/' + expected]] : [])
    assert.doesNotMatch(JSON.stringify(rows), /不可披露|PrivateReason/)
  }
})

test('构建和卸载连续失败时分别报告对应版本，恢复空构建后仍失败', async () => {
  for (const target of [1, 2]) {
    const rows = []
    let version = 0
    const ok = await runFixtures(row => rows.push(row), {
      isolate: run => run(),
      mount: (_, run) => withCleanup(run, [['卸载课片', () => {
        if (version === target) throw Error('不可披露的卸载路径')
      }]]),
      compile: (_, present) => {
        if (present && ++version === target) assert.fail('不可披露的构建日志')
      },
      hostRunner: (host, run) => run(host === 'Node' ? 4317 : 4328),
      check: async () => {},
    })
    const label = target === 1 ? '第一版' : '第二版'
    assert.equal(ok, false)
    assert.deepEqual(rows.filter(r => r.status === '失败').map(r => [r.stage, r.kind]), [
      ['构建' + label, '断言'], ['卸载' + label, '执行'],
    ])
    assert.equal(rows.filter(r => r.stage === 'empty' && r.status === '通过').length, 2)
    assert.doesNotMatch(JSON.stringify(rows), /不可披露/)
  }
})

test('专项首轮与清理同时失败时保留两项，空构建成功不覆盖失败且不含错误正文', async () => {
  const rows = []
  const cleaned = []
  const ok = await runFixtures(row => rows.push(row), {
    isolate: (run, _, onFailure) => withCleanup(run, [
      ['SQLite', () => cleaned.push('SQLite')],
      ['Worker 状态', () => { throw Error('不可披露的文件路径') }],
    ], onFailure),
    mount: async (_, run) => run(),
    compile: () => {},
    hostRunner: async (host, run, phase) => {
      phase('健康检查')
      await run(host === 'Node' ? 4317 : 4328)
    },
    check: async (origin, _, mode) => {
      if (origin.endsWith('4328') && mode === 'mount') assert.fail('不可披露的响应')
    },
  })
  assert.equal(ok, false)
  assert.deepEqual(cleaned, ['SQLite'])
  assert.deepEqual(rows.filter(r => r.status === '失败').map(r => [r.host, r.stage]), [
    ['Worker', 'mount/课片接口与浏览器启动'], ['双端', '清理/Worker 状态'],
  ])
  assert.equal(rows.filter(r => r.stage === 'empty' && r.status === '通过').length, 2)
  assert.doesNotMatch(JSON.stringify(rows), /不可披露/)
})

test('重启复用各端虚构学档，重建失败也先卸载再还原空构建并复查双端', async () => {
  for (const fail of [true, false]) {
    const actions = []
    const accounts = new Set()
    let active = false
    const result = rehearse(() => {}, {
      mount: async (_, run) => {
        active = true
        try { await run() } finally { active = false }
      },
      compile: (_, present) => {
        assert.equal(active, present)
        actions.push(present ? 'build' : 'restore')
        if (fail && actions.length > 1 && present) throw Error('构建中断')
      },
      hostRunner: async (host, run, _, empty) => {
        assert.equal(empty, !active)
        await run(host === 'Node' ? 4317 : 4328)
      },
      check: async (origin, account, stage, previous) => {
        accounts.add(account)
        actions.push(stage)
        if (stage !== 'mount') assert.equal(previous, origin + account)
        return origin + account
      },
    })
    if (fail) await assert.rejects(result, /构建中断/)
    else await result
    assert.equal(accounts.size, 2)
    assert.deepEqual(actions, ['build', 'mount', 'mount', 'restart', 'restart', 'build',
      ...(fail ? [] : ['version', 'version']), 'restore', 'empty', 'empty'])
  }
})

test('今日页在上游响应前报告拦截，切回失败也释放并等待处理器收尾', async () => {
  await assert.rejects(bounded(new Promise(() => {}), 1, '未拦截'), /未拦截/)
  for (const fail of [false, true]) {
    const phases = []
    const upstream = Promise.withResolvers()
    const settled = Promise.withResolvers()
    let handler
    const work = []
    const page = {
      route: async (_, fn) => { handler = fn },
      waitForResponse: () => settled.promise,
      unrouteAll: async options => {
        assert.equal(options.behavior, 'wait')
        await Promise.all(work)
        phases.push('退出')
      },
    }
    function send(part) {
      work.push(handler({
        request: () => ({ postDataJSON: () => ({ part_id: part, step_no: part === 'p2' ? 2 : 0 }) }),
        fetch: () => upstream.promise,
        fulfill: async () => {
          phases.push(part)
          if (part === 'p2') settled.resolve({ ok: () => true, finished: async () => null })
        },
      }))
    }
    const result = checkPosition(page, () => send('p1'), () => {
      if (fail) throw Error('切回失败')
      send('p2')
    }, () => {}, stage => {
      phases.push(stage)
      if (stage === '已拦截') upstream.resolve({ status: () => 200 })
    })
    if (fail) await assert.rejects(result, /切回失败/)
    else await result
    assert.deepEqual(phases.slice(0, 3), ['等待拦截', '已拦截', '响应就绪'])
    assert(phases.includes('p1') && phases.indexOf('p1') < phases.indexOf('退出'))
    if (!fail) assert.equal(phases.at(-1), '收尾')
  }
})
