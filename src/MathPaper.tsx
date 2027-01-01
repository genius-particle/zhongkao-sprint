import { questionLink, yearLink } from './routeSearch'
import type { Origin } from './cockpitOrigin'
import { useRefresh } from './useRefresh'
import { keyed } from './keyed'
// 数学三年真题逐题作答：年卷（H33）与逐题（H34–H37）界面。
// 数据走 request('me/solve/...')，判分在服务端；missing 漏选不透露漏项、可补选；
// 解答题先按问 GET .../solution/:n 看参考答案，再 POST .../self 自评后解锁该问讲解。
import { Link, useLocation } from '@tanstack/react-router'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Diagram, examProgressText, type LegacyBadge, useSampleView } from './PaperPractice'
import { Zoom } from './QuestionMedia'
import { PlayerStage } from './player/PlayerStage'
import { lazyView } from './lazyView'
import { createAnswerSubmission } from './answerSubmission'
import { scoreSummary } from '../catalog/exams.mjs'
import './paper-shell.css'
import './math-paper.css'

const LegacyLessonView = lazyView(() => import('./LegacyLessonView').then(m => m.default))

type Request = <T>(path: string, input?: object) => Promise<T>
type Figure = { path: string, labels: { x: number, y: number, text: string }[] }
type SlotRow = { number: number, score: string | null, hasFig: boolean, title: string | null, last: string | null, legacyLesson?: LegacyBadge }
type PaperView = { year: number, count: number, slots: SlotRow[] }
type Part = { n: number, ask: string, self: boolean | null, answer?: string, explain?: string }
type Question = {
  year: number, number: number, score: string | null, title: string, text: string,
  figure?: Figure, options?: string[], optionFigs?: Figure[],
  input: 'choice' | 'fill' | 'solve' | 'display', multi?: boolean,
  prev: number | null, next: number | null,
  history: { at: string, given: string, result: string }[],
  parts?: Part[], legacyLesson?: LegacyBadge,
}
type Solution = { answer: string, explain: string }

const resultText: Record<string, string> = { ok: '答对', wrong: '答错', missing: '漏选',
  'self-right': '自评答对', 'self-wrong': '自评待订正' }

function scoreText(score: string | null) {
  return score ? score + ' 分' : '未单列分值'
}

function scoreNote(slots: SlotRow[]) {
  const { score: total, unknown } = scoreSummary(slots)
  return { text: (total ? '已知合计 ' + total + ' 分' : '') + (unknown ? (total ? ' · ' : '') + unknown + ' 题未单列分值' : ''),
    note: unknown > 0 ? '合计只累加已单列分值的题，为近似值。' : '' }
}

function ResultBadge({ result, sample }: { result: string | null, sample: boolean }) {
  return <small className={result ? 'mp-last mp-' + result : 'mp-last'}>
    {sample && '样例 · '}{result ? resultText[result] ?? result : '未作答'}
  </small>
}

