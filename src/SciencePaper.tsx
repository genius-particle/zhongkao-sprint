import { questionLink, yearLink } from './routeSearch'
import { subjectNames, type Subject } from './subject'
import { useRefresh } from './useRefresh'
import { Link, useLocation } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Origin } from './cockpitOrigin'
import { Diagram, examProgressText, type LegacyBadge, useSampleView } from './PaperPractice'
import { PlayerStage } from './player/PlayerStage'
import { lazyView } from './lazyView'
import './science-paper.css'

const LegacyLessonView = lazyView(() => import('./LegacyLessonView').then(m => m.default))

type ScienceSubject = Exclude<Subject, 'math'>
type Status = 'none' | 'partial' | 'fix' | 'done'
type Figure = { path: string, labels: { x: number, y: number, text: string }[] }
type Part = { given: string | null, id: string, prompt: string, state: 'none' | 'right' | 'wrong', refAnswer: string | null }

type SlotSummary = {
  number: number, title: string, sample: boolean, score: string | null,
  mode: 'explain' | 'paper', done: number, required: number, status: Status, legacyLesson?: LegacyBadge,
}
type PaperView = { year: number, status: Status, slots: SlotSummary[] }
type YearsView = { subject: ScienceSubject, latest: number, years: PaperView[] }
type SlotDetail = {
  subject: ScienceSubject, year: number, number: number, title: string, stem: string, intro: string | null,
  options: string[] | null, multiple: boolean, figure: Figure | null, score: string | null,
  explain: string | null, explainLocked: boolean, sample: boolean,
  mode: 'explain' | 'paper', parts: Part[], done: number, required: number, status: Status, legacyLesson?: LegacyBadge,
}

export type ScienceRequest = <T>(path: string, input?: object) => Promise<T>

const STATUS_TEXT: Record<Status, string> =
  { none: '未做', partial: '做了一部分', fix: '待订正', done: '已完成' }

const apiKey = (subject: ScienceSubject) => subject === 'physics' ? 'physics' : 'chem'
// 浏览器后退/前进恢复页面（pageshow）时重新拉取；手动重试和普通刷新共用同一个计数。
function useReload(value: string) {
  const [query, bump] = useRefresh(value)
  useEffect(() => {
    window.addEventListener('pageshow', bump)
    return () => window.removeEventListener('pageshow', bump)
  }, [bump])
  return [query, bump] as const
}

function OriginBack({ from }: { from?: Origin }) {
  return from && <Link className="back" to="/subject/$id" params={{ id: from.s }}
    search={{ fromCockpit: from }}>‹ 返回考点</Link>
}

function Failed({ onRetry }: { onRetry: () => void }) {
  return <p role="alert">卷面进度未能加载。<button type="button" onClick={onRetry}>重试</button></p>
}

function YearButtons({ subject, years, current, from }: {
  subject: ScienceSubject, years: PaperView[], current?: number, from?: Origin,
}) {
  return <fieldset className="science-years" aria-label="切换年份">
    {years.map(paper => <Link key={paper.year} className="ck-light" aria-pressed={paper.year === current}
      {...yearLink(subject, paper.year, from)}>
      {paper.year} 年 · {paper.slots.some(slot => slot.legacyLesson?.originalExam) ? '含真题' : (paper.slots.some(slot => slot.legacyLesson) ? '样例 · ' : '') + STATUS_TEXT[paper.status]} ›
    </Link>)}
  </fieldset>
}

