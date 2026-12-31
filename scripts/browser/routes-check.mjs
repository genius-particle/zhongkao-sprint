import assert from 'node:assert/strict'
import { progress } from './progress.mjs'
import { collectPageErrors } from './common.mjs'

export const routes = [
  '/', '/today', '/login', '/subjects', '/subject/math', '/map', '/news', '/cockpit/parts',
  '/knowledge/mt_8b_ch23_002', '/item/chem-classification-basic', '/solve', '/solve/2024',
  '/solve/2024/7', '/solve/physics', '/solve/physics/2025', '/solve/chem', '/solve/chem/2025',
  '/archive', '/missing-synthetic-route',
]

export async function checkRoutes(browser, origin, viewport) {
  const context = await browser.newContext({ viewport, hasTouch: true })
  try {
    await context.addInitScript(id => localStorage.setItem('zhongkao.demo.v2', id), crypto.randomUUID())
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    for (const [index, path] of routes.entries()) {
      progress('R' + (index + 1), viewport.width)
      const missing = index === 18
      const page = await context.newPage()
      page.setDefaultTimeout(14000)
      const errors = collectPageErrors(page)
      page.on('requestfailed', request => {
        if (!request.failure()?.errorText.includes('ERR_ABORTED')) errors.push('请求失败')
      })
      page.on('response', response => {
        if (response.status() >= 400 && !(missing && response.status() === 404 &&
          response.request().isNavigationRequest())) errors.push('响应失败')
      })
      page.on('console', message => {
        if (message.type() === 'error' && !(missing && message.text().includes('404'))) errors.push('控制台错误')
      })
      try {
        const response = await page.goto(origin + path)
        assert.equal(response.status(), missing ? 404 : 200)
        await page.waitForLoadState('networkidle')
        await page.evaluate(() => document.fonts.ready)
        const body = await page.locator('body').innerText()
        if (missing) assert.match(body, /找不到这个页面/)
        else {
          assert(body.length >= 40)
          assert.doesNotMatch(body, /正在读取学习进度|找不到这个页面|学档未能打开|出错了/)
        }
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      } finally {
        await page.close()
      }
      assert.deepEqual(errors, [])
    }
  } finally {
    await context.close()
  }
}
