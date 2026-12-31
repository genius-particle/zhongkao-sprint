import { useRefresh } from './useRefresh'
import { Link, Navigate, useLocation, useNavigate } from '@tanstack/react-router'
import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import tags from '../catalog/exam-tags.json'
import { questionHits, scoreSummary } from '../catalog/exams.mjs'
import { readOrigin, type Origin } from './cockpitOrigin'
import type { PaperTarget } from './routeSearch'
import type { CockpitData } from './Cockpit'
import { PaperPractice, PaperReader } from './PaperPractice'
import { lazyView } from './lazyView'
import './exams.css'

const LegacyLessonView = lazyView(() => import('./LegacyLessonView').then(m => m.default))
const MathPaper = lazyView(() => import('./MathPaper').then(m => m.MathPaper))
const SciencePaper = lazyView(() => import('./SciencePaper').then(m => m.SciencePaper))

declare module '@tanstack/react-router' {
  interface HistoryState {
    previewPaper?: boolean
  }
}

type Point = CockpitData['points'][string]
type OpenDoc = (hash: string) => void
type Slot = {
  number: number, score: string | null, hasFig: boolean, topics: string[], selfTests: string[],
  figDefaultOpen: boolean, sample?: string, legacyLesson?: { id: string, originalExam?: true }
}
export type Paper = { year: number, slots: Slot[] }

function scoreText(q: Slot) {
  return q.score ? q.score + ' 分' : '未单列分值'
}

function reference(info: CockpitData, point: Point) {
  const keys: string[] = tags[info.subject].books
  if (keys.includes(point.card + '|' + point.vol)) return point.vol + ' · ' + point.card
  if (keys.includes(point.card + '|')) return point.card
}

const homework: Record<string, string> = {
  数与式: '把两个不同的正整数分别代入 3(x+2) 和 3x+6，再用分配律说明两式为何相等。',
  方程与不等式: '商店满 50 元减 8 元，每本笔记本 6 元。至少买几本才能享受优惠？列出不等式。',
  函数: '在同一坐标系画出 y=2x 和 y=2x−3。比较两条直线与 y 轴的交点。',
  图形的性质: '画一个边长分别为 3、4、5 的三角形，判断最长边所对角的大小并说明理由。',
  图形的变化: '将点 (2, 3) 先关于 y 轴对称，再向右平移 5 个单位。交换两步后结果相同吗？',
  统计与概率: '掷一枚均匀硬币 20 次，记录正面的频率。它一定等于正面朝上的概率吗？',
  '九上 · 实验与探究': '如何比较两种材料的吸水能力？列出一个自变量、两个控制变量和一个可测指标。',
  '九下 · 实验与探究': '要探究铁生锈是否需要水，怎样设置对照组？写明需要保持不变的条件。',
  '九上 · 空气、水与能源': '用分子的观点比较冰融化和水通电分解，哪种变化会产生新分子？',
  '九下 · 酸碱盐与生活': '从物质类别和用途两个角度，比较食盐与小苏打。',
  '九上 · 变化与方程式': '写出水通电分解的方程式，并数出反应前后两种原子的个数。',
  '九下 · 变化与方程式': '写出盐酸和氢氧化钠反应的方程式，指出生成的盐。',
  '九上 · 组成与化学用语': '写出水与过氧化氢的化学式，比较每个分子中的原子种类和个数。',
  '九下 · 金属与溶液': '一杯食盐水蒸发少量水后没有晶体析出。比较蒸发前后的溶质质量和质量分数。',
}

export function examTest(info: CockpitData, id: string) {
  for (const { year, slots } of info.papers) {
    const q = slots.find(s => s.selfTests.includes(id))
    if (q?.sample) return {
      path: 'me/papers/' + [info.subject, year, q.number].join('/'), eager: q.figDefaultOpen,
      title: year + ' 年第 ' + q.number + ' 题同类题',
    }
  }
}

