import { subjectNames, type Subject } from './subject'
import { useRefresh } from './useRefresh'
import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { newsIndex, newsTitle } from '../catalog/news.mjs'
import bulletin from '../catalog/news.json'
import type { StudyData } from './StudyHome'
import './reports.css'

type Row = {
  part: string
  entered_part: number
  completed: number
  arrival: string
  completion: string
  attempts: number
  correct: number
  correct_rate: string
}

type Item = {
  item: string
  title: string
  entered_item: number
  has_data: boolean
  parts: Row[]
  uncovered: { events: number, attempts: number }
  uncovered_total: number
}

type Board = { ready: boolean, item_count: number, items: Item[] }
type Group = { name: string, count: number, date: string, titles: string[] }
const news: { date: string, groups: Group[] } = newsIndex(bulletin)

export function ReportLink({ subject }: { subject?: Subject }) {
  return subject
    ? <Link className="report-link" to="/cockpit/parts" search={{ from: subject === 'chemistry' ? subject : 'math' }}>分问数据<span>查看三科统计 ›</span></Link>
    : <Link className="report-link" to="/news">考情资讯<span>查看分组和标题 ›</span></Link>
}

export function News() {
  return <>
    <Link className="back" to="/subjects">‹ 返回科目</Link>
    <div className="study-banner">
      <div><h1>考情资讯</h1><p>这里列出资讯标题，暂不提供全文。</p></div>
      <span>统计截至 <time>{news.date}</time></span>
    </div>
    {!news.groups.length && <p className="report-card">暂无资讯分组。</p>}
    {news.groups.map(group => <section className="report-card" key={group.name}>
      <div className="report-heading">
        <h2>{group.name} · {group.count} 篇</h2>
        <span>统计日期 <time>{group.date}</time></span>
      </div>
      {!group.count ? <p>本组暂无条目。</p> : <ul className="news-titles">
        {group.titles.map(title => {
          const entry = newsTitle(title)
          return <li key={title}>{entry.badge && <span>{entry.badge}</span>}{entry.title}</li>
        })}
      </ul>}
    </section>)}
  </>
}

function ItemReport({ item }: { item: Item }) {
  return <section className="report-card">
    <div className="report-heading">
      <h2>{item.title}</h2><span>进入该题 {item.entered_item} 人</span>
    </div>
    {item.has_data ? <div className="report-table">
      <table aria-label={item.title}>
        <thead><tr>
          {['分问', '进入问', '完成', '到达率', '问内完成', '作答', '答对', '答对率'].map(s =>
            <th scope="col" key={s}>{s}</th>)}
        </tr></thead>
        <tbody>
          {item.parts.map(row => <tr key={row.part}>
            <th scope="row">{row.part}</th><td>{row.entered_part}</td><td>{row.completed}</td>
            <td>{row.arrival}</td><td>{row.completion}</td>
            <td>{row.attempts}</td><td>{row.correct}</td><td>{row.correct_rate}</td>
          </tr>)}
        </tbody>
      </table>
    </div> : <p>还没有可统计的分问样本。</p>}
    {item.uncovered_total > 0 && <p className="report-note">无分问标记，未计入指标的样本有
      {' '}{item.uncovered.events} 条事件、{item.uncovered.attempts} 次作答。</p>}
  </section>
}

function Results({ board }: { board: Board }) {
  if (!board.ready) return <section className="report-card" role="status">
    <h2>暂无记录</h2><p>已登记 {board.item_count} 道普通题。进入练习后，刷新查看汇总数据。</p>
  </section>
  const measured = board.items.filter(i => i.has_data)
  const unmarked = board.items.filter(i => !i.has_data && i.uncovered_total)
  const other = board.items.filter(i => !i.has_data && !i.uncovered_total)
  return <>
    {measured.map(item => <ItemReport key={item.item} item={item}/>)}
    {unmarked.map(item => <ItemReport key={item.item} item={item}/>)}
    {other.length > 0 && <details className="report-rest">
      <summary>尚无分问指标的题目 · {other.length} 道</summary>
      {other.map(item => <ItemReport key={item.item} item={item}/>)}
    </details>}
  </>
}

type LoadState = { status: 'loading' | 'error' } | { status: 'ready', board: Board }

export function Parts({ from, user, data, api }: {
  from: Subject
  user: string
  data: StudyData
  api: (user: string, path: string) => Promise<Board>
}) {
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [query, retry] = useRefresh(user, data)
  useEffect(() => {
    let active = true
    setState({ status: 'loading' })
    api(query.value, 'me/cockpit/parts').then(board => { if (active) setState({ status: 'ready', board }) })
      .catch(() => { if (active) setState({ status: 'error' }) })
    return () => { active = false }
  }, [query, api])
  return <>
    <Link className="back" to="/subject/$id" params={{ id: from }}>‹ 返回{subjectNames[from]}</Link>
    <div className="study-banner">
      <div><h1>分问数据</h1><p>三科普通题 · 汇总本服务上的学档</p></div>
      <button type="button" className="study-start" disabled={state.status === 'loading'} onClick={retry}>
        {state.status === 'error' ? '重试' : '刷新数据'}
      </button>
    </div>
    <section className="report-card">
      <h2>怎样读这张表</h2>
      <ul className="report-rules">
        <li><b>到达率</b>用完成该问的人数除以进入整题的人数。<b>问内完成</b>改用进入该问的人数作分母。</li>
        <li>人数按学档去重，只统计有分问标记的记录。整题无行为事件时，用作答和答对人数代替进入和完成人数。</li>
        <li>未标记分问的记录单列。进入人数为零或少于完成人数时，显示“分母不足”。</li>
        <li><b>答对率</b>用答对次数除以作答次数，重练也计入。个人掌握情况请查看存档。</li>
      </ul>
    </section>
    {state.status === 'loading' && <p role="status">正在读取统计…</p>}
    {state.status === 'error' && <p role="alert" className="error">暂时无法读取统计，请重试。</p>}
    {state.status === 'ready' && <Results board={state.board}/>}
  </>
}
