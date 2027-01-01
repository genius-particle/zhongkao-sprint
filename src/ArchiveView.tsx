import { examProgressText, type ExamProgress } from './PaperPractice'
import { questionLink } from './routeSearch'
import { subjectNames as names, subjectId } from './subject'
import { useRefresh } from './useRefresh'
import { keyed } from './keyed'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { api } from './Identity'
import { Review } from './Review'
import { FirstTransfer } from './TodayProgress'
import type { StudyData } from './StudyHome'
import './archive.css'

const subjectNames: Record<string, string> = names
const levelLabels: Record<string, string> = {
  extra: '补充练习', new: '未开始', guided: '跟练中', independent: '独立答对', consolidated: '已巩固', mastered: '已掌握',
}
const helpLabels: Record<string, string> = { hint: '查看提示', step: '查看讲解', answer: '查看答案' }
const pointActions: Record<string, string> = {
  learning: '标为在学', weak: '标为薄弱', lit: '标了拿下', none: '清回未学',
}
const lessonActions: Record<string, string> = {
  start: '开始学习课件', step: '学习课件步骤', help: '课件求助提示', complete: '学完课件',
}
const clockFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})

type SkillInfo = {
  topic: string, name: string, level: string, due: string | null, status: string, stage: string | null,
  attempts: number, independent: number, corrected: number, helped: number,
}
type EventRow = {
  progress?: ExamProgress,
  id?: number, itemId?: string, name?: string, title?: string, label?: string, at: string,
  kind: string, action?: string, step?: number, lessonTopic?: string, source?: string,
  result?: string, subject?: string, year?: number, number?: number, partId?: string, n?: number,
  migrated?: boolean, missing?: boolean, legacy?: boolean, stale?: boolean, version?: number,
}
type TopicItem = { pid: string, name: string, subject?: string }
type PendingRow = { at?: string | null, partId?: string, n?: number, label?: string, itemId?: string, title?: string }
export type ArchiveMistake = {
  key: string, type: string, subject?: string, name?: string, topic?: string, year?: number, number?: number,
  title?: string | null, wrongCount?: number, wrong_count?: number, correctedCount?: number, staleCount?: number,
  migrated?: boolean, missing?: string | boolean, href?: string | null, pid?: string | null, pids?: string[],
  corrected?: boolean, pending?: PendingRow[],
}
export type ArchiveInfo = {
  feedback?: StudyData['feedback'], todaySeconds?: number, totalSeconds?: number,
  studyDays: number, streak: number, todayCompleted: number, attempts: number, independent: number,
  corrected: number, helped: number, skills: SkillInfo[], recent: EventRow[],
  events?: EventRow[], pointEvents?: { at: string, pid: string, action: string, name: string }[],
  learningItems?: TopicItem[], suggestedItems?: TopicItem[], mistakes?: ArchiveMistake[],
  lastStudy?: string | null, firstDay?: string | null,
  legacy?: {
    attempts?: { count?: number, firstDate?: string | null, lastDate?: string | null, versions?: number[] },
    learnEvents?: { count?: number }, pointStates?: { count?: number },
    studyIntervals?: { count?: number }, dailyGoals?: { count?: number, dates?: string[] },
    readOnly?: boolean, notice?: string,
  } | null,
}

type PointInfo = { id: string, name: string, subject: string }

type Props = {
  data: StudyData
  busy: boolean
  userId?: string
  nickname?: string
  focus?: string
  msub?: string
  mtopic?: string
  onFilter?: (subject: string, topic: string) => void
  goalsSlot?: React.ReactNode
  onOpen: (id: string, part?: string, anchor?: string) => void
  onMark?: (input: { pid: string, st: string }) => Promise<unknown>
}

function duration(seconds: number) {
  return Math.floor(seconds / 60) + ' 分 ' + seconds % 60 + ' 秒'
}

function fmt(at?: string | null) {
  if (!at || !Number.isFinite(Date.parse(at))) return '时间未知'
  return clockFormat.format(new Date(at))
}

function partIdLabel(partId?: string, label?: string) {
  if (!partId) return label ?? ''
  const match = /^p(\d+)$/.exec(partId)
  return label ?? (match ? '第 ' + Number(match[1]) + ' 问' : '分问')
}

