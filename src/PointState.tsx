import { useState } from 'react'
import { PaperPractice } from './PaperPractice'

export const labels = { none: '未标记', lit: '拿下', weak: '薄弱', learning: '在学' }
export type Mark = { state: keyof typeof labels, source?: 'manual' | 'auto', pending?: boolean }
export type SaveMark = (input: { pid: string, st: Mark['state'], source: 'manual' | 'auto' }) => Promise<void>

type Question = { title: string, stem: string, answer: string }
const examples: Record<string, Question> = {
  mt_8b_ch23_002: {
    title: '一次函数', stem: '直线 y = −3x + 2 上的点，横坐标每增加 1，纵坐标如何变化？',
    answer: '纵坐标减少 3，因为一次项系数是 −3。',
  },
  pt_9_ch17_002: {
    title: '欧姆定律', stem: '一只 15 Ω 的定值电阻两端电压为 3 V。通过它的电流是多少？',
    answer: '按欧姆定律，I = U / R = 3 V / 15 Ω = 0.2 A。',
  },
  ct_9a_ch5_001: {
    title: '质量守恒', stem: '在密闭容器中，5 g 甲和 7 g 乙恰好完全反应，仅生成 4 g 丙和若干克丁。生成丁多少克？',
    answer: '按质量守恒定律，生成丁的质量为 5 g + 7 g − 4 g = 8 g。',
  },
}

type SelfMark = { onRight: () => void, busy?: boolean }

function SelfAssessment({ onRight, busy }: SelfMark) {
  return <>
    <button type="button" disabled={busy} onClick={onRight}>我答对了</button>
    <small>仅供自评，不计入独立通过。</small>
  </>
}

export function SelfTest({ question, ...mark }: SelfMark & { question?: Question }) {
  const [revealed, reveal] = useState(false)
  if (!question?.stem?.trim() || !question.answer?.trim()) return null
  return <details className="ck-test">
    <summary>{question.title}</summary>
    <p>{question.stem}</p>
    <button type="button" className="ck-light" onClick={() => reveal(!revealed)}>{revealed ? '收起答案' : '看答案'}</button>
    {revealed && <>
      <p>{question.answer}</p>
      <SelfAssessment {...mark}/>
    </>}
  </details>
}

const choices = [
  ['learning', '还要练'], ['lit', '我会了'], ['weak', '还没懂'],
] as const

type Exam = { path: string, title: string, eager: boolean }

function ExamTest({ exam, ...mark }: SelfMark & { exam: Exam }) {
  const [started, start] = useState(false)
  return <details className="ck-test" onToggle={e => { if (e.currentTarget.open) start(true) }}>
    <summary>考点自测 · {exam.title}（自编）</summary>
    {started && <PaperPractice path={exam.path} eager={exam.eager}><SelfAssessment {...mark}/></PaperPractice>}
  </details>
}

export function PointState({ point, save, exam }: { point: Mark & { id: string }, save: SaveMark, exam?: Exam }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [tested, setTested] = useState(false)
  const { state, source, id } = point
  const manual = source === 'manual' && state !== 'none'
  const sample = examples[id]

  async function update(st: Mark['state'], source: 'manual' | 'auto') {
    setBusy(true)
    setError(false)
    setTested(false)
    try {
      await save({ pid: id, st, source })
      setTested(source === 'auto')
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return <>
    <div className="ck-mark">
      <p>{manual ? '手动标记' : source === 'auto' ? '自测标记' : '当前标记'} · <b>{labels[state]}</b>
        {manual && <small>再点一次可撤销</small>}
        {point.pending && <small role="status">待同步</small>}
      </p>
      <div className="ck-filter">
        {choices.map(([st, name]) => {
          const selected = manual && state === st
          return <button type="button" key={st} aria-pressed={selected} disabled={busy}
            onClick={() => update(selected ? 'none' : st, 'manual')}>{name}</button>
        })}
      </div>
    </div>
    {sample && <SelfTest question={{ ...sample, title: '原创同类题自测 · ' + sample.title }}
      busy={busy} onRight={() => update('lit', 'auto')}/>}
    {!sample && exam && <ExamTest exam={exam} busy={busy} onRight={() => update('lit', 'auto')}/>}
    {error && <p role="alert">未能确认标记，请刷新后重试。</p>}
    {tested && <p role="status">{manual ? '保留手动标记' : '自测标记'}「{labels[state]}」，不计入独立通过。</p>}
  </>
}
