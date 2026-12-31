type Pending = { given: string, requestId: string, result?: string }

// 每个作答作用域只保留最近一次提交。调用方负责在切题、切档或修订变化时换实例。
export function createAnswerSubmission() {
  let pending: Pending | undefined

  async function submit(given: string, post: (requestId: string) => Promise<{ result: string }>,
    refresh?: () => Promise<void>) {
    if (pending?.given !== given) pending = { given, requestId: crypto.randomUUID() }
    const attempt = pending
    // POST 抛错保留编号；已收到判分后，即使连续刷新失败也只重读。
    attempt.result ??= (await post(attempt.requestId)).result
    if (attempt.result !== 'unreadable') await refresh?.()
    if (pending === attempt) pending = undefined
    return attempt.result
  }

  return { submit, get needsRefresh() { return pending?.result !== undefined } }
}
