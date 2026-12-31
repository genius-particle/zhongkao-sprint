import { subjectNames, type Subject } from './subject'
import { useRefresh } from './useRefresh'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import './knowledge.css'

export type Check = {
  topic: string
  name: string
  strength: 'hard' | 'soft'
  reason: string
  itemId?: string
  evidence: 'untested' | 'guided' | 'passed' | 'failed'
  result?: 'ok' | 'wrong'
}

type Drill = {
  id: string
  title: string
  label: string
  result?: 'wrong' | 'ok' | 'partial'
  helped: boolean
  parts?: { id: string, label: string, result?: 'wrong' | 'ok' }[]
}

type SkillProgress = { unanswered: number, wrong: number, partial: number, ok: number }

type SkillGroup = {
  name: string
  drills: Drill[]
  progress?: SkillProgress
  reinforce?: { id: string, title: string }
  shortfall?: boolean
}

type Paper = {
  status: 'pending' | 'missing' | 'matched'
  label: string
  papers?: { trace: string, at: string, result: 'ok' | 'wrong' | 'partial',
    resultText: string, given?: string, itemId?: string }[]
}

type Topic = {
  subject: Subject
  id: string
  name: string
  summary: string
  prerequisites: Check[]
  skills: SkillGroup[]
  paper: Paper
}

export type KnowledgeData = {
  lessons: Record<string, LessonProgress>
  topics: Topic[]
  recommendations: Record<string, Check>
}

type OpenProps = {
  busy: boolean
  onOpen: (itemId: string) => void
}

const evidenceText = {
  untested: '尚未检查',
  guided: '练习过，待独立检查',
  passed: '独立检查已通过',
  failed: '独立检查未通过',
}

const results = { ok: '答对', wrong: '答错', partial: '部分对' }

const progressSummary = ({ unanswered, wrong, partial, ok }: SkillProgress) => {
  const shown = ([
    ['未答', unanswered], ['答错', wrong], ['部分对', partial], ['答对', ok],
  ] as [string, number][]).filter(([, n]) => n > 0).map(([text, n]) => text + ' ' + n)
  return shown.length ? shown.join(' · ') : '暂无题目'
}

function PaperProof({ paper }: { paper: Paper }) {
  return <section className="knowledge-paper" aria-label="中考真题验证">
    <h2>中考真题验证</h2>
    {paper.status === 'matched' && paper.papers?.length
      ? paper.papers.map(entry => <div key={entry.trace}>
        <strong>{entry.trace}</strong>
        <p>{entry.at}（北京时间） · {entry.resultText}
          {entry.given && ` · 作答：${entry.given}`}</p>
        {entry.itemId && <small>题号 {entry.itemId}，可追溯</small>}
      </div>)
      : <p>{paper.label}</p>}
    {paper.status === 'matched' && <small>真题表现和专项练习分别记录。</small>}
  </section>
}

export function Prerequisite({ check, busy, onOpen }: OpenProps & { check: Check }) {
  const { itemId, result, evidence } = check
  return <aside className="knowledge-check" aria-label={check.name}>
    <div>
      <strong>{check.strength === 'hard' ? '必要先修' : '辅助先修'} · {check.name}</strong>
      <p>{check.reason}</p>
      <small>{evidenceText[evidence]}{result && ` · 最近${results[result]}`}</small>
    </div>
    {itemId && <button type="button" data-check={itemId} disabled={busy}
      onClick={() => onOpen(itemId)}>{result === 'ok' ? '回看短题' : result ? '订正短题' : '做先修短题'}</button>}
  </aside>
}

type Point = { id: string, name: string }
type LessonProgress = { step: number, completed: boolean, helped: boolean, updatedAt: string }
type Mastery = {
  independent: number
  attempts: number
  helped: number
  corrected: number
  level: 'new' | 'guided' | 'independent' | 'consolidated' | 'mastered'
  due: string | null
  dueItem: string | null
  status: string
  stage: 'next' | 'transfer' | null
}
type Detail = Point & {
  subject: Subject
  vol: string
  domain: string
  concept: string
  goal: string
  before: Point[]
  after: Point[]
  lesson?: { steps: string[], hint: string }
  progress?: LessonProgress
  masteries: Record<string, Mastery>
  related: { id: string, title: string, result?: 'ok' | 'wrong' }[]
  mistakes: { id: string, title: string, part?: string, label?: string, count: number, corrected: boolean, at: string,
    href?: string, year?: number, number?: number, subject?: string, kind?: 'paper' }[]
}

