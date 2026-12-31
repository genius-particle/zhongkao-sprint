import { subjectNames } from './subject'
import { useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { inMathPilot } from '../planner/pilot.mjs'
import type { StudyData } from './StudyHome'
import './today-progress.css'

export type DailyFeedback = {
  firstGoal: { at: string | null, minutes: number, total: number } | null
  streak: number
  badges: { key: string, label: string, unlocked: boolean, have: number, goal: number }[]
  firstTransfer: { date: string, skill: string, title: string, itemId: string } | null
}

export function FirstTransfer({ award }: { award: DailyFeedback['firstTransfer'] }) {
  return award && <aside className="first-transfer">
    <strong>首次独立通过延迟变式</strong>
    <span>{award.date} · {award.skill} · {award.title}</span>
  </aside>
}

type Task = StudyData['tasks'][number]
const stages = ['已掌握', '待复测', '缺题', '已排期', '学习中', '未覆盖']
function stateOf(t: Task) {
  if (t.level === 'mastered') return '已掌握'
  if (t.status === 'missing') return '缺题'
  if (t.dueItem) return '待复测'
  if (t.status === 'scheduled') return '已排期'
  return t.level === 'new' ? '未覆盖' : '学习中'
}

export function TodayProgress({ data, busy, onOpen }: {
  data: StudyData, busy: boolean, onOpen: (id: string, part?: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const [pilot, setPilot] = useState(false)
  const [filter, setFilter] = useState('')
  const { firstGoal, badges, streak } = data.feedback
  const tasks = data.tasks.filter(t => !pilot || inMathPilot(t.subject, t.topic, t.name))
  const visible = tasks.filter(t => !filter || stateOf(t) === filter)
  const count = (label: string) => tasks.filter(t => stateOf(t) === label).length
  const earned = badges.filter(b => b.unlocked)
  const goal = badges.find(b => b.key === 'all')
  return <section className="today-progress" aria-label="今日宝箱">
    <div className="goal-line">
      <strong>{firstGoal ? '今日宝箱已开启' : '今日宝箱'}</strong>
      <span>{firstGoal
        ? '首次达标 · ' + firstGoal.minutes + ' 分钟 · ' + firstGoal.total + ' 题'
        : goal ? '已完成 ' + goal.have + ' / ' + goal.goal + ' 题' : '今天暂无计划内任务'}</span>
      <span>连学 {streak} 天 · 获得 {earned.length} 枚徽章</span>
      <button type="button" disabled={busy} onClick={() => { setOpen(true); dialog.current?.showModal() }}>技能进度与徽章 ›</button>
    </div>
    <dialog ref={dialog} className="skills-dialog" aria-labelledby="skills-title" onClose={() => setOpen(false)}>
      {open && <>
      <header><h2 id="skills-title">技能进度</h2>
        <button type="button" onClick={() => dialog.current?.close()}>关闭</button></header>
      <ul className="badges">{badges.map(b =>
        <li key={b.key} data-earned={b.unlocked}>{b.label} · {b.unlocked ? '已获得' : b.have + '/' + b.goal}</li>)}</ul>
      <div className="skills-switch">
        {[false, true].map(value => <button type="button" key={String(value)} aria-pressed={pilot === value}
          onClick={() => { setPilot(value); setFilter('') }}>{value ? '数学试点' : '三科全部'}</button>)}
        <span>共 {new Set(tasks.map(t => t.topic)).size} 个考点 · {tasks.length} 项技能</span>
      </div>
      <fieldset className="skills-filter" aria-label="按进度筛选">
        {stages.map(label => <button type="button" key={label} aria-pressed={filter === label}
          onClick={() => setFilter(filter === label ? '' : label)}>{label} {count(label)}</button>)}
      </fieldset>
      {visible.length ? <ul className="progress-tasks">{visible.map(t => {
        const target = t.dueItem ?? t.nextDrill ?? t.questions.find(q => q.result !== 'ok')?.id ?? t.questions[0]?.id
        return <li key={[t.subject, t.topic, t.name].join('/')}>
          <div><b>{subjectNames[t.subject]} · {t.name}</b>
            <small>{stateOf(t)}{t.status === 'missing' ? ' · 暂无未见复测题，等待补充' : t.due && ' · ' + t.due}</small></div>
          {target ? <button type="button" disabled={busy} onClick={() => onOpen(target)}>
            {t.dueItem ? '去复测' : t.level === 'mastered' ? '回看' : '去练习'}</button>
            : <Link to="/subject/$id" params={{ id: t.subject }}>回学科</Link>}
        </li>
      })}</ul> : <p>当前范围暂无对应技能。<Link to="/subjects">回科目目录</Link></p>}
      </>}
    </dialog>
  </section>
}
