import { keyed } from './keyed'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { api, identity, selectedKey } from './Identity'
import { Formula } from './Formula'
import { Diagram } from './PaperPractice'
import { LessonPlayer, type LessonDraft } from './lessons/LessonPlayer'
import { PlayerStage } from './player/PlayerStage'
import type { BoardFrame, PreviewData, LessonView, LessonPlayerActions } from './lessons/types'
import './exams.css'
import './paper-shell.css'
import './legacy-lesson.css'

export { LessonPlayer }
export type { LessonPlayerActions }

type Request = <T>(path: string, input?: object, lessonRevision?: number) => Promise<T>

// 课片 HTTP 容器：连接 /api/me/lessons 接口与通用 LessonPlayer。
type SamplePrompt = {
  title?: string, stem?: string, options?: string[], figure?: { path: string, labels: { x: number, y: number, text: string }[] }
}
type LessonSession = { tail: Promise<LessonView | null> }

export default function LegacyLessonView({ savedDraft, onDraftConsumed, paperMode, focusPart, lessonId, request, onShowSample, allowSample, score, userId }: {
  savedDraft?: LessonDraft, onDraftConsumed?: () => void,
  paperMode?: 'math' | 'science', focusPart?: string | number,
  lessonId: string, request: Request, onShowSample?: (draft: LessonDraft) => void, allowSample?: boolean, score?: string | null, userId?: string,
}) {
  const navigate = useNavigate()
  const [loaded, setLoaded] = useState<{ view: LessonView, owner: LessonSession }>()
  const view = loaded?.view
  const owner = loaded?.owner
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [sampleOpen, setSampleOpen] = useState(false)
  const [samplePaper, setSamplePaper] = useState<SamplePrompt | null>(null)
  const baseUrl = 'me/lessons/item/' + encodeURIComponent(lessonId)
  const [conflict, setConflict] = useState<{ request: Request, baseUrl: string, userId?: string }>()
  const session = useRef<LessonSession | null>(null)
  const revision = view?.revision
  const progressKey = view?.progressKey || view?.sourceSha256

  useLayoutEffect(() => {
    const current = { tail: Promise.resolve<LessonView | null>(null) }
    session.current = current
    setFailed(false)
    setLoaded(undefined)
    setBusy(false)
    setNotice('')
    setSampleOpen(false)
    request<LessonView>(baseUrl).then(v => {
      if (session.current !== current) return
      setLoaded({ view: v, owner: current })
      if (conflict?.request === request && conflict.baseUrl === baseUrl && conflict.userId === userId) {
        setNotice('学档已更新，已同步最新进度。请核对后重新操作。')
      }
    }).catch(() => { if (session.current === current) setFailed(true) })
    return () => { session.current = null }
  }, [request, baseUrl, userId, conflict])

  // 预览也检查版本，但不写进度，不排入定位队列。任何 409 都只重读，绝不重放旧操作。
  const actions = useMemo<LessonPlayerActions>(() => {
    async function send<T>(path: string, body: object) {
      if (!owner || owner !== session.current || revision === undefined || !progressKey) throw new Error('lesson-session-expired')
      try {
        return await request<T>(baseUrl + path, { ...body, __lessonProgressKey: progressKey }, revision)
      } catch (cause) {
        if (session.current === owner && cause instanceof Response && cause.status === 409) {
          session.current = null
          setConflict({ request, baseUrl, userId })
        }
        throw cause
      }
    }

    // 同一题的写入按发起顺序执行。切人、换题或冲突后，旧队列不再发请求或更新界面。
    function post(path: string, body: object): Promise<LessonView | null> {
      const current = owner
      if (!current || current !== session.current || revision === undefined) return Promise.resolve(null)
      const blocking = path !== '/position'
      if (blocking) setBusy(true)
      setNotice('')
      current.tail = current.tail.then(async () => {
        if (session.current !== current) return null
        try {
          const next = await send<LessonView>(path, body)
          if (session.current !== current) return null
          setLoaded({ view: next, owner: current })
          setNotice(next.notice ?? '')
          return next
        } catch {
          if (session.current === current) setNotice('本次操作未完成，请检查网络后重试。')
          return null
        } finally {
          if (blocking && session.current === current) setBusy(false)
        }
      })
      return current.tail
    }

    return {
      onSubmit: (partKey, given) => post('/submit', { partKey, given }),
      onHelp: (partKey, mode) => post('/help', { partKey, mode }),
      onSelectStep: (partKey, step) => post('/position', { partKey, step }),
      onSwitchPart: key => {
        if (!paperMode || !view) return
        const index = view.parts.findIndex(p => p.id === key)
        if (index < 0) return
        const part = paperMode === 'math' ? index + 1 : key
        void navigate({ to: '.', search: previous => ({ ...previous, part }), state: true, resetScroll: false })
      },
      onPreview: (partKey, input) =>
        send<PreviewData>('/preview', { partKey, ...input }),
      onStepBoard: async (partKey, stepIndex) => {
        try {
          return await request<BoardFrame>(baseUrl + '/frame?part=' + encodeURIComponent(partKey) + '&step=' + stepIndex)
        } catch { return null }
      },
      // 带步互动预览：服务端按当前用户解锁校验后重算，仅返回安全读数与节点
      onStepPreview: (partKey, stepIndex, changes) =>
        send<PreviewData>('/preview', { partKey, step: stepIndex, changes }),
    }
  }, [baseUrl, request, revision, progressKey, owner, userId, paperMode, view, navigate])

  if (failed) return <section className="ll-root" role="alert">
    <p>该题的旧解析暂时未能读取。</p>
    <button type="button" className="ll-btn" onClick={() => window.location.reload()}>重新加载</button>
  </section>
  if (!view) return <p role="status">正在读取题目与解析…</p>

  async function openBuiltInSample() {
    setSampleOpen(true)
    setSamplePaper(null)
    const m = /^(math|chemistry|physics)\/(\d{4})\/(\d+)$/.exec(view?.slot ?? '')
    if (!m) { setSamplePaper({ title: '自编样例', stem: '该题位未关联自编样例题面。' }); return }
    try {
      const p = await request<SamplePrompt & { legacyLesson?: unknown }>('me/papers/' + [m[1], m[2], m[3]].join('/'))
      if (typeof p?.stem === 'string' && p.stem.trim()) setSamplePaper(p)
      else setSamplePaper({ title: p?.title || '自编样例', stem: '该题位暂无自编样例内容。' })
    } catch { setSamplePaper({ title: '自编样例', stem: '该题位暂无自编样例内容。' }) }
  }

  if (sampleOpen) {
    const sampleSlot = /^(math|physics|chemistry)\/(\d{4})\/(\d+)$/.exec(view.slot ?? '')
    const sampleRef = {
      source: 'sample' as const,
      subject: sampleSlot?.[1] ?? view.subject,
      year: Number(sampleSlot?.[2] ?? 0), number: Number(sampleSlot?.[3] ?? 0), entry: 'preview' as const,
    }
    return <div className="ll-root ll-sample-panel" data-testid="lesson-sample-panel">
      <PlayerStage of={sampleRef} mode="preview">
        <p className="ll-meta" role="status"><b>自编练习样例（单独入口，非原题旧解析）</b>　
          <button type="button" className="ll-btn" onClick={() => setSampleOpen(false)}>返回原解析</button>
        </p>
        {samplePaper ? <>
          {samplePaper.title && <p><b>{samplePaper.title}</b></p>}
          {samplePaper.stem && <div><Formula text={samplePaper.stem}/></div>}
          {samplePaper.figure && <Diagram label={samplePaper.title || '样例题图'} figure={samplePaper.figure}/>}
          {samplePaper.options && <ol type="A">{keyed(samplePaper.options).map(({ item: s, key }) => <li key={key}><Formula text={s}/></li>)}</ol>}
        </> : <p role="status">正在读取样例…</p>}
      </PlayerStage>
    </div>
  }
  const sampleAllowed = allowSample ?? (onShowSample ? true : view.paperSample !== false)
  const selected = paperMode === 'math' && typeof focusPart === 'number'
    ? view.parts[focusPart - 1]?.id : view.parts.find(p => p.id === focusPart)?.id
  return <LessonPlayer selected={selected} view={view} busy={busy} notice={notice} actions={actions}
    savedDraft={savedDraft} onDraftConsumed={onDraftConsumed}
    onShowSample={onShowSample ?? openBuiltInSample} allowSample={sampleAllowed} score={score} userId={userId}/>
}