type KnowledgeProps = {
  busy: boolean
  data: KnowledgeData
  topic?: string
  skill?: string
  back?: string
  backLabel?: string
  previous?: string
  origin?: string
  onTopic: (topic: string, previous?: boolean) => void
  onOpen: (itemId: string, part?: string, skill?: string) => void
  onReturn: () => void
  load: (id: string) => Promise<Detail>
  onLesson: (input: { topic: string, kind: string, step: number }) => Promise<LessonProgress>
}

const levelText = {
  new: '尚未独立尝试', guided: '待独立通过', independent: '已独立通过',
  consolidated: '已通过巩固', mastered: '已跨日掌握',
}

function Progress({ state, drills, busy, onOpen }: OpenProps & { state: Mastery, drills: Drill[] }) {
  const stage = state.stage === 'next' ? '隔日巩固' : '延迟变式'
  const pending = drills.find(d => d.result === 'wrong') ?? drills.find(d => !d.result && !d.helped)
    ?? drills.find(d => !d.result)
  return <details className="knowledge-progress">
    <summary>{levelText[state.level]} · 独立通过 {state.independent} 次
      {state.stage && (state.status === 'missing' ? ' · 暂缺未见题' : ' · ' + state.due + ' ' + stage)}　查看任务</summary>
    <p>作答 {state.attempts} 次 · 求助 {state.helped} 次 · 订正 {state.corrected} 次</p>
    {state.dueItem ? <button type="button" disabled={busy} onClick={() => onOpen(state.dueItem!)}>开始{stage}</button>
      : state.status === 'scheduled' ? <p>到期后开放未见题，可先回顾下面的练习。</p>
      : state.status === 'missing' ? <p>还没有可用的{stage}题，普通练习不能替代复测。</p>
      : pending ? <button type="button" disabled={busy} onClick={() => onOpen(pending.id)}>
        {pending.result ? '订正' : '继续'} · {pending.title}</button> : <p>本组常规题已完成，可回看练习。</p>}
  </details>
}

function Lesson({ detail, onLesson, busy }: Pick<KnowledgeProps, 'onLesson' | 'busy'> & { detail: Detail }) {
  const [record, setRecord] = useState(detail.progress)
  const [visible, setVisible] = useState(false)
  const [hint, setHint] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const lesson = detail.lesson
  if (!lesson) return null
  const step = record?.step ?? 1
  const disabled = busy || saving
  async function save(kind: string, to = step) {
    setSaving(true)
    setError(false)
    try {
      setRecord(await onLesson({ topic: detail.id, kind, step: to }))
      setHint(kind === 'help')
      setVisible(kind !== 'complete')
    } catch {
      setError(true)
    } finally {
      setSaving(false)
    }
  }
  return <section className="knowledge-lesson" aria-label="分步讲解" id="lesson">
    <div>
      <strong>分步讲解 · {record?.completed ? '已看完' : record ? '已接触' : '未看'}</strong>
      {record?.helped && <small>已看提示</small>}
      <small>看课与自评均不计独立通过</small>
      {!visible && <button type="button" disabled={disabled} onClick={() => save('start', 1)}>
        {record ? '重新看讲解' : '开始讲解'}</button>}
      {!visible && record && !record.completed &&
        <button type="button" disabled={disabled} onClick={() => setVisible(true)}>继续第 {step} 步</button>}
      {visible && <button type="button" disabled={disabled} onClick={() => setVisible(false)}>收起讲解</button>}
    </div>
    {visible && <>
      <p aria-live="polite">{lesson.steps[step - 1]}</p>
      {hint && <p className="lesson-hint">提示 · {lesson.hint}</p>}
      <div>
        <button type="button" disabled={disabled || step === 1} onClick={() => save('step', step - 1)}>上一步</button>
        <span>第 {step} / {lesson.steps.length} 步</span>
        {step < lesson.steps.length
          ? <button type="button" disabled={disabled} onClick={() => save('step', step + 1)}>下一步</button>
          : <button type="button" disabled={disabled} onClick={() => save('complete')}>完成讲解</button>}
        <button type="button" disabled={disabled || hint} onClick={() => save('help')}>需要提示</button>
      </div>
    </>}
    {error && <p role="alert">未能保存看课进度，请重新尝试或刷新页面。</p>}
  </section>
}