function ScienceQuestion({ subject, year, number, request, from, focusPart: requested, initialSample = false }: {
  initialSample?: boolean
  subject: ScienceSubject, year: number, number: number, request: ScienceRequest, from?: Origin, focusPart?: string,
}) {
  const path = `me/solve/${apiKey(subject)}/${year}/${number}`
  const [detail, setDetail] = useState<SlotDetail>()
  const focusPart = detail?.legacyLesson && !initialSample ? undefined : requested
  const focusRef = useRef<HTMLLIElement>(null)
  const { showSample, returnToLesson, lessonProps } = useSampleView(initialSample, request)
  useLayoutEffect(() => {
    if (detail && (!detail.legacyLesson || showSample) && focusPart && detail.parts.some(part => part.id === focusPart)) {
      focusRef.current?.scrollIntoView({ block: 'center' })
    }
  }, [detail, focusPart, showSample])
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [sendError, setSendError] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  // 自评型必须先展开该问参考答案，才允许标记。
  const [revealed, setRevealed] = useState<Record<string, boolean>>({})
  const [query, reload] = useReload(path)

  useEffect(() => {
    let active = true
    setFailed(false)
    setDetail(undefined)
    request<SlotDetail>(query.value).then(d => { if (active) setDetail(d) })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [request, query])

  async function send(partId: string, input: object) {
    setBusy(true)
    setSendError(false)
    try { setDetail(await request<SlotDetail>(path, { partId, ...input })) } catch { setSendError(true) } finally { setBusy(false) }
  }

  if (failed) return <div className="science-paper"><Failed onRetry={reload}/>
    <OriginBack from={from}/>
    <Link className="back" {...yearLink(subject, year, from, number)}>‹ 返回{year} 年卷面</Link></div>
  if (!detail) return <p role="status">正在读取题目…</p>

  if (detail.legacyLesson && !showSample) {
    return <div className="science-paper science-question">
      <OriginBack from={from}/>
      <Link className="back" {...yearLink(subject, year, from, number)}>‹ 返回{year} 年卷面</Link>
      <LegacyLessonView key={detail.legacyLesson.id} lessonId={detail.legacyLesson.id} request={request}
        score={detail.score} paperMode={initialSample ? undefined : 'science'} focusPart={initialSample ? undefined : requested} {...lessonProps}/>
    </div>
  }

  const paperMode = detail.mode === 'paper'
  const picture = detail.figure && <Diagram label={detail.title} figure={detail.figure}/>
  return <div className="science-paper science-question">
    {detail.legacyLesson && showSample && <p className="science-meta" role="status">
      <b>自编练习样例（单独入口，非原题旧解析）</b>　<button type="button" className="ck-light" onClick={returnToLesson}>返回原解析</button>
    </p>}
    <OriginBack from={from}/>
    <Link className="back" {...yearLink(subject, year, from, number)}>‹ 返回{year} 年卷面</Link>
    <PlayerStage of={{ source: 'sample', subject, year, number, entry: 'solve' }} mode="answer"
      submit={paperMode ? 'self' : 'grade'}>
    <h1>{year} 年{subjectNames[subject]} · 第 {number} 题</h1>
    <p className="science-meta">
      <b>{paperMode ? '做卷 · 自评' : '讲解 · 提交判分'}</b>
       · 自编题
      {!detail.legacyLesson?.originalExam && ' · 原卷题面未收录'}
      {detail.score ? ' · ' + detail.score + ' 分' : ' · 分值未单列'}
      <span>已答 {detail.done} / {detail.required} 问
        {detail.status !== 'none' && ' · ' + STATUS_TEXT[detail.status]}</span>
    </p>
    <p className="science-stem">{detail.intro || detail.stem}</p>
    {picture}
    <ol className="science-parts">
      {detail.parts.map((part, i) => <li key={part.id} ref={part.id === focusPart ? focusRef : undefined}
        className="science-part" data-state={part.state} data-part={part.id}
        data-archive-focus={part.id === focusPart ? 'true' : undefined}>
        <b>第 {i + 1} 问</b>
        {part.state === 'right' && <span className="science-verdict ok">答对了</span>}
        {part.state === 'wrong' && <span className="science-verdict">还没答对，可再试</span>}
        {part.prompt !== (detail.intro || detail.stem) && <p className="science-part-ask">{part.prompt}</p>}
        {part.refAnswer !== null && !paperMode &&
          <p className="science-ref"><b>参考答案</b>　{part.refAnswer}</p>}
        {paperMode ? <>
          <details className="science-ref" open={!!revealed[part.id]}
            onToggle={event => {
              // currentTarget 在事件派发结束后被 React 置空，先取值再进 setState。
              const open = event.currentTarget.open
              setRevealed(r => ({ ...r, [part.id]: open }))
            }}>
            <summary>看参考答案</summary><p>{part.refAnswer}</p>
          </details>
          <small>对照参考答案后自评本题是否做对。仅自评，不计分值。</small>
          <div className="science-self">
            <button type="button" disabled={busy || !revealed[part.id]} onClick={() => send(part.id, { mark: 'right' })}>做对了</button>
            <button type="button" disabled={busy || !revealed[part.id]} onClick={() => send(part.id, { mark: 'wrong' })}>做错了</button>
          </div>
        </> : <form onSubmit={event => {
          event.preventDefault()
          const given = String(new FormData(event.currentTarget).get('given') ?? '').trim()
          if (given) void send(part.id, { given })
        }}>
          <fieldset className="science-options" aria-label={detail.multiple ? '多选题' : '单选题'}>
            {detail.options?.map((option, i) => {
              const key = String.fromCharCode(65 + i)
              const chosen = drafts[part.id] ?? part.given ?? ''
              const pressed = chosen.includes(key)
              return <button key={key} type="button" aria-pressed={pressed}
                disabled={busy || part.state === 'right'} onClick={() => {
                  const next = !detail.multiple ? key : pressed ? chosen.replace(key, '') : chosen + key
                  setDrafts(d => ({ ...d, [part.id]: next }))
                }}>{key}　{option}</button>
            })}
          </fieldset>
          <input type="hidden" name="given" value={drafts[part.id] ?? part.given ?? ''}/>
          <small>{detail.multiple ? '多选题，选出所有正确选项' : '单选题，选择一项'}</small>
          <button type="submit" disabled={busy || part.state === 'right' || !(drafts[part.id] ?? part.given)}>
            {part.state === 'right' ? '已答对' : part.state === 'wrong' ? '提交订正' : '提交答案'}
          </button>
          <small>提交后判分，答错的题会标记为待订正。</small>
        </form>}
      </li>)}
    </ol>
    {sendError && <p role="alert">提交未成功，请检查本地服务后重试。<button type="button" onClick={reload}>重新读取</button></p>}
    {focusPart && !detail.parts.some(part => part.id === focusPart) &&
      <p role="status">指定分问已不在本题当前版本中，未跳转到其他分问或题目。</p>}
    {detail.explain !== null
      ? <details className="science-explain"><summary>查看讲解</summary><p>{detail.explain}</p></details>
      : <p role="status" className="science-explain-locked">完成全部必答问后可查看讲解。</p>}
    {detail.status === 'done' && <p role="status" className="science-done">整题已完成，可返回卷面继续其他题目。</p>}
    </PlayerStage>
  </div>
}

function SciencePaperView({ subject, year, request, from }: {
  subject: ScienceSubject, year?: number, request: ScienceRequest, from?: Origin,
}) {
  const key = apiKey(subject)
  const [years, setYears] = useState<YearsView>()
  const [paper, setPaper] = useState<PaperView>()
  const [failed, setFailed] = useState(false)
  const [query, reload] = useReload(key)

  useEffect(() => {
    let active = true
    setFailed(false)
    setYears(undefined)
    setPaper(undefined)
    Promise.all([
      request<YearsView>(`me/solve/${query.value}`),
      year ? request<PaperView>(`me/solve/${key}/${year}`) : Promise.resolve<PaperView | undefined>(undefined),
    ]).then(([list, view]) => {
      if (!active) return
      setYears(list)
      setPaper(view ?? list.years.find(p => p.year === list.latest))
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [request, key, year, query])

  const hash = useLocation({ select: l => l.hash })
  useEffect(() => {
    if (paper && /^q=\d+$/.test(hash)) {
      document.getElementById(hash)?.scrollIntoView({ block: 'center' })
    }
  }, [paper, hash])
  if (failed) return <div className="science-paper"><Failed onRetry={reload}/></div>
  if (!years || !paper) return <p role="status">正在读取卷面…</p>
  const originals = paper.slots.filter(s => s.legacyLesson?.originalExam).length
  const hasLegacy = paper.slots.some(s => s.legacyLesson)

  return <div className="science-paper science-list">
    {!from && <Link className="back" to="/solve">‹ 返回做题</Link>}
    <OriginBack from={from}/>
    <YearButtons subject={subject} years={years.years} current={paper.year} from={from}/>
    <h1>{paper.year} 年{subjectNames[subject]}卷</h1>
    <p className="science-meta">{paper.slots.length} 题 · {originals ? '真题 ' + originals + ' 道' : (hasLegacy ? '仅样例进度 · ' : '整卷') + STATUS_TEXT[paper.status]}
      <small>{hasLegacy
        ? '标有真题的题位先看原卷，其余题位仅有配套解析或自编题。样例进度单独记录。'
        : '本卷使用原创练习。自评题对照答案再标记，判分题提交后计入进度。'}</small></p>
    <ol className="science-slots">
      {paper.slots.map(slot => <li key={slot.number} className="science-slot" id={'q=' + slot.number} data-status={slot.legacyLesson?.originalExam ? undefined : slot.status} data-has-legacy={slot.legacyLesson ? '1' : undefined}>
        <Link {...questionLink(subject, paper.year, slot.number, from)}>
          <b>第 {slot.number} 题</b>
          <span>{slot.legacyLesson?.originalExam ? '真题 · 配套解析' : slot.legacyLesson ? '仅配套解析 · 旧版题面与解析' : (slot.mode === 'paper' ? '做卷 · 自评' : '讲解 · 判分') + (slot.sample ? ' · 自编题' : '')}</span>
          {slot.legacyLesson?.progress && <small>真题 · {examProgressText(slot.legacyLesson.progress)}</small>}
          <small>{(!slot.legacyLesson?.originalExam || slot.status !== 'none') && <>{slot.legacyLesson && '样例 · '}{STATUS_TEXT[slot.status]} · 已答 {slot.done} / {slot.required} 问 · </>}
            {slot.score ? slot.score + ' 分' : '分值未单列'}{!slot.legacyLesson?.originalExam && ' · 缺原题'}</small>
          <em>{slot.legacyLesson?.progress ? '继续真题' : '进入本题'} ›</em>
        </Link>
      </li>)}
    </ol>
  </div>
}

export function SciencePaper({ subject, year, number, request, from, focusPart, initialSample }: {
  initialSample?: boolean
  subject: ScienceSubject, year?: number, number?: number, request: ScienceRequest, from?: Origin, focusPart?: string,
}) {
  return number !== undefined && Number.isInteger(number)
    ? <ScienceQuestion key={subject + year + '-' + number} subject={subject} year={year as number}
      number={number} request={request} from={from} focusPart={focusPart} initialSample={initialSample}/>
    : <SciencePaperView key={subject + '-' + (year ?? 'latest')} subject={subject} year={year} request={request}
      from={from}/>
}
