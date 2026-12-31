import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { progress } from './progress.mjs'

export async function checkPwa(browser, origin, viewport) {
  const { width } = viewport
  const ctx = await browser.newContext({ viewport, hasTouch: true })
  try {
    const id = randomUUID(),
      sentry = 'synthetic-marker-' + randomUUID()
    await ctx.addInitScript((id) => localStorage.setItem('zhongkao.demo.v2', id), id)
    const p = await ctx.newPage()
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.setDefaultTimeout(15000)
    const paths = ['/health', '/api/health']
    const health = await Promise.all(
      paths.map(async (path) => {
        const res = await ctx.request.get(origin + path, { maxRedirects: 0 })
        assert.equal(res.status(), 200, path)
        assert.match(res.headers()['content-type'], /json/i, path)
        const data = await res.json()
        assert.equal(data.status, 'ok')
        assert.equal(typeof data.version, 'string')
        assert.ok(data.version.trim())
        return data
      }),
    )
    assert.deepEqual(health[0], health[1])
    const bad = await ctx.request.get(origin + '/api/unknown-route-2027')
    assert.equal(bad.status(), 404)
    assert.doesNotMatch(bad.headers()['content-type'] || '', /html/i)
    const checkWidth = async (label) => {
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      progress(label, width)
    }
    await p.goto(origin + '/today')
    assert.equal(await p.locator('link[rel="manifest"]').first().getAttribute('crossorigin'), 'use-credentials')
    const manifest = await p
      .locator('link[rel="manifest"]')
      .first()
      .evaluate((e) => e.href)
    assert.equal(new URL(manifest).origin, origin)
    const doc = await (await ctx.request.get(manifest)).json()
    assert.equal(doc.display, 'standalone')
    assert.equal(new URL(doc.start_url, manifest).origin, origin)
    for (const size of [192, 512]) {
      const icon = doc.icons.find((i) => i.sizes.split(/\s/).includes(size + 'x' + size))
      assert(icon)
      const src = new URL(icon.src, manifest)
      assert.equal(src.origin, origin)
      const actual = await p.evaluate(async (url) => {
        const i = new Image()
        i.src = url
        await i.decode()
        return [i.naturalWidth, i.naturalHeight]
      }, src.href)
      assert.deepEqual(actual, [size, size])
    }
    await p.waitForFunction(() => !!navigator.serviceWorker?.controller)
    await p.reload()
    await p.waitForFunction(() => performance.getEntriesByType('resource').some((x) => x.name.includes('/api/')))
    await checkWidth('second')
    const probe = async () =>
      p.evaluate(
        async ({ id, sentry }) => {
          const headers = {
            'X-Study': id,
            'Content-Type': 'application/json',
            'X-Study-Revision': '0',
          }
          const r = await fetch('/api/me/profile', {
            headers,
            method: 'PUT',
            body: JSON.stringify({ schema_v: 'v1', notes: [sentry] }),
          })
          const rr = await fetch('/api/me/profile', { headers })
          return [r.status, rr.status, (await rr.text()).includes(sentry)]
        },
        { id, sentry },
      )
    assert.deepEqual(await probe(), [200, 200, true])
    const inventory = async () =>
      p.evaluate(
        async ({ id, sentry }) => {
          const names = await caches.keys(),
            unsafe = [],
            types = { asset: 0, page: 0 }
          for (const name of names) {
            const cache = await caches.open(name)
            for (const key of await cache.keys()) {
              const url = new URL(key.url),
                r = await cache.match(key)
              const kind = r.headers.get('content-type') || ''
              if (/html/.test(kind)) types.page++
              if (/javascript|css/.test(kind)) types.asset++
              if (
                url.origin !== location.origin ||
                /^(\/api(?:\/|$)|\/health$)/.test(url.pathname) ||
                ['x-study', 'authorization'].some((h) => key.headers.has(h)) ||
                key.url.includes(id) ||
                key.url.includes(sentry) ||
                /private|no-store/i.test(r.headers.get('cache-control') || '')
              )
                unsafe.push('request or response')
              if (/text|json|javascript/.test(kind)) {
                const body = await r.text()
                if (body.includes(sentry) || body.includes(id)) unsafe.push('private text')
              }
            }
          }
          return { unsafe, types }
        },
        { id, sentry },
      )
    const contents = await inventory()
    assert.deepEqual(contents.unsafe, [])
    assert(contents.types.asset > 0 && contents.types.page > 0)
    await ctx.setOffline(true)
    assert.equal(
      await p.evaluate(() =>
        fetch('/api/me/profile').then(
          () => false,
          () => true,
        ),
      ),
      true,
    )
    await p.goto(origin + '/subject/physics?offline-probe=1', {
      waitUntil: 'domcontentloaded',
    })
    await p
      .getByText(/离线|断网|未连接|网络/)
      .first()
      .waitFor()
    await checkWidth('offline')
    await ctx.setOffline(false)
    await p.goto(origin + '/today')
    await p.waitForFunction(async (id) => (await fetch('/api/me/profile', { headers: { 'X-Study': id } })).ok, id)
    assert.deepEqual((await inventory()).unsafe, [])
    assert.deepEqual(errors, [])
    await checkWidth('online')
    // 模拟站点门禁中断，浏览器必须保留演示学档，在原页面恢复读取。
    const study = origin + '/api/study'
    await p.route(study, route => route.fulfill({
      status: 302, headers: { location: origin + '/login?synthetic=1' },
    }))
    await p.reload()
    const notice = p.getByRole('complementary', { name: '站点验证' })
    await notice.waitFor()
    assert.equal(await p.evaluate(() => localStorage.getItem('zhongkao.demo.v2')), id)
    assert.equal(new URL(p.url()).pathname, '/today')
    await p.unroute(study)
    await notice.getByRole('button', { name: '继续学习' }).click()
    await notice.waitFor({ state: 'hidden' })
    await p.getByText('今天能学多久？', { exact: true }).waitFor()
    assert.deepEqual((await inventory()).unsafe, [])
    assert.deepEqual(errors, [])
  } finally {
    await ctx.close()
  }
}
