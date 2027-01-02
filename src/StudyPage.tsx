import { subjectNames, type Subject } from './subject'
import { Link, useNavigate } from '@tanstack/react-router'
import { Fragment, type KeyboardEvent, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { Account, api, identity, selectedKey, StudyConnectionError, watchAccount, type Student } from './Identity'
import { accessRestored } from './studyFetch'
import { clearMarks, syncMarks } from './offline'
import { addPendingStart, beginPositionWrite, boundedQueue, endPositionWrite, pendingStartsFor, waitForStarts } from './positionSave'
import { useStudyTime } from './useStudyTime'
import { lazyView, LoadFailure } from './lazyView'
import { archiveLink, studySearch, type Search, type PaperTarget } from './routeSearch'
import { StudyHome, type StudyData } from './StudyHome'
import { FirstTransfer } from './TodayProgress'
import { createAnswerSubmission } from './answerSubmission'
import { clearPersonalProfile } from './personal/store'
import { parseQuestionRef, type QuestionRef } from '../shared/runtime/player-ref.mjs'
import { PlayerStage } from './player/PlayerStage'

const Subjects = lazyView(() => import('./Subjects').then(m => m.Subjects))
const SubjectOverview = lazyView(() => import('./Subjects').then(m => m.SubjectOverview))
const News = lazyView(() => import('./Reports').then(m => m.News))
const Parts = lazyView(() => import('./Reports').then(m => m.Parts))
const Bank = lazyView(() => import('./Bank').then(m => m.Bank))
const Workshop = lazyView(() => import('./Workshop').then(m => m.Workshop))
const Knowledge = lazyView(() => import('./Knowledge').then(m => m.Knowledge))

const stages = { next: '隔日巩固', transfer: '延迟变式' }
const offlineMessage = '查看个人进度需要联网。请联网后重新加载，本机未同步的学习标记会保留。'
const connectionMessage = '请检查网络或本地服务，重新加载。'

// 写入迟迟不返回时的提示：不暗示已保存，学生可重新打开练习重试或按服务端进度恢复。
const saveUnconfirmedMessage = '学习位置保存尚未确认，重新打开练习即可重试。'

// 原生按钮负责键盘激活，长按 Enter 时不重复导航。
function preventPartRepeat(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.key === 'Enter' && event.repeat) event.preventDefault()
}

function labReturnFocus(data: StudyData, { lab, focus }: Search) {
  const subject = data.activities.find(a => a.id === lab)?.subject
  if (!subject) return focus
  const tasks = data.tasks.filter(task => task.subject === subject)
  if (focus && (tasks.some(task => task.questions.some(q => q.id === focus)) ||
    data.drills.some(d => d.subject === subject && d.id === focus))) return focus
  return tasks.find(task => task.questions.length)?.questions[0].id
}

