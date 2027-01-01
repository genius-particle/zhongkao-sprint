import { subjectNames, type Subject } from './subject'
import { keyed } from './keyed'
import type { ReviewData } from './Review'
import type { ArchiveInfo } from './ArchiveView'
import { lazyView } from './lazyView'
import { FirstTransfer, TodayProgress, type DailyFeedback } from './TodayProgress'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import './study-home.css'
import type { KnowledgeData } from './Knowledge'

const ArchiveView = lazyView(() => import('./ArchiveView').then(m => m.ArchiveView))

type Stage = 'next' | 'transfer'
type Answer = {
  attemptId?: number
  reason?: string
  next?: string
  placeholder?: string
  textInput?: boolean
  options?: { key: string, text: string, figure?: string }[]
  stage?: Stage
  result?: 'ok' | 'wrong'
  given?: string
  corrected?: boolean
  help?: 'hint' | 'answer' | 'step'
  steps?: string[]
}
type Question = Answer & {
  retest?: boolean
  id: string
  title: string
  text: string
  provenance: string
  firstAttempt?: boolean
  materials?: import('./QuestionMedia').Material[]
  panels?: { id: string, ask: string, label: string, group?: string, required?: boolean }[]
  resume?: { partId?: string, step: number }
  diagram?: import('./BankGraph').Graph
  parts?: (Answer & { id: string, label: string, ask: string })[]
}
type Task = {
  topic: string
  subject: Subject
  name: string
  questions: Question[]
  remaining?: number
  nextDrill?: string
  recoveryId?: string | null
  dueItem: string | null
  level: string
  due?: string | null
  stage?: Stage | null
  status: string
}
type PlanItem = {
  subject: Subject
  id: string
  name: string
  kind: 'retest' | 'correction' | 'new' | 'practice' | 'review' | 'weekly'
  minutes: number
  done: boolean
  reason: string
}
type Counts = { attempts: number, independent: number, corrected: number, helped: number }
type Skill = Counts & {
  topic: string
  name: string
  level: string
  due: string | null
  status: string
  stage: string | null
}
type Row = {
  id: number
  itemId: string
  partId?: string
  label?: string
  name: string
  at: string
  kind: 'attempt' | 'hint' | 'answer' | 'step'
  result?: 'ok' | 'wrong'
  given?: string
  source: string
}
const subjects = [
  ['math', subjectNames.math, 120], ['physics', subjectNames.physics, 80], ['chemistry', subjectNames.chemistry, 50],
] as const
type Goals = Partial<Record<typeof subjects[number][0], { recent?: number, target?: number }>>
export type StudyData = {
  feedback: DailyFeedback
  activities: { id: string, title: string, subject: Subject }[]
  dday: { days: number, iso: string, estimate: boolean }
  subjects: { id: Subject, total: number, papers: { year: number, count: number }[] }[]
  revision: number
  resume: { id: string, partId?: string, label?: string, step: number, title: string, at: string } | null
  time: { todaySeconds: number, totalSeconds: number }
  review: ReviewData
  date: string
  settings: { budget: 20 | 40 | 60, goals: Goals, weekly?: boolean }
  allocation: { id: Subject, gap: number | null, minutes: number, deferred: boolean }[]
  budgetHistory: { at: string, from: number, to: number, completed: string[], active: string[] }[]
  tasks: Task[]
  knowledge: KnowledgeData
  drills: (Question & { subject: Subject, topic: string, name: string, title: string, label: string, graph: boolean, weeklyOf?: string })[]
  plan: { minutes: number, items: PlanItem[], completedExtra: PlanItem[], additional: PlanItem[], activeExtra: PlanItem[], deferred: number }
  archive: ArchiveInfo & Counts & { skills: Skill[], recent: Row[] }
}
type Props = {
  data: StudyData
  children?: React.ReactNode
  view: 'today' | 'subjects' | 'archive' | 'knowledge' | 'bank' | 'paper'
  onView: (view: 'knowledge' | 'bank') => void
  onOpen: (id: string, part?: string, anchor?: string) => void
  onSettings: (settings: StudyData['settings']) => Promise<void>
  onMark?: (input: { pid: string, st: string }) => Promise<unknown>
  focus?: string
  msub?: string
  mtopic?: string
  onArchiveFilter?: (subject: string, topic: string) => void
  userId?: string
  nickname?: string
  onReset: () => void
  busy: boolean
  error: string
  identity: React.ReactNode
}

