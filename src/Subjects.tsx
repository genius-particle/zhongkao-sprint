import { subjectNames, type Subject } from './subject'
import { useRefresh } from './useRefresh'
import { Link } from '@tanstack/react-router'
import { PaperDestination } from './ExamDocs'
import type { PaperTarget } from './routeSearch'
import { PaperReader } from './PaperPractice'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SaveMark } from './PointState'
import { project, saveMark } from './offline'
import type { StudyData } from './StudyHome'
import { Cockpit, type CockpitData } from './Cockpit'
import { ReportLink } from './Reports'
import './cockpit.css'

export function Subjects({ data }: { data: StudyData }) {
  const math = data.subjects.find(s => s.id === 'math')
  return <>
    <h1>科目</h1>
    <div className="subject-grid">
      {data.subjects.map(({ id, total, papers }) => {
        const tasks = data.tasks.filter(t => t.subject === id)
        const topics = data.knowledge.topics.filter(t => t.subject === id)
        const pending = data.plan.items.filter(t => t.subject === id && !t.done)
        return <Link key={id} to="/subject/$id" params={{ id }} className={'subject-card ' + id}>
          <strong>{subjectNames[id]}</strong>
          <p>{total} 个考点 · {tasks.length} 项技能<br/>专项练习覆盖 {topics.length} 点</p>
          <div>{papers.length} 年考情 · {papers.reduce((n, p) => n + p.count, 0)} 个题位</div>
          <span>{pending.length ? '今日待做 ' + pending.length + ' 题' : '自主练习'}</span>
        </Link>
      })}
    </div>
    <ReportLink/>
    {math && math.papers.length > 0 && <>
      <h2>数学历年卷面 <small>按年份查看题号与分值</small></h2>
      <div className="topic-list">
        {math.papers.map(({ year, count }) => <Link key={year} to="/subject/$id" params={{ id: 'math' }}
          search={{ panel: 'year-' + year }}>
          <b>{year} 年</b><span>{count} 道题 · 查看卷面 ›</span>
        </Link>)}
      </div>
    </>}
  </>
}

type Overview = {
  subject: Subject
  data: StudyData
  user: string
  paper?: PaperTarget
  api: <T>(user: string, path: string, data?: object, revision?: number) => Promise<T>
}

export function SubjectOverview({ subject, data, user, api, paper }: Overview) {
  // 私有题写入使用该题最近一次读取的版本。其余年卷操作继续绑定驾驶舱快照。
  const read = useCallback(<T,>(path: string, input?: object, lessonRevision?: number) =>
    api<T>(user, path, input, path.startsWith('me/lessons/item/') && lessonRevision !== undefined
      ? lessonRevision : data.revision), [user, api, data.revision])
  const [info, setInfo] = useState<CockpitData>()
  const [failed, setFailed] = useState(false)
  const request = useRef(0)
  const path = 'me/subjects/' + subject + '/cockpit'
  const [query, retry] = useRefresh(path)
  const save: SaveMark = async input => {
    const online = await saveMark(user, data.revision, input, api)
    const stamp = ++request.current
    if (!online) {
      setInfo(current => current && project(current, user, data.revision))
      return
    }
    const updated = await api(user, path)
    if (stamp === request.current) {
      setInfo(project(updated as CockpitData, user, data.revision))
      setFailed(false)
    }
  }
  useEffect(() => {
    const stamp = ++request.current
    setFailed(false)
    api(user, query.value)
      .then(snapshot => { if (stamp === request.current) setInfo(project(snapshot as CockpitData, user, data.revision)) })
      .catch(() => { if (stamp === request.current) setFailed(true) })
    return () => { request.current++ }
  }, [user, query, data, api])

  if (!info || failed) return <>
    <Link className="back" to="/subjects">‹ 返回科目</Link>
    {failed ? <p role="alert">暂时无法读取科目进度。<button type="button" onClick={retry}>重新加载</button></p>
      : <p role="status">正在读取科目进度…</p>}
  </>

  if (paper) return <PaperReader value={read}><PaperDestination info={info} target={paper}/></PaperReader>
  const topics = data.knowledge.topics.filter(t => t.subject === subject)
  const next = data.plan.items.find(item => item.subject === subject && !item.done)
  const first = data.tasks.find(t => t.subject === subject)?.questions[0]
  return <>
    <PaperReader value={read}><Cockpit info={info} first={first?.id} data={data} save={save}/></PaperReader>
    {info.hasPartData && <ReportLink subject={subject}/>}
    {next && <Link className="subject-next" to="/" search={{ q: next.id }}>
      <b>今日待做</b>{next.name}<span>{next.minutes} 分钟 ›</span>
    </Link>}
    <h2>专项练习 <small>{topics.length} 个可练考点 · {info.skills.total} 项技能</small></h2>
    {topics.length ? <div className="topic-list">
      {topics.map(topic => <Link key={topic.id} to="/" search={{ view: 'knowledge', topic: topic.id }}>
        <b>{topic.name}</b>
        <small>{topic.skills.length} 项技能 ›</small>
      </Link>)}
    </div> : <p>本科目暂无可练考点。</p>}
  </>
}
