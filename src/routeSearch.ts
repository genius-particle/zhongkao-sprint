import { readOrigin, type Origin, type ReturnOrigin } from './cockpitOrigin'

export type Search = {
  lab?: string
  q?: string
  part?: string
  focus?: string
  msub?: string
  mtopic?: string
  view?: 'archive' | 'knowledge' | 'bank'
  topic?: string
  skill?: string
  archiveFrom?: string
  fromKnowledge?: string
  back?: string
  fromCockpit?: ReturnOrigin
  via?: string[]
  detail?: boolean
  origin?: string[]
  from?: 'archive' | 'knowledge' | 'bank' | 'today'
}

export const studySearch = (search: Record<string, unknown>): Search => ({
  ...(typeof search.lab === 'string' && /^lab-[a-z0-9_-]+$/.test(search.lab) ? { lab: search.lab } : {}),
  fromCockpit: readOrigin(search.fromCockpit),
  ...(typeof search.part === 'string' ? { part: search.part } : {}),
  ...(typeof search.focus === 'string' ? { focus: search.focus } : {}),
  ...(typeof search.msub === 'string' && search.msub.length <= 40 ? { msub: search.msub } : {}),
  ...(typeof search.mtopic === 'string' && search.mtopic.length <= 120 ? { mtopic: search.mtopic } : {}),
  ...(search.q !== undefined ? { q: typeof search.q === 'string' ? search.q : '' } : {}),
  ...(search.view === 'bank' || search.view === 'archive' || search.view === 'knowledge' ? { view: search.view } : {}),
  ...(typeof search.topic === 'string' ? { topic: search.topic } : {}),
  ...(typeof search.skill === 'string' ? { skill: search.skill } : {}),
  ...(typeof search.archiveFrom === 'string' && search.archiveFrom.length <= 200 ? { archiveFrom: search.archiveFrom } : {}),
  ...(typeof search.fromKnowledge === 'string' && search.fromKnowledge.length <= 120 ? { fromKnowledge: search.fromKnowledge } : {}),
  ...(typeof search.back === 'string' && /^\/(?:subjects|map|subject\/(?:math|physics|chemistry|chem))(?:[?#]|$)/.test(search.back)
    ? { back: search.back } : {}),
  ...(Array.isArray(search.via) ? { via: search.via.filter(t => typeof t === 'string' && /^[a-z0-9_]+$/.test(t)).slice(-32) } : {}),
  ...(search.detail === true ? { detail: true } : {}),
  ...(Array.isArray(search.origin) ? { origin: search.origin.filter(id => typeof id === 'string') }
    : typeof search.origin === 'string' ? { origin: [search.origin] } : {}),
  ...(search.from === 'bank' || search.from === 'today' || search.from === 'archive' || search.from === 'knowledge' ? { from: search.from } : {}),
})

export type PaperTarget = { year: string, q?: string, fromCockpit?: Origin, part?: string | number,
  archiveFrom?: string, msub?: string, mtopic?: string, fromKnowledge?: string }

export function paperSearch(search: Record<string, unknown>): Omit<PaperTarget, 'year' | 'q'> {
  const origin = readOrigin(search.fromCockpit)
  // 数学分问只收正整数并统一存为 number，避免 TanStack 把数字字符串编码成带引号的 ?part=%221%22。
  const raw = search.part
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN
  return {
    ...(origin?.point ? { fromCockpit: origin } : {}),
    ...(Number.isSafeInteger(n) && n >= 1 ? { part: n } : {}),
    ...(typeof search.archiveFrom === 'string' && search.archiveFrom.length <= 200 ? { archiveFrom: search.archiveFrom } : {}),
    ...(typeof search.fromKnowledge === 'string' && search.fromKnowledge.length <= 120 ? { fromKnowledge: search.fromKnowledge } : {}),
    ...(typeof search.msub === 'string' && search.msub.length <= 40 ? { msub: search.msub } : {}),
    ...(typeof search.mtopic === 'string' && search.mtopic.length <= 120 ? { mtopic: search.mtopic } : {}),
  }
}