const kinds = { retest: '复测', correction: '订正', new: '新学', practice: '练习', review: '复习', weekly: '周练' }
const stages = { next: '隔日巩固', transfer: '延迟变式' }
const time = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})

function schedule(task: Task) {
  if (!task.stage) return ''
  const stage = stages[task.stage]
  if (task.dueItem) return stage + '到期'
  if (task.status === 'missing') return '缺少未见' + stage + '题'
  if (task.status === 'scheduled') return task.due + ' ' + stage
  return ''
}

export function SkillEntry({ task, onOpen, busy, evidence }: Pick<Props, 'onOpen' | 'busy'> & {
  task: Task, evidence?: React.ReactNode
}) {
  const { recoveryId } = task
  const pending = task.questions.filter(q => q.result !== 'ok')
  const item = pending.find(q => q.id === task.dueItem) ?? pending.find(q => q.stage) ?? pending[0]
  const first = item === task.questions[0]
  const finished = item?.parts?.filter(p => p.result === 'ok').length
  const action = !item ? task.nextDrill ? '继续专项' : '回看讲解' : item.result ? '继续订正' : item.help ? '继续跟练' : finished ? '继续作答'
    : item.stage ? stages[item.stage] : first ? '开始练习' : '换题复测'
  const status = item?.result ? '待订正' : item?.stage ? '' : task.remaining
    ? '再答对 ' + task.remaining + ' 道专项题可换题复测'
    : !item ? '本轮已完成' : first ? '练习 1 题 · 复测 1 题' : '已练习 · 待复测'
  return <li data-skill={evidence ? task.topic : undefined} data-skill-name={evidence ? task.name : undefined}>
    <div>
      <h3><small>{subjectNames[task.subject]} · </small>{task.name}</h3>
      {item?.parts && <small>已完成 {finished} / {item.parts.length} 问</small>}
      <small>{[status, item?.help && '已求助', task.level === 'mastered' && '已掌握'].filter(Boolean).join(' · ')}</small>
      <small className="schedule">{schedule(task)}</small>
      {recoveryId === null && <small>暂无新题。请回看讲解、订正错题，等新题补充后再独立尝试。重复作答不计独立通过。</small>}
      {recoveryId && <>
        <small>独立答对新题后安排隔日巩固。</small>
        <button type="button" disabled={busy} onClick={() => onOpen(recoveryId)}>独立练新题</button>
      </>}
      {evidence}
    </div>
    <button type="button" disabled={busy} data-skill={task.name} onClick={() => onOpen(item?.id ?? task.nextDrill ?? task.questions[0].id)}>
      {action}
    </button>
  </li>
}

