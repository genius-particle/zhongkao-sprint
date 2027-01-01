import { yearLink } from './routeSearch'
import { subjectNames, type Subject } from './subject'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import type { StudyData } from './StudyHome'
import './bank.css'

type Props = {
  data: StudyData
  focus?: string
  onFocus: (id: string) => void
  onOpen: (id: string) => void
  onLab: (id: string) => void
  onReturn?: () => void
  busy: boolean
}

export function Bank({ data, focus, onFocus, onOpen, onReturn, onLab, busy }: Props) {
  const groups = data.tasks.map(task => ({
    name: task.name,
    subject: task.subject,
    remaining: task.remaining ?? 0,
    entries: [
      ...task.questions.map((q, i) => ({
        ...q, label: q.stage === 'next' ? '隔日巩固' : q.stage ? '延迟变式' : i ? '即时复测' : '基础练习',
      })),
      ...data.drills.filter(d => !d.weeklyOf && d.topic === task.topic && d.name === task.name),
    ],
  }))
  const mathPapers = data.subjects.find(s => s.id === 'math')?.papers ?? []
  const checks = data.drills.filter(d => d.label === '先修检查')
  if (checks.length) groups.push({ name: '先修短题', subject: 'math', entries: checks, remaining: 0 })
  const selectedId = data.drills.find(d => d.id === focus)?.weeklyOf ?? focus
  const active = groups.find(g => g.entries.some(q => q.id === selectedId)) ?? groups[0]
  const activity = data.activities.find(a => a.subject === active.subject)
  const visible = groups.filter(g => g.subject === active.subject)
  function counts(items: typeof groups) {
    const open = items.reduce((n, g) => n + g.entries.length, 0)
    const listed = open + items.filter(g => g.remaining > 0).length
    return `列出 ${listed} 题 · 可练 ${open} 题`
  }
  const selected = useRef<HTMLButtonElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: 路由焦点变化才滚动到选中组，刷新进度时保留用户滚动位置。
  useEffect(() => { selected.current?.scrollIntoView({ block: 'nearest' }) }, [focus])
  return <>
    <div className="study-banner bank-head">
      <div><h1>分科题库</h1>
        <p>三科共{counts(groups)} · 跨日复测到期后开放</p>
        <p>{subjectNames[active.subject]}{counts(visible)}</p>
      </div>
      <fieldset className="study-options" aria-label="选择科目">
        {(Object.keys(subjectNames) as Subject[]).map(subject => {
          const first = groups.find(g => g.subject === subject)
          return first && <button type="button" key={subject} disabled={busy} aria-pressed={active.subject === subject}
            onClick={() => onFocus(first.entries[0].id)}>{subjectNames[subject]}</button>
        })}
      </fieldset>
      {activity && <button type="button" className="study-start" disabled={busy} onClick={() => onLab(activity.id)}>动手实验 ›</button>}
      {onReturn && <button type="button" className="study-start" disabled={busy} onClick={onReturn}>返回原题</button>}
    </div>
    <nav className="science-years" aria-label="理化年卷">
      <Link className="ck-light" to="/solve/physics">物理年卷 ›</Link>
      <Link className="ck-light" to="/solve/chem">化学年卷 ›</Link>
    </nav>
    <nav className="science-years" aria-label="个人题">
      <Link className="ck-light" to="/personal">个人拍照题（本机保存） ›</Link>
    </nav>
    {mathPapers.length > 0 && <div className="bank-years">
      <b>数学年卷 · 逐题练习</b>
      {mathPapers.map(({ year, count }) => <Link key={year} {...yearLink('math', year)}>
        {year} 年 · {count} 题 ›</Link>)}
    </div>}
    <div className="bank-columns">
      <div><h2>选择技能</h2>
        <div className="bank-groups">{visible.map(g => <button type="button" key={g.name} disabled={busy}
          ref={active === g ? selected : null} aria-pressed={active === g} onClick={() => onFocus(g.entries[0].id)}>
          <span>{g.name}<small>{counts([g])}</small></span>
          <small>已对 {g.entries.filter(q => q.result === 'ok').length}</small>
        </button>)}</div>
      </div>
      <section><h2>{active.name}<small>{counts([active])}</small></h2>
        <ul className="study-list">
        {active.entries.map(q => <li key={q.id}>
          <b className="study-kind">{q.label}</b>
          <div><h3>{q.title.replace(/（原创.*?）$/, '')}</h3>
          {q.parts && <small>已完成 {q.parts.filter(p => p.result === 'ok').length} / {q.parts.length} 问</small>}</div>
          <button type="button" disabled={busy} data-item={q.id} onClick={() => onOpen(q.id)}>
            {q.result === 'ok' ? '回看' : q.result ? '订正' : q.help || q.parts?.some(p => p.result) ? '继续' : '开始'}
          </button>
        </li>)}
        {active.remaining > 0 && <li data-locked-retest>
          <b className="study-done">即时复测</b>
          <div><h3>{active.name} · 未开放</h3>
            <small>还需做对 {active.remaining} 道常规练习</small></div>
        </li>}
        </ul>
      </section>
    </div>
  </>
}