function History({ rows }: { rows: Question['history'] }) {
  if (!rows.length) return <p className="mp-history"><small>本题还没有作答记录。</small></p>
  return <div className="mp-history">
    <h4>作答历史（最近在前）</h4>
    <ul>{keyed(rows).reverse().map(({ item: row, key }) => <li key={key}>
      <b className={'mp-' + row.result}>{resultText[row.result] ?? row.result}</b>
      <span>　作答 {row.given}</span>
      <small>　{new Date(row.at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</small>
    </li>)}</ul>
  </div>
}

function Draft({ kind }: { kind: string }) {
  return <label className="mp-draft">我的草稿
    <textarea rows={2} maxLength={1000}
      placeholder={kind === 'choice' ? '可先记下你倾向的选项' : '写下你的思路或答案'} />
    <small>草稿不保留，离开本题即清空。</small>
  </label>
}

function SolutionReveal({ path, request }: { path: string, request: Request }) {
  const [solution, setSolution] = useState<Solution>()
  const [status, setStatus] = useState<'initial' | 'loading' | 'error'>('initial')
  async function open() {
    setStatus('loading')
    try { setSolution(await request<Solution>(path)) } catch { setStatus('error') }
  }
  if (!solution) return <button type="button" className="mp-reveal" disabled={status === 'loading'} onClick={open}>
    {status === 'error' ? '未能读取答案，重新加载' : status === 'loading' ? '读取中…' : '查看示范答案'}
  </button>
  return <div className="mp-solution paper-solution">
    <p><b>参考答案</b>　{solution.answer}</p>
    <details><summary>查看讲解</summary><p>{solution.explain}</p></details>
  </div>
}

/** 选项图：与题图同构的原创简笔 SVG，缩略在选项下方，可放大查看。 */
function OptionFig({ figure }: { figure: Figure }) {
  return <svg viewBox="0 0 132 92" role="img" aria-label="选项图形示意图">
    <path d={figure.path} stroke="#16584d" strokeWidth="1.8" strokeLinejoin="round" fill="none"/>
    {figure.labels.map(({ x, y, text }) =>
      <text key={[x, y, text].join(':')} x={x} y={y} fontSize="13" textAnchor="middle" fill="#132b2a">{text}</text>)}
  </svg>
}

function usePaperAnswer(q: Question, request: Request, given: string) {
  const [submission] = useState(createAnswerSubmission)
  const [result, setResult] = useState<string | null>(q.history.at(-1)?.result ?? null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function submit() {
    if (busy) return
    setBusy(true); setFailed(false)
    try {
      const path = 'me/solve/' + q.year + '/' + q.number + (q.input === 'choice' ? '/answer' : '/fill')
      setResult(await submission.submit(given, requestId => request(path, { given, requestId })))
    } catch { setFailed(true) } finally { setBusy(false) }
  }
  return { result, busy, failed, submit }
}

function ChoiceForm({ q, request }: { q: Question, request: Request }) {
  const name = useId()
  const [picked, setPicked] = useState(() => [...(q.history.at(-1)?.given ?? '')])
  const { result, busy, failed, submit } = usePaperAnswer(q, request, picked.join(''))
  const letters = (q.options ?? []).map((_, i) => 'ABCD'[i])
  const locked = result === 'ok'
  const message = locked ? '回答正确，已记入学档。'
    : result === 'missing' ? '不完全对。漏选记为错误、不计半分，可调整后再次提交。'
    : result === 'wrong' ? '不对，已记入学档，可再试一次。' : ''
  return <div className="mp-form">
    <fieldset className={'mp-options' + (q.multi ? ' mp-multi' : '')}
      aria-label={q.multi ? '多选题选项（可选多项）' : '单选题选项'}>
      {letters.map((letter, i) => {
        const fig = q.optionFigs?.[i]
        const content = <><b>{letter}</b>　{q.options![i]}</>
        const pick = q.multi ? <button key={letter} type="button" aria-pressed={picked.includes(letter)}
          disabled={locked || busy}
          onClick={() => setPicked(old => old.includes(letter) ? old.filter(x => x !== letter) : [...old, letter])}>
          {content}
        </button> : <label key={letter} className="choice-radio">
          <input type="radio" name={name} value={letter} checked={picked.includes(letter)}
            disabled={locked || busy} onChange={() => setPicked([letter])}/>
          {content}
        </label>
        return fig ? <div key={letter} className="mp-option">
          {pick}
          <Zoom label={'选项' + letter + '图'}><OptionFig figure={fig}/></Zoom>
        </div> : pick
      })}
    </fieldset>
    {q.multi && <small>多选题：选出所有正确选项。</small>}
    {message && <p className={'mp-message mp-' + (locked ? 'ok' : result)} role="status">{message}</p>}
    {failed && <p className="mp-message mp-wrong" role="alert">提交失败，请重试。</p>}
    {!locked && <button type="button" className="mp-submit" disabled={!picked.length || busy} onClick={submit}>
      {busy ? '判分中…' : result ? '再次提交' : '提交答案'}
    </button>}
    {result && result !== 'missing' && <SolutionReveal request={request}
      path={'me/solve/' + q.year + '/' + q.number + '/solution'}/>}
    {result === 'missing' && <small>补选提交全对后，可在这里查看示范答案。</small>}
  </div>
}

function FillForm({ q, request }: { q: Question, request: Request }) {
  const [text, setText] = useState(q.history.at(-1)?.given ?? '')
  const { result, busy, failed, submit } = usePaperAnswer(q, request, text.trim())
  const locked = result === 'ok'
  return <div className="mp-form">
    <label className="mp-fill">我的答案
      <input value={text} maxLength={32} disabled={locked || busy}
        onChange={e => setText(e.target.value)}
        placeholder={locked ? text : '填入最终答案'}
        onKeyDown={e => { if (e.key === 'Enter' && text.trim() && !locked && !busy) submit() }}/>
    </label>
    {result === 'ok' && <p className="mp-message mp-ok" role="status">回答正确，已记入学档。</p>}
    {result === 'wrong' && <p className="mp-message mp-wrong" role="status">不对，已记入学档，可修改后再试。</p>}
    {failed && <p className="mp-message mp-wrong" role="alert">提交失败，请重试。</p>}
    {!locked && <button type="button" className="mp-submit" disabled={!text.trim() || busy} onClick={submit}>
      {busy ? '判分中…' : result ? '再次提交' : '提交答案'}
    </button>}
    {result && <SolutionReveal request={request} path={'me/solve/' + q.year + '/' + q.number + '/solution'}/>}
  </div>
}

function SolveForm({ q, request, focusN }: { q: Question, request: Request, focusN?: number }) {
  const [parts, setParts] = useState<Part[]>(q.parts ?? [])
  const [shown, setShown] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)
  const focusRef = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (focusN === undefined) return
    focusRef.current?.scrollIntoView({ block: 'center' })
  }, [focusN])
  async function peek(part: Part) {
    setBusy(part.n); setFailed(false)
    try {
      const out = await request<{ answer: string }>('me/solve/' + q.year + '/' + q.number + '/solution/' + part.n)
      setShown(old => ({ ...old, [part.n]: out.answer }))
    } catch { setFailed(true) } finally { setBusy(null) }
  }
  async function grade(part: Part, ok: boolean) {
    setBusy(part.n); setFailed(false)
    try {
      const out = await request<{ part: number, self: boolean, answer: string, explain: string }>(
        'me/solve/' + q.year + '/' + q.number + '/self', { part: part.n, ok })
      setParts(old => old.map(p => p.n === out.part
        ? { ...p, self: out.self, answer: out.answer, explain: out.explain } : p))
    } catch { setFailed(true) } finally { setBusy(null) }
  }
  return <div className="mp-form mp-solve">
    {failed && <p className="mp-message mp-wrong" role="alert">提交失败，请重试。</p>}
    {parts.map(part => <section key={part.n} ref={part.n === focusN ? focusRef : undefined} className="mp-part"
      data-part={part.n} data-archive-focus={part.n === focusN ? 'true' : undefined}>
      <h4>第（{part.n}）问</h4>
      {part.ask && <p>{part.ask}</p>}
      {part.answer != null ? <div className="mp-solution">
        <p><b>参考答案</b>　{part.answer}</p>
        <p><b>我的自评</b>　{part.self ? '答对了' : '没答出来'}</p>
        <fieldset className="mp-self mp-reassess" aria-label={'第 ' + part.n + ' 问重新自评'}>
          <button type="button" disabled={busy === part.n} onClick={() => grade(part, true)}>
            订正后重新自评：我答对了
          </button>
          <button type="button" disabled={busy === part.n} onClick={() => grade(part, false)}>
            订正后重新自评：没答出来
          </button>
        </fieldset>
        {part.explain && <details open><summary>查看讲解</summary><p>{part.explain}</p></details>}
      </div> : shown[part.n] != null ? <>
        <p className="mp-message mp-ok"><b>参考答案</b>　{shown[part.n]}</p>
        <p>对照答案，这一问你自己做对了吗？自评后开放本题讲解。</p>
        <div className="mp-self">
          <button type="button" disabled={busy === part.n} onClick={() => grade(part, true)}>我答对了</button>
          <button type="button" disabled={busy === part.n} onClick={() => grade(part, false)}>没答出来</button>
        </div>
      </> : <button type="button" className="mp-reveal" disabled={busy === part.n} onClick={() => peek(part)}>
        {busy === part.n ? '读取中…' : '查看第（' + part.n + '）问参考答案'}
      </button>}
    </section>)}
  </div>
}