function PlanDetails(props: Props) {
  const { data: { allocation, budgetHistory, settings }, busy, onSettings, error } = props
  const [failed, setFailed] = useState(false)
  return <details className="plan-details">
    <summary>
      <b>调整目标与复习</b>
      {allocation.map(({ id, minutes }) => <span key={id}>{subjectNames[id]} {minutes} 分钟</span>)}
    </summary>
    <div className="study-columns">
      <div>
        <h2>分科目标</h2>
        <GoalForm {...props}/>
        <small className="study-note">两项都填后，分差占满分比例越大，同类任务分到的时间越多。</small>
      </div>
      <div>
        <h2>一周复习</h2>
        <p>答对满七天可回看讲解，不占计划时间。开启后，计划会为基础题安排重新作答。关闭后仍能继续已开始的题。</p>
        <button type="button" aria-pressed={!!settings.weekly} disabled={busy} onClick={() => {
          setFailed(false)
          onSettings({ ...settings, weekly: !settings.weekly }).catch(() => setFailed(true))
        }}>{settings.weekly ? '已纳入计划，点击关闭' : '把复习纳入计划'}</button>
        {failed && !error && <p className="error" role="alert">未能保存复习设置，请重试。</p>}
        <h2>今天的时长调整</h2>
        {budgetHistory.length ? <ol>{keyed(budgetHistory).map(({ item: { at, from, to, completed, active }, key }) =>
          <li key={key}><time dateTime={at}>{time.format(new Date(at))}</time>　{from} → {to} 分钟
            <small>调整前计划内已完成 {completed.length} 题，进行中 {active.length} 题</small>
          </li>)}</ol> : <p>今天尚未调整学习时长。</p>}
      </div>
    </div>
  </details>
}

