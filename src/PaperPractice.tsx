import type { LessonDraft } from './lessons/LessonPlayer'
import { useLocation } from '@tanstack/react-router'
import { useRefresh } from './useRefresh'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Zoom } from './QuestionMedia'

type Figure = { path: string, labels: { x: number, y: number, text: string }[] }
type Prompt = { title: string, stem: string, options?: string[], figure?: Figure, solve?: string, display?: boolean }
type Solution = { answer: string, explain: string }

export type ExamProgress = {
  partId: string, label: string, required: number, answered: number, solved: number, helped: boolean, pending: number,
}
export type LegacyBadge = {
  id: string, originalExam?: true, sourceShort: string, exactTranscript: boolean | null, flagLabels: string[], progress?: ExamProgress,
}

export function examProgressText(progress: ExamProgress) {
  const { label, required, answered, solved, helped, pending } = progress
  const counts = required ? `已答 ${answered} / ${required} 问 · 答对 ${solved} 问` : '无必答问'
  return counts + (pending ? ` · 待核 ${pending} 问` : '') + (helped ? ' · 已受助' : ' · 未求助') + ' · 上次保存的分问 ' + label
}

export const PaperReader = createContext<<T>(path: string, input?: object) => Promise<T>>(() => Promise.reject())

// 手动切换只作用于当前历史项，分问导航后的来源仍由题目入口决定。
export function useSampleView(initial: boolean, request: unknown) {
  const entry = useLocation({ select: l => l.state.__TSR_key ?? l.href })
  const [override, setOverride] = useState<{ entry: string, sample: boolean }>()
  if (override && override.entry !== entry) setOverride(undefined)
  const sample = override?.sample ?? initial
  // 调用方按学档和题号挂载，读取函数还绑定该学档的版本。原解析返回后再核验课片版本。
  const [saved, setSaved] = useState<{ request: unknown, draft: LessonDraft }>()
  return {
    showSample: sample,
    returnToLesson: () => setOverride({ entry, sample: false }),
    lessonProps: {
      savedDraft: saved?.request === request ? saved?.draft : undefined,
      onDraftConsumed: () => setSaved(undefined),
      onShowSample(draft: LessonDraft) {
        setSaved({ request, draft })
        setOverride({ entry, sample: true })
      },
    },
  }
}

export function Diagram({ label, figure }: { label: string, figure: Figure }) {
  const picture = <svg viewBox="0 0 240 140" role="img" aria-label={label + '示意图'}>
    <path d={figure.path} stroke="#16584d" strokeWidth="1.8" strokeLinejoin="round" fill="none"/>
    {figure.labels.map(({ x, y, text }) =>
      <text key={[x, y, text].join(':')} x={x} y={y} fontSize="14" textAnchor="middle" fill="#132b2a">{text}</text>)}
  </svg>
  return <div className="paper-figure"><Zoom label="题图">{picture}</Zoom><small>放大查看</small></div>
}

function Reveal({ path, children }: { path: string, children?: ReactNode }) {
  const read = useContext(PaperReader)
  const [solution, setSolution] = useState<Solution>()
  const [status, setStatus] = useState<'initial' | 'loading' | 'error'>('initial')
  async function open() {
    setStatus('loading')
    try {
      setSolution(await read<Solution>(path + '/solution'))
    } catch {
      setStatus('error')
    }
  }
  if (!solution) return <button type="button" disabled={status === 'loading'} onClick={open}>
    {status === 'error' ? '未能读取答案，重新加载' : status === 'loading' ? '读取中…' : '查看示范答案'}
  </button>
  return <div className="paper-solution">
    <p><b>参考答案</b>　{solution.answer}</p>
    <details><summary>查看讲解</summary><p>{solution.explain}</p></details>
    {children}
  </div>
}

export function PaperPractice({ path, eager, children }: { path: string, eager: boolean, children?: ReactNode }) {
  const read = useContext(PaperReader)
  const [prompt, setPrompt] = useState<Prompt>()
  const [failed, setFailed] = useState(false)
  const [query, retry] = useRefresh(path)
  useEffect(() => {
    let active = true
    setFailed(false)
    read<Prompt>(query.value).then(p => { if (active) setPrompt(p) }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [read, query])

  if (failed) return <p role="alert">题面未能加载。<button type="button" onClick={retry}>重试</button></p>
  if (!prompt) return <p role="status">正在读取自编题…</p>
  const picture = prompt.figure && <Diagram label={prompt.title} figure={prompt.figure}/>
  return <div className="paper-practice">
    <p><b>自编微练习</b> · {prompt.title}</p>
    <p>{prompt.stem}</p>
    {picture && (eager ? picture : <details><summary>展开题图</summary>{picture}</details>)}
    {prompt.options && <ol type="A">{prompt.options.map(s => <li key={s}>{s}</li>)}</ol>}
    {prompt.display ? <p>仅提供题面，暂无答案和讲解。</p> : <>
    <label>我的草稿<textarea rows={2} maxLength={1000} placeholder={prompt.options ? '填写选项' : '写下你的思路或答案'}/></label>
    <small>仅练部分知识点。离开本题后草稿不保留。{children ? '可自评并标记考点。' : '不计入学档。'}</small>
    {prompt.solve ? <a className="back" href={prompt.solve}>进入逐题作答后查看讲解 ›</a>
      : <Reveal path={path}>{children}</Reveal>}
    </>}
  </div>
}
