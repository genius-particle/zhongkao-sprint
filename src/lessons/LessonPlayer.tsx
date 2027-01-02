import { subjectNames } from '../subject'
import { keyed } from '../keyed'
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import { Formula } from '../Formula'
import { AuthAssetImg, FigureBlock } from './LessonMedia'
import { InteractiveBoard } from './InteractiveBoard'
import { StepBoard } from './StepBoard'
import { hasSuggestion } from './suggestion'
import { wiringGiven, WiringBoard } from './WiringBoard'
import { PlayerStage } from '../player/PlayerStage'
import { lessonHelpActions } from '../../shared/runtime/player-ref.mjs'
import type { PreviewInput, WiringDraft, PartView, Group, PartState, LessonView, LessonPlayerActions } from './types'

const SUBJECT_NAME: Record<string, string> = subjectNames
const MODE_NAME: Record<PartView['mode'], string> = {
  choice: '选择作答', draw: '作图作答', text: '填空作答', value: '计算填空', 'explain-only': '推导讲解',
  'manual-review': '开放作答',
  wiring: '接线作答',
}

// 四选项 cases 专用布局的形状判据：整段仅一对 $，内容恰为一个 cases 方程组且总长简短。
// 只认形状不认内容，普通长文字选项、夹行内公式的选项与图选项都不会命中。
function isStandaloneShortCases(text: string): boolean {
  const t = text.trim()
  if (!t || t.length > 200 || !t.startsWith('$') || !t.endsWith('$')) return false
  const inner = t.slice(1, -1)
  return !inner.includes('$') && /^\s*\\begin\{cases\}[\s\S]*\\end\{cases\}\s*$/.test(inner)
}

function stepHeading(text: string, i: number, n: number) {
  const m = String(text || '').match(/^([^：:。，；！？\n]{1,12})[：:]/)
  if (m) return m[1]
  if (n <= 1 || i === 0) return '看什么'
  if (i === n - 1) return '得到什么'
  return '怎么走'
}

function statusBadge(st?: PartState, part?: PartView) {
  if (!st || !part) return ''
  if (part.mode === 'manual-review' && st.lastResult === 'pending') return '待核'
  if (part.answerable && st.lastResult === 'ok') return st.helped ? '对·助' : '对'
  if (part.answerable && st.lastResult === 'wrong') return '错'
  if (st.helped) return '助'
  return ''
}

function ManualResponse({ part, state, help, text, setText, busy, onSubmit, onHelp, showing, onReview }: {
  text: string, setText: (value: string) => void,
  part: PartView, state: PartState, help: ReturnType<typeof lessonHelpActions>, busy: boolean, onSubmit: LessonPlayerActions['onSubmit'],
  onHelp: (mode: 'step' | 'all' | 'answer') => Promise<void>, showing: boolean, onReview: () => void,
}) {
  const hint = useId()
  const valid = hasSuggestion(text)
  const pending = state.lastResult === 'pending'
  const changed = text !== state.lastGiven
  const ready = !busy && valid && changed
  return <form className="ll-answer ll-manual" onSubmit={event => {
    event.preventDefault()
    if (ready) void onSubmit(part.id, text)
  }}>
    <div className="ll-row">
      <span id={hint}>仅供自查或人工核对，不自动判分，不计入掌握。</span>
      {!pending && text && <span className="ll-meta" role="status">草稿尚未提交，仅在当前题目中保留</span>}
      {pending && <strong className="ll-pending" data-testid="manual-pending" role="status">
        {changed ? '上次提交待核，当前修改尚未提交' : '已保存，待核'}
      </strong>}
    </div>
    <label className="ll-input-label">我的建议
      <textarea className="ll-input" data-testid="manual-response" rows={3} maxLength={1024} disabled={busy}
        aria-describedby={hint} value={text} onChange={event => setText(event.target.value)}
        placeholder="写下具体想法或做法，可分行输入"/>
    </label>
    <div className="ll-row">
      <button className="ll-primary" type="submit" disabled={!ready}>{pending ? '提交修改' : '提交建议'}</button>
      <span className="ll-meta">{text.length}/1024</span>
      {text && !valid && <span className="ll-flag-note" role="status">请写下具体建议，不能只填标点或完成声明。</span>}
      {pending && changed && <button className="ll-btn" type="button" disabled={busy}
        onClick={() => setText(state.lastGiven ?? '')}>恢复上次提交</button>}
    </div>
    {pending && <details className="ll-manual-history" data-testid="manual-history">
      <summary>最近提交（{state.history.length} 条）</summary>
      <ol>{keyed(state.history).reverse().map(({ item, key }) => <li key={key}>
        <small><time dateTime={item.at}>{new Date(item.at).toLocaleString('zh-CN')}</time>
          {item.assisted ? ' · 求助后提交' : ''} · 待核</small>
        <p>{item.given}</p>
      </li>)}</ol>
    </details>}
    <div className="ll-row">
      {part.stepsUnlocked && !showing && <button type="button" className="ll-btn" disabled={busy}
        onClick={onReview}>回看讲解</button>}
      {help.manualSteps && <>
        <button type="button" className="ll-btn" disabled={busy}
          onClick={() => void onHelp('step')}>{part.stepsUnlocked ? '看下一步解析' : '逐步看解析'}</button>
        <button type="button" className="ll-btn" disabled={busy} onClick={() => void onHelp('all')}>展开完整过程</button>
      </>}
      {help.manualReference && <button type="button" className="ll-btn" disabled={busy}
        onClick={() => void onHelp('answer')}>查看参考例</button>}
    </div>
    {part.referenceAnswer !== undefined && <p className="ll-ref-answer"><b>参考例</b>　<Formula text={part.referenceAnswer}/></p>}
  </form>
}