function Today(props: Props) {
  const { data: { plan, settings, tasks, archive, resume, review, time }, onSettings, onOpen, busy, onReset, error } = props
  const [failed, setFailed] = useState(false)
  const required = plan.items.filter(item => item.kind !== 'review')
  const ordinary = [...tasks.flatMap(t => t.questions.filter(q => !q.retest).map(q => ({ ...q, subject: t.subject }))),
    ...props.data.drills.filter(q => !q.retest && !q.weeklyOf && q.label !== '先修检查')]
  const done = required.filter(item => item.done).length
  const next = required.find(item => !item.done) ?? plan.activeExtra.find(item => !item.done)
  const scheduled = tasks.filter(t => t.status === 'scheduled' && t.due)
    .sort((a, b) => a.due!.localeCompare(b.due!))[0]
  const groups = [
    { title: '今日任务', items: required },
    { title: '计划外进行中', items: plan.activeExtra },
    { title: '调整前已完成', items: plan.completedExtra },
    { title: '自主加练', items: plan.additional },
    { title: '可选复习', items: plan.items.filter(item => item.kind === 'review') },
  ]
  return <>
    <section className="study-banner">
      <div aria-live="polite">
        <h1>{next ? '下一题 · ' + next.name : done ? '今日计划已完成' : '今天暂无待做任务'}</h1>
        <div className="progress">
          <progress aria-label="今日计划进度" max={required.length || 1} value={done}/>
          计划内已完成 {done} / {required.length} 题
        </div>
      </div>
      {next && <button type="button" className="study-start" disabled={busy} onClick={() => onOpen(next.id)}>
        {next.kind === 'new' ? '开始练习' : '去' + kinds[next.kind]} ›
      </button>}
      <div>
        <p>今天能学多久？</p>
        <fieldset className="study-options" aria-label="今日学习时长">
          {([20, 40, 60] as const).map(budget =>
            <button type="button" key={budget} aria-pressed={settings.budget === budget} disabled={busy}
              onClick={() => {
                setFailed(false)
                if (budget !== settings.budget) onSettings({ ...settings, budget }).catch(() => setFailed(true))
              }}>
              {budget} 分钟
            </button>)}
        </fieldset>
      </div>
    </section>
    <PlanDetails {...props}/>
    <TodayProgress data={props.data} busy={busy} onOpen={onOpen}/>
    {props.data.feedback.firstTransfer?.date === props.data.date &&
      <FirstTransfer award={props.data.feedback.firstTransfer}/>}
    {resume && <div className="resume">
      <span>上次学到　{resume.title.replace(/（原创.*?）$/, '')}{resume.label && ' · ' + resume.label}
        {resume.step > 0 && ' · 讲解第' + resume.step + '步'}</span>
      <button type="button" disabled={busy} onClick={() => onOpen(resume.id, resume.partId)}>继续上次学习</button>
    </div>}
    {required.length > 0 && done === required.length && <div className="daily-summary">
      <strong>今日小结</strong>　共完成 {review.summary.completed} 题，独立首答 {review.summary.independent} 题，
      独立复测 {review.summary.retests} 题，订正 {review.summary.corrected} 题。今日学习 {duration(time.todaySeconds)}。
      {scheduled && <p>下次巩固 · {scheduled.due} · {scheduled.name} · {schedule(scheduled).replace(scheduled.due!, '').trim()}</p>}
    </div>}
    {failed && !error && <p className="error" role="alert">未能保存学习时长，请重试。</p>}
    <div className="study-columns">
      <section data-testid="plan">
        {groups.map(({ title, items }, i) => (i === 0 || items.length > 0) && <div key={title}>
          <h2>{title}{i === 0 && <small>预计 {plan.minutes} 分钟{plan.deferred > 0 && ' · 另有 ' + plan.deferred + ' 题顺延'}</small>}</h2>
          {items.length ? <ol className="study-list">
            {items.map(item => <li key={item.id}>
              <b className={item.done ? 'study-done' : 'study-kind'}>{item.done && item.kind !== 'review' ? '已完成' : kinds[item.kind]}</b>
              <div><h3>{subjectNames[item.subject]} · {item.name}</h3><small>{item.minutes > 0 && item.minutes + ' 分钟 · '}{item.reason}</small></div>
              <button type="button" className={next === item ? 'study-primary' : ''} disabled={busy} onClick={() => onOpen(item.id)}>
                {item.done ? '回看' : i ? '继续' : item.kind === 'correction' ? '订正' : '开始'}
              </button>
            </li>)}
          </ol> : <p>可以从全部技能中选题加练。</p>}
        </div>)}
      </section>
      <section data-testid="skills">
        <h2>全部技能<small>三科 · {tasks.length} 项</small></h2>
        <ul className="study-list skill-scroll">{tasks.map(task =>
          <SkillEntry key={[task.subject, task.topic, task.name].join('/')} task={task} busy={busy} onOpen={onOpen}/>)}</ul>
        <small className="study-note">即时复测只计入本轮完成。隔日巩固后，还需独立通过延迟变式才能掌握。</small>
        {(archive.recent.length > 0 || resume || time.totalSeconds > 0) &&
          <button type="button" className="back" disabled={busy} onClick={onReset}>重置本组练习</button>}
        <details className="today-extras">
          <summary>查看全部可学 · {ordinary.length} 道普通练习</summary>
          {ordinary.map(q =>
            <button type="button" key={q.id} data-ordinary={q.id} disabled={busy} onClick={() => onOpen(q.id)}>{subjectNames[q.subject]} · {q.title}</button>)}
        </details>
        <section className="today-extras" aria-label="今日加练">
          <h2>推荐加练<small>不占今日预算</small></h2>
          {review.suggestions.length ? review.suggestions.map(row =>
            <button type="button" key={row.id} disabled={busy} onClick={() => onOpen(row.id, row.partId)}>
              {row.title} · {row.reason}
            </button>) : <p>{review.mistakes.length ? '暂无清单外的同类练习，可先订正错题。' : '暂无需要补练的错题。'}</p>}
        </section>
      </section>
    </div>
  </>
}

function allocationReason({ id, minutes, deferred, gap }: StudyData['allocation'][number], goals: Goals) {
  if (!minutes) return deferred ? '时间不够，顺延' : '暂无可排任务'
  if (gap == null) return goals[id]?.recent == null && goals[id]?.target == null ? '未设目标' : '成绩或目标待补'
  return gap > 0 ? '还差 ' + Number(gap.toFixed(2)) + ' 分' : '已达目标'
}