function paperPartLabel(row: PendingRow) {
  if (row.n != null) return '第 ' + row.n + ' 问'
  if (row.partId) return partIdLabel(row.partId, row.label)
  return '整题'
}

function paperPartValue(row: PendingRow): string | number | undefined {
  if (row.partId != null) return String(row.partId)
  if (row.n != null) return row.n
  return undefined
}

type ArchiveFilters = { msub?: string, mtopic?: string }

function PaperLink({ subject, year, number, part, anchor, className, children, filters }: {
  filters: ArchiveFilters,
  subject: string, year: number, number: number, part?: string | number, anchor: string, className?: string, children: React.ReactNode,
}) {
  const id = subjectId(subject)
  if (!id) return null
  const n = typeof part === 'number' ? part : part !== undefined && /^\d+$/.test(part) ? Number(part) : NaN
  const focus = id === 'math' ? Number.isSafeInteger(n) && n >= 1 ? n : undefined
    : part === undefined || part === '' ? undefined : String(part)
  return <Link className={className} {...questionLink(id, year, number)}
    search={{ ...filters, part: focus, archiveFrom: anchor }}>{children}</Link>
}

function paperReadOnlyReason(row: ArchiveMistake) {
  if (row.migrated) return '旧档迁移记录只读，不回链现行题目'
  if (row.missing === 'slot') return '原题位已不存在，历史只读不回链'
  if (row.missing) return '原题位内容未收录或仅展示，历史只读不回链'
  if (row.staleCount && !row.correctedCount) return '旧版错问仅保留历史，只读不回链'
  return '原题不可达或未获可靠映射，历史只读不回链'
}