export function ExamHits({ info, point, openDoc, origin, expand }: {
  info: CockpitData, point: Point, openDoc: OpenDoc, origin: Origin, expand: (open: boolean) => void
}) {
  const hits: (Slot & { year: number })[] = questionHits(info.papers, point.id)
  const summary = scoreSummary(hits)
  const book = reference(info, point)
  const group = tags[info.subject].groups.includes(point.domain) ? point.domain : 'all'
  const rows = hits.map(q => {
    const key = q.year + '/' + q.number
    const label = <span key={key}><b>{q.year} 年 · 第 {q.number} 题</b><small>{scoreText(q)} · {q.legacyLesson?.originalExam ? '真题' : q.legacyLesson ? '仅配套解析' : '未收录原题'}</small></span>
    return info.subject === 'math' ?
      <Link key={key} className="exam-hit" to="/solve/$year/$q" params={{ year: String(q.year), q: String(q.number) }}
        search={{ fromCockpit: origin }}>{label}去做题 ›</Link> :
      <button type="button" key={key} className="exam-hit" onClick={() => openDoc('#doc=past-' + q.year + '&q=' + q.number)}>
        {label}查看题位 ›
      </button>
  })
  return <section className="exam-hits">
    <h3>相关真题</h3>
    {hits.length ? <>
      <p>近三年相关真题 {hits.length} 道{summary.score && ' · 已知合计 ' + summary.score + ' 分'}</p>
      {summary.unknown > 0 && <small>{summary.unknown} 题未单列分值，未计入合计。</small>}
      <small>{point.domain === '概率' ? '按真题课件关联，专项练习单独记录。' : '按章节关键词关联，分值为整题分值。'}</small>
      <small>{hits.some(q => q.legacyLesson) ? '标有真题的题位可查看原卷题面，配套练习单独记录。' : '原题未收录，可用自编题练习部分知识点。'}</small>
      {rows.slice(0, 3)}
      {rows.length > 3 && <details open={origin.more} onToggle={e => expand(e.currentTarget.open)}>
        <summary>其余 {rows.length - 3} 道真题</summary>{rows.slice(3)}
      </details>}
    </> : <p>近三年暂无对应真题。</p>}
    {book && <p>参考资料 · {book}课后习题</p>}
    <button type="button" className="ck-light" onClick={() => openDoc('#doc=list-' + encodeURIComponent(group))}>
      {book ? '查看课后题与题型' : '查看题型清单'} ›
    </button>
  </section>
}

export function ReferenceList({ info, name, show, point, course }: {
  info: CockpitData, name: string, show: (id: string) => void, point?: Point
  course: (p: Point) => ReactNode
}) {
  const groups = tags[info.subject].groups.filter(g => name === 'all' || g === name)
  const points = Object.values(info.points).filter(p => name === 'all' || p.domain === name || p.card === name)
  const courses = points.filter(p => p.courses.length)
  const books = new Set<string>()
  const current = point && reference(info, point)
  if (current && groups.length) books.add(current)
  for (const p of points) {
    const label = reference(info, p)
    if (label) books.add(label)
  }
  return <div className="ck-scroll exam-ref">
    {!groups.length && !courses.length && !books.size && <p>该清单暂未收录。</p>}
    {!!courses.length && <section><h3>配套课程</h3>{courses.map(course)}</section>}
    {!!books.size && <section><h3>课后题</h3>
      {[...books].map(label => <details key={label} open={label === current}>
        <summary>{label} · 自编</summary><p>{homework[label]}</p>
      </details>)}
    </section>}
    {!!groups.length && <section><h3>题型</h3>
      {groups.map(group => <details key={group}><summary>{group}</summary>
        {points.filter(p => p.domain === group).map(p => <button type="button" key={p.id} className="ck-point" onClick={() => show(p.id)}>
          {p.name} ›
        </button>)}
      </details>)}
    </section>}
  </div>
}

export function YearButtons({ info, openDoc, origin }: { info: CockpitData, openDoc: OpenDoc, origin?: Origin }) {
  return info.papers.map(({ year, slots }) => {
    const label = origin ? year + ' 年 ›' : year + ' 年 · ' + slots.length + ' 题 ›'
    return info.subject === 'chemistry'
      ? <Link className="ck-light" key={year} to="/solve/chem/$year" params={{ year: String(year) }}
          state={{ previewPaper: true }} search={{ fromCockpit: origin }}>{label}</Link>
      : <button type="button" className="ck-light" key={year} onClick={() => openDoc('#doc=past-' + year)}>{label}</button>
  })
}