function GoalForm({ data: { settings, allocation }, onSettings, busy, error }: Props) {
  const [message, setMessage] = useState('')
  return <form className="study-goals" key={JSON.stringify(settings.goals)} onChange={() => setMessage('')} onSubmit={async event => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const goals: Goals = {}
    for (const [id] of subjects) {
      for (const field of ['recent', 'target'] as const) {
        const value = form.get(id + field)
        if (value) {
          goals[id] ??= {}
          goals[id][field] = Number(value)
        }
      }
    }
    setMessage('')
    try {
      await onSettings({ ...settings, goals })
      setMessage('目标已保存')
    } catch {
      setMessage('未能保存目标，请重试')
    }
  }}>
    <div>科目 / 满分</div><div>最近成绩</div><div>目标分</div>
    {subjects.map(([id, name, max]) => <div className="study-subject" key={id}>
      <div>
        <b>{name} <small>/ {max}</small></b>
        {allocation.filter(row => row.id === id).map(row =>
          <small className="allocation-reason" key={id}>{allocationReason(row, settings.goals)}</small>)}
      </div>
      {(['recent', 'target'] as const).map(field =>
        <input key={field} name={id + field} type="number" min="0" max={max} step="any" inputMode="decimal"
          aria-label={name + (field === 'recent' ? '最近成绩' : '目标分')}
          defaultValue={settings.goals[id]?.[field]} disabled={busy} placeholder="选填"/>)}
    </div>)}
    <button type="submit" disabled={busy}>保存目标</button>
    <small role="status">{message && !error ? message : '留空可清除分数'}</small>
  </form>
}

function duration(seconds: number) {
  return Math.floor(seconds / 60) + ' 分 ' + seconds % 60 + ' 秒'
}

function Archive(props: Props) {
  return <ArchiveView data={props.data} busy={props.busy} focus={props.focus} msub={props.msub} mtopic={props.mtopic}
    onFilter={props.onArchiveFilter} goalsSlot={<GoalForm {...props}/>}
    userId={props.userId} nickname={props.nickname} onOpen={props.onOpen} onMark={props.onMark}/>
}

const navigation = [
  ['today', '/today', '今日', 'M14 2 4 14h7l-1 8 10-12h-7z'],
  ['subjects', '/subjects', '科目', 'M4 5a2 2 0 0 1 2-2h14v15H6a2 2 0 0 0 0 4h14M4 5v15M9 8h6m-6 4h4'],
  ['bank', '/solve', '做题', 'M21 12a9 9 0 1 1-9-9m5 9a5 5 0 1 1-5-5m0 5 9-9m-4 0v4h4'],
  ['archive', '/archive', '存档', 'M3 4h18v5H3zM5 9v12h14V9M10 13h4'],
] as const

export function Countdown({ exam }: { exam: StudyData['dday'] }) {
  const { days, iso, estimate } = exam
  return <div className="exam-countdown">
    <strong>{days < 0 ? '已过 ' + -days + ' 天' : '距中考 ' + days + ' 天'}</strong>
    <small>{estimate ? '按 ' + iso + ' 估算' : iso}</small>
  </div>
}

export function StudyHome(props: Props) {
  const { view, onView, identity, busy, error, data } = props
  const active = view === 'knowledge' ? 'subjects' : view === 'paper' ? 'bank' : view
  return <div className="study-home" aria-busy={busy}>
    <nav className="main-nav" aria-label="主导航">
      {navigation.map(([key, to, label, path]) =>
        <Link key={key} to={to} disabled={busy} aria-current={active === key ? 'page' : undefined}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={path}/>
          </svg>
          {label}
        </Link>)}
    </nav>
    <div className="study-bar">
      <nav aria-label="练习快捷入口">
        {(['bank', 'knowledge'] as const).map(page =>
          <button type="button" key={page} aria-current={view === page ? 'page' : undefined} disabled={busy}
            onClick={() => { if (page !== view) onView(page) }}>{page === 'knowledge' ? '考点' : '题库'}</button>)}
      </nav>
      <time dateTime={data.date}>{data.date}</time>
      {view === 'today' && <Countdown exam={data.dday}/>}
      {busy && <small role="status">正在更新…</small>}
      <div className="study-identity">{identity}</div>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {view === 'today' ? <Today {...props}/> : view === 'archive' ? <Archive {...props}/> : props.children}
  </div>
}
