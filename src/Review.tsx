import { subjectNames, type Subject } from './subject'
import { useState } from 'react'
import './review.css'

type ReviewItem = {
  id: string
  subject: Subject
  title: string
  name: string
  partId?: string
  label?: string
  reason: string
}

export type ReviewData = {
  mistakes: ReviewItem[]
  suggestions: ReviewItem[]
  parts: { attempts: number, correct: number, completed: number, independent: number, corrected: number }
  summary: { completed: number, independent: number, corrected: number, retests: number }
}

type Props = {
  review: ReviewData
  busy: boolean
  onOpen: (id: string, part?: string) => void
  showMistakes?: boolean
}

export function Review({ review: { mistakes, suggestions, parts }, busy, onOpen, showMistakes = true }: Props) {
  const [subject, setSubject] = useState('')
  const pending = subject ? mistakes.filter(row => row.subject === subject) : mistakes

  function entry(row: ReviewItem, action: string) {
    return <li key={JSON.stringify([row.id, row.partId])}>
      <div>
        <h3><small>{subjectNames[row.subject]} · </small>{row.title}{row.label && ' · ' + row.label}</h3>
        <small>{row.reason}</small>
      </div>
      <button type="button" disabled={busy} onClick={() => onOpen(row.id, row.partId)}>{action}</button>
    </li>
  }

  return <>
    <div className={'study-columns review-columns' + (showMistakes ? '' : ' review-suggestions-only')}>
      {showMistakes && <section>
        <div className="review-heading">
          <h2>错题本<small aria-live="polite">{pending.length} 项待订正</small></h2>
          <select aria-label="筛选错题科目" value={subject} onChange={e => setSubject(e.target.value)}>
            <option value="">全部科目</option>
            {Object.entries(subjectNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </div>
        {pending.length ? <ul key={subject} className="study-list review-pending">
          {pending.map(row => entry(row, '去订正'))}
        </ul> : <p>{subject ? '本科目暂无待订正的错题。' : '暂无待订正的错题。'}</p>}
      </section>}
      <section>
        <h2>推荐加练<small>全科 · 可选</small></h2>
        {suggestions.length ? <ul className="study-list">
          {suggestions.slice(0, 3).map(row => entry(row, '去加练'))}
        </ul> : <p>暂无推荐加练。</p>}
      </section>
    </div>
    <div className="review-parts">
      <strong>累计分问表现</strong>
      <span>作答 {parts.attempts} 次，答对 {parts.correct} 次</span>
      <span>多问题完成 {parts.completed} 题，其中独立答对 {parts.independent} 题，订正 {parts.corrected} 题</span>
    </div>
  </>
}
