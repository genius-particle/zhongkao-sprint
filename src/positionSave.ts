// 学习位置写入的有限等待：单次写入迟迟不返回时按明确上限放行等待方，
// 不允许同一个在途请求把返回考点、作答或切档卡住。超时或替代时中止仍在途的客户端请求，
// 迟到的回包也不会被调用方应用：是否生效仍由会话与写回序号守卫决定；
// 已送达服务端的请求不由客户端取消保证。

// 位置写入等待上限（毫秒）。超过后提示保存尚未确认并放行页面，可重试或按服务端进度恢复。
export const savePositionLimitMs = 8000

// 把写入队列尾部包成最多等待上限的 Promise：写入先行完成（无论成败）都立即清掉定时器并放行，
// 拒绝不误报未确认、也不外泄未处理拒绝；超过上限仍未决才触发提示并放行后续作答、读取与切档。
export function boundedQueue(tail: Promise<void>, onStuck?: () => void,
  limit = savePositionLimitMs): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const bounded = new Promise<void>(resolve => {
    timer = setTimeout(() => {
      onStuck?.()
      resolve()
    }, limit)
    tail.then(() => clearTimeout(timer), () => clearTimeout(timer)).then(resolve)
  })
  return bounded
}

// 返回考点会重新挂载页面。只跨路由保留同一学档尚未完成的浏览写入，避免推荐仍把刚打开的题算作未见。
export type StartSave = { saving: Promise<void>, cancel: () => void }
const pendingStarts = new Map<string, Set<StartSave>>()

export function addPendingStart(id: string, saving: Promise<void>, release: Promise<void>, cancel: () => void): StartSave {
  const starts = pendingStarts.get(id) ?? new Set<StartSave>()
  const entry = { saving, cancel }
  starts.add(entry)
  pendingStarts.set(id, starts)
  void release.then(() => {
    starts.delete(entry)
    // 只清理仍挂在登记表里的这份集合：集合已被整体替换时不得删掉新集合的登记。
    if (!starts.size && pendingStarts.get(id) === starts) pendingStarts.delete(id)
  })
  return entry
}

export function pendingStartsFor(id: string): Set<StartSave> | undefined {
  return pendingStarts.get(id)
}

// 等待同一学档尚未完成的浏览写入，上限内完成则返回逐个结果；
// 超上限仍未决时中止这批在途客户端请求并移出清单、标记超时，
// 由调用方放行页面并提示尚未确认；后续返回考点不再等待同一批请求。
export async function waitForStarts(id: string, starts: Set<StartSave>,
  limit = savePositionLimitMs): Promise<{ timedOut: boolean, results: PromiseSettledResult<unknown>[] }> {
  const list = [...starts]
  if (!list.length) return { timedOut: false, results: [] }
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<{ timedOut: true, results: [] }>(resolve => {
    timer = setTimeout(() => resolve({ timedOut: true, results: [] }), limit)
  })
  const settled = await Promise.race([
    Promise.allSettled(list.map(item => item.saving)).then(results => {
      clearTimeout(timer)
      return { timedOut: false as const, results }
    }),
    timeout,
  ])
  if (settled.timedOut) {
    for (const item of list) {
      starts.delete(item)
      item.cancel()
    }
    if (!starts.size && pendingStarts.get(id) === starts) pendingStarts.delete(id)
  }
  return settled
}

// 同一学档新的位置写入会取代仍在途的旧请求：先中止旧的客户端请求，迟到回包由序号守卫丢弃。
const latestWrites = new Map<string, AbortController>()
export function beginPositionWrite(id: string): AbortController {
  latestWrites.get(id)?.abort()
  const controller = new AbortController()
  latestWrites.set(id, controller)
  return controller
}

// 写入结束时只清理自己仍登记的控制器，避免旧写入的收尾清掉后来者的登记。
export function endPositionWrite(id: string, controller: AbortController): void {
  if (latestWrites.get(id) === controller) latestWrites.delete(id)
}