type InputDraft = { draft: string, picked: string, editing: boolean }

// 在同一单题页查看样例时仅保留未提交的输入和定位，不缓存题面、答案或解锁状态。
export type LessonDraft = {
  scope: string, resumed: string, groups: Record<string, string>,
  inputs: Map<string, InputDraft>, drawings: Map<string, PreviewInput>,
  manual: Record<string, string>, wires: Record<string, WiringDraft>,
}

type PlayerProps = {
  savedDraft?: LessonDraft, onDraftConsumed?: () => void,
  selected?: string
  view: LessonView, busy: boolean, notice: string, actions: LessonPlayerActions,
  onShowSample?: (draft: LessonDraft) => void, allowSample?: boolean, score?: string | null, userId?: string,
}

export function LessonPlayer(props: PlayerProps) {
  const { view, userId } = props
  const scope = JSON.stringify([userId, view.id, view.progressKey || view.sourceSha256, view.revision])
  const { savedDraft, onDraftConsumed } = props
  useEffect(() => {
    if (savedDraft) onDraftConsumed?.()
  }, [savedDraft, onDraftConsumed])
  return <PlayerSession key={scope} {...props} scope={scope}
    savedDraft={savedDraft?.scope === scope ? savedDraft : undefined}/>
}

// 题干区尚未就绪的题图数量：请求在途的加载占位，或 blob 已就绪但 img 尚未解码完成的图。
function pendingStemMedia(stem: HTMLElement | null): number {
  if (!stem) return 0
  let pending = stem.querySelectorAll('[data-asset-status="loading"]').length
  stem.querySelectorAll<HTMLImageElement>('img[data-asset-status="ready"]').forEach(img => {
    if (!img.complete) pending++
  })
  return pending
}

