import { useRefresh } from './useRefresh'
import { useEffect, useEffectEvent, useState } from 'react'
import { drawing, handlesOf } from '../shared/board.mjs'
import type { Board, Movement } from './SceneBoard'
import { BankGraph } from './BankGraph'
import type { StudyData } from './StudyHome'
import { Formula } from './Formula'

type Feedback = { result: 'ok' | 'wrong', explanation: string }
type Activity = {
  id: string
  title: string
  text: string
  board?: Board
  options?: string[]
  last?: Feedback & { given: string }
}
type Props = {
  id: string
  entries: StudyData['activities']
  onOpen: (id?: string) => void
  load: (id: string) => Promise<Activity>
  send: (id: string, input: object) => Promise<Feedback>
}

function lastDrawing(item: Activity) {
  const restored: Movement = {}
  if (item.last) {
    for (const handle of handlesOf(item.board)) {
      if (!handle.pen) continue
      const [x, y] = JSON.parse(item.last.given)[handle.point]
      restored[handle.point] = { x, y }
    }
  }
  return restored
}

function Exercise({ item, send }: { item: Activity, send: Props['send'] }) {
  const { board, options } = item
  const [changes, setChanges] = useState<Movement>(() => lastDrawing(item))
  const [value, setValue] = useState((options ? item.last?.given.trim().toUpperCase() : item.last?.given) ?? '')
  const [feedback, setFeedback] = useState<Feedback | undefined>(item.last)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const pen = handlesOf(board).some(h => h.pen)
  const given = pen ? drawing(board, changes) : value
  function edit(next: Movement | string) {
    if (typeof next === 'string') setValue(next)
    else setChanges(next)
    setFeedback(undefined)
    setError('')
    setRequestId(crypto.randomUUID())
  }
  async function submit() {
    if (pending || !given.trim()) return
    setPending(true)
    setError('')
    try {
      setFeedback(await send(item.id, { given, requestId }))
    } catch (e) {
      setError(e instanceof Response && e.status === 400 ? '未能识别答案，请检查格式。' : '本次提交未确认，请重试。')
    } finally {
      setPending(false)
    }
  }
  return <div className="lab-grid">
    {board && <BankGraph board={board} changes={changes} onEdit={edit} disabled={pending}/>}
    <div className="lab-question">
      <h1>{item.title}</h1>
      <p><Formula text={item.text}/></p>
      <form onSubmit={e => { e.preventDefault(); void submit() }}>
        {options ? <>
          <small>最多选 3 项，已选 {value.length} 项。再次点选可取消。</small>
          {options.map(option => {
            const key = option[0]
            const checked = value.includes(key)
            return <label key={key}>
              <input type="checkbox" disabled={pending || (!checked && value.length >= 3)} checked={checked}
                onChange={e => edit(e.target.checked ? value + key : value.replace(key, ''))}/>
              {option}
            </label>
          })}
        </> : pen ? <p>{given ? '笔点已定位，可继续调整。' : '拖动橙色笔点后提交。'}</p> :
          <input type="text" aria-label="填写答案" placeholder="填写答案" autoComplete="off"
            value={value} disabled={pending} onChange={e => edit(e.target.value)}/>}
        <button disabled={!given.trim() || pending || !!feedback} type="submit">{pending ? '正在提交' : '提交答案'}</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {feedback && <div role="status" className={'lab-feedback ' + feedback.result}>
        <strong>{feedback.result === 'ok' ? '回答正确' : '再试一次'}</strong>
        <p><Formula text={feedback.explanation}/></p>
      </div>}
      <small>原创练习 · 单独记录作答，不计入跨日掌握</small>
    </div>
  </div>
}

export function Workshop({ id, load, entries, onOpen, send }: Props) {
  const [item, setItem] = useState<Activity>()
  const [error, setError] = useState(false)
  const [query, retry] = useRefresh(id)
  const read = useEffectEvent(load)
  useEffect(() => {
    let active = true
    setError(false)
    read(query.value).then(q => { if (active) setItem(q) }).catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [query])
  return <section className="workshop">
    <div className="lab-bar">
      <button type="button" onClick={() => onOpen()}>‹ 返回题库</button>
      <label>动手实验
        <select value={id} onChange={e => onOpen(e.target.value)}>
          {entries.map(a => <option key={a.id} value={a.id}>{a.title}</option>)}
        </select>
      </label>
    </div>
    {error ? <p role="alert">练习暂时无法打开。<button type="button" onClick={retry}>重试</button></p> :
      !item ? <p>正在读取练习…</p> : <Exercise item={item} send={send}/>}
  </section>
}