function MistakesSection({ archive, topicName, subject, topic, onFilter, busy, focus, onOpen }: {
  archive: ArchiveInfo, topicName: (id: string, fallback?: string) => string,
  subject: string, topic: string, onFilter: (subject: string, topic: string) => void,
  busy: boolean, focus?: string, onOpen: (id: string, part?: string, anchor?: string) => void,
}) {
  const all = archive.mistakes ?? []
  const skillAnchor = (row: ArchiveMistake) => 'skill:' + (row.topic ?? '') + ':' + (row.name ?? row.key)
  const paperAnchor = (row: ArchiveMistake) => 'paper:' + row.subject + ':' + row.year + ':' + row.number
  // 仅按 skill 的明确 topic 与年卷的显式 pids（selfTests 映射）筛选；宽泛领域 topics 不参与精确绑定。
  const filtered = all.filter(row => {
    if (subject && row.subject !== subject) return false
    if (!topic) return true
    return row.type === 'paper' ? (row.pids ?? []).includes(topic) : row.topic === topic
  })
  const topicOptions = [...new Set(all.flatMap(row => row.type === 'paper'
    ? (row.pids ?? [])
    : row.topic ? [row.topic] : []))].sort((a, b) => a.localeCompare(b))
  const linkable = (row: ArchiveMistake) => row.type === 'paper' && !row.migrated && !row.missing && Boolean(row.href)
  const pendingItems = filtered.filter(row =>
    (row.type === 'skill' || linkable(row)) && (row.pending?.length ?? 0) > 0)
  const historyItems = filtered.filter(row => !pendingItems.includes(row))
  const pendingPartsTotal = pendingItems.reduce((n, row) => n + (row.pending?.length ?? 0), 0)

  function cardProps(row: ArchiveMistake) {
    const anchor = row.type === 'paper' ? paperAnchor(row) : skillAnchor(row)
    return { id: 'archive-row-' + anchor, tabIndex: -1, 'data-archive-anchor': anchor,
      'data-return-focus': focus && anchor === focus ? 'true' : undefined }
  }

  return <section className="archive-block" aria-labelledby="archive-mistakes-title" id="archive-row-mistakes">
    <div className="archive-section-head">
      <h2 id="archive-mistakes-title">错题本<small>按考点聚合 · 待订正与历史分开 · 同一错问不重复记次</small></h2>
      <div className="archive-filters">
        <select aria-label="筛选错题科目" value={subject} onChange={e => onFilter(e.target.value, topic)}>
          <option value="">全部科目</option>
          {Object.entries(subjectNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select aria-label="筛选错题考点或技能" value={topic} onChange={e => onFilter(subject, e.target.value)}>
          <option value="">全部考点/技能（含年卷关联考点）</option>
          {topicOptions.map(pid => <option key={pid} value={pid}>{topicName(pid)}</option>)}
        </select>
      </div>
    </div>
    <h3 className="archive-subhead">待订正<small aria-live="polite">{pendingItems.length} 题组 · {pendingPartsTotal} 个待订正位置</small></h3>
    {pendingItems.length ? <ul className="archive-cards" data-testid="archive-pending">
      {pendingItems.map(row => {
        if (row.type === 'skill') {
          const anchor = skillAnchor(row)
          return <li key={row.key} {...cardProps(row)}>
            <div className="archive-card-main">
              <small>{subjectNames[row.subject ?? ''] ?? '练习'} · {topicName(row.topic ?? '', row.topic)}</small>
              <h4>{row.name}<span className="archive-count">待订正 {row.pending!.length} 处 · 累计错 {row.wrongCount ?? 0} 次</span></h4>
              <ul className="archive-parts">
                {row.pending!.map(p => <li key={(p.itemId ?? '') + '|' + (p.partId ?? '')}>
                  <button type="button" disabled={busy} onClick={() => onOpen(p.itemId!, p.partId, anchor)}>
                    去订正 · {p.title ?? '原题'}{p.label ? ' · ' + p.label : ''} · <time dateTime={p.at ?? ''}>{fmt(p.at)}</time>
                  </button>
                </li>)}
              </ul>
            </div>
          </li>
        }
        return <li key={row.key} {...cardProps(row)}>
          <div className="archive-card-main">
            <small>{subjectNames[row.subject ?? ''] ?? row.subject} · {row.year} 年第 {row.number} 题</small>
            <h4>自编样例 · {row.title || '年卷练习'}<span className="archive-count">错 {row.wrongCount ?? 0} 次（整题计次）</span></h4>
            <ul className="archive-parts">
              {(row.pending ?? []).map((p, i) => <li key={(p.partId ?? p.n ?? i) + '-' + (p.at ?? i)}>
                <PaperLink subject={row.subject!} year={row.year!} number={row.number!}
                  filters={{ msub: subject || undefined, mtopic: topic || undefined }}
                  part={paperPartValue(p)} anchor={paperAnchor(row)} className="archive-part-link">
                  去订正 · {paperPartLabel(p)}
                </PaperLink>
              </li>)}
            </ul>
            {!!row.pids?.length && <div className="archive-topic-links">相关考点：
              {row.pids.map(pid => <Link key={pid} to="/knowledge/$topic" params={{ topic: pid }}>{topicName(pid)}</Link>)}
            </div>}
          </div>
        </li>
      })}
    </ul> : <p className="archive-empty">当前筛选下没有待订正的错题。练习或自编样例答错后会在这里按考点聚合。</p>}

    <h3 className="archive-subhead">已订正与只读历史<small>{historyItems.length} 条</small></h3>
    {historyItems.length ? <ul className="archive-cards" data-testid="archive-history">
      {historyItems.map(row => {
        const linkOk = linkable(row)
        return <li key={row.key} {...cardProps(row)}>
          <div className="archive-card-main">
            <small>{row.subject ? (subjectNames[row.subject] ?? row.subject) : '旧档历史'}</small>
            <h4>{row.type === 'paper' ? (row.year + ' 年第 ' + row.number + ' 题 · ' + (row.title || ''))
              : row.type === 'missing' ? (row.name ?? row.key) : (row.name ?? row.key)}
              {!!row.wrongCount && <span className="archive-count">累计错 {row.wrongCount} 次</span>}
              {!!row.staleCount && <span className="archive-count">旧版错问 {row.staleCount} 条（只读）</span>}
            </h4>
            {row.correctedCount != null && row.correctedCount > 0 && <small>已订正 {row.correctedCount} 次</small>}
            <p className="archive-readonly">{row.type === 'skill'
              ? '原错问均已订正或已失效，历史计数保留；不跳到相似题。'
              : linkOk ? '自编样例已订正，可回看原题。' : paperReadOnlyReason(row)}</p>
            {linkOk && <div className="archive-card-actions">
              <PaperLink subject={row.subject!} year={row.year!} number={row.number!} anchor={paperAnchor(row)}
                filters={{ msub: subject || undefined, mtopic: topic || undefined }}>
                回看原题（{row.year} 年第 {row.number} 题）
              </PaperLink>
              {!!row.pids?.length && <div className="archive-topic-links">相关考点：
                {row.pids.map(pid => <Link key={pid} to="/knowledge/$topic" params={{ topic: pid }}>{topicName(pid)}</Link>)}
              </div>}
            </div>}
          </div>
        </li>
      })}
    </ul> : <p className="archive-empty">暂无已订正或只读历史错题。</p>}
  </section>
}

type MarkState = 'learning' | 'weak' | 'none'

function ClassesSection({ archive, points, pointName, pointSubject, canLink, busy, onMark }: {
  archive: ArchiveInfo
  points: PointInfo[]
  pointName: (id: string, fallback?: string) => string
  pointSubject: (id: string) => string
  canLink: (id: string) => boolean
  busy: boolean
  onMark?: (input: { pid: string, st: string }) => Promise<unknown>
}) {
  const [pickPid, setPickPid] = useState('')
  const [pickState, setPickState] = useState<MarkState>('learning')
  const [marking, setMarking] = useState(false)
  const [message, setMessage] = useState('')
  const learning = archive.learningItems ?? []
  const weak = archive.suggestedItems ?? []
  const defaultPid = points[0]?.id ?? ''
  const effectivePid = points.some(t => t.id === pickPid) ? pickPid : defaultPid

  async function saveMark(pid: string, st: MarkState) {
    if (!pid || !onMark) return
    setMarking(true)
    setMessage('')
    try {
      await onMark({ pid, st })
      setMessage('考点标记已更新')
    } catch {
      setMessage('未能确认标记结果，请刷新学档后重试。')
    } finally {
      setMarking(false)
    }
  }

  const renderList = (rows: TopicItem[], kind: 'learning' | 'weak') => rows.length
    ? <ul className="study-list">{rows.map(row => {
        const next: MarkState = kind === 'learning' ? 'weak' : 'learning'
        const subj = pointSubject(row.pid)
        return <li key={row.pid}>
          <div>
            <b>{pointName(row.pid, row.name)}</b>
            <small>{subj ? subjectNames[subj] + ' · ' : ''}{kind === 'learning' ? '手动标记在学 · 不等于独立掌握' : '手动标记薄弱 · 待加强，不代表已掌握'}</small>
          </div>
          <div className="archive-inline-actions">
            {canLink(row.pid) && <Link to="/knowledge/$topic" params={{ topic: row.pid }}>去考点</Link>}
            <button type="button" disabled={busy || marking} onClick={() => void saveMark(row.pid, next)}>
              {kind === 'learning' ? '标为薄弱' : '标为在学'}
            </button>
            <button type="button" disabled={busy || marking} onClick={() => void saveMark(row.pid, 'none')}>取消标记</button>
          </div>
        </li>
      })}</ul>
    : <p>{kind === 'learning' ? '暂无手动标记为“在学”的考点。' : '暂无手动标记为“薄弱”的考点。'}</p>

  return <section className="archive-block" aria-labelledby="archive-classes-title">
    <div className="archive-section-head">
      <h2 id="archive-classes-title">学习与薄弱分类<small>来自真实手动标记状态 · 弱项不伪称掌握</small></h2>
    </div>
    <div className="archive-two-col">
      <div><h3>学习中<small>{learning.length} 项</small></h3>{renderList(learning, 'learning')}</div>
      <div><h3>薄弱待加强<small>{weak.length} 项</small></h3>{renderList(weak, 'weak')}</div>
    </div>
    <form className="archive-mark-form" onSubmit={event => { event.preventDefault(); void saveMark(effectivePid, pickState) }}>
      <label>手动标记考点
        <select aria-label="手动标记考点" disabled={marking} value={effectivePid} onChange={e => { setPickPid(e.target.value); setMessage('') }}>
          {points.length ? points.map(t => <option key={t.id} value={t.id}>{subjectNames[t.subject] ?? t.subject} · {t.name}</option>)
            : <option value="">正在加载考点目录…</option>}
        </select>
      </label>
      <label>标记状态
        <select aria-label="手动标记状态" disabled={marking} value={pickState} onChange={e => { setPickState(e.target.value as MarkState); setMessage('') }}>
          <option value="learning">在学</option>
          <option value="weak">薄弱</option>
          <option value="none">取消标记</option>
        </select>
      </label>
      <button type="submit" disabled={busy || marking || !effectivePid}>保存标记</button>
      <small role="status">{message || '手动标记仅影响本页分类与考点状态，不计学习日或独立掌握。'}</small>
    </form>
  </section>
}

function eventResultText(result?: string, self?: boolean) {
  void self
  if (result === 'ok') return '答对'
  if (result === 'wrong') return '答错'
  if (result === 'missing') return '漏选'
  if (result === 'self-right') return '自评答对'
  if (result === 'self-wrong') return '自评待订正'
  if (result === 'partial') return '部分对'
  return result || '已记录'
}

function DynamicsSection({ archive, canLink, topicName, busy, onOpen, filters }: {
  filters: ArchiveFilters,
  archive: ArchiveInfo, canLink: (id: string) => boolean, topicName: (id: string, fallback?: string) => string,
  busy: boolean, onOpen: (id: string, part?: string, anchor?: string) => void,
}) {
  const events = (archive.events ?? archive.recent).slice(0, 20)
  const pointEvents = (archive.pointEvents ?? []).slice(0, 20)
  return <section className="archive-block" aria-labelledby="archive-dynamics-title" id="archive-row-dynamics">
    <div className="archive-section-head">
      <h2 id="archive-dynamics-title">近期记录<small>两类动态各取最近 20 条 · 北京时间</small></h2>
    </div>
    <div className="archive-two-col">
      <div>
        <h3>学习动态<small aria-live="polite">{events.length} / 最多 20 条</small></h3>
        {events.length ? <ol className="study-list archive-events" data-testid="archive-events">
          {keyed(events).map(({ item: row, key }) => <li key={key}>
            <time dateTime={row.at}>{fmt(row.at)}</time>
            {row.migrated || row.missing || row.legacy || row.stale ? <div>
              <b>{row.kind === 'paper' && row.subject ? (subjectNames[row.subject] ?? row.subject) + ' · ' + row.year + ' 年第 ' + row.number + ' 题'
                : row.name ?? row.itemId ?? '历史记录'}</b>
              <small>{row.migrated ? '历史迁移记录只读' : '历史版本只读'}{row.version !== undefined ? '（v' + row.version + '）' : ''} · 不回链现行题目</small>
            </div> : row.kind === 'exam' && row.progress && row.subject && row.year && row.number ? <div>
              <b>真题 · {subjectNames[row.subject] ?? row.subject} · {row.year} 年第 {row.number} 题</b>
              <small>{examProgressText(row.progress)}</small>
              <PaperLink subject={row.subject} year={row.year} number={row.number} filters={filters}
                anchor="exam">继续真题</PaperLink>
            </div> : row.kind === 'paper' && row.subject && row.year != null && row.number != null ? <div>
              <b>{subjectNames[row.subject] ?? row.subject} · {row.year} 年第 {row.number} 题{row.partId ? ' · ' + partIdLabel(row.partId) : row.n != null ? ' · 第 ' + row.n + ' 问' : ''}</b>
              <small>自编样例 · {eventResultText(row.result)}</small>
              <PaperLink subject={row.subject} year={row.year} number={row.number} filters={filters}
                part={row.partId ?? (row.n != null ? row.n : undefined)} anchor="dynamics">回看年卷题</PaperLink>
            </div> : row.kind === 'lesson' ? <div>
              <b>课件 · {row.lessonTopic ? topicName(row.lessonTopic) : '考点名称同步中'}</b>
              <small>{lessonActions[row.action ?? ''] ?? row.action ?? '课件学习'}
                {row.action === 'step' && row.step != null ? '（第 ' + row.step + ' 步）' : ''}</small>
              {row.lessonTopic && canLink(row.lessonTopic) &&
                <Link to="/knowledge/$topic" params={{ topic: row.lessonTopic }}
                  search={{ ...filters, from: 'archive', archiveFrom: 'dynamics' }} hash="lesson">回到考点课件</Link>}
            </div> : row.itemId ? <div>
              <b>{row.source === 'drill' ? '专项 · ' : row.source === 'prerequisite' ? '先修短题 · ' : ''}{row.name ?? row.itemId}{row.label ? ' · ' + row.label : ''}</b>
              <small>{row.kind === 'attempt' ? eventResultText(row.result) : '求助 · ' + (helpLabels[row.kind] ?? row.kind)}</small>
              <button type="button" disabled={busy} onClick={() => onOpen(row.itemId!, row.partId, 'dynamics')}>回看原题</button>
            </div> : <div><small>过程记录</small></div>}
          </li>)}
        </ol> : <p>还没有有效学习动态。有效判分（含错答与样例自评）会记录在这里，浏览与标记不计学习日。</p>}
      </div>
      <div>
        <h3>考点标记动态<small aria-live="polite">{pointEvents.length} / 最多 20 条</small></h3>
        {pointEvents.length ? <ol className="study-list archive-events" data-testid="archive-point-events">
          {keyed(pointEvents).map(({ item: row, key }) => <li key={key}>
            <time dateTime={row.at}>{fmt(row.at)}</time>
            <div>
              <b>{topicName(row.pid, row.name)}</b>
              <small>{pointActions[row.action] ?? row.action} · 手动标记记录，不计学习日</small>
            </div>
            {canLink(row.pid) && <Link to="/knowledge/$topic" params={{ topic: row.pid }}
              search={{ ...filters, from: 'archive', archiveFrom: 'dynamics' }}>查看考点</Link>}
          </li>)}
        </ol> : <p>还没有考点标记动态。手动标记考点后会在这里按时间倒序显示。</p>}
      </div>
    </div>
  </section>
}

export function ArchiveView(props: Props) {
  const { data, busy, userId, nickname, focus, msub, mtopic, onFilter, goalsSlot, onOpen, onMark } = props
  const [liveState, setLiveState] = useState<{ user: string, value: ArchiveInfo }>()
  const [pointList, setPointList] = useState<PointInfo[]>([])
  const [mapError, setMapError] = useState(false)
  const [mapQuery, retryMap] = useRefresh(userId)
  const [syncError, setSyncError] = useState('')
  const [archiveQuery, refreshArchive] = useRefresh(userId, data)
  const pendingMark = useRef<{
    user: string, pid: string, st: string, resolve: () => void, reject: () => void,
  } | undefined>(undefined)
  const live = liveState && liveState.user === userId ? liveState.value : undefined
  const archive: ArchiveInfo = live ?? data.archive
  const feedback = live?.feedback ?? data.feedback
  const pointMap = new Map(pointList.map(p => [p.id, p]))
  const topicName = (id: string, fallback?: string) => {
    const mapped = pointMap.get(id)?.name ?? data.knowledge.topics.find(t => t.id === id)?.name
    if (mapped) return mapped
    return fallback && fallback !== id ? fallback : '考点名称同步中'
  }
  const pointSubject = (id: string) => pointMap.get(id)?.subject ?? ''
  const canLink = (id: string) => pointMap.has(id)

  // 复用受身份保护的三科目录 /api/me/subjects/{math,physics,chemistry}/map（map_data.t 全量 387 点，非 20 试点）。
  useEffect(() => {
    const userId = mapQuery.value
    if (!userId) return
    let active = true
    Promise.all((['math', 'physics', 'chemistry'] as const).map(s => api(userId, 'me/subjects/' + s + '/map')))
      .then(maps => {
        if (!active) return
        const seen = new Map<string, PointInfo>()
        for (const map of maps) {
          const dict = map?.map_data?.t ?? {}
          for (const p of Object.values(dict) as { id?: unknown, name?: unknown, subject?: unknown }[]) {
            if (p && typeof p.id === 'string' && typeof p.name === 'string' && !seen.has(p.id)) {
              const subj = ['math', 'physics', 'chemistry'].includes(String(p.subject)) ? String(p.subject) : String(map.subject_id ?? '')
              seen.set(p.id, { id: p.id, name: p.name, subject: subj })
            }
          }
        }
        const list = [...seen.values()]
        if (list.length) { setPointList(list); setMapError(false) }
        else setMapError(true)
      })
      .catch(() => { if (active) setMapError(true) }) // 断网不清空已缓存目录
    return () => { active = false }
  }, [mapQuery])

  useEffect(() => {
    const userId = archiveQuery.value
    if (pendingMark.current && pendingMark.current.user !== userId) {
      pendingMark.current.reject()
      pendingMark.current = undefined
    }
    if (!userId) return
    const mark = pendingMark.current
    let active = true
    api(userId, 'me/archive').then((value: ArchiveInfo) => {
      if (!active || mark !== pendingMark.current) return
      setLiveState({ user: userId, value })
      setSyncError('')
      if (mark) {
        pendingMark.current = undefined
        const learning = value.learningItems?.some(r => r.pid === mark.pid) ?? false
        const weak = value.suggestedItems?.some(r => r.pid === mark.pid) ?? false
        if (learning === (mark.st === 'learning') && weak === (mark.st === 'weak')) mark.resolve()
        else mark.reject()
      }
    }).catch(() => {
      if (!active || mark !== pendingMark.current) return
      pendingMark.current = undefined
      mark?.reject()
      setSyncError('动态存档暂时未能同步，先显示已加载的缓存学档。')
    })
    return () => { active = false }
  }, [archiveQuery])

  const handleMark = onMark && userId ? async (input: { pid: string, st: string }) => {
    await onMark(input)
    // 等本次重拉的分类和动态一起落到页面，之前发出的请求不能完成本次保存。
    await new Promise<void>((resolve, reject) => {
      pendingMark.current = { user: userId, ...input, resolve, reject }
      refreshArchive()
    })
  } : undefined

  const target = useMemo(() => ({ focus, refresh: archiveQuery.version }), [focus, archiveQuery.version])
  useEffect(() => {
    if (!target.focus || !live) return
    const frame = requestAnimationFrame(() => {
      const node = document.getElementById('archive-row-' + target.focus)
      node?.scrollIntoView({ block: 'center' })
      if (node && node.tabIndex >= 0) node.focus({ preventScroll: true })
      else if (node) { node.setAttribute('tabindex', '-1'); node.focus({ preventScroll: true }) }
    })
    return () => cancelAnimationFrame(frame)
  }, [target, live])

  const legacy = archive.legacy
  const earnedCount = feedback.badges.filter(b => b.unlocked).length
  const metrics = [
    ['学习天数', archive.studyDays, '天'], ['连续学习', archive.streak, '天'],
    ['今日完成', archive.todayCompleted, '题'], ['练习累计作答', archive.attempts, '次'],
    ['练习独立首答', archive.independent, '题'], ['练习订正', archive.corrected, '题'],
  ] as const

  return <section data-testid="archive" className="archive-page">
    <div className="study-banner archive-banner" id="archive-row-overview">
      <div className="archive-title-block">
        <h1>我的学档</h1>
        <p>当前身份：{nickname || '本机演示学档'}</p>
        <small>学档编号 {userId ?? '当前学档'}</small>
      </div>
      {metrics.map(([title, value, unit]) => <div key={title} className="archive-metric">
        {title}<p><strong>{value}</strong> {unit}</p></div>)}
    </div>
    <div className="archive-overview-bar">
      <p>最近学习：<b>{archive.lastStudy ? fmt(archive.lastStudy) : '暂无学习记录'}</b></p>
      <p>今天学习 <b>{duration(archive.todaySeconds ?? data.time.todaySeconds)}</b> · 累计用时 <b>{duration(archive.totalSeconds ?? data.time.totalSeconds)}</b></p>
      <p>徽章：<b>{earnedCount} / {feedback.badges.length}</b> 枚已获得</p>
      <button type="button" disabled={busy || !userId} onClick={() => {
        if (mapError) retryMap()
        refreshArchive()
      }}>刷新学档</button>
      <small className="archive-note archive-stat-scope">练习统计含专项和先修短题。真题进度与自编样例成绩在学习动态中分开显示，均不计入练习独立掌握。</small>
    </div>
    {syncError && <p className="archive-note" role="status">{syncError}</p>}
    {mapError && !pointList.length && <p className="archive-note" role="status">考点目录暂未加载完成，已保留现有学档内容，联网后可点刷新重试。</p>}

    <div className="archive-summary-grid">
      <section className="archive-badges-box" aria-label="学档徽章">
        <h2>徽章与首达<small>与今日反馈同口径</small></h2>
        <ul className="archive-badges">
          {feedback.badges.map(b => <li key={b.key} data-earned={b.unlocked}>
            <strong>{b.label}</strong><span>{b.unlocked ? '已获得' : '未获得'} · {b.have}/{b.goal}</span>
          </li>)}
        </ul>
        <p className="archive-note">连续学习按北京时间统计练习、活动判分和样例作答。浏览、时长与手动标记不计学习日。</p>
      </section>
      <section className="archive-transfer-box" aria-label="首次独立延迟变式">
        <h2>延迟变式回看</h2>
        <FirstTransfer award={feedback.firstTransfer}/>
        {feedback.firstTransfer
          ? <button type="button" disabled={busy} onClick={() => onOpen(feedback.firstTransfer!.itemId, undefined, 'overview')}>
              回看首次通过的延迟变式 · {feedback.firstTransfer.skill}
            </button>
          : <p>尚未完成首次独立延迟变式。到期独立完成延迟变式后，这里会保留回看入口。</p>}
      </section>
    </div>

    <MistakesSection archive={archive} topicName={topicName} subject={msub ?? ''} topic={mtopic ?? ''}
      onFilter={(s, t) => onFilter?.(s, t)} busy={busy} focus={focus} onOpen={onOpen}/>
    <ClassesSection key={userId} archive={archive} points={pointList} pointName={topicName} pointSubject={pointSubject}
      canLink={canLink} busy={busy} onMark={handleMark}/>
    <DynamicsSection archive={archive} canLink={canLink} topicName={topicName} busy={busy} onOpen={onOpen} filters={{ msub, mtopic }}/>

    {legacy && <aside className="archive-legacy" aria-label="历史升级摘要" data-testid="archive-legacy">
      <h2>旧档升级历史摘要<small>只读摘要</small></h2>
      <p>{legacy.notice || '旧档历史为只读记录，不计入当前掌握、错题或复测。'}</p>
      <p>历史作答 {legacy.attempts?.count ?? 0} 条
        {legacy.attempts?.firstDate ? ' · 日期 ' + legacy.attempts.firstDate + ' 至 ' + (legacy.attempts.lastDate ?? '') : ''}
        {' · 版本 '}{legacy.attempts?.versions?.length ? legacy.attempts.versions.join('、') : '未记录'}</p>
      <p>过程事件 {legacy.learnEvents?.count ?? 0} 条 · 时长区间 {legacy.studyIntervals?.count ?? 0} 段 · 考点标记 {legacy.pointStates?.count ?? 0} 项</p>
    </aside>}

    <div className="study-columns">
      <div>
        <h2>技能进度</h2>
        <ul className="study-list skill-scroll">{archive.skills.map(skill => (
          <li key={skill.topic + skill.name}>
            <div>
              <h3>{skill.name}</h3>
              <small>作答 {skill.attempts} 次 · 独立首答正确 {skill.independent} 题 · 订正 {skill.corrected} 题 · 求助 {skill.helped} 次</small>
            </div>
            <div className="study-level">{skill.level === 'new' && (skill.attempts || skill.helped) ? '专项练习中' : (levelLabels[skill.level] ?? skill.level)}</div>
          </li>
        ))}</ul>
        <small className="study-note">独立首答正确只统计首次作答前未求助的题。订正指先答错、后来答对。</small>
      </div>
      <div>
        <h2>科目目标</h2>
        {goalsSlot}
        <small className="study-note">填写最近成绩与目标分，可增加相应科目的练习比重。</small>
      </div>
    </div>

    <div id="archive-row-suggestions">
      <Review review={data.review} busy={busy} showMistakes={false}
        onOpen={(id, part) => onOpen(id, part, 'suggestions')}/>
    </div>
  </section>
}