function SlotBody({ info, paper, slot, origin }: { info: CockpitData, paper: Paper, slot: Slot, origin?: Origin }) {
  const path = 'me/papers/' + [info.subject, paper.year, slot.number].join('/')
  const read = useContext(PaperReader)
  const hasSample = Boolean(slot.sample)
  const badgeId = slot.legacyLesson?.id ?? null
  const [slotState, setSlotState] = useState<{
    forPath: string, status: 'loading' | 'ready' | 'error', legacyId: string | null,
  }>({ forPath: path, status: badgeId || !hasSample ? 'ready' : 'loading', legacyId: badgeId })
  const [query, retry] = useRefresh(path)
  const [showSample, setShowSample] = useState(false)
  useLayoutEffect(() => {
    // 卷面已带原解析徽标时直接展示，无需再请求样例接口。
    if (badgeId) {
      setSlotState({ forPath: path, status: 'ready', legacyId: badgeId })
      setShowSample(false)
      return
    }
    // 无原解析、无自编样例的空题位不主动请求必 404 的 me/papers，按实际空题位信息直接标注。
    if (!hasSample) {
      setSlotState({ forPath: path, status: 'ready', legacyId: null })
      setShowSample(false)
      return
    }
    let on = true
    setSlotState({ forPath: path, status: 'loading', legacyId: null })
    setShowSample(false)
    read<{ legacyLesson?: { id: string, originalExam?: true } }>(query.value)
      .then(d => { if (on) setSlotState({ forPath: path, status: 'ready', legacyId: d.legacyLesson?.id ?? null }) })
      .catch(() => { if (on) setSlotState({ forPath: path, status: 'error', legacyId: null }) })
    return () => { on = false }
  }, [path, read, query, hasSample, badgeId])

  // 同步以 path 归属派生：切到另一题位或首次返回前只显示 loading，绝不误标为自编。
  const cur = slotState.forPath === path && (hasSample || slotState.status === 'ready')
    ? slotState : { forPath: path, status: 'loading' as const, legacyId: null }
  const legacyId = cur.status === 'ready' ? cur.legacyId : null

  if (cur.status === 'loading') {
    return <div className="paper-body"><p className="paper-note" data-source-kind="loading" role="status">正在核对题位来源…</p></div>
  }
  if (cur.status === 'error') {
    return <div className="paper-body"><p className="paper-note" data-source-kind="error" role="alert">
      题位来源暂未核实。　<button type="button" className="ck-light" data-testid="slot-source-retry"
        onClick={retry}>重试核对</button>
    </p></div>
  }
  if (legacyId && !showSample) {
    return <div className="paper-body">
      <LegacyLessonView key={legacyId} lessonId={legacyId} request={read} score={slot.score}
        allowSample={hasSample} onShowSample={hasSample ? () => setShowSample(true) : undefined}/>
    </div>
  }
  return <div className="paper-body">
    {legacyId && showSample && <div data-source-kind="sample">
      <p className="paper-note" role="status">
        <b>本机自编练习样例（单独入口）</b>　<button type="button" className="ck-light" onClick={() => setShowSample(false)}>返回原解析</button>
      </p>
      <PaperPractice key={path} path={path} eager={slot.figDefaultOpen}/>
    </div>}
    {!legacyId && hasSample && <div data-source-kind="selfmade">
      <p className="paper-note">本机自编题（该题位未挂载本地原解析）。</p>
      <PaperPractice key={path} path={path} eager={slot.figDefaultOpen}/>
    </div>}
    {!legacyId && !hasSample && <p className="paper-note" data-source-kind="empty">原卷题面未收录，答案整理中。暂无配套讲解，可先看本卷其他自编题。</p>}
    {info.subject === 'math' && <Link to="/solve/$year/$q"
      state={origin ? { paperOrigin: { year: paper.year, number: slot.number, origin } } : {}}
      params={{ year: String(paper.year), q: String(slot.number) }}>进入单题练习 ›</Link>}
  </div>
}

