import assert from 'node:assert/strict'
import { progress } from './progress.mjs'

export async function bounded(promise, ms, label) {
  let timer
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error(label)), ms)
    })])
  } finally {
    clearTimeout(timer)
  }
}

// 第一问的请求、上游响应、向页面放行及第二问处理结束分别计时。
export async function checkPosition(page, switchToFirst, switchBack, verify, report = progress) {
  const pattern = '**/api/me/items/phys-motion-basic/events'
  const intercepted = Promise.withResolvers()
  const ready = Promise.withResolvers()
  const hold = Promise.withResolvers()
  const finished = Promise.withResolvers()
  const failure = Promise.withResolvers()
  const sequence = []
  let error
  const wait = (gate, ms, label) => bounded(Promise.race([gate.promise, failure.promise]), ms, label)
  const handler = async route => {
    try {
      const payload = route.request().postDataJSON()
      sequence.push([payload.part_id, payload.step_no ?? 0])
      if (sequence.length > 6) return await route.abort()
      if (payload.part_id === 'p1') intercepted.resolve()
      const response = await route.fetch({ timeout: 15000 })
      assert.equal(response.status(), 200)
      if (payload.part_id === 'p1') {
        ready.resolve()
        await hold.promise
      }
      await route.fulfill({ response })
      if (payload.part_id === 'p2') finished.resolve()
    } catch (cause) {
      error = cause
      failure.resolve()
      await route.abort().catch(() => {})
    }
  }
  const step = async (gate, ms, label, stage) => {
    await wait(gate, ms, label)
    if (error) throw error
    report(stage)
  }
  await page.route(pattern, handler)
  try {
    report('等待拦截')
    await switchToFirst()
    await step(intercepted, 5000, '第一问位置请求未拦截', '已拦截')
    await step(ready, 16000, '第一问位置响应未就绪', '响应就绪')
    const settled = page.waitForResponse(row => row.url().endsWith('/api/me/items/phys-motion-basic/events') &&
      row.request().postDataJSON()?.part_id === 'p2')
    const [response] = await Promise.all([settled, (async () => {
      await switchBack()
      hold.resolve()
      report('已释放')
    })()])
    assert(response.ok())
    assert.equal(await response.finished(), null)
    await step(finished, 5000, '第二问位置处理未完成', '处理完成')
    await verify(sequence)
  } finally {
    hold.resolve()
    // 此时本页其他一次性拦截均已使用完毕。等待在途回调，防止串入下一项。
    await page.unrouteAll({ behavior: 'wait' })
  }
  if (error) throw error
  assert.deepEqual(sequence, [['p1', 0], ['p2', 2]])
  report('收尾')
}