type PaperSource = { from?: Origin, fromQuestion?: number }
function QuestionView({ year, number, request, focusPart: requested, initialSample = false, from, fromQuestion }: PaperSource & {
  initialSample?: boolean
  year: number, number: number, request: Request, focusPart?: string | number
}) {
  const [q, setQ] = useState<Question>()
  const { showSample, returnToLesson, lessonProps } = useSampleView(initialSample, request)
  const [failed, setFailed] = useState(false)
  const [query, retry] = useRefresh(year)
  useEffect(() => {
    let active = true
    setFailed(false)
    request<Question>('me/solve/' + query.value + '/' + number)
      .then(v => { if (active) setQ(v) })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [request, query, number])
  if (failed) return <div className="mp-paper" role="alert">题面未能加载。
    <button type="button" onClick={retry}>重试</button>
    <Link {...yearLink('math', year, from, number)}>‹ 返回{year}年卷</Link>
  </div>
  if (!q) return <div className="mp-paper" role="status">正在读取题目…</div>
  const save: Request = async <T,>(path: string, input?: object) => {
    const response = await request<T>(path, input)
    if (input) retry()
    return response
  }
  const picture = q.figure && <div className="mp-figure"><Diagram label={q.title} figure={q.figure}/></div>
  // 只读题面（input='display'）：仅题干与图，不出作答、判分、自评、求助与历史。
  const kindText = q.input === 'choice' ? (q.multi ? '多选题' : '单选题')
    : q.input === 'fill' ? '填空题' : q.input === 'solve' ? '解答题' : null
  const focusPart = q.legacyLesson && !initialSample ? undefined : requested
  const focusN = q.input === 'solve' && focusPart !== undefined && focusPart !== ''
    ? Number(String(focusPart).replace(/^p/, '')) : NaN
  const adjacent = (target: number) => ({
    ...questionLink('math', year, target, fromQuestion ? from : undefined, fromQuestion),
    state: from && !fromQuestion ? { paperOrigin: { year, number: target, origin: from } } : {},
  })
  const meta = [scoreText(q.score), kindText].filter(Boolean).join(' · ')
  if (q.legacyLesson && !showSample) {
    return <div className="mp-paper">
      <p className={q.legacyLesson.originalExam ? 'paper-note mp-original-note' : 'paper-note'} data-lesson-source-note="legacy">{q.legacyLesson.originalExam
        ? '原卷题面 · 配套分问与解析来自原课件。'
        : '当前展示配套解析，题面可能经过改写，可切换自编样例。'}</p>
      <LegacyLessonView key={q.legacyLesson.id} lessonId={q.legacyLesson.id} request={request}
        score={q.score} paperMode={initialSample ? undefined : 'math'} focusPart={initialSample ? undefined : requested} {...lessonProps}/>
      <nav className="mp-nav" aria-label="题内导航">
        {q.prev != null
          ? <Link {...adjacent(q.prev)}>‹ 上一题 第 {q.prev} 题</Link>
          : <span className="mp-edge">已是第一题</span>}
        <Link {...yearLink('math', year, from, number)}>回{year}年卷</Link>
        {q.next != null
          ? <Link {...adjacent(q.next)}>下一题 第 {q.next} 题 ›</Link>
          : <span className="mp-edge">已是最后一题</span>}
      </nav>
    </div>
  }
  return <div className="mp-paper">
    <p className="paper-note" data-lesson-source-note={q.legacyLesson ? 'sample' : 'selfmade'}>
      {q.legacyLesson ? '当前为自编题（样例，非原题题面）。'
        : q.input === 'display' ? '该题位仅有题面展示，暂无作答与解析。'
        : '原卷题面未收录，练习与讲解均为自编。'}
    </p>
    {q.legacyLesson && showSample && <p className="mp-meta" role="status">
      <b>自编练习样例（单独入口，非原题旧解析）</b>　<button type="button" className="mp-reveal" onClick={returnToLesson}>返回原解析</button>
    </p>}
    {focusPart !== undefined && (!Number.isInteger(focusN) || focusN < 1 || !q.parts?.some(part => part.n === focusN)) &&
      <p className="mp-meta" role="status">指定分问已不在本题当前版本中，保留整题作答页，未跳转到其他题。</p>}
    <PlayerStage of={{ source: 'sample', subject: 'math', year, number, entry: 'solve' }}
      mode={q.input === 'display' ? 'preview' : 'answer'}
      submit={q.input === 'display' ? undefined : q.input === 'solve' ? 'self' : 'grade'}>
      {meta && <p className="mp-meta">{meta}</p>}
      <div className="mp-stem">
        <h2 className="mp-title">{q.title}</h2>
        <p>{q.text}</p>
        {picture}
      </div>
      {q.input === 'choice' ? <ChoiceForm q={q} request={save}/> :
        q.input === 'fill' ? <FillForm q={q} request={save}/> :
        q.input === 'solve' ? <SolveForm q={q} request={save} focusN={Number.isInteger(focusN) && focusN >= 1 ? focusN : undefined}/> : null}
      {q.input !== 'display' && <Draft kind={q.input}/>}
      {q.input !== 'display' && <History rows={q.history}/>}
      <nav className="mp-nav" aria-label="题内导航">
        {q.prev != null
          ? <Link {...adjacent(q.prev)}>‹ 上一题 第 {q.prev} 题</Link>
          : <span className="mp-edge">已是第一题</span>}
        <Link {...yearLink('math', year, from, number)}>回{year}年卷</Link>
        {q.next != null
          ? <Link {...adjacent(q.next)}>下一题 第 {q.next} 题 ›</Link>
          : <span className="mp-edge">已是最后一题</span>}
      </nav>
    </PlayerStage>
  </div>
}

function YearView({ year, request, from }: PaperSource & { year: number, request: Request }) {
  const [paper, setPaper] = useState<PaperView>()
  const [failed, setFailed] = useState(false)
  const [query, retry] = useRefresh(year)
  useEffect(() => {
    let active = true
    setFailed(false)
    request<PaperView>('me/solve/' + query.value)
      .then(v => { if (active) setPaper(v) })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [request, query])
  const hash = useLocation({ select: l => l.hash })
  const focus = /^q=(\d+)$/.exec(hash || '')?.[1]
  const ref = useRef<HTMLLIElement>(null)
  useLayoutEffect(() => {
    if (!focus || !paper) return
    const frame = requestAnimationFrame(() => ref.current?.scrollIntoView({ block: 'center' }))
    return () => cancelAnimationFrame(frame)
  }, [focus, paper])
  if (failed) return <div className="mp-paper" role="alert">这份年卷未能加载。
    <Link to="/solve">返回做题</Link>
    <button type="button" onClick={retry}>重试</button></div>
  if (!paper) return <div className="mp-paper" role="status">正在读取年卷…</div>
  const score = scoreNote(paper.slots)
  return <div className="mp-paper mp-year">
    <Link to="/solve">‹ 返回做题</Link>
    <h1>{year} 年数学卷</h1>
    <p>{paper.count} 题{score.text && ' · ' + score.text}</p>
    {score.note && <small>{score.note}</small>}
    <small>{paper.slots.some(s => s.legacyLesson)
      ? '标有真题的题位先看原卷，其余题位仅有配套解析或自编题。样例进度单独记录。'
      : '保留原卷题号和分值。原卷图文未收录，练习与讲解均为自编。'}</small>
    <ol className="mp-slots">
      {paper.slots.map(slot => <li key={slot.number} ref={String(slot.number) === focus ? ref : null}
        className={String(slot.number) === focus ? 'mp-focus' : ''} id={'q' + slot.number} data-has-legacy={slot.legacyLesson ? '1' : undefined}>
        <Link {...questionLink('math', year, slot.number)}
          state={from ? { paperOrigin: { year, number: slot.number, origin: from } } : {}}>
          <b>第 {slot.number} 题</b>
          <span>{slot.legacyLesson?.originalExam ? '真题 · 配套解析' : slot.legacyLesson ? '仅配套解析 · 旧版题面与解析' : (slot.title ?? '题面整理中') + (slot.hasFig ? ' · 原题有图' : '')}</span>
          <small>{scoreText(slot.score)}{!slot.legacyLesson?.originalExam && ' · 缺原题'}</small>
          {slot.legacyLesson?.originalExam && !slot.last ? <em>{slot.legacyLesson.progress ? '继续真题' : '进入本题'} ›</em> : <ResultBadge result={slot.last} sample={!!slot.legacyLesson}/>}
          {slot.legacyLesson?.progress && <small className="mp-progress">继续真题 · {examProgressText(slot.legacyLesson.progress)}</small>}
        </Link>
      </li>)}
    </ol>
  </div>
}

export function MathPaper({ year, number, request, focusPart, initialSample, from, fromQuestion }: PaperSource & {
  initialSample?: boolean
  year: number, number?: number, request: <T>(path: string, input?: object) => Promise<T>, focusPart?: string | number
}) {
  return number == null
    ? <YearView from={from} key={year} year={year} request={request}/>
    : <QuestionView from={from} fromQuestion={fromQuestion} key={year + '/' + number} year={year} number={number} request={request} focusPart={focusPart} initialSample={initialSample}/>
}