export function ExamDoc({ info, paper, focus, origin, openDoc }: {
  info: CockpitData, paper: Paper, focus?: number, origin?: Origin, openDoc: OpenDoc
}) {
  const [selected, setSelected] = useState(focus)
  const current = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (selected === undefined) return
    const frame = requestAnimationFrame(() => current.current?.scrollIntoView({ block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [selected])
  const summary = scoreSummary(paper.slots)
  return <div className="ck-scroll exam-doc">
    {info.subject !== 'math' && <Link className="back exam-back"
      to={info.subject === 'physics' ? '/solve/physics/$year' : '/solve/chem/$year'}
      params={{ year: String(paper.year) }} state={{ previewPaper: false }} search={{ fromCockpit: origin }}>进入逐题作答 ›</Link>}
    <div className="ck-filter">
      {info.papers.map(({ year }) => <button type="button" key={year} aria-pressed={paper.year === year}
        onClick={() => { if (year !== paper.year) openDoc('#doc=past-' + year) }}>{year} 年</button>)}
    </div>
    <p>{paper.slots.length} 题{summary.score && ' · 已知合计 ' + summary.score + ' 分'}
      {summary.unknown > 0 && ' · ' + summary.unknown + ' 题未单列分值'}</p>
    <p className="paper-note" data-testid="exam-doc-source-note">保留原卷题号和分值。题目来源以展开后的题位说明为准。</p>
    {!!focus && !paper.slots.some(q => q.number === focus) && <p role="alert">本卷没有这个题号，请重新选择。</p>}
    {paper.slots.map(q => {
      const active = selected === q.number
      return <section key={q.number} className="exam-slot">
        <button ref={active ? current : null} type="button" aria-expanded={active}
          onClick={() => setSelected(active ? undefined : q.number)}>
          <b>第 {q.number} 题</b>
          <span>{q.legacyLesson?.originalExam ? '真题 · 配套解析' : q.legacyLesson?.id ? q.sample ? '含原解析 · 可切换样例' : '含原解析' : q.sample ?? '原卷题位'}</span>
          <small>{scoreText(q)}{!q.legacyLesson?.originalExam && (q.legacyLesson ? ' · 仅配套解析' : ' · 缺原题')}{q.hasFig && ' · 原题有图'}</small>
        </button>
        {active && <SlotBody info={info} paper={paper} slot={q} origin={origin}/>}
      </section>
    })}
  </div>
}

export function PaperDestination({ info, target }: { info: CockpitData, target: PaperTarget }) {
  const request = useContext(PaperReader)
  const navigate = useNavigate()
  const preview = useLocation({ select: location => location.state.previewPaper })
  const paper = info.papers.find(p => String(p.year) === target.year)
  const slot = paper?.slots.find(q => String(q.number) === target.q)
  const via = useLocation({ select: location => location.state.paperOrigin })
  const fromList = useLocation({ select: location => location.state.paperList })
  const point = via && paper && slot && via.year === paper.year && via.number === slot.number
    ? readOrigin(via.origin) : undefined
  const fromPaper = point?.s === info.subject && point.point && Object.hasOwn(info.points, point.point) ? point : undefined
  const origin = readOrigin(target.fromCockpit)
  const source = origin?.s === info.subject && origin.point && Object.hasOwn(info.points, origin.point) &&
    (slot?.topics.includes(origin.point) || (paper && info.subject !== 'math')) ? origin : undefined
  const goYear = (hash: string) => navigate({ to: '/solve/chem/$year', params: { year: hash.slice(-4) },
    state: { previewPaper: true }, search: { fromCockpit: source } })
  const topic = target.fromKnowledge
  const archive = paper && slot && (target.archiveFrom === 'dynamics' ||
    target.archiveFrom === `paper:${info.subject}:${paper.year}:${slot.number}`) ? target.archiveFrom : undefined
  const knowledge = topic && slot?.selfTests.includes(topic) && Object.hasOwn(info.points, topic) ? topic : undefined
  // 回看记录属于样例。换来源或分问时重新选择视图，同一入口内允许手动切换。
  const initialSample = !!(archive || knowledge)
  const entryKey = JSON.stringify([archive, knowledge, target.part])
  const archiveBack = archive
    ? <Link className="back archive-back" to="/archive"
        search={{ focus: archive, msub: target.msub, mtopic: target.mtopic }}>‹ 返回学档原位置</Link>
    : knowledge
      ? <Link className="back" to="/knowledge/$topic" params={{ topic: knowledge }} hash="mistakes">‹ 返回原考点错题</Link>
    : null
  if (info.subject !== 'math') {
    if (target.year === 'latest' && info.papers.length) {
      return <Navigate to={info.subject === 'physics' ? '/solve/physics/$year' : '/solve/chem/$year'}
        params={{ year: String(Math.max(...info.papers.map(p => p.year))) }}
        search={{ fromCockpit: target.fromCockpit }} replace/>
    }
    if (paper && (target.q === undefined || slot) && !(preview && info.subject === 'chemistry' && !slot)) {
      return <>
        {archiveBack}
        <SciencePaper key={entryKey} initialSample={initialSample} subject={info.subject} year={paper.year} number={slot?.number} request={request}
          from={source} focusPart={target.part === undefined ? undefined : String(target.part)}/>
      </>
    }
  }
  return <div className="exam-page">
    {archiveBack}
    {!(paper && info.subject === 'math' && !slot) && (fromList && paper && !source && info.subject === 'math'
      ? <Link className="back" to="/solve/$year" params={{ year: String(paper.year) }}
        hash={slot ? 'q=' + slot.number : undefined}>‹ 返回本卷</Link>
      : <Link className="back" to="/subject/$id" params={{ id: info.subject }}
        search={{ fromCockpit: source ?? fromPaper }}
        hash={!source && paper && info.subject === 'math' ? 'doc=past-' + paper.year + (slot ? '&q=' + slot.number : '') : undefined}>
        ‹ {source ? '返回' + info.points[source.point].name : paper && info.subject === 'math' ? '返回本卷' : '返回驾驶舱'}
      </Link>)}
    {!paper || (target.q !== undefined && !slot) ? <p role="alert">找不到这份卷面或题号，请返回重新选择。</p> :
      slot ? <>
        <h1>{paper.year} 年数学 · 第 {slot.number} 题</h1>
        <MathPaper key={entryKey} initialSample={initialSample} year={paper.year} number={slot.number} request={request} focusPart={target.part}/>
      </> : info.subject === 'math' ? <MathPaper year={paper.year} request={request}/> : <>
        <h1>{paper.year} 年化学卷</h1>
        <ExamDoc key={paper.year} info={info} paper={paper} origin={source} openDoc={goYear}/>
      </>}
  </div>
}
