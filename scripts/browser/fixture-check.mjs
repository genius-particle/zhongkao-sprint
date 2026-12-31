import assert from 'node:assert/strict'
import { forEachTabletPage, withChromium } from './common.mjs'
import { bounded } from './position-check.mjs'

export async function checkLesson(url, account, mode, previous, report) {
  const headers = { 'X-Study': account }
  const addr = url + '/api/me/lessons/item/syn-ls-multi'

  const health = []
  for (const endpoint of ['/health', '/api/health']) {
    const resp = await fetch(url + endpoint, {
      headers: { 'X-Study': account || crypto.randomUUID() },
    })
    assert.equal(resp.status, 200)
    const state = await resp.json()
    assert.deepEqual(Object.keys(state).sort(), ['status', 'version'])
    assert.equal(state.status, 'ok')
    assert(typeof state.version === 'string' && state.version.length > 0)
    health.push(state)
  }
  assert.deepEqual(health[0], health[1])

  const r = await fetch(addr, { headers })
  if (mode === 'empty') {
    assert.equal(r.status, 404)
    return
  }
  assert.equal(r.status, 200)
  const initial = await r.json()
  assert.equal(initial.id, 'syn-ls-multi')
  assert.equal(initial.state.pa.attempts, mode === 'restart' ? 1 : 0)
  if (mode === 'restart') {
    assert.equal(initial.progressKey || initial.sourceSha256, previous)
    return
  }
  if (mode === 'version') assert.notEqual(initial.progressKey || initial.sourceSha256, previous)
  for (const action of ['submit', 'preview', 'position', 'help']) {
    const fields = {
      submit: { given: 'B' },
      preview: { changes: {} },
      position: { step: 0 },
      help: { mode: 'step' },
    }
    const req = await fetch(addr + '/' + action, {
      method: 'POST',
      headers: {
        ...headers,
        'content-type': 'application/json',
        'X-Study-Revision': String(initial.revision),
        'X-Lesson-Progress-Key': previous || 'a'.repeat(64),
      },
      body: JSON.stringify({ partKey: 'pa', ...fields[action] }),
    })
    assert.equal(req.status, 409)
    assert.deepEqual(await req.json(), { error: 'stale' })
  }
  assert.deepEqual((await (await fetch(addr, { headers })).json()).state, initial.state)
  const req = await fetch(addr + '/submit', {
    method: 'POST',
    headers: {
      ...headers,
      'content-type': 'application/json',
      'X-Study-Revision': String(initial.revision),
      'X-Lesson-Progress-Key': initial.progressKey || initial.sourceSha256,
    },
    body: JSON.stringify({ partKey: 'pa', given: 'B' }),
  })
  assert.equal(req.status, 200)
  assert.equal((await (await fetch(addr, { headers })).json()).state.pa.attempts, 1)
  assert.equal(
    (await (await fetch(addr, { headers: { 'X-Study': crypto.randomUUID() } })).json()).state.pa.attempts,
    0,
  )
  if (mode === 'mount')
    await withChromium((browser) =>
      forEachTabletPage(browser, async (page, viewport) => {
        report(viewport)
        page.setDefaultTimeout(12000)
        const errors = []
        page.on('pageerror', (e) => errors.push(e.name))
        let conflicts = 0,
          rereads = 0,
          inject = false,
          movements = 0
        page.on('response', (r) => {
          if (inject && r.url().endsWith('/syn-ls-draw') && r.request().method() === 'GET') rereads++
          if (inject && r.url().endsWith('/preview') && r.status() === 409) {
            conflicts++
            return
          }
          if (r.status() >= 400) errors.push(r.status())
        })
        await page.goto(url + '/item/lesson-syn-ls-draw')
        await page.locator('[data-part-mode=draw]').waitFor()
        const pen = page.locator('.ll-pen').first()
        const original = await pen.getAttribute('transform')
        assert(original)
        const move = page.waitForResponse(
          (r) => r.url().endsWith('/preview') && r.status() === 200 && !!r.request().postDataJSON().pens,
        )
        const [moved] = await Promise.all([move, pen.press('ArrowRight')])
        await moved.body()
        await page.waitForFunction(
          (t) => document.querySelector('.ll-pen')?.getAttribute('transform') !== t,
          original,
        )
        const back = page.waitForResponse(
          (r) => r.url().endsWith('/preview') && r.status() === 200 && !r.request().postDataJSON().pens,
        )
        const [reset] = await Promise.all([back, page.getByRole('button', { name: '复位画板' }).first().click()])
        await reset.body()
        await page.waitForFunction(
          (t) => document.querySelector('.ll-pen')?.getAttribute('transform') === t,
          original,
        )
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

        inject = true
        await page.route('**/syn-ls-draw/preview', (route) => {
          if (!route.request().headers()['x-lesson-progress-key']) errors.push('缺少进度版本')
          if (!route.request().postDataJSON().pens) return route.continue()
          movements++
          return route.continue({
            headers: {
              ...route.request().headers(),
              'x-lesson-progress-key': 'b'.repeat(64),
            },
          })
        })
        await pen.press('ArrowRight')
        await page
          .getByText('学档已更新，已同步最新进度。请核对后重新操作。', {
            exact: true,
          })
          .waitFor()
        await page.waitForFunction(
          (t) => document.querySelector('.ll-pen')?.getAttribute('transform') === t,
          original,
        )
        assert.deepEqual([conflicts, rereads, movements], [1, 1, 1])

        inject = false
        let seen = 0
        const pending = Promise.withResolvers(),
          both = Promise.withResolvers()
        await page.route('**/api/me/lessons/asset/**', async (route) => {
          if (++seen === 2) both.resolve()
          await pending.promise
          await route.continue()
        })
        const tabs = page.locator('.ll-groups button')
        try {
          await page.goto(url + '/item/lesson-syn-ls-multi', { waitUntil: 'domcontentloaded' })
          await tabs.nth(1).waitFor()
          await bounded(both.promise, 12000, '题图未到齐')
          await tabs.nth(1).click()
          await page.locator('[data-current-part=pb]').waitFor()
        } finally {
          pending.resolve()
          await page.unrouteAll({ behavior: 'wait' })
        }
        await page.waitForFunction(() => {
          const q = [...document.querySelectorAll('.ll-stem .zoom > button img.ll-img')]
          return q.length === 2 && q.every((i) => i.complete && i.naturalWidth === 288)
        })
        await page.waitForFunction(() =>
          ['.ll-tab.ll-on', '.ll-subs'].every((sel) => {
            const r = document.querySelector(sel)?.getBoundingClientRect()
            return r && r.top >= 0 && r.bottom <= innerHeight
          }),
        )
        assert.equal(seen, 2)

        await tabs.nth(1).focus()
        await page.keyboard.press('ArrowLeft')
        await page.locator('[data-current-part=pa]').waitFor()
        assert.equal(await tabs.nth(0).getAttribute('aria-selected'), 'true')
        assert(await tabs.nth(0).evaluate((el) => document.activeElement === el))
        await page.keyboard.press('ArrowRight')
        await page.locator('[data-current-part=pb]').waitFor()
        assert.equal(await tabs.nth(1).getAttribute('aria-selected'), 'true')
        assert(await tabs.nth(1).evaluate((el) => document.activeElement === el))
        const radio = page.getByRole('radio')
        assert.equal(await radio.count(), 2)
        await radio.first().focus()
        await page.keyboard.press('Space')
        await page.keyboard.press('ArrowRight')
        await page.waitForFunction(() => {
          const rs = [...document.querySelectorAll('[role=radio],input[type=radio]')]
          const on = rs.filter((r) => r.checked || r.getAttribute('aria-checked') === 'true')
          return on.length === 1 && on[0] === rs[1] && document.activeElement === rs[1]
        })

        await page.locator('.ll-subs button').nth(1).click()
        await page.locator('[data-current-part=pc]').waitFor()

        const second = crypto.randomUUID()
        await page.evaluate(
          ([a, b]) => {
            localStorage.setItem('zhongkao.demo.v2', a)
            localStorage.setItem('zhongkao.demo.v2.second', b)
            localStorage.setItem('zhongkao.active', '1')
          },
          [account, second],
        )
        await page.goto(url + '/subjects')
        const profile = page.getByLabel('本机学档').first()
        await profile.selectOption('2')
        await page.waitForFunction(() => localStorage.getItem('zhongkao.active') === '2')
        const getView = page.waitForResponse((r) => r.url() === addr && r.request().method() === 'GET')
        const [secondView] = await Promise.all([getView, page.goto(url + '/item/lesson-syn-ls-multi')])
        assert.equal(secondView.request().headers()['x-study'], second)
        assert.equal((await secondView.json()).state.pa.attempts, 0)
        await page.locator('[data-current-part=pa]').waitFor()
        assert.equal((await (await fetch(addr, { headers })).json()).state.pa.attempts, 1)

        assert.deepEqual(errors, [])
      }),
    )
  return initial.progressKey || initial.sourceSha256
}
