import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { localOrigin, withChromium } from './common.mjs'
import { diagnosticHost, isolated, withHost } from './managed-hosts.mjs'
import { elapsed, failureKind } from './progress.mjs'

// 固定题位、课片与裁图数量，避免从待验页面反推预期。
const subjects = [
  { subject: 'math', prefix: '', count: 23, year: 2024, number: 1, images: 1, id: 'math-zx24q1-lifangkuai-fushitu-v2' },
  { subject: 'physics', prefix: 'physics/', count: 24, year: 2026, number: 20, images: 2, id: 'phys-apparatus-friction' },
  { subject: 'chemistry', prefix: 'chem/', count: 14, year: 2024, number: 11, images: 2, id: 'chem-2024q11-chem-errata13-v1' },
]

export const papers = subjects.flatMap(sample => [2024, 2025, 2026].map(year => {
  const path = '/solve/' + sample.prefix + year
  const math = sample.subject === 'math'
  const prefix = math ? path + '/' : '/item/paper-' + sample.subject + '-' + year + '-'
  return { path, math, subject: sample.subject, year, sample: sample.year === year ? sample : null,
    links: Array.from({ length: sample.count }, (_, i) => prefix + (i + 1)) }
}))

async function checkImages(page, sample) {
  const root = page.locator('[data-testid="legacy-lesson"][data-lesson-id="' + sample.id + '"]')
  await root.waitFor()
  const images = root.locator('.ll-exam-sheet img[data-asset-status="ready"]')
  await images.nth(sample.images - 1).waitFor()
  assert.equal(await images.count(), sample.images)
  for (const image of await images.all()) {
    assert(await image.evaluate(async img => {
      await img.decode()
      return img.complete && img.naturalWidth > 0 && img.naturalHeight > 0
    }))
  }
}

async function smoke(browser, origin, phase) {
  const page = await browser.newPage({ viewport: { width: 814, height: 1220 }, hasTouch: true, serviceWorkers: 'block' })
  let failed = false
  page.on('pageerror', () => { failed = true })
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    failed = true
    return route.abort()
  })
  for (const { path, subject, year, math, sample, links } of papers) {
    const step = name => phase(subject + '/' + year + '/' + name)
    step('卷面链接')
    await page.goto(origin + path)
    const selector = math ? '.mp-slots li' : '.science-slots li'
    const slots = page.locator(selector)
    await slots.first().waitFor()
    assert.equal(await slots.count(), links.length)
    const anchors = page.locator(selector + '[data-has-legacy="1"] > a').filter({ hasText: '真题 · 配套解析' })
    assert.deepEqual(await anchors.evaluateAll(nodes => nodes.map(a => a.getAttribute('href'))), links)
    assert(!failed)
    if (!sample) continue
    const href = links[sample.number - 1]
    step('原题图')
    await anchors.nth(sample.number - 1).tap()
    await page.waitForURL(origin + href)
    await checkImages(page, sample)
    step('分问深链')
    await page.locator('[data-current-part="p1"]').waitFor()
    await page.locator('[data-main-group]').nth(1).tap()
    const deep = origin + href + '?part=' + (math ? '2' : 'p2')
    await page.waitForURL(deep)
    const second = page.locator('[data-current-part="p2"]')
    await second.waitFor()
    step('刷新')
    await page.reload()
    await second.waitFor()
    assert.equal(page.url(), deep)
    await checkImages(page, sample)
    step('返回卷面')
    const back = path + '#q=' + sample.number
    await page.locator((math ? '.mp-nav' : '.science-question') + ' a[href="' + back + '"]').tap()
    await page.waitForURL(origin + back)
    await anchors.nth(sample.number - 1).waitFor()
    assert.equal(await anchors.count(), links.length)
    assert(!failed)
  }
}

export async function runPublic(report, { isolate = isolated, hostRunner = withHost, check = smoke, launch = withChromium } = {}) {
  let ok = true
  let cleanupFailed = false
  const started = performance.now()
  const base = { scenario: 'public', round: '首跑', host: '双端', viewport: '无' }
  try {
    await isolate(async () => {
      for (const host of ['Node', 'Worker']) {
        const passed = await diagnosticHost(host, 'public', async port => {
          let stage = '启动浏览器'
          const start = performance.now()
          const record = (status, details) => report({ ...base, host, viewport: '814×1220',
            stage, status, elapsedMs: elapsed(start), ...details })
          try {
            await launch(browser => check(browser, localOrigin(port), name => {
              stage = name
              record('执行')
            }))
            stage = '完成'
            record('通过', { papers: papers.length, links: papers.flatMap(p => p.links).length,
              subjects: subjects.map(s => s.subject) })
          } catch (error) {
            ok = false
            record('失败', { kind: failureKind(error) })
          }
        }, report, false, hostRunner)
        if (!passed) ok = false
      }
    }, undefined, (name, error, elapsedMs) => {
      cleanupFailed = true
      report({ ...base, stage: '清理/' + name, status: '失败', kind: failureKind(error), elapsedMs })
    })
  } catch (error) {
    if (!cleanupFailed) report({ ...base, stage: '隔离检查', status: '失败', kind: failureKind(error), elapsedMs: elapsed(started) })
    return false
  }
  return ok
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!await runPublic(row => console.log(JSON.stringify(row)))) process.exitCode = 1
}