export function StudyPage({ search: routeSearch = {}, subject, report, paper }: {
  paper?: PaperTarget
  search?: Record<string, unknown>, subject?: Subject | 'all', report?: 'news' | 'math' | 'chemistry'
}) {
  // 路由器会把校验结果合并回原始查询。消费前只保留白名单字段。
  const search = studySearch(routeSearch)
  const { q, view, topic, origin, from, part, focus, skill, detail, via, msub, mtopic } = search
  const [student, setStudent] = useState<Student>()
  const [data, setData] = useState<StudyData>()
  const [busy, setBusy] = useState(false)
  const [savingStart, setSavingStart] = useState(false)
  const [notice, setError] = useState<string | { submission: ReturnType<typeof createAnswerSubmission>, message: string }>('')
  const navigate = useNavigate()
  const writes = useRef(Promise.resolve())
  const revision = data?.revision ?? 0
  const session = useRef(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: 切档、重置或卸载时作废旧会话中尚未返回的请求。
  useEffect(() => () => { session.current++ }, [student, revision])
  // 同题生命周期内各分问实际看过的步数（内存态，不进接口）：切回分问时立即恢复刚看的步。
  const seenSteps = useRef(new Map<string, Map<string, number>>())
  // 写回序号：更靠后的位置已在途时，迟到的旧回包不得应用。
  const writeRun = useRef(0)

  async function select(slot: string) {
    const stamp = session.current
    setBusy(true)
    setError('')
    try {
      const selected = await identity(slot)
      const id = selected.id
      await writes.current
      // 返回考点只有限等待同一学档的浏览写入；超上限仍未见回包时放行页面并提示尚未确认，
      // 不再让同一个在途写入卡住读取，迟到回包由写入方的会话与序号守卫丢弃。
      const starts = view === 'knowledge' && !q ? pendingStartsFor(id) : undefined
      if (starts) setSavingStart(true)
      const waited = starts ? await waitForStarts(id, starts) : { timedOut: false, results: [] }
      setSavingStart(false)
      if (stamp !== session.current) return
      if (waited.timedOut) {
        // 等待超限即放行页面：不假装已保存，也不带旧进度进页面，
        // 交给可操作的恢复入口重新加载读服务端真实进度，或换学档离开。
        setError(saveUnconfirmedMessage)
        return
      }
      const snapshot = await api(id, 'study')
      if (stamp !== session.current) return
      if (!selected.nickname) localStorage.setItem(selectedKey, slot)
      if (student && student.id !== id) {
        seenSteps.current = new Map()
        if (view === 'archive') await navigate({ to: '/archive', search: {}, replace: true })
        else await navigate({ to: '/', search: view === 'bank' || view === 'knowledge' ? { view } : {}, replace: true })
      }
      setStudent(selected)
      setData(snapshot)
      if (waited.results.some(result => result.status === 'rejected')) setError('未能保存学习位置，请重新打开练习。')
    } catch (cause) {
      if (cause instanceof Response && cause.status === 403) setError('没有权限访问这份学档。')
      else if (!student && cause instanceof StudyConnectionError) {
        setError(navigator.onLine === false ? offlineMessage : connectionMessage)
      }
      else setError('无法读取进度，请检查浏览器存储和本地服务。')
    } finally {
      setBusy(false)
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: 仅在切换页面、题目或分问时清除旧提示。
  useEffect(() => { setError('') }, [q, view, part])

  const selectInitial = useEffectEvent(select)
  const retryInitial = useEffectEvent(() => {
    if (!student && !busy) void select(localStorage.getItem(selectedKey) ?? '1')
  })
  useEffect(() => {
    try {
      void selectInitial(localStorage.getItem(selectedKey) ?? '1')
      const stop = watchAccount()
      const retry = () => retryInitial()
      window.addEventListener(accessRestored, retry)
      return () => {
        stop()
        window.removeEventListener(accessRestored, retry)
      }
    } catch {
      setError('请允许浏览器保存本机学档标识。')
    }
  }, [])

  useEffect(() => {
    if (!student || busy) return
    let active = true
    const refresh = () => {
      if (document.hidden || !navigator.onLine) return
      writes.current.then(() => api(student.id, 'study')).then(snapshot => { if (active) setData(snapshot) })
        .catch(() => { if (active) setError('无法更新进度，请检查本地服务。') })
    }
    const sync = async () => {
      try {
        const changed = await syncMarks(student.id, revision, api)
        if (active && changed) refresh()
      } catch (cause) {
        if (!active) return
        if (cause instanceof Response && cause.status === 409) refresh()
        else setError('标记已保存在本机，联网后请刷新重试。')
      }
    }
    void sync()
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('pageshow', refresh)
    window.addEventListener('popstate', refresh)
    window.addEventListener('online', sync)
    window.addEventListener(accessRestored, sync)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('pageshow', refresh)
      window.removeEventListener('popstate', refresh)
      window.removeEventListener('online', sync)
      window.removeEventListener(accessRestored, sync)
    }
  }, [student, busy, revision])

  const task = data?.tasks.find(t => t.questions.some(item => item.id === q))
  const drill = data?.drills.find(d => d.id === q)
  const item = drill ?? task?.questions.find(item => item.id === q)
  // 题面就绪后才开始计时、保存位置和滚动到存档分问。模块中没有学档或题目数据。
  const [tools, setTools] = useState<typeof import('./questionTools') | null>()
  const needsTools = !!item && tools === undefined
  useEffect(() => {
    if (!needsTools) return
    let active = true
    import('./questionTools').then(
      module => { if (active) setTools(module) },
      () => { if (active) setTools(null) },
    )
    return () => { active = false }
  }, [needsTools])
  const question = tools && item
  const pending = question?.parts?.find(p => p.result === 'wrong') ?? question?.parts?.find(p => !p.result)
  const panels = question?.panels
  const panel = panels?.find(p => p.id === part) ?? panels?.find(p => p.id === question?.resume?.partId)
    ?? panels?.find(p => p.id === pending?.id) ?? panels?.[0]
  const partId = panel?.id
  const current = question?.parts?.find(p => p.id === partId)
  const shown = current ?? question
  const steps = shown?.help === 'step' ? shown.steps : undefined
  const mark = question?.resume
  // 已看步数优先于服务端单点位置：迟到的旧回包或别的分问写入都不能把仍解锁的步数踢回；换题后自然退回服务端位置。
  const remembered = seenSteps.current.get(question?.id ?? '')?.get(partId ?? '')
  const saved = Math.max(mark && mark.partId === partId ? mark.step : 0, remembered ?? 0)
  const step = steps ? Math.min(steps.length, saved || 1) : 0
  const saveTime = useCallback((id: string, start: number, end: number) => {
    if (!student) return
    const stamp = session.current
    const saved = api(student.id, 'time', { id, start, end }, revision)
      .then(time => {
        if (stamp === session.current) setData(d => d && time.totalSeconds >= d.time.totalSeconds ? { ...d, time } : d)
      })
      .catch(() => {})
    writes.current = boundedQueue(Promise.all([writes.current, saved]).then(() => {}))
  }, [student, revision])
  useStudyTime(question?.id, saveTime)

  const currentId = question?.id
  // 以实际展示的分问为准。补全路由 part、保存位置不应中断重试；
  // 其他途径读到新作答后，再提交属于新一轮订正。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 提交实例只随作答身份变化，自动刷新同一次作答必须保留 requestId。
  const submission = useMemo(createAnswerSubmission, [student?.id, revision, currentId, partId, shown?.attemptId])
  // 自动刷新也可能换掉作答实例。渲染时立即隐藏旧提示，迟到的判分错误不能覆盖当前提示。
  const error = typeof notice === 'string' ? notice : notice.submission === submission ? notice.message : ''
  const activeSubmission = useRef(submission)
  useLayoutEffect(() => { activeSubmission.current = submission }, [submission])
  useEffect(() => {
    if (!student || !currentId) return
    // 记下本次实际展示的位置并取写回序号；应用回包时若已有更靠后的位置，说明回包已迟到，直接丢弃，
    // 否则会把已展示的步数顶回去并引发两个在途回包互相触发的循环重发。
    const run = ++writeRun.current
    let seen = seenSteps.current.get(currentId)
    if (!seen) {
      seen = new Map()
      seenSteps.current.set(currentId, seen)
    }
    seen.set(partId ?? '', step)
    const stamp = session.current
    // 新位置写入开始前先中止同档仍在途的旧请求；迟到回包由序号与会话守卫丢弃，避免覆盖新位置。
    const controller = beginPositionWrite(student.id)
    const saving = writes.current.then(async () => {
      const resume = await api(student.id, 'me/items/' + currentId + '/events', {
        kind: step ? 'step' : 'start', part_id: partId, step_no: step || undefined,
      }, revision, undefined, controller.signal)
      if (stamp === session.current && run === writeRun.current) setData(d => d && {
        ...d, resume,
        tasks: d.tasks.map(t => ({ ...t, questions: t.questions.map(item => item.id === currentId ? { ...item, resume } : item) })),
        drills: d.drills.map(item => item.id === currentId ? { ...item, resume } : item),
      })
    }).finally(() => endPositionWrite(student.id, controller))
    // 队列尾只有限等待本次写入；迟迟不返回时中止仍在途的客户端请求并提示尚未确认，
    // 已送达服务端的请求不由客户端取消保证。过期会话或已被新位置取代的写入不弹提示，
    // 旧页面卸载后的计时器也不干扰新分问与返回考点后的等待。
    writes.current = boundedQueue(saving.catch(() => {
      if (stamp !== session.current || run !== writeRun.current || controller.signal.aborted) return
      setError('未能保存学习位置。')
    }), () => {
      if (stamp !== session.current || run !== writeRun.current) return
      controller.abort()
      setError(saveUnconfirmedMessage)
    })
    if (!step) addPendingStart(student.id, saving, writes.current, () => controller.abort())
  }, [student, revision, currentId, partId, step])

  const connectionTitle = error === offlineMessage ? '当前离线' : error === connectionMessage ? '暂时无法连接'
    : error === saveUnconfirmedMessage ? '学习位置尚未确认' : ''

  useEffect(() => {
    if (!currentId || view !== 'archive' || !part) return
    const frame = requestAnimationFrame(() => {
      document.querySelector('[data-archive-target="true"]')?.scrollIntoView({ block: 'center' })
    })
    return () => cancelAnimationFrame(frame)
  }, [currentId, view, part])

  if (!student || !data) return error ? <section className="recovery">
    <h1>{connectionTitle || '学档未能打开'}</h1>
    <p role="alert">{error}</p>
    <button type="button" disabled={busy} onClick={() => window.location.reload()}>重新加载</button>
    {error !== offlineMessage && error !== connectionMessage && <Link to="/login">选择本机学档</Link>}
  </section> : <p role="status">{savingStart ? '正在保存学习位置…' : '正在读取学习进度…'}</p>
  const account = <Account student={student} busy={busy} select={select} fail={setError}/>
  const archiveAccount = view === 'archive' && <div className="study-identity">{account}</div>
  if (item && !tools) return tools === null ? <LoadFailure/> : <p role="status">正在加载题面…</p>
  if (q !== undefined && !question) return <section className="recovery">
    {archiveAccount}
    {view === 'archive' && error && <p role="alert">{error}</p>}
    <h1>这道题暂不可用</h1>
    <p>{view === 'archive' ? '原题不在当前可见学档范围内，可能版本已变更或尚未开放；仅保留历史记录，不跳转其他题目。' : '请检查题号，或从今日计划中选择已开放的练习。'}</p>
    {view === 'archive' ? <Link {...archiveLink(search)}>返回学档</Link> : <Link to="/">返回今日</Link>}
  </section>
  const user = student.id
  async function grade(id: string, given: string) {
    if (busy) return
    function report(message: string) {
      if (activeSubmission.current === submission) setError({ submission, message })
    }
    setBusy(true)
    setError('')
    try {
      await writes.current
      const result = await submission.submit(given,
        requestId => api(user, 'grade', { id, partId, given, requestId }, revision),
        async () => setData(await api(user, 'study')))
      if (result === 'unreadable') report('请按题目要求检查答案格式。')
    } catch {
      report(submission.needsRefresh ? '已判分，进度读取失败。原样提交可重新读取进度。' : '提交失败，请重试。')
    } finally {
      setBusy(false)
    }
  }

  async function submit(path: string, input: object) {
    setBusy(true)
    setError('')
    try {
      await writes.current
      const response = await api(user, path, input, revision)
      if (path === 'reset') {
        clearMarks(user)
        seenSteps.current = new Map()
        // 重置衔接：本档个人题一并清除，其他学档不受影响；失败必须明确提示，不静默。
        void clearPersonalProfile(user).then(undefined,
          () => setError('学档已重置，但本档个人题清理未完成，请稍后到个人题页再清空一次。'))
      }
      if (response?.result === 'unreadable') {
        setError('请按题目要求检查答案格式。')
        return
      }
      setData(path === 'settings' ? response : await api(user, 'study'))
      // 前后步拿到成功快照后才淘汰该分问的记忆：快照失败时页面仍停在原步，
      // 记忆必须保住实际展示的步数；成功后由确认位置重新记录。重置与切人仍整体清空隔离。
      if (path === 'position') {
        const row = input as { id: string, partId?: string }
        seenSteps.current.get(row.id)?.delete(row.partId ?? '')
      }
    } catch (cause) {
      setError('操作失败，请刷新后再试。')
      if (path === 'settings') throw cause
    } finally {
      setBusy(false)
    }
  }

  const { tasks, drills, knowledge } = data
  const topicOf = (id: string) => tasks.find(t => t.questions.some(item => item.id === id))?.topic
    ?? drills.find(d => d.id === id)?.topic
  const path = new Map<string, { part?: string, view?: Search['view'] }>()
  for (const entry of origin ?? []) {
    const [id, part, source] = entry.split('@')
    if (id !== q && topicOf(id)) path.set(id, { part: part || undefined, view: source === 'bank' ? 'bank' : 'knowledge' })
  }
  const trail = [...path.keys()]
  const entries = trail.map(id => [id, path.get(id)?.part, path.get(id)?.view].join('@'))
  const original = trail.at(-1)
  const cockpit = search.fromCockpit
  const skillOrigin = cockpit && !cockpit.point && tasks.some(t =>
    t.subject === cockpit.s && t.topic === cockpit.tp && t.name === cockpit.sk)
  const catalogBack = cockpit && (skillOrigin ? cockpit.tp === topic : cockpit.point && cockpit.point === topic)
    ? '/subject/' + cockpit.s + '?fromCockpit=' + encodeURIComponent(JSON.stringify(cockpit)) : search.back
  const archiveContext = view === 'archive' || from === 'archive'
    ? { msub, mtopic, archiveFrom: search.archiveFrom ?? focus } : {}
  const context = { ...archiveContext, skill, detail, via, back: catalogBack, fromCockpit: cockpit }
  const resume = (index: number): Search => ({
    ...context,
    q: trail[index], focus: !index && from === 'archive' ? archiveContext.archiveFrom : trail[index], part: path.get(trail[index])?.part, topic: topicOf(trail[index]),
    view: index ? path.get(trail[index])?.view : from === 'today' ? undefined : from,
    ...(index ? { origin: entries.slice(0, index), from } : {}),
  })
  const returnTo: Search = original ? resume(trail.length - 1) : { ...context, view, topic,
    focus: view === 'bank' ? q ?? focus : view === 'archive' ? focus : undefined,
    part: view === 'archive' ? part : undefined }
  const source = task ?? drill
  const returnToCockpit = cockpit && !original && cockpit.s === source?.subject &&
    (cockpit.point ? cockpit.point === source.topic : skillOrigin && cockpit.tp === source.topic && cockpit.sk === source.name)
  const cockpitLabel = skillOrigin ? '返回学习证据' : '返回驾驶舱'
  const back = original ? '返回原题' : returnToCockpit ? cockpitLabel : view === 'bank' ? '返回题库' : view === 'knowledge' ? '返回考点' : view ? '返回学档' : '返回今日'
  const detailLink = (to: string, via?: string[], skill?: string) => ({
    to: '/knowledge/$topic' as const, params: { topic: to }, search: { back: catalogBack, skill, via },
    hash: skill ? 'practice' : '',
  })
  const destination = (next: Search) => next === returnTo && returnToCockpit
    ? { to: '/subject/$id' as const, params: { id: cockpit.s }, search: { fromCockpit: cockpit } }
    : next.detail && next.topic && next.view === 'knowledge' && !next.q && !next.origin
    ? detailLink(next.topic, next.via, next.skill)
    : next.view === 'archive' && !next.q
      ? archiveLink(next)
      : { to: '/' as const, search: next }
  const go = (next: Search) => navigate(destination(next))
  const alert = error === saveUnconfirmedMessage
    ? <div className="error">
      <p role="alert">{error}</p>
      <button type="button" disabled={busy} style={{ marginTop: 10 }} onClick={() => window.location.reload()}>重新加载</button>
    </div>
    : <p className="error" role="alert">{error}</p>
  if (question) {
    const { AnswerInput, Formula, Figure, Materials, Zoom, BankGraph, LineGraph, Prerequisite } = tools
    const { id, stage, parts, diagram, materials } = question
    const answer = current ?? question
    const { result, options } = answer
    const locked = current && parts?.slice(0, parts.indexOf(current)).some(p => p.result !== 'ok')
    const selectPart = (part: string, replace = false) =>
      navigate({ to: '.', search: { ...search, part }, replace })
    const help = (kind: string) => kind === 'answer' || (result && kind === 'hint')
      ? submit('me/items/' + id + '/events', { kind, part_id: partId })
      : submit('explain', { id, partId, mode: kind, attemptId: answer.attemptId })
    const index = task?.questions.findIndex(item => item.id === id)
    const next = !returnToCockpit && !view && index === 0 ? task?.questions[1] : undefined
    const correct = result === 'ok'
    const inToday = !returnToCockpit && !view && !original
    const planned = inToday && data.plan.items.some(item => item.id === id && item.kind !== 'review')
    const following = planned && correct && !pending
      ? data.plan.items.find(item => !item.done && item.id !== id && item.kind !== 'review') : undefined
    const check = knowledge.recommendations[id]
    const related = knowledge.topics.find(t => t.skills.some(s => s.drills.some(d => d.id === id)))
      ?? knowledge.topics.find(t => t.skills.some(s => s.name === task?.name))
    const useTopic = related && (view !== 'bank' || check)
    const recovery: Search = { ...context, view: useTopic ? 'knowledge' : 'bank', topic: related?.id, focus: id,
      origin: [...entries, [id, partId, view].join('@')], from: original ? from : view ?? 'today' }
    const name = task?.name ?? drill?.name
    const recoveryId = task?.recoveryId
    const exhausted = recoveryId === null || (drill && tasks.some(t =>
      t.topic === drill.topic && t.name === drill.name && t.recoveryId === null))
    const subject = task?.subject ?? drill?.subject
    const hasGraph = diagram || drill?.graph
    const optionFigures = new Set((parts ?? [question]).flatMap(p => p.options?.map(o => o.figure) ?? []))
    const choices = options?.map(o => {
      const choice = <label key={o.key}>
        <input type="radio" name="answer" disabled={correct} required={!correct} value={o.key}
          defaultChecked={answer.given === o.key}/><b>{o.key}</b><Formula text={o.text}/>
      </label>
      return o.figure ? <div key={o.key} className="picture-choice">
        {choice}
        <Figure material={materials?.find(m => m.id === o.figure)} label={'选项 ' + o.key + ' 的图'}/>
      </div> : choice
    })
    const nextRequired = pending ?? parts?.[0]
    const tab = (p: NonNullable<typeof panels>[number]) => {
      const result = parts?.find(a => a.id === p.id)?.result
      return <button type="button" key={p.id} data-part={p.id} disabled={busy}
        aria-pressed={panel === p} data-archive-target={view === 'archive' && part === p.id ? 'true' : undefined}
        onKeyDown={preventPartRepeat} onClick={() => selectPart(p.id)}>
        {p.label}{result === 'ok' ? ' ✓' : result ? ' · 待订正' : ''}
      </button>
    }
    const stem = <h1><Formula text={question.text}/></h1>
    const backLink = <Link className="back" {...destination(returnTo)}>‹ {back}</Link>
    // 共用舞台：来源与当前形态、真实可用的动作，阅读调节跨来源一致。
    const stageRef: QuestionRef = parseQuestionRef(id) ?? { source: 'item', id }
    const stageMode = panel && !panel.required ? 'preview' as const : correct ? 'review' as const : 'answer' as const
    const stageSubmit = stageMode === 'answer' ? 'grade' as const : undefined
    const stageHelp = stageMode === 'answer' && !(!result && question.firstAttempt)
      && (!result || answer.help !== 'step')
    const topicLink = (result === 'wrong' || (correct && !pending && view === 'bank' && task?.questions.some(q => !q.stage && q.id !== id))) && drill?.label !== '先修检查'
      ? <Link className="back topic-link" to="/" search={recovery}>{useTopic ? '补练相关考点' : '同技能练习'} ›</Link> : null
    // 返回与补练链接一并并入舞台条同一行，保持先返回、后补练的原顺序；补练链接
    // 原有的 float 右置在条内由并列排布承接，导航含义不变。学档条场景保持原布局。
    // 以片段作单个插槽传入，答错到订正的反馈切换只增删链接，不重挂返回控件。
    const stageLinks = archiveAccount ? null : <>{backLink}{topicLink}</>
    // 同题切问保留导航按钮和自然焦点，只按分问重建下方作答区。
    return <div key={JSON.stringify([user, revision, id])}>
      {archiveAccount ? <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12 }}>
        {backLink}
        {archiveAccount}
      </div> : null}
      {archiveAccount && topicLink}
      <PlayerStage of={stageRef} mode={stageMode} submit={stageSubmit} help={stageHelp} lead={stageLinks}>
      <article className={materials ? 'multiple illustrated' : hasGraph ? 'graph-question' : parts ? 'multiple' : undefined}>
        <strong>{subject && subjectNames[subject]}　/　{name}　/　{drill ? drill.label : stage ? stages[stage] : index ? '即时复测' : '练习'}
          <span className="item-title">{question.title.replace(/（原创.*?）$/, '')}</span>
        </strong>
        {materials ? <section className="conditions" aria-label="公共条件">{stem}
          <Materials items={materials} options={optionFigures} memberItem={student.nickname ? id : undefined}/>
        </section> : stem}
        {hasGraph && <Zoom label="题图">{diagram ? <BankGraph graph={diagram}/> : <LineGraph/>}</Zoom>}
        {parts && panels && panel && <>
          <fieldset className="parts" aria-label="切换分问">
            {panels.map((p, i) => !p.group ? tab(p) : panels.findIndex(a => a.group === p.group) === i &&
              <button type="button" key={p.id} disabled={busy} aria-current={p.group === panel.group}
                onKeyDown={preventPartRepeat} onClick={() => selectPart(p.id)}>{p.group}</button>)}
            {!!parts.length && <small>{pending ? '已完成 ' + parts.filter(p => p.result === 'ok').length + ' / ' + parts.length + ' 问' : '整题已完成'}</small>}
          </fieldset>
          {panel.group && <fieldset className="parts subparts" aria-label="切换子问">
            {panels.filter(p => p.group === panel.group).map(tab)}
          </fieldset>}
          <h2><Formula text={panel.ask}/></h2>
          {locked && <small>可先作答。完成前面的分问后可查看本问答案与讲解。</small>}
        </>}
        {panel && !panel.required ? <div className="read-only">
          <p>本页为说明，无需作答。</p>
          {nextRequired && <button type="button" onClick={() => selectPart(nextRequired.id)}>返回作答</button>}
        </div> : <Fragment key={partId}>
        {(result || answer.steps) && <section className={correct ? 'feedback ok' : 'feedback'} role="status">
          {result && <h3>{correct ? answer.corrected ? '已订正' : '答对了' : '再试一次'} · 你的答案是 {answer.given}</h3>}
          {answer.reason && <p>{answer.reason}</p>}
          {steps ? <>
            <p aria-live="polite"><Formula text={steps[step - 1]}/></p>
            {step === steps.length && answer.next && <small>{answer.next}</small>}
            <div className="step-nav">
              <button type="button" disabled={busy || step <= 1} onClick={() => submit('position', { id, partId, step: step - 1 })}>上一步</button>
              <span>第 {step} / {steps.length} 步</span>
              <button type="button" disabled={busy || step >= steps.length} onClick={() => submit('position', { id, partId, step: step + 1 })}>下一步</button>
            </div>
          </> : <ol>{answer.steps?.map(text => <li key={text}><Formula text={text}/></li>)}</ol>}
          {result && !locked && answer.help !== 'step' && <button type="button" disabled={busy}
            onClick={() => help('step')}>查看讲解</button>}
        </section>}
        {check && <Prerequisite check={check} busy={busy}
          onOpen={itemId => go({ ...recovery, q: itemId })}/>}
        {correct ? <div className="review-answer">
          {choices}
          {!pending && exhausted && <small>同技能暂无新题。可先回看讲解，等新题补充后再独立尝试。订正不计独立通过。</small>}
          {!pending && recoveryId && <button type="button" onClick={() => go({ ...recovery, q: recoveryId })}>
            独立练新题
          </button>}
          {!pending && task?.nextDrill && task.nextDrill !== id && !next &&
            <button type="button" onClick={() => go({ ...recovery, q: task.nextDrill })}>继续专项（还剩 {task.remaining} 题）</button>}
          <button type="button" onClick={() => pending ? selectPart(pending.id) : go(next ? { q: next.id } : returnTo)}>
            {pending ? (pending.result === 'wrong' ? '订正' : '继续') + pending.label : next ? next.stage ? stages[next.stage] : '换题复测' : back}
          </button>
        </div> : <form onSubmit={event => {
          event.preventDefault()
          const given = String(new FormData(event.currentTarget).get('answer')).trim()
          if (partId && part !== partId) void selectPart(partId, true)
          void grade(id, given)
        }}>
          {choices ?? <AnswerInput text={answer.textInput} given={answer.given} placeholder={answer.placeholder}/>}
          <button type="submit" disabled={busy}>{result ? '提交订正' : '提交答案'}</button>
          {!result && question.firstAttempt ? <small>请先独立作答，提交后可查看提示与讲解。</small>
            : (!result || answer.help !== 'step') && <div className="help">
            <button type="button" className="back" disabled={busy} onClick={() => help('hint')}>看提示</button>
            <button type="button" className="back" disabled={busy || locked} onClick={() => help('answer')}>看答案</button>
            <small>求助后仅计跟练</small>
          </div>}
        </form>}
        </Fragment>}
        {inToday && pending?.result === 'wrong' && pending.id !== partId && !correct &&
          <button type="button" className="today-next" onClick={() => selectPart(pending.id)}>订正{pending.label}</button>}
        {following && following.id !== next?.id &&
          <button type="button" className="today-next" onClick={() => go({ q: following.id })}>下一项 · {following.name} ›</button>}
        {data.feedback.firstTransfer?.itemId === id && <FirstTransfer award={data.feedback.firstTransfer}/>}
        {alert}
      </article>
      <footer><Formula text={question.provenance}/></footer>
      </PlayerStage>
    </div>
  }
  return <StudyHome key={user} data={data} view={paper ? 'paper' : subject ? 'subjects' : view ?? 'today'} busy={busy} error={error}
    focus={focus} msub={msub} mtopic={mtopic} userId={user} nickname={student.nickname} onMark={input => submit('me/state', input)}
    onArchiveFilter={(nextSubject, nextTopic) => navigate({ to: '/archive',
      search: { ...(nextSubject ? { msub: nextSubject } : {}), ...(nextTopic ? { mtopic: nextTopic } : {}) }, replace: true })}
    onView={page => go({ view: page })}
    onOpen={(id, part, anchor) => go({ q: id, view, part, ...(view === 'archive'
      ? { focus: anchor ?? 'mistakes', ...(msub ? { msub } : {}), ...(mtopic ? { mtopic } : {}) } : {}) })}
    onSettings={settings => submit('settings', settings)}
    onReset={() => {
      // 个人题图文存在本机、随重置一并清除：确认必须写明不可恢复且不影响其他学档。
      if (confirm('清除当前学档的作答、求助、考点标记、看课记录、学习时长和上次位置？本机当前学档的个人题及图片将一并删除，无法恢复，其他学档不受影响。每日计划预算和科目目标会保留。')) void submit('reset', {})
    }}
    identity={account}
  >
    {view === 'knowledge' && from === 'archive' && search.archiveFrom === 'dynamics' &&
      <Link className="back" {...archiveLink({ focus: 'dynamics', msub, mtopic })}>‹ 返回学档原位置</Link>}
    {report === 'news' ? <News/> : report ? <Parts from={report} user={user} data={data} api={api}/> :
    subject === 'all' ? <Subjects data={data}/> : subject ? <SubjectOverview
      key={JSON.stringify([subject, user, subject === 'math' && paper ? revision : null])}
      data={data} subject={subject} user={user} api={api} paper={paper}/> :
    view === 'bank' && search.lab ? <Workshop key={search.lab} id={search.lab} entries={data.activities}
      load={id => api(user, 'me/items/' + id)}
      send={(id, input) => api(user, 'me/items/' + id + '/attempts', input, revision)}
      onOpen={lab => go({ ...search, lab, focus: lab ? focus : labReturnFocus(data, search) })}/> :
    view === 'bank' ? <Bank data={data} focus={focus} busy={busy} onLab={lab => go({ ...search, lab })}
      onFocus={id => go({ ...search, focus: id })}
      onOpen={id => go(trail.includes(id) ? resume(trail.indexOf(id)) : { ...search, q: id })}
      onReturn={original ? () => go(returnTo) : undefined}/> : <Knowledge key={topic ?? ''} data={knowledge} topic={topic}
      origin={original} busy={busy} skill={skill} back={catalogBack} previous={via?.at(-1)}
      backLabel={skillOrigin && cockpit.tp === topic ? cockpitLabel : undefined}
      load={id => api(user, 'me/knowledge/' + encodeURIComponent(id))}
      onLesson={input => api(user, 'lesson', input, revision)}
      onTopic={(id, previous) => go({ ...archiveContext, view: 'knowledge', topic: id, detail: true, origin, from, back: catalogBack,
        via: previous ? via?.slice(0, -1) : [...(via ?? []), topic ?? knowledge.topics[0]?.id].filter(Boolean) })}
      onOpen={(id, part, targetSkill) => go(trail.includes(id) ? resume(trail.indexOf(id)) :
        { ...context, q: id, part, view: 'knowledge', topic, origin, from, skill: targetSkill ?? skill })}
      onReturn={() => go(returnTo)}/>}
  </StudyHome>
}