function PlayerSession({ scope, savedDraft, selected, view, busy, notice, actions, onShowSample, allowSample = true, score, userId }: PlayerProps & { scope: string }) {
  // 未指定分问的历史项记住这次入题时的断点，后续求助回包不能改写它。
  const [resumed] = useState(() => savedDraft?.resumed ?? view.parts.find(p => p.id === view.position?.partKey)?.id ?? view.parts[0]?.id ?? '')
  const [partKey, setPartKey] = useState(selected ?? resumed)
  const [viewStep, setViewStep] = useState(() =>
    view.positions?.[partKey]?.step ?? (view.position?.partKey === partKey ? view.position.step : 0))
  const drawings = useRef(savedDraft?.drawings ?? new Map<string, PreviewInput>())
  const drafts = useRef(savedDraft?.inputs ?? new Map<string, InputDraft>())
  const input = savedDraft?.inputs.get(partKey)
  const [showExplain, setShowExplain] = useState(false)
  const [showReference, setShowReference] = useState(false)
  const [draft, setDraft] = useState(input?.draft ?? '')
  const [manualDrafts, setManualDrafts] = useState<Record<string, string>>(savedDraft?.manual ?? {})
  const [wireDrafts, setWireDrafts] = useState<Record<string, WiringDraft>>(savedDraft?.wires ?? {})
  const selection = useRef(0)
  const groupId = useId()
  const tabId = (group: Group) => groupId + '-' + encodeURIComponent(group.main)
  const [picked, setPicked] = useState(input?.picked ?? '')
  const [drawGiven, setDrawGiven] = useState('')
  const [drawReady, setDrawReady] = useState(false)
  const [editing, setEditing] = useState(input?.editing ?? false)
  const localSteps = useRef<Record<string, number>>(
    Object.fromEntries(Object.entries(view.positions ?? {}).map(([k, v]) => [k, v.step])))
  const groupMemory = useRef<Record<string, string>>(savedDraft?.groups ?? {})
  const examRef = useRef<HTMLDivElement>(null)
  const practiceRef = useRef<HTMLHeadingElement>(null)
  const stemRef = useRef<HTMLDivElement>(null)
  const answerRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLElement>(null)
  // 题干图还没就绪时切问：记录目标主问标签的视口位置，供图加载挤动布局后校正。
  const stemAnchor = useRef<{ main: string, top: number, part: string } | null>(null)
  const unmounted = useRef(false)

  // 记录各主问最近选中的子项，切走再回来仍停在原主问子项。
  useEffect(() => {
    const g = view.groups.find(grp => grp.items.some(it => it.partKey === partKey))
    if (g) groupMemory.current[g.main] = partKey
  }, [partKey, view.groups])

  // 同步外部新拉取的步位记录（如刷新/求助返回），不覆盖本组件刚选择的步。
  useEffect(() => {
    const incoming = Object.fromEntries(Object.entries(view.positions ?? {}).map(([k, v]) => [k, v.step]))
    localSteps.current = { ...incoming, ...localSteps.current }
  }, [view.positions])

  const cur = view.parts.find(p => p.id === partKey) ?? view.parts[0]
  const curState = cur ? view.state[cur.id] : undefined
  const isEditing = cur?.wiring ? Object.hasOwn(wireDrafts, cur.id) : editing
  const solvedView = Boolean(cur && curState?.solved && curState.lastResult === 'ok' && !isEditing)

  useEffect(() => {
    if (view.completionEventCount > 0) {
      window.dispatchEvent(new CustomEvent('cw:complete', { detail: { lessonId: view.id, count: view.completionEventCount } }))
    }
  }, [view.completionEventCount, view.id])

  // 卸载（含换题）后，切问用的 rAF 不再回写滚动位置。
  useEffect(() => () => { unmounted.current = true }, [])

  // 题干图还没就绪时切了主问/子项：图其后加载完成会挤动下方布局，可能把刚选的主问
  // 与子项挤出视窗。图加载完成或失败时检查一次：主问标签和子项行都还在视窗内就不动
  // 滚动，被挤出时才把视口校正回切换时记录的位置。用户已滚动（含点看题干）、换题、
  // 卸载后不再调整；初次打开与图已就绪的切换不进入这里。检查只在题干图 load/error
  // 时触发，不用定时器，不改图片尺寸或布局常态。
  useLayoutEffect(() => {
    const root = rootRef.current
    const stem = stemRef.current
    const anchor = stemAnchor.current
    if (!root || !stem || anchor?.part !== partKey) return
    const tabSel = `[data-main-group="${CSS.escape(anchor.main)}"]`
    const anchorTop = anchor.top
    let lastY = window.scrollY
    let stopped = false
    const inView = (el: HTMLElement) => {
      const r = el.getBoundingClientRect()
      return r.top >= 0 && r.bottom <= window.innerHeight
    }
    const onStemMedia = () => {
      if (stopped) return
      const tab = root.querySelector<HTMLElement>(tabSel)
      if (!tab || Math.abs(window.scrollY - lastY) > 0.5) return stop()
      const subs = root.querySelector<HTMLElement>('.ll-subs')
      // 还都在视窗内就不动；分批到图时下一张加载后会再检查。
      if (inView(tab) && (!subs || inView(subs))) {
        if (pendingStemMedia(stem) === 0) stop()
        return
      }
      const delta = tab.getBoundingClientRect().top - anchorTop
      if (Math.abs(delta) > 1) {
        window.scrollTo({ top: window.scrollY + delta, behavior: 'instant' })
        lastY = window.scrollY
      }
      if (pendingStemMedia(stem) === 0) stop()
    }
    const stop = () => {
      if (stopped) return
      stopped = true
      stem.removeEventListener('load', onStemMedia, true)
      stem.removeEventListener('error', onStemMedia, true)
    }
    stem.addEventListener('load', onStemMedia, true)
    stem.addEventListener('error', onStemMedia, true)
    return stop
  }, [partKey])

  // 同一题浏览器前进、后退只改当前分问。服务端回包更新断点时不抢走当前选择。
  const restoreSelection = useEffectEvent((key?: string) => switchTo(key ?? resumed, false))
  useLayoutEffect(() => { restoreSelection(selected) }, [selected])

  if (!cur) return <section className="ll-root" role="status">本题没有可展示的原解析分问。</section>

  const wireDraft: WiringDraft = (!solvedView && Object.hasOwn(wireDrafts, cur.id) && wireDrafts[cur.id]) ||
    (cur.wiring && curState?.lastGiven ? JSON.parse(curState.lastGiven) : { wires: [] })
  const givenNow = cur.wiring ? wiringGiven(cur.wiring, wireDraft)
    : cur.mode === 'choice' ? picked : cur.mode === 'draw' ? drawGiven : draft
  const wiringBoard = cur.wiring && <WiringBoard key={cur.id} board={cur.wiring} draft={wireDraft}
    frozen={busy || solvedView} userId={userId} update={d => setWireDrafts(old => ({ ...old, [cur.id]: d }))}/>
  const activeGroup = view.groups.find(g => g.items.some(it => it.partKey === cur.id)) ?? view.groups[0]
  const slotInfo = /^(math|physics|chemistry)\/(\d+)\/(\d+)$/.exec(view.slot ?? '')
  const slotTitle = slotInfo
    ? `${slotInfo[2]} 年${SUBJECT_NAME[slotInfo[1]]} · 第 ${Number(slotInfo[3])} 题`
    : (view.source.exam || view.title)
  const exam = view.originalExam
  const transcriptNote = exam ? '配套练习非精确照录' : '非精确照录'
  const points = score ?? view.score
  const sourceShort = '真题研习'
  const stepList = cur.steps ?? []
  const hasSteps = cur.totalSteps > 0
  const canRequestReference = cur.hasReferenceAnswer && cur.referenceAnswer === undefined
  const explaining = showExplain && Boolean(curState?.unlockedSteps)
  const help = lessonHelpActions({
    mode: cur.mode, answerable: cur.answerable, exam: Boolean(exam), solvedView, explaining,
    lastResult: curState?.lastResult ?? null, hasSteps, canRequestReference,
    stepsUnlocked: curState?.unlockedSteps ?? 0, totalSteps: cur.totalSteps,
  })
  const reference = cur.mode !== 'manual-review' && cur.referenceAnswer !== undefined
    ? <p className="ll-ref-answer"><b>参考答案</b>　<Formula text={cur.referenceAnswer}/></p> : null
  const safeStep = Math.max(0, Math.min(Math.max(0, stepList.length - 1), viewStep))
  // 图选项去重（通用条件）：当前选择单元的选项引用了题干图时，题干不再重复渲染同一张图；
  // 答对收起选项后（solvedView）恢复题干图供回看。其他题干图与非选择题不受影响。
  const optionFigureIds = cur.mode === 'choice' && !solvedView
    ? new Set((cur.options ?? []).map(o => o.figure).filter((x): x is string => typeof x === 'string'))
    : new Set<string>()
  const stemFigures = view.stem.figures.filter(f => !optionFigureIds.has(f.id))
  const hasFigureOptions = cur.mode === 'choice' && (cur.options ?? []).some(o => o.figure)
  // 仅当四个选项全是简短、独立、单段 KaTeX cases 方程组且无图时才用专用两列布局类；
  // 其他一切普通选项一律单列全宽（含文中夹公式的长文字），不按题号或年份特判。
  const shortCasesOptions = cur.mode === 'choice' && (cur.options?.length ?? 0) === 4 && !hasFigureOptions
    && (cur.options ?? []).every(o => isStandaloneShortCases(o.text))

  function openSample() {
    const inputs = new Map(drafts.current)
    inputs.set(partKey, { draft, picked, editing })
    onShowSample?.({ scope, resumed, inputs, drawings: new Map(drawings.current),
      manual: manualDrafts, wires: wireDrafts, groups: { ...groupMemory.current } })
  }

  function switchTo(nextKey: string, updateUrl = true) {
    if (nextKey === partKey) return
    // 题干图还没就绪时切问：记下目标主问标签此刻的视口位置，图加载挤动布局后若把
    // 刚选的主问或子项挤出视窗，再按这个位置校正。测量在点击任务内同步完成，不受
    // 其后图加载影响；图已就绪的切换不记录。
    const targetGroup = view.groups.find(g => g.items.some(it => it.partKey === nextKey))
    const targetTab = targetGroup && pendingStemMedia(stemRef.current) > 0
      ? rootRef.current?.querySelector<HTMLElement>(`[data-main-group="${CSS.escape(targetGroup.main)}"]`)
      : null
    stemAnchor.current = targetGroup && targetTab
      ? { main: targetGroup.main, top: targetTab.getBoundingClientRect().top, part: nextKey } : null
    selection.current++
    localSteps.current[partKey] = viewStep
    const y = window.scrollY
    setPartKey(nextKey)
    setShowExplain(false)
    setShowReference(false)
    setViewStep(localSteps.current[nextKey] ?? view.positions[nextKey]?.step ?? 0)
    drafts.current.set(partKey, { draft, picked, editing })
    const saved = drafts.current.get(nextKey)
    setDraft(saved?.draft ?? ''); setPicked(saved?.picked ?? '')
    setDrawGiven(''); setDrawReady(false)
    setEditing(saved?.editing ?? false)
    if (updateUrl) actions.onSwitchPart(nextKey)
    // 期间用户已滚动（含点看题干）或本组件已卸载时，不再回写切换前的滚动位置。
    requestAnimationFrame(() => {
      if (unmounted.current || Math.abs(window.scrollY - y) > 0.5) return
      window.scrollTo({ top: y })
    })
  }

  function onMainGroup(g: Group) {
    const remembered = groupMemory.current[g.main]
    const target = remembered && g.items.some(it => it.partKey === remembered) ? remembered : g.items[0].partKey
    switchTo(target)
  }

  async function submitManual(key: string, text: string) {
    const next = await actions.onSubmit(key, text)
    if (next?.state[key]?.lastGiven === text) {
      setManualDrafts(current => {
        if (current[key] !== text) return current
        const drafts = { ...current }
        delete drafts[key]
        return drafts
      })
    }
    return next
  }

  async function submitPart() {
    if (busy || !givenNow.trim() || !cur) return
    // 作图题须实际作画且预览已落定（不在途、未失败）才可提交；未作画/复位后/预览未定禁提交。
    if (cur.mode === 'draw' && !drawReady) return
    const selected = selection.current
    const res = await actions.onSubmit(cur.id, givenNow)
    if (!res || res.notice || res.state[cur.id]?.lastGiven !== givenNow) return
    if (cur.mode === 'draw' && res.state[cur.id]?.lastResult === 'ok') drawings.current.delete(cur.id)
    if (cur.wiring && res.state[cur.id].lastResult === 'ok') {
      setWireDrafts(current => {
        if (current[cur.id] !== wireDraft) return current
        const updated = { ...current }
        delete updated[cur.id]
        return updated
      })
    }
    if (selection.current !== selected) return
    if (res.state[cur.id]?.lastResult === 'ok') {
      setShowReference(false)
      setShowExplain(false); setEditing(false); setDraft(''); setPicked('')
    } else if (res.state[cur.id]?.lastResult === 'wrong') {
      setDraft(res.state[cur.id].lastGiven ?? draft)
      setPicked(res.state[cur.id].lastGiven ?? picked)
    }
  }

  async function doHelp(mode: 'step' | 'all' | 'answer') {
    if (busy || (mode === 'answer' ? !canRequestReference : !hasSteps)) return
    const selected = selection.current
    const before = curState?.unlockedSteps ?? 0
    const res = await actions.onHelp(cur.id, mode)
    if (!res || selection.current !== selected) return
    if (mode === 'answer') {
      if (cur.mode !== 'manual-review') setShowReference(!explaining)
      if (exam) requestAnimationFrame(() => {
        if (selection.current === selected) rootRef.current?.querySelector('.ll-ref-answer')?.scrollIntoView({ block: 'nearest' })
      })
      return
    }
    setShowReference(false)
    setShowExplain(true)
    const nowCount = res.state[cur.id]?.unlockedSteps ?? before
    const nextStep = mode === 'step' && before === 0 ? 0 : Math.max(0, nowCount - 1)
    setViewStep(nextStep)
    localSteps.current[cur.id] = nextStep
  }

  async function selectStep(i: number) {
    localSteps.current[cur.id] = i
    setViewStep(i)
    await actions.onSelectStep(cur.id, i)
  }

  return <section className="ll-root" ref={rootRef} data-testid="legacy-lesson" data-lesson-id={view.id}>
    <div className="ll-topline">
      <span className="ll-badge">{sourceShort}</span>
      {view.flagLabels.map(f => <span key={f} className="ll-badge ll-badge-flag">{exam && '配套练习 · '}{f}</span>)}
      <span className="ll-slot-name">{slotTitle}</span>
      {points && <span> · {points} 分</span>}
      <span className="ll-cur"> · 当前：{cur.unitLabel}{view.isSingle ? '' : `（${cur.stepLabel}）`}</span>
    </div>
    <PlayerStage of={{ source: 'lesson', id: view.id }}
      mode={solvedView ? 'review' : !cur.answerable ? 'preview' : 'answer'}
      submit={solvedView || !cur.answerable ? undefined : cur.mode === 'manual-review' ? 'self' : 'grade'}
      help={help.any}>
    {exam ? <>
      <div className="ll-exam" ref={examRef}>
        <div className="ll-exam-bar">
          <strong>原卷题面</strong>
          <span>点图放大{exam.images.length > 1 && ' · 共 ' + exam.images.length + ' 张'}</span>
          <button type="button" className="ll-btn" onClick={() => practiceRef.current?.focus()}>去做分问 ↓</button>
        </div>
        {exam.images.map(image => <div className="ll-exam-sheet" key={image.assetRef}
          style={{ aspectRatio: image.width + ' / ' + image.height }}>
          <AuthAssetImg assetRef={image.assetRef} alt={image.alt} userId={userId}/>
        </div>)}
      </div>
      <h3 className="ll-practice-title" tabIndex={-1} ref={practiceRef}>配套练习与解析</h3>
      <p className="ll-meta">下方练习可能拆问或改写，请按各分问的条件作答。答案与讲解对应配套练习。</p>
    </> : <p className="ll-meta">仅有配套解析，原卷题面缺失。以下练习可能拆问或改写。</p>}
    <p className="ll-statusline" data-testid="lesson-statusline">
      {view.requiredCount > 0 && <>已答对 {view.doneCount}/{view.requiredCount} · </>}
      {Boolean(view.manualReviewCount) && <>开放作答 {view.pendingCount}/{view.manualReviewCount} 待核</>}
      {(!view.manualReviewCount || view.requiredCount > 0) && <>{view.manualReviewCount ? ' · ' : ''}求助或看讲解后的答对不算独立做对</>}
      {view.exactTranscript === false && <> · <span className="ll-flag-note">{transcriptNote}</span></>}
    </p>
    <details className="ll-source-details">
      <summary>来源与记录说明</summary>
      <p className="ll-meta" data-source-detail="1">
        来源 {view.source.exam?.replace(/(?:私有|本机)校订/g, '校订')}
        {view.source.author
          ? (view.source.attributionAuthor ? ` · 原题署名 ${view.source.author}` : ` · ${view.source.author}`)
          : ''} · 修订 {view.sourceSha256.slice(0, 8)}
        {view.exactTranscript === false && <span className="ll-flag-note"> · {transcriptNote}（{view.flagLabels.join('、')}）</span>}
      </p>
      <p className="ll-meta" data-source-detail="1">
        {view.flags.includes('cross-item-adapted') && '本题的配套练习为真题改编。'}
        配套解析的题目可能拆问或改写，学习记录单独保存。求助或看讲解后的答对不计独立掌握，也不与自编样例成绩合并。
      </p>
    </details>

    <div className="ll-source-actions">
      <button type="button" className="ll-btn" onClick={() => (examRef.current ?? stemRef.current)?.scrollIntoView({ block: 'start' })}>{exam ? '看原题' : '看题干'}</button>
      {allowSample && <button type="button" className="ll-btn" disabled={busy} onClick={openSample}>查看自编样例（单独入口）</button>}
    </div>

    <div className="ll-stem" ref={stemRef}>
      {exam ? <details className="ll-practice-stem">
        <summary>查看配套练习题干</summary>
        <div className="ll-stem-text"><Formula text={view.stem.text}/></div>
      </details> : <div className="ll-stem-text"><Formula text={view.stem.text}/></div>}
      {stemFigures.length > 0 && <div className="ll-figs">
        {stemFigures.map(f => <FigureBlock key={f.id} fig={f} userId={userId}/>)}
      </div>}
    </div>

    {!view.isSingle && <div className="ll-groups" role="tablist" aria-label="原题主问">
      {view.groups.map((g, index) => {
        const on = activeGroup?.main === g.main
        return <button key={g.main} type="button" role="tab" data-main-group={g.main} aria-selected={on}
          id={tabId(g)} aria-controls={groupId} tabIndex={on ? 0 : -1}
          onKeyDown={event => {
            const count = view.groups.length
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1
              : event.key === 'ArrowLeft' ? (index + count - 1) % count
              : event.key === 'ArrowRight' ? (index + 1) % count : undefined
            if (next === undefined) return
            event.preventDefault()
            const target = view.groups[next]
            document.getElementById(tabId(target))?.focus()
            if (next !== index) onMainGroup(target)
          }}
          className={on ? 'll-tab ll-on' : 'll-tab'} onClick={() => onMainGroup(g)}>{g.main}</button>
      })}
    </div>}
    <div {...(!view.isSingle && activeGroup && {
      id: groupId, role: 'tabpanel', 'aria-labelledby': tabId(activeGroup),
    })}>
    {!view.isSingle && activeGroup && activeGroup.items.length > 1 && <nav className="ll-subs" aria-label="问内作答与讲解单元">
      {activeGroup.items.map(it => {
        const p = view.parts.find(x => x.id === it.partKey)
        const on = it.partKey === cur.id
        return <button key={it.partKey} type="button" data-sub-key={it.partKey} aria-pressed={on} className={on ? 'll-chip ll-on' : 'll-chip'}
          onClick={() => switchTo(it.partKey)}>
          <span>{it.chip}</span>
          {p && statusBadge(view.state[p.id], p) && <small> {statusBadge(view.state[p.id], p)}</small>}
        </button>
      })}
    </nav>}

    <div className="ll-part-head" data-current-part={cur.id} data-part-mode={cur.mode}>
      <b>{cur.unitLabel}</b>
      <span className="ll-mode-tag">{MODE_NAME[cur.mode]}{cur.multi ? '（多选）' : ''}</span>
      {curState?.helped && <span className="ll-meta">已求助/看讲解</span>}
      {curState?.independentOk && <span className="ll-ok-note">独立做对过</span>}
    </div>
    {cur.ask && <p className="ll-ask" data-current-ask="1"><Formula text={cur.ask}/></p>}
    {cur.extraConditions && cur.extraConditions.length > 0 && <div className="ll-extra-conditions" data-extra-conditions="1">
      {keyed(cur.extraConditions).map(({ item: cond, key }) => <p key={key} className="ll-extra-condition"><Formula text={cond}/></p>)}
    </div>}

    <div ref={answerRef} className="ll-answer-anchor">
      {cur.disputedCondition && <div className="ll-extra-conditions" role="note">
        <p className="ll-extra-condition"><b>条件待核</b>　{cur.disputedCondition}</p>
        <p className="ll-extra-condition">作答会保存，暂不计入独立掌握。</p>
      </div>}
      {cur.mode === 'manual-review' ? <ManualResponse
        key={cur.id}
        text={manualDrafts[cur.id] ?? curState?.lastGiven ?? ''}
        setText={value => setManualDrafts(old => ({ ...old, [cur.id]: value }))}
        part={cur} state={view.state[cur.id]} help={help} busy={busy} onSubmit={submitManual}
        onHelp={doHelp} showing={showExplain} onReview={() => setShowExplain(true)}/>
        : solvedView ? <div className="ll-done-box">
        <p className="ll-ok-note" role="status">{curState?.helped ? '订正后答对（求助后通过不计独立掌握）' : '回答正确'}{!cur.wiring && <> · 作答 {curState?.lastGiven}</>}</p>
        {wiringBoard}
        <div className="ll-row">
          {view.parts.indexOf(cur) < view.parts.length - 1
            ? <button type="button" className="ll-primary" disabled={busy}
              onClick={() => switchTo(view.parts[view.parts.indexOf(cur) + 1].id)}>下一问/下一单元</button>
            : <button type="button" className="ll-primary" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>回到本题顶部</button>}
          {cur.stepsUnlocked && <button type="button" className="ll-btn" onClick={() => setShowExplain(!showExplain)}>
            {showExplain ? '收起讲解' : '展开讲解'}</button>}
          <button type="button" className="ll-btn" onClick={() => {
            if (cur.wiring) setWireDrafts(old => ({ ...old, [cur.id]: { wires: [] } }))
            setShowExplain(false); setShowReference(false)
            setEditing(true); setDraft(''); setPicked('')
            setDrawGiven(''); setDrawReady(false)
          }}>重做本题</button>
        </div>
      </div> : cur.answerable ? <form className="ll-answer" onSubmit={e => { e.preventDefault(); void submitPart() }}>
        {wiringBoard}
        {cur.mode === 'choice' && <fieldset className={hasFigureOptions ? 'll-options ll-options-grid'
          : shortCasesOptions ? 'll-options ll-options-cases' : 'll-options'}
          aria-label="选项">
          {(cur.options ?? []).map(o => {
            const on = picked.includes(o.key)
            const optFig = o.figure ? view.stem.figures.find(f => f.id === o.figure) : undefined
            const optFigLabel = optFig && !optFig.alt.trim()
              ? '选项' + o.key + (o.text.trim() ? '：' + o.text : '') : undefined
            return <div key={o.key} className="ll-opt-wrap">
              {cur.multi ? <button type="button" aria-pressed={on} disabled={busy} className={on ? 'll-opt ll-on' : 'll-opt'}
                onClick={() => setPicked(old => old.includes(o.key) ? old.replace(o.key, '') : old + o.key)}>
                <b>{o.key}</b>　<Formula text={o.text}/>
              </button> : <label className={on ? 'll-opt choice-radio ll-on' : 'll-opt choice-radio'}>
                <input type="radio" name={groupId} value={o.key} checked={on} disabled={busy}
                  onChange={() => setPicked(o.key)}/>
                <b>{o.key}</b>　<Formula text={o.text}/>
              </label>}
              {optFig && <div className="ll-opt-fig"><FigureBlock fig={optFig} userId={userId} altLabel={optFigLabel}/></div>}
            </div>
          })}
        </fieldset>}
        {(cur.mode === 'text' || cur.mode === 'value') && <label className="ll-input-label">我的作答
          <input className="ll-input" type="text" value={draft} maxLength={128} disabled={busy}
            placeholder={cur.placeholder || '填写答案'} aria-label="我的作答" onChange={e => setDraft(e.target.value)}/>
          {cur.mode === 'value' && <small className="ll-input-hint">{cur.scientificNotation
            ? '用科学记数法作答：写成 a×10^n 或 a*10^n，a 为 1≤|a|<10 的普通十进制数，n 为可带正负号的整数。'
            : cur.literalReading
              ? '只填数字和小数点，不写单位或算式。整数前和小数末尾可以补零。'
              : '只填表达式。√ 后紧接正整数，平方可写 ² 或 ^2。'}</small>}
        </label>}
        {cur.mode === 'draw' && <InteractiveBoard key={cur.id} partKey={cur.id}
          initialDraft={drawings.current.get(cur.id)} onPreview={(key, input) => {
            drawings.current.set(key, input)
            return actions.onPreview(key, input)
          }}
          frozen={false} onDrawGiven={(json, ready) => { setDrawGiven(json); setDrawReady(ready) }}/>}
        {curState?.lastResult === 'wrong' && <p className="ll-wrong-note" role="status">
          {hasSteps ? '还没答对，可先重试，也可看本问关键讲解（求助不计独立掌握）。'
            : cur.hasReferenceAnswer ? '还没答对，可以重试。查看参考答案后不计独立掌握。' : '还没答对，请检查后重试。'}
        </p>}
        <div className="ll-row">
          <button type="submit" className="ll-primary" disabled={busy || !givenNow.trim() || (cur.mode === 'draw' && !drawReady)}>
            {busy ? '判分中…' : curState?.lastResult === 'wrong' ? '重试提交' : '提交答案'}</button>
          {help.keySteps && <button type="button" className="ll-btn" disabled={busy}
            onClick={() => void doHelp('step')}>查看当前问关键步骤</button>}
        </div>
        {(exam || curState?.lastResult === 'wrong') && (hasSteps || canRequestReference) && <div className="ll-row ll-sub-actions">
          {help.answerSteps && <button type="button" className="ll-btn" disabled={busy} onClick={() => void doHelp('all')}>展开完整过程</button>}
          {help.answerReference && <button type="button" className="ll-btn" disabled={busy} onClick={() => void doHelp('answer')}>查看参考答案</button>}
        </div>}
      </form> : <div className="ll-explain-only">
        {exam && cur.mode === 'explain-only' ? <div className="ll-manual">
          <label className="ll-input-label">我的推导（选填）
            <textarea key={cur.id} className="ll-input" rows={4} autoComplete="off"
              value={manualDrafts[cur.id] ?? ''} onChange={event => {
                const value = event.currentTarget.value
                setManualDrafts(previous => ({ ...previous, [cur.id]: value }))
              }}/>
          </label>
          <p className="ll-meta">草稿仅在本题页面保留，不自动判分，不计入掌握。写完可查看原解析，自行对照。</p>
        </div> : <p className="ll-meta">{hasSteps ? '本单元为推导/讲解参考，无需提交作答，可按步查看原解析。' : '本单元无需提交作答。'}</p>}
        <div className="ll-row">
          {help.explainSteps && <>
            <button type="button" className="ll-primary" disabled={busy}
              onClick={() => void doHelp('step')}>{curState?.unlockedSteps ? '看下一步解析' : '逐步看解析'}</button>
            <button type="button" className="ll-btn" disabled={busy} onClick={() => void doHelp('all')}>展开完整过程</button>
          </>}
          {help.explainReference && <button type="button" className="ll-btn" disabled={busy}
            onClick={() => void doHelp('answer')}>查看参考答案</button>}
        </div>
      </div>}
    </div>

    {notice && <p className="ll-notice" role="status">{notice}</p>}

    {reference && !explaining && <div className="ll-reference">
      <button type="button" className="ll-btn" aria-expanded={showReference}
        onClick={() => setShowReference(open => !open)}>{showReference ? '收起参考答案' : '查看参考答案'}</button>
      {showReference && reference}
    </div>}
    {explaining && curState && <section className="ll-explain" aria-label="当前分问讲解">
      <div className="ll-row ll-explain-bar">
        <b>本单元讲解（已解锁 {curState.unlockedSteps}/{cur.totalSteps} 步）</b>
        <button type="button" className="ll-btn" onClick={() => (examRef.current ?? stemRef.current)?.scrollIntoView({ block: 'start' })}>{exam ? '看原题' : '看题干'}</button>
        <button type="button" className="ll-btn" disabled={busy} onClick={() => {
          const y = window.scrollY
          setShowExplain(false)
          void selectStep(safeStep)
          requestAnimationFrame(() => window.scrollTo({ top: y }))
        }}>收起讲解</button>
        {cur.answerable && <button type="button" className="ll-btn" disabled={busy} onClick={() => {
          setShowExplain(false)
          requestAnimationFrame(() => answerRef.current?.scrollIntoView({ block: 'center' }))
        }}>回到作答</button>}
      </div>
      {reference}
      {stepList.length > 0 && <>
        <fieldset className="ll-step-tabs" aria-label="讲解步骤">
          {stepList.map((s, i) => <button key={s.index} type="button" disabled={busy} data-step-index={i} aria-current={i === safeStep ? 'step' : undefined}
            className={i === safeStep ? 'll-step-btn ll-on' : 'll-step-btn'} onClick={() => void selectStep(i)}>
            <b>{i + 1}</b> <small>{stepHeading(s.say, i, cur.totalSteps)}</small>
          </button>)}
        </fieldset>
        {cur.hasBoard && cur.stepsUnlocked && stepList[safeStep] &&
          <StepBoard key={JSON.stringify([userId, view.id, cur.id, safeStep])} partKey={cur.id} step={stepList[safeStep]} actions={actions}/>}
        {stepList[safeStep] && <div className="ll-say"><Formula text={stepList[safeStep].say}/></div>}
      </>}
      <div className="ll-row">
        <button type="button" className="ll-btn" disabled={busy || safeStep === 0}
          onClick={() => void selectStep(Math.max(0, safeStep - 1))}>上一步讲解</button>
        <span className="ll-meta">{stepList.length ? safeStep + 1 : 0}/{cur.totalSteps}</span>
        {safeStep < curState.unlockedSteps - 1
          ? <button type="button" className="ll-btn" disabled={busy}
            onClick={() => void selectStep(Math.min(curState.unlockedSteps - 1, safeStep + 1))}>下一步讲解</button>
          : help.explainingSteps
            ? <button type="button" className="ll-btn" disabled={busy} onClick={() => void doHelp('step')}>看下一步解析</button>
            : <span className="ll-meta">已到本单元末步</span>}
      </div>
      {help.explainingReference &&
        <div className="ll-row"><button type="button" className="ll-btn" disabled={busy}
          onClick={() => void doHelp('answer')}>展开参考答案</button></div>}
    </section>}
    </div>
    </PlayerStage>
  </section>
}