export function Knowledge({ data, topic, skill, origin, busy, back, backLabel, previous,
  onTopic, onOpen, onReturn, load, onLesson }: KnowledgeProps) {
  const id = topic ?? data.topics[0]?.id
  const current = data.topics.find(entry => entry.id === id)
  const [detail, setDetail] = useState<Detail>()
  const [error, setError] = useState('')
  const [query, retry] = useRefresh(id)
  const read = useEffectEvent(load)
  const target = useRef<HTMLElement>(null)
  useEffect(() => {
    let active = true
    setError('')
    read(query.value).then(point => { if (active) setDetail(point) }).catch(cause => {
      if (active) setError(cause instanceof Response && cause.status === 404
        ? '未找到这个考点，请核对地址。' : '暂时读不到考点详情，请检查连接。')
    })
    return () => { active = false }
  }, [query])
  useEffect(() => {
    if (!detail) return
    const hash = window.location.hash
    if (hash === '#lesson' || hash === '#mistakes') document.getElementById(hash.slice(1))?.scrollIntoView()
    else if (skill || hash === '#practice') {
      const node = target.current ?? document.getElementById('practice')
      node?.focus({ preventScroll: true })
      node?.scrollIntoView({ block: 'center' })
    }
  }, [detail, skill])
  const point = detail ?? current
  const choose = <select aria-label="切换考点" disabled={busy} value={id}
    onChange={e => onTopic(e.target.value)}>
    {!current && <option value={id}>{detail?.name ?? '选择练习考点'}</option>}
    {(Object.keys(subjectNames) as Subject[]).map(subject =>
      <optgroup key={subject} label={subjectNames[subject]}>
        {data.topics.filter(t => t.subject === subject).map(entry =>
          <option key={entry.id} value={entry.id}>{entry.name}</option>)}
      </optgroup>)}
  </select>
  const recovery = error && <div role="alert" className="knowledge-actions">
    <p>{error}</p><button type="button" disabled={busy} onClick={retry}>重试</button>
    <a href={back ?? '/subjects'}>返回科目</a></div>
  if (!point) return recovery || <p role="status">正在读取考点…</p>
  const links = (title: string, list: Point[]) => <section>
    <h2>{title}</h2>
    <div className="knowledge-links">
      {list.map(link => <button type="button" key={link.id} disabled={busy} onClick={() => onTopic(link.id)}>{link.name} ›</button>)}
      {!list.length && <p>目录中没有列出{title}。</p>}
    </div>
  </section>
  const groups = current?.skills ?? []
  return <>
    {recovery}
    <div className="study-banner knowledge-banner">
      <div>
        {detail && <small>{subjectNames[detail.subject]} · {detail.vol} · {detail.domain}</small>}
        <h1>{point.name}</h1>
        <p>{detail?.concept ?? current?.summary}</p>
        {detail && <p className="knowledge-goal">目标 · {detail.goal}</p>}
      </div>
      <div className="knowledge-switch">
        {choose}
        <div className="knowledge-actions">
          {origin && <button type="button" className="study-start" disabled={busy} onClick={onReturn}>返回原题</button>}
          {previous && <button type="button" disabled={busy} onClick={() => onTopic(previous, true)}>返回上个考点</button>}
          {detail && <a href="#relations">先修与后续</a>}
          {!!detail?.mistakes.length && <a href="#mistakes">错题 {detail.mistakes.length}</a>}
          <a href={back ?? '/subject/' + point.subject}>{back ? backLabel ?? '返回目录' : '科目目录'}</a>
        </div>
      </div>
    </div>
    {detail?.lesson && <Lesson detail={detail} onLesson={onLesson} busy={busy}/>}
    <div className="knowledge-columns">
      <section>
        {!!current?.prerequisites.length && <>
          <h2>先修检查</h2>
          {current.prerequisites.map(check =>
            <Prerequisite key={check.topic} check={check} busy={busy} onOpen={onOpen} />)}
        </>}
        {detail && <section id="relations">
          {links('先修考点', detail.before)}
          {links('后续考点', detail.after)}
        </section>}
      </section>
      <section id="practice" tabIndex={-1}>
        <h2>专项练习</h2>
        {current && <PaperProof paper={current.paper} />}
        {skill && !groups.some(s => s.name === skill) && <p>这个考点没有指定的技能，可查看下方资源。</p>}
        {!groups.length && <p>此考点尚无专项练习，未评估独立掌握情况。</p>}
        {detail && !detail.lesson && <p>暂无分步讲解，可先对照概念和目标学习。</p>}
        {groups.map(group => {
          const selected = skill === group.name
          const state = detail?.masteries[group.name]
          const open = (id: string) => onOpen(id, undefined, group.name)
          return <section className="knowledge-skill" key={group.name} tabIndex={-1}
            aria-label={group.name} data-selected={selected} ref={selected ? target : undefined}>
            <h3>{group.name}{group.progress && <small>　{progressSummary(group.progress)}</small>}</h3>
            {state && <Progress state={state} drills={group.drills} busy={busy} onOpen={open}/>}
            {group.reinforce && <p className="knowledge-reinforce">
              同技能还有多道未订正错题，先补一道没做过的同组练习。
              <button type="button" disabled={busy} data-drill={group.reinforce.id}
                onClick={() => open(group.reinforce!.id)}>补强 · {group.reinforce.title.replace(/（原创）$/, '')}</button>
            </p>}
            {group.shortfall && <p className="knowledge-reinforce knowledge-shortfall">
              同组练习都看过了，请先订正下方标为“答错”的题目。
            </p>}
            <div className="knowledge-drills">
              {group.drills.map(drill => <button type="button" key={drill.id} disabled={busy} data-drill={drill.id}
                onClick={() => open(drill.id)}>
                <small data-result={drill.result}>
                  {drill.label} · {drill.result ? results[drill.result] : '未答'}{drill.helped && ' · 已求助'}
                </small>
                {drill.title.replace(/（原创）$/, '')}
                {drill.parts && <small className="knowledge-parts">
                  {drill.parts.map(part => part.label + '：' + (part.result ? results[part.result] : '未答')).join(' · ')}
                </small>}
              </button>)}
            </div>
          </section>
        })}
        {detail && <>
          <h2>关联题</h2>
          {detail.related.length ? <>
            <p>关联题不计专项独立通过。</p>
            <div className="knowledge-links">{detail.related.map(item =>
              <button type="button" key={item.id} disabled={busy} onClick={() => onOpen(item.id)}>
                {item.title} · {item.result ? results[item.result] : '未答'}</button>)}</div>
          </> : <p>暂时没有可用的关联题。</p>}
          <h2 id="mistakes">本考点错题</h2>
          <div className="knowledge-links">{detail.mistakes.map(item =>
            item.href
              ? <a key={item.id + (item.part ?? '')}
                  href={item.href + (item.href.includes('?') ? '&' : '?') + 'fromKnowledge=' + encodeURIComponent(detail.id)}>
                {item.corrected ? '已订正' : '待订正'} · {item.title}{item.label} · 错 {item.count} 次</a>
              : <button type="button" key={item.id + (item.part ?? '')} disabled={busy} onClick={() => onOpen(item.id, item.part)}>
                {item.corrected ? '已订正' : '待订正'} · {item.title}{item.label} · 错 {item.count} 次</button>)}
            {!detail.mistakes.length && <p>本学档暂无该考点的错题。</p>}
          </div>
        </>}
      </section>
    </div>
  </>
}

