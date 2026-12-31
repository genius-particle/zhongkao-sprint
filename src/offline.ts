import { summarize } from '../catalog/point-progress.mjs'
import type { CockpitData } from './Cockpit'
import type { SaveMark } from './PointState'

type Entry = Parameters<SaveMark>[0] & { ts: string }
type Api = (id: string, path: string, data?: object, revision?: number) => Promise<unknown>
const prefix = (user: string) => 'zhongkao.mark.' + user + '.'

export function clearMarks(user: string) {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(prefix(user))) localStorage.removeItem(key)
  }
}

function readEntry(key: string): Entry | undefined {
  try {
    const entry = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (entry && typeof entry.pid === 'string' && /^[a-z][a-z0-9_]+$/.test(entry.pid)
      && ['none', 'learning', 'lit', 'weak'].includes(entry.st)
      && (entry.source === 'manual' || entry.source === 'auto' && entry.st === 'lit')
      && typeof entry.ts === 'string' && new Date(entry.ts).toISOString() === entry.ts) {
      const { pid, st, source, ts } = entry
      return { pid, st, source, ts }
    }
  } catch {}
}

function pending(user: string, revision: number) {
  const start = prefix(user)
  const entries: { key: string, row: Entry }[] = []
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(start)) continue
    const version = Number(key.slice(start.length).split('.')[0])
    if (version > revision) continue
    const row = version === revision && readEntry(key)
    if (row) entries.push({ key, row })
    else localStorage.removeItem(key)
  }
  return entries.sort((a, b) => a.row.ts.localeCompare(b.row.ts))
}

export function project(info: CockpitData, user: string, revision: number): CockpitData {
  const entries = pending(user, revision)
  if (!entries.length) return info
  const points = { ...info.points }
  for (const { row: { pid, st, source } } of entries) {
    const point = points[pid]
    if (!point || source === 'auto' && point.source === 'manual' && point.state !== 'none') continue
    points[pid] = { ...point, state: st, source, pending: true }
  }
  return { ...info, ...summarize(info.subject, points, info.domains, info.blocks) } as CockpitData
}

export async function saveMark(user: string, revision: number, input: Parameters<SaveMark>[0], api: Api) {
  const at = Date.now()
  const prior = pending(user, revision).findLast(entry => entry.row.pid === input.pid)?.row
  if (navigator.onLine && !prior) {
    try {
      await api(user, 'me/state', input, revision)
      return true
    } catch (failure) {
      if (!(failure instanceof TypeError)) throw failure
    }
  }
  if (user.startsWith('member-') && localStorage.getItem('zhongkao.active') !== user) throw new Error('身份已变更')
  // 同一点连续编辑要严格递增。忽略明显超前的缓存时间，避免时钟回拨后新编辑一直被跳过。
  const last = prior ? Date.parse(prior.ts) : 0
  const ts = new Date(last >= at && last - at < 100 ? last + 1 : at).toISOString()
  const key = prefix(user) + revision + '.' + crypto.randomUUID()
  localStorage.setItem(key, JSON.stringify({ ...input, ts }))
  if (!navigator.onLine) return false
  try {
    return await syncMarks(user, revision, api)
  } catch (failure) {
    if (!(failure instanceof TypeError)) throw failure
    return false
  }
}

export async function syncMarks(user: string, revision: number, api: Api) {
  if (!navigator.onLine) return false
  const entries = pending(user, revision)
  for (let i = 0; i < entries.length; i += 100) {
    const chunk = entries.slice(i, i + 100)
    const items = chunk.map(entry => entry.row)
    const delay = Date.parse(items[items.length - 1].ts) - Date.now()
    if (delay > 0 && delay <= 100) await new Promise(resolve => setTimeout(resolve, delay))
    await api(user, 'me/state/merge', { account: user, items }, revision)
    for (const { key } of chunk) localStorage.removeItem(key)
  }
  return entries.length > 0
}