export function LegacyLessonStandalone({ lessonId }: { lessonId: string }) {
  const [ctx, setCtx] = useState<{ user: string, request: Request } | null>()
  useLayoutEffect(() => {
    if (!lessonId) return
    let alive = true
    const selected = () => localStorage.getItem(selectedKey) ?? '1'
    let slot: string
    function fail() {
      if (alive) setCtx(null)
      alive = false
    }
    function checkAccount() {
      if (!alive) return false
      try {
        if (selected() !== slot) fail()
      } catch {
        fail()
      }
      return alive
    }
    async function open() {
      slot = selected()
      const { id } = await identity(slot, checkAccount)
      if (!checkAccount()) return
      const { revision } = await api(id, 'study', undefined, 0, checkAccount)
      if (!checkAccount()) return
      const request: Request = async <T,>(path: string, input?: object, lessonRevision = revision) => {
        if (!checkAccount()) throw new Error('lesson-session-expired')
        const result: T = await api(id, path, input, lessonRevision, checkAccount)
        if (!checkAccount()) throw new Error('lesson-session-expired')
        return result
      }
      setCtx({ user: id, request })
    }
    void open().catch(fail)
    window.addEventListener('storage', checkAccount)
    window.addEventListener('pageshow', checkAccount)
    return () => {
      alive = false
      window.removeEventListener('storage', checkAccount)
      window.removeEventListener('pageshow', checkAccount)
    }
  }, [lessonId])
  return <div className="mp-paper">
    <Link to="/subjects" className="back">‹ 返回科目</Link>
    {ctx === null ? <section className="ll-root" role="alert">
      <p>无法打开当前学档，请检查学档选择和网络连接。</p>
      <button type="button" className="ll-btn" onClick={() => window.location.reload()}>重新加载</button>
    </section> : ctx ? <LegacyLessonView key={ctx.user + ':' + lessonId} lessonId={lessonId} request={ctx.request} userId={ctx.user}/>
      : <p role="status">正在打开学档…</p>}
  </div>
}