export function LineGraph() {
  const xs = [-2, -1, 1, 2, 3, 4, 5, 6]
  const ys = [-3, -2, -1, 1, 2]
  return <svg className="knowledge-graph" viewBox="-86 -84 304 198" role="img"
    aria-label="直角坐标系，每格表示一个单位，横轴向右、纵轴向上为正方向。直线经过 (0, −2) 和 (4, 0)。">
    <g stroke="#dbe5df">
      {xs.map(x =>
        <path key={x} d={`M${x * 30} -60v150`} />)}
      {ys.map(y =>
        <path key={y} d={`M-60 ${-y * 30}h240`} />)}
    </g>
    <path d="M-72 0H202m-7 -4 7 4 -7 4M0 100V-74m-4 7 4 -7 4 7"
      stroke="currentColor" strokeWidth="1.6" fill="none" />
    <g fill="currentColor" textAnchor="middle">
      <text x="210" y="-6">x</text>
      <text x="13" y="-68">y</text>
      <text x="-11" y="18">0</text>
      {xs.map(x => <g key={x} transform={`translate(${x * 30} 0)`}>
        <path d="M0 -3v6" stroke="currentColor" />
        <text y={x < 4 ? -7 : 19}>{x}</text>
      </g>)}
      {ys.map(y => <g key={y} transform={`translate(0 ${-y * 30})`}>
        <path d="M-3 0h6" stroke="currentColor" />
        <text x="-10" y={y === -2 ? 0 : 5} textAnchor="end">{y}</text>
      </g>)}
    </g>
    <path d="M-60 90L180 -30" stroke="#176052" strokeWidth="3" />
  </svg>
}
