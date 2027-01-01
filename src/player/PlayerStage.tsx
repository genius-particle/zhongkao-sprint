// 共用题目舞台（#32）：一个可见容器承载各来源的题目内容插槽，给出统一的
// 来源与形态标识，并提供跨来源真实可用的阅读调节（缩放 1×–1.12×，本机记忆，
// 默认 1× 不影响版式验收）。判分、自评、求助与进度仍由各来源容器自己的
// 控件承担，这里不复制任何工具栏。
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { stageLine, type QuestionRef } from '../../shared/runtime/player-ref.mjs'

const READER_KEY = 'zhongkao.reader'
const READER_STEPS = 2
const READER_SCALE = 0.06

// 阅读调节是设备级显示偏好，不是学档数据：同一键跨来源复用，读不到就用默认。
function readReaderStep(): number {
  try {
    const value = Number(localStorage.getItem(READER_KEY))
    return Number.isInteger(value) && value >= 0 && value <= READER_STEPS ? value : 0
  } catch {
    return 0
  }
}

function saveReaderStep(step: number) {
  try {
    localStorage.setItem(READER_KEY, String(step))
  } catch {}
}

export function PlayerStage({ of, mode, submit, help, lead, children }: {
  of: QuestionRef
  mode: 'answer' | 'preview' | 'review'
  submit?: 'grade' | 'self'
  help?: boolean
  // 来源自带的行首插槽（返回、补练等链接，可为片段）：并入舞台条同一行（允许换行）。
  // 以单个插槽承载，反馈状态切换时只增删插槽内部内容，不重挂来源说明与阅读控件。
  lead?: ReactNode
  children: ReactNode
}) {
  const line = stageLine(of, mode, { submit, help })
  const [step, setStep] = useState(readReaderStep)
  useEffect(() => saveReaderStep(step), [step])
  if (!line) return <>{lead}{children}</>
  const content: CSSProperties | undefined = step ? { zoom: 1 + step * READER_SCALE } : undefined
  return <div className="player-stage" data-player-source={line.source} data-player-mode={line.mode}
    data-player-answerable={line.answerable ? '1' : '0'}>
    <p className="player-stage-head">
      {lead}
      <b data-player-label>{line.label}</b>
      <span data-player-note>{line.note}</span>
      <span className="player-stage-tools">
        <button type="button" data-player-reader="shrink" aria-label="缩小题目文字"
          disabled={step === 0} onClick={() => setStep(value => Math.max(0, value - 1))}>A−</button>
        <button type="button" data-player-reader="grow" aria-label="放大题目文字"
          disabled={step === READER_STEPS} onClick={() => setStep(value => Math.min(READER_STEPS, value + 1))}>A＋</button>
      </span>
    </p>
    <div className="player-stage-content" data-player-content style={content}>
      {children}
    </div>
  </div>
}
