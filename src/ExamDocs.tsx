import { Link, useNavigate, useLocation } from '@tanstack/react-router'
import { useContext, useEffect, useEffectEvent, type ReactNode } from 'react'
import tags from '../catalog/exam-tags.json'
import { questionHits, scoreSummary } from '../catalog/exams.mjs'
import { readOrigin, type Origin } from './cockpitOrigin'
import { archiveLink, questionLink, yearLink, type PaperTarget } from './routeSearch'
import type { CockpitData } from './Cockpit'
import { PaperReader } from './PaperPractice'
import { lazyView } from './lazyView'
import './exams.css'

const MathPaper = lazyView(() => import('./MathPaper').then(m => m.MathPaper))
const SciencePaper = lazyView(() => import('./SciencePaper').then(m => m.SciencePaper))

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
    return <Link key={key} className="exam-hit" {...questionLink(info.subject, q.year, q.number, origin)}>
      {label}去做题 ›
    </Link>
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

export function YearButtons({ info, origin, current }: { info: CockpitData, origin?: Origin, current?: number }) {
  return info.papers.map(({ year, slots }) =>
    <Link className="ck-light" key={year} aria-pressed={current === undefined ? undefined : current === year}
      {...yearLink(info.subject, year, origin)}>
      {year} 年{!origin && !current && ' · ' + slots.length + ' 题'} ›
    </Link>)
}

// 入口页加载期间会重复渲染。用稳定的目标字段触发一次替换，避免按新建的 props 重发跳转。
export function PaperRedirect({ subject, year, number, origin }: {
  subject: CockpitData['subject'], year: number, number?: number, origin?: Origin,
}) {
  const navigate = useNavigate()
  const source = useEffectEvent(() => origin)
  useEffect(() => {
    const target = number === undefined ? yearLink(subject, year, source()) : questionLink(subject, year, number, source())
    void navigate({ ...target, replace: true })
  }, [navigate, subject, year, number])
  return <p role="status">正在打开{year} 年{number === undefined ? '试卷' : '第 ' + number + ' 题'}…</p>
}

export function PaperDestination({ info, target }: { info: CockpitData, target: PaperTarget }) {
  const request = useContext(PaperReader)
  const paper = info.papers.find(p => String(p.year) === target.year)
  const slot = paper?.slots.find(q => String(q.number) === target.q)
  const via = useLocation({ select: location => location.state.paperOrigin })
  const point = via && paper && slot && via.year === paper.year && via.number === slot.number
    ? readOrigin(via.origin) : undefined
  const fromPaper = point?.s === info.subject && point.point && Object.hasOwn(info.points, point.point) ? point : undefined
  const origin = readOrigin(target.fromCockpit)
  // 数学翻题时沿用最初命中的题号，仍须用本卷关联考点核实来源。
  const hit = target.fromQuestion === undefined ? slot : paper?.slots.find(q => q.number === target.fromQuestion)
  const source = origin?.s === info.subject && origin.point && Object.hasOwn(info.points, origin.point) &&
    (hit?.topics.includes(origin.point) || (paper && (!target.q || info.subject !== 'math'))) ? origin : undefined
  const from = source ?? fromPaper
  const topic = target.fromKnowledge
  const archive = target.q && (target.archiveFrom === 'dynamics' || target.archiveFrom === 'exam' ||
    target.archiveFrom === `paper:${info.subject}:${target.year}:${target.q}`) ? target.archiveFrom : undefined
  const knowledge = topic && slot?.selfTests.includes(topic) && Object.hasOwn(info.points, topic) ? topic : undefined
  // 真题回链由播放器恢复当前学档的分问与步骤，原有年卷判分回链仍打开样例。
  const initialSample = archive !== 'exam' && !!(archive || knowledge)
  const entryKey = JSON.stringify([archive, knowledge])
  const archiveBack = archive
    ? <Link className="back archive-back" {...archiveLink({
        focus: archive === 'exam' ? 'dynamics' : archive, msub: target.msub, mtopic: target.mtopic, part: target.part?.toString(),
      })}>‹ 返回学档原位置</Link>
    : knowledge
      ? <Link className="back" to="/knowledge/$topic" params={{ topic: knowledge }} hash="mistakes">‹ 返回原考点错题</Link>
    : null
  if (target.year === 'latest' && info.papers.length) {
    return <PaperRedirect subject={info.subject} year={Math.max(...info.papers.map(p => p.year))}
      origin={origin?.point ? origin : undefined}/>
  }
  if (!paper || (target.q !== undefined && !slot)) return <div className="exam-page">
    {archiveBack}
    {paper && info.subject === 'math' &&
      <Link className="back" {...yearLink('math', paper.year, from)}>‹ 返回{paper.year} 年卷面</Link>}
    <Link className="back" to="/subject/$id" params={{ id: info.subject }} search={{ fromCockpit: from }}>‹ 返回驾驶舱</Link>
    <p role="alert">找不到这份卷面或题号，请返回重新选择。</p>
  </div>
  if (info.subject !== 'math') return <>
    {archiveBack}
    <SciencePaper key={entryKey} initialSample={initialSample} subject={info.subject} year={paper.year} number={slot?.number}
      request={request} from={from} focusPart={target.part === undefined ? undefined : String(target.part)}/>
  </>
  return <div className="exam-page">
    {archiveBack}
    {from && <Link className="back" to="/subject/$id" params={{ id: info.subject }}
      search={{ fromCockpit: from }}>‹ 返回{info.points[from.point].name}</Link>}
    {slot ? <>
      <Link className="back" {...yearLink(info.subject, paper.year, from, slot.number)}>‹ 返回本卷</Link>
      <h1>{paper.year} 年数学 · 第 {slot.number} 题</h1>
    </> : <nav className="science-years" aria-label="切换年份"><YearButtons info={info} origin={from} current={paper.year}/></nav>}
    <MathPaper key={entryKey} initialSample={initialSample} year={paper.year} number={slot?.number} request={request}
      focusPart={target.part} from={from} fromQuestion={source && slot ? hit?.number : undefined}/>
  </div>
}
