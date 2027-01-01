import { subjectId, type Subject } from './subject'

export type Panel = { panel?: string, word?: string, weak?: boolean, point?: string, stack?: string[] }
export type Position = { wy?: number, ly?: number, y?: number, sk?: string, sec?: 'skills', tp?: string, more?: boolean }
export type Origin = Panel & Position & { s: Subject, point: string }
export type SkillOrigin = { s: Subject, sec: 'skills', tp: string, sk: string, wy?: number, point?: never }
export type ReturnOrigin = Origin | SkillOrigin
export type Search = Panel & { fromCockpit?: ReturnOrigin }

const prefix = { math: 'mt_', physics: 'pt_', chemistry: 'ct_' }
function text(value: unknown) {
  return typeof value === 'string' && value.length <= 80 && !/[\u0000-\u001f\u007f<>"']/.test(value) ? value : undefined
}

function scroll(n: unknown) {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.min(n, 1_000_000) : 0
}

function drawer(raw: unknown, weak: boolean): Panel {
  if (typeof raw !== 'string') return {}
  const label = text(raw.slice(raw.indexOf(':') + 1))
  if (!label) return {}
  if (raw.startsWith('card:')) return { panel: 'domain-' + label, weak }
  if (raw.startsWith('block:')) return { panel: 'block-' + label, weak }
  if (raw.startsWith('search:')) return { panel: 'all', word: label, weak }
  return {}
}

export function readOrigin(raw: unknown): ReturnOrigin | undefined {
  if (typeof raw === 'string' && raw.length <= 4096) {
    try { raw = JSON.parse(raw) } catch { return }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return
  const r = raw as Record<string, unknown>
  const subject = r.s ?? r.subject
  const s = subject === 'phys' ? 'physics' : subjectId(subject)
  if (!s) return
  const isPoint = (v: unknown): v is string => typeof v === 'string' &&
    v.startsWith(prefix[s]) && /^[a-z0-9_]{1,80}$/.test(v)
  const point = r.p ?? r.point
  const sec = r.sec ?? r.section
  const tp = r.tp ?? r.topic
  const sk = text(r.sk ?? r.skill)
  const wy = scroll(r.wy ?? r.pageY)
  if ((point === undefined || point === '') && sec === 'skills' && isPoint(tp) && sk) {
    return { s, sec, tp, sk, wy }
  }
  if (!isPoint(point)) return
  const stack = r.st ?? r.stack
  const d = (r.d ?? r.drawer) as Record<string, unknown> | undefined
  const key = d && ['card', 'block', 'search'].find(k => text(d[k]))
  return {
    s, point, stack: Array.isArray(stack) ? stack.filter(isPoint).slice(-20) : [],
    panel: text(r.panel)?.startsWith('year-') ? undefined : text(r.panel), word: text(r.word), weak: r.weak === true,
    ...drawer(key ? key + ':' + d?.[key] : undefined, d?.filter === 'weak'),
    sk, y: scroll(r.y ?? r.readingY), ly: scroll(r.ly ?? r.listY), wy, more: r.more === true,
    ...(sec === 'skills' && { sec }),
  }
}

export function cockpitSearch(raw: Record<string, unknown>): Search & { q?: number } {
  // 旧年卷面板的数字题号由路由器解析为 number，不能让它进入普通考点或练习的查询。
  const q = typeof raw.q === 'number' ? raw.q :
    typeof raw.q === 'string' && /^\d{1,3}$/.test(raw.q) ? Number(raw.q) : NaN
  return {
    ...(typeof raw.panel === 'string' && /^year-\d{4}$/.test(raw.panel) &&
      Number.isInteger(q) && q > 0 && q <= 999 && { q }),
    ...(typeof raw.panel === 'string' && { panel: text(raw.panel) }),
    ...((typeof raw.word === 'string' || typeof raw.word === 'number' || typeof raw.word === 'boolean') &&
      { word: String(raw.word).slice(0, 80) }),
    ...(raw.weak === true && { weak: true }),
    ...(typeof raw.point === 'string' && { point: raw.point }),
    ...(Array.isArray(raw.stack) && { stack: raw.stack.filter(id => typeof id === 'string').slice(-20) }),
    ...(raw.fromCockpit != null && { fromCockpit: readOrigin(raw.fromCockpit) }),
  }
}

export function pointRoute(search: Search, hash: string, subject: Subject, points: object) {
  const valid = (id?: string) => !!id && Object.hasOwn(points, id)
  const { fromCockpit, ...panel } = search
  const origin = fromCockpit?.s === subject && valid(fromCockpit.point ?? fromCockpit.tp) ? fromCockpit : undefined
  if (origin?.point) {
    const { point, stack, panel: group, word, weak } = origin
    Object.assign(panel, { point, stack, panel: group, word, weak })
  } else if (origin) {
    const home: Panel = {}
    return { panel: home, origin, invalid: false }
  }
  if (hash.startsWith('point=')) {
    const q = new URLSearchParams(hash)
    panel.point = q.get('point') ?? undefined
    panel.stack = q.get('stack')?.split('·').slice(-20)
    Object.assign(panel, drawer(q.get('drawer'), q.get('dfilter') === 'weak'))
  }
  const invalid = panel.point !== undefined && !valid(panel.point)
  if (invalid) delete panel.point
  if (panel.stack) panel.stack = panel.stack.filter(valid)
  return { panel, origin, invalid }
}
