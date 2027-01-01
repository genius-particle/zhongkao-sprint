import { subjectNames, type Subject } from './subject'
import { Link, useLocation, useNavigate, useRouter, useSearch } from '@tanstack/react-router'
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Countdown, SkillEntry, type StudyData } from './StudyHome'
import { ExamHits, examTest, PaperRedirect, ReferenceList, YearButtons, type Paper } from './ExamDocs'
import { labels, PointState, type Mark, type SaveMark } from './PointState'
import { cockpitSearch, pointRoute, type Origin, type Panel as Search, type Position, type SkillOrigin } from './cockpitOrigin'

type Progress = { total: number, lit: number, weak: number, learning: number }
type Group = { name: string, points: string[], suggested?: string | null }
type Card = Group & {
  progress: Progress, color: string, score: number, scoreLabel?: string,
  partners?: string[], exact?: boolean, note?: string
}
type Point = Mark & {
  id: string, name: string, vol: string, domain: string, card: string,
  pre: string[], unlocks: string[], courses: string[], lesson: boolean,
  concept: string, goal: string, example?: string,
  ready: boolean
}

export type CockpitData = {
  hasPartData: boolean
  subject: Subject, dday: StudyData['dday'], progress: Progress, skills: { total: number, mastered: number },
  domains: Card[], blocks: Card[], books: { name: string, chapters: Group[] }[],
  papers: Paper[], points: Record<string, Point>, next: { id: string, mode: 'go' | 'gap' } | null
}

declare module '@tanstack/react-router' {
  interface HistoryState {
    cockpitDepth?: number
    cockpitPosition?: Position
    paperOrigin?: { year: number, number: number, origin: Origin }
  }
}

function Counts({ value: { total, lit, learning, weak } }: { value: Progress }) {
  return <span className="ck-count">拿下 {lit}/{total}　在学 {learning}　薄弱 {weak}</span>
}

function weight(c: Card) {
  const shared = c.partners?.length ? '与' + c.partners.join('、') : ''
  return (c.exact === false ? '约 ' : '') + shared + (c.scoreLabel ?? c.score + ' 分 · ' + c.note)
}

function groupKey(book: string, chapter: string) {
  return book + ' · ' + chapter
}

function Drawer({ title, close, children }: { title: string, close: () => void, children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  // biome-ignore lint/a11y/useKeyWithClickEvents: 点击遮罩关闭，键盘由 dialog 的 Escape 取消事件和关闭按钮处理。
  return <dialog ref={ref} aria-labelledby="ck-title" className="ck-drawer"
    onCancel={event => { event.preventDefault(); close() }}
    onClick={event => {
      if (event.target === event.currentTarget && event.clientX < event.currentTarget.getBoundingClientRect().left) close()
    }}>
    <div className="ck-row">
      <h2 id="ck-title">{title}</h2>
      <button type="button" aria-label="关闭抽屉" className="ck-light" onClick={close}>关闭</button>
    </div>
    {children}
  </dialog>
}

type PointActions = { info: CockpitData, show: (point: string) => void }

function KnowledgeLink({ point, lesson = false, origin }: { point: Point, lesson?: boolean, origin?: Origin }) {
  const href = useLocation({ select: location => location.href })
  const back = origin ? '/subject/' + origin.s + '?fromCockpit=' + encodeURIComponent(JSON.stringify(origin)) : href
  return <Link to="/knowledge/$topic" params={{ topic: point.id }} search={{ back }} hash={lesson ? 'lesson' : undefined}>
    {lesson ? '直接看课 ›' : '查看知识页 ›'}
  </Link>
}

type DetailProps = PointActions & {
  point: Point, back: () => void, data: StudyData, save: SaveMark, search: Search, position: Position,
  openDoc: (hash: string, view?: Position) => void, remember: (position: Position) => void
}

function PointDetail({ point, info, show, back, data, save, search, position, openDoc, remember }: DetailProps) {
  const [view, setView] = useState(position)
  const origin = { ...search, ...view, s: info.subject, point: point.id }
  const previous = search.stack?.at(-1)
  const topic = data.knowledge.topics.find(t => t.id === point.id)
  useEffect(() => remember(view), [view, remember])
  function update(patch: Position) {
    setView(current => ({ ...current, ...patch }))
  }
  const { vol, domain, card, pre, unlocks, courses } = point
  return <div className="ck-scroll" onScroll={event => update({ y: event.currentTarget.scrollTop })}>
    <button type="button" className="back" onClick={back}>
      ‹ {previous ? '返回' + info.points[previous].name : search.panel ? '返回清单' : '返回驾驶舱'}
    </button>
    <div className="ck-concept">
      <p><strong>考什么</strong>{point.concept}</p>
      <p><strong>学习目标</strong>{point.goal}</p>
      {point.example && <p><strong>典型例子</strong>{point.example}</p>}
      {!courses.length ? <small>{point.example
        ? '暂无专项练习，可先看分步讲解。'
        : '暂无专项练习和分步例子，可先对照目标自查。'}</small>
        : !point.example && <small>暂无分步例子，可先做下方的专项练习。</small>}
    </div>
    <small>{groupKey(vol, domain)} · {card}</small>
    <PointState point={point} save={save} exam={examTest(info, point.id)}/>
    <div className="ck-links">
      <KnowledgeLink point={point} origin={origin}/>
      {point.lesson && <KnowledgeLink point={point} lesson origin={origin}/>}
    </div>
    {topic?.skills.map(skill => {
      const task = data.tasks.find(t => t.topic === point.id && t.name === skill.name)
      const questions = skill.drills.filter(q => courses.includes(q.id))
      return <details className="ck-skill" key={skill.name} open={view.sk === skill.name}
        onToggle={event => {
          if (event.currentTarget.open && view.sk !== skill.name) update({ sk: skill.name })
          else if (!event.currentTarget.open && view.sk === skill.name) update({ sk: undefined })
        }}>
        <summary>{skill.name} · {task?.level === 'mastered' ? '已独立掌握' : '查看练习'}</summary>
        {questions.map(q => <Link key={q.id} to="/item/$id" params={{ id: q.id }} search={{ fromCockpit: origin }}>
          {q.label} · {q.title} · {q.result === 'ok' ? '已答对' : q.result === 'wrong' ? '待订正' : '去练习'} ›
        </Link>)}
      </details>
    })}
    {!topic && courses.map(id => <Link key={id} to="/item/$id" params={{ id }} search={{ fromCockpit: origin }}>
      {data.drills.find(d => d.id === id)?.title ?? '关联练习'} ›
    </Link>)}
    <ExamHits info={info} point={point} openDoc={hash => openDoc(hash, view)} origin={origin} expand={more => update({ more })}/>
    {[{ name: '先修知识', ids: pre }, { name: '后续考点', ids: unlocks }].map(({ name, ids }) =>
      <section key={name}>
        <h3>{name}</h3>
        {ids.length === 0 && <small>没有列出{ name }</small>}
        {ids.map(key => <PointButton key={key} point={info.points[key]} show={show}/>)}
      </section>)}
    <h3>历年卷面</h3>
    <div className="ck-filter">
      <YearButtons info={info} origin={origin}/>
    </div>
  </div>
}

function PointButton({ point: p, show }: { point: Point, show: (id: string) => void }) {
  return <button type="button" className="ck-point" data-point={p.id} onClick={() => show(p.id)}>
    <b>{p.name}</b>
    <small data-mark={p.state}>{labels[p.state]} · {p.lesson ? '有讲解' : p.courses.length ? '有短题' : '看考点'} ›</small>
  </button>
}

function PointList({ info, show, group, search, filter }: PointActions & {
  group: Group, search: Search, filter: (patch: Search) => void
}) {
  const word = search.word?.trim() ?? ''
  const matches = group.points.map(id => info.points[id]).filter(p => (p.name + p.domain).includes(word))
  const weak = matches.filter(p => p.state === 'weak')
  const rows = search.weak ? weak : matches
  const next = rows.find(p => p.id === group.suggested)
  const ready = rows.filter(p => p !== next && (p.ready || p.state === 'lit'))
  const locked = rows.filter(p => p !== next && !p.ready && p.state !== 'lit')
  function sections(points: Point[], title: string) {
    if (!points.length) return null
    const chapters = new Map<string, Point[]>()
    for (const p of points) {
      const key = groupKey(p.vol, p.domain)
      if (!chapters.has(key)) chapters.set(key, [])
      chapters.get(key)!.push(p)
    }
    const order = (p: Point) => p.state === 'lit' ? 2 : p.lesson ? 0 : 1
    return <section>
      <h3>{title} · {points.length} 个考点</h3>
      {info.books.flatMap(book => book.chapters.map(c => {
        const name = groupKey(book.name, c.name)
        const chapter = chapters.get(name)
        return chapter && <div key={name}>
          <h4>{name} · {chapter.length}</h4>
          {chapter.sort((a, b) => order(a) - order(b)).map(p =>
            <PointButton key={p.id} point={p} show={show}/>)}
        </div>
      }))}
    </section>
  }
  return <>
    <input type="search" aria-label="清单内搜索" placeholder="搜索考点或章节" maxLength={80}
      value={search.word ?? ''} onChange={e => filter({ word: e.target.value || undefined })}/>
    <div className="ck-filter">
      <button type="button" aria-pressed={!search.weak} onClick={() => filter({ weak: undefined })}>全部 ({matches.length})</button>
      <button type="button" aria-pressed={!!search.weak} onClick={() => filter({ weak: true })}>只看薄弱 ({weak.length})</button>
      {(search.word || search.weak) && <button type="button" onClick={() => filter({ weak: undefined, word: undefined })}>清空筛选</button>}
    </div>
    <div className="ck-scroll" key={word + '/' + search.weak}>
      {next && <section><h3>下一站</h3><PointButton point={next} show={show}/></section>}
      {sections(ready, '可以先学')}
      {sections(locked, '建议先复习相关知识')}
      {rows.length === 0 && <p role="status">没有符合条件的考点，试试清空筛选。</p>}
    </div>
  </>
}

function Course({ info, hash, back }: { info: CockpitData, hash: string, back: () => void }) {
  const navigate = useNavigate()
  const [, topic, id] = /^course=([a-z0-9_-]+)\/([A-Za-z0-9_-]+)$/.exec(hash) ?? []
  const point = topic === '-' ? Object.values(info.points).find(p => p.courses.includes(id)) :
    topic && Object.hasOwn(info.points, topic) ? info.points[topic] : undefined
  const mapped = point?.courses.includes(id)
  useEffect(() => {
    if (point && mapped) void navigate({
      to: '/item/$id', params: { id }, search: { fromCockpit: { s: info.subject, point: point.id } }, replace: true,
    })
  }, [point, mapped, navigate, id, info.subject])
  return <Drawer title={point?.name ?? '课程'} close={back}>
    {mapped ? <p role="status">正在打开练习…</p> : <>
      <p>这份课程暂未收录，可返回目录继续学习。</p>
      <button type="button" onClick={back}>返回目录</button>
    </>}
  </Drawer>
}

function StudyDrawer({ info, search, change, close, back, hash, invalid, panelQuestion, ...detail }: Omit<DetailProps, 'point' | 'show'> & {
  change: (s: Search, replace?: boolean) => void, close: () => void, hash: string, invalid: boolean, panelQuestion?: number
}) {
  const { panel, point } = search
  const selected = point && Object.hasOwn(info.points, point) && info.points[point]
  const doc = /^doc=past-(\d{4})(?:&q=(\d{1,3}))?$/.exec(hash)
  const paper = info.papers.find(p => doc ? doc[1] === String(p.year) : panel === 'year-' + p.year)
  const card = info.domains.find(d => panel === 'domain-' + d.name)
    ?? info.blocks.find(b => panel === 'block-' + b.name)
  const group = card
    ?? info.books.flatMap(book => book.chapters.map(c => ({ ...c, name: groupKey(book.name, c.name) })))
      .find(c => panel === 'chapter-' + c.name)
    ?? { name: '全部考点', points: Object.keys(info.points) }
  const show = (id: string) => change({ ...search, point: id,
    stack: point ? [...(search.stack ?? []), point].slice(-20) : undefined })
  if (hash.startsWith('course=')) return <Course info={info} hash={hash} back={back}/>
  if (paper) {
    // 旧年卷地址只作跳转，返回考点时不能再带回 year 面板。
    const origin = selected ? { ...search, ...detail.position, s: info.subject, point: selected.id,
      panel: panel?.startsWith('year-') ? undefined : panel } : undefined
    const number = doc ? (doc[2] ? Number(doc[2]) : undefined) : panelQuestion
    const hit = paper.slots.find(q => q.number === number)
    return <PaperRedirect subject={info.subject} year={paper.year} number={number}
      origin={origin && (number === undefined || hit?.topics.includes(origin.point)) ? origin : undefined}/>
  }
  if (hash.startsWith('doc=list-')) {
    const key = new URLSearchParams(hash).get('doc')?.slice(5)
    return <Drawer title="题型清单" close={back}>
      <button type="button" className="back" onClick={back}>‹ 返回{selected ? selected.name : '目录'}</button>
      <ReferenceList info={info} name={key ?? ''} point={selected || undefined} show={show}
        course={p => <PointButton key={p.id} point={p} show={show}/>}/>
    </Drawer>
  }
  if (invalid || hash.startsWith('doc=')) return <Drawer title="内容暂不可用" close={close}>
    <p>请检查链接，或从本科目目录重新选择。</p>
    <button type="button" onClick={back}>返回目录</button>
  </Drawer>
  if (selected) return <Drawer title={selected.name} close={close}>
    <PointDetail key={selected.id} info={info} point={selected} show={show}
      search={search} back={back} {...detail}/>
  </Drawer>
  return <Drawer title={group.name + ' · ' + group.points.length + ' 个考点'} close={close}>
    {card && <p>{weight(card)}</p>}
    <PointList info={info} group={group} search={search} show={show}
      filter={patch => change({ ...search, ...patch }, true)}/>
  </Drawer>
}

export function Cockpit({ info, first, data, save }: {
  info: CockpitData, first?: string, data: StudyData, save: SaveMark
}) {
  const { subject, domains, blocks, books, progress, skills, papers, points, next } = info
  const { lessons } = data.knowledge
  const { hash, state } = useLocation()
  const { q: panelQuestion, ...raw } = cockpitSearch(useSearch({ from: '/subject/$id' }))
  const { panel: search, origin, invalid } = pointRoute(raw, hash, subject, points)
  if (raw.panel?.startsWith('year-')) search.panel = raw.panel
  const navigate = useNavigate({ from: '/subject/$id' })
  const router = useRouter()
  const depth = state.cockpitDepth ?? 0
  const [tab, setTab] = useState(search.panel?.startsWith('chapter-') ? '按教材' :
    search.panel?.startsWith('block-') ? '按卷面' : '按领域')
  const [word, setWord] = useState(search.panel === 'all' ? search.word ?? '' : '')
  const name = subjectNames[subject]
  const key = 'cockpit-position-' + state.__TSR_key
  const initial: Position | undefined = origin ?? state.cockpitPosition
  const evidence = useRef<HTMLDetailsElement>(null)
  const tracks = data.tasks.filter(t => t.subject === subject)
  // biome-ignore lint/correctness/useExhaustiveDependencies: 每条历史记录只取一次初始快照，后续学档刷新不能重新读取滚动位置。
  const position = useMemo((): Position => {
    try {
      const saved = sessionStorage.getItem(key)
      if (saved) return JSON.parse(saved)
    } catch {}
    return { y: initial?.y, sk: initial?.sk, ly: initial?.ly, wy: initial?.wy, sec: initial?.sec, tp: initial?.tp,
      more: initial?.more }
  }, [key])
  const remember = useCallback((pos: Position) => {
    try { sessionStorage.setItem(key, JSON.stringify(pos)) } catch {}
  }, [key])
  const fromCockpit = Boolean(raw.fromCockpit) && !hash.startsWith('doc=past-') && !search.panel?.startsWith('year-')
  const restoreOrigin = useEffectEvent(() => {
    void navigate({ search, hash, replace: true, resetScroll: false, state: { cockpitPosition: position } })
  })
  const drawer = useMemo(() => ({ point: search.point, panel: search.panel }), [search.point, search.panel])
  useLayoutEffect(() => {
    if (position.wy !== undefined) window.scrollTo(0, position.wy)
    if (fromCockpit) {
      restoreOrigin()
      return
    }
    if (position.sec === 'skills' && evidence.current) {
      const card = Array.from(evidence.current.querySelectorAll<HTMLElement>('[data-skill-name]')).find(el =>
        el.dataset.skill === position.tp && el.dataset.skillName === position.sk)
      if (card || !position.tp) evidence.current.open = true
      card?.scrollIntoView({ block: 'center' })
    }
    const list = document.querySelector<HTMLElement>('.ck-drawer .ck-scroll')
    if (!list || hash.startsWith('doc=')) return
    list.scrollTop = (drawer.point ? position.y : position.ly) ?? 0
    if (drawer.point) return
    const onScroll = () => remember({ ...position, ly: list.scrollTop })
    list.addEventListener('scroll', onScroll)
    return () => list.removeEventListener('scroll', onScroll)
  }, [position, drawer, fromCockpit, hash, remember])
  function change(s: Search, replace = false, hash = '', saved?: Position) {
    const cockpitDepth = replace ? depth : depth + 1
    const list = document.querySelector('.ck-drawer .ck-scroll')
    const ly = !search.point && s.point ? list?.scrollTop : s.point || search.point ? position.ly : 0
    const cockpitPosition = { ly, wy: window.scrollY, ...saved }
    if (!search.point) remember({ wy: window.scrollY, ly: list?.scrollTop })
    void navigate({ search: s, hash, state: { cockpitDepth, cockpitPosition }, replace, resetScroll: false })
  }
  function close() {
    if (depth) router.history.go(-depth)
    else change({}, true)
  }
  function back() {
    if (depth) router.history.back()
    else if (hash.startsWith('doc=') || hash.startsWith('course=')) change(search, true, '', position)
    else change({ ...search, point: search.stack?.at(-1), stack: search.stack?.slice(0, -1) }, true)
  }
  const recommended = next && points[next.id]
  const seen = Object.keys(lessons).filter(id => points[id]?.lesson).length
  return <div className="cockpit">
    <div className="ck-row">
      <Link className="back" to="/subjects">‹ 返回科目</Link>
      <Countdown exam={info.dday}/>
      {first && <Link to="/solve" search={{ focus: first }}>进入{name}题库 ›</Link>}
    </div>
    <div className="ck-head">
      <div>
        <h1>{name}</h1>
        <Counts value={progress}/>
        <p>考点标记单独统计。跨日独立掌握 {skills.mastered}/{skills.total} 项技能。</p>
        {seen > 0 && <p>看课已接触 {seen} 个考点，不计独立通过。</p>}
      </div>
      <form className="ck-query" onSubmit={e => { e.preventDefault(); change({ panel: 'all', word: word.trim() || undefined }) }}>
        <input type="search" placeholder="搜索考点或章节" aria-label="搜索考点或章节" maxLength={80}
          value={word} onChange={e => setWord(e.target.value)}/>
        <button type="submit">查找</button>
        <button type="button" onClick={() => change({ panel: 'all', word: word.trim() || undefined, weak: true })}>只看薄弱</button>
      </form>
    </div>
    {recommended && <div className="ck-next">
      <div>
        <h2>下一站 · {recommended.name}</h2>
        <p>{next.mode === 'gap' ? '建议先补 ' + recommended.pre.filter(id => points[id].state !== 'lit').length + ' 个先修考点' :
          '先修已就绪'} · 可解锁 {recommended.unlocks.length} 个后续考点</p>
      </div>
      {next.mode === 'gap' && <button type="button" className="ck-light" onClick={() => change({ point: recommended.id })}>查看先修</button>}
      <KnowledgeLink point={recommended} lesson/>
    </div>}
    <div className="ck-row">
      <h2>{subject === 'math' ? '卷面参考' : '2025 年辽宁卷'} · {blocks.reduce((n, b) => n + b.score, 0)} 分</h2>
      <div className="ck-filter">
        {['按领域', '按教材', '按卷面'].map(label =>
          <button type="button" key={label} aria-pressed={label === tab} onClick={() => setTab(label)}>{label}</button>)}
      </div>
    </div>
    {tab === '按教材' ? books.map(book => <section key={book.name}>
      <h3>{book.name}</h3>
      <div className="ck-grid">
        {book.chapters.filter(c => c.points.length).map(c =>
          <button type="button" className="ck-chapter" key={c.name} onClick={() => change({ panel: 'chapter-' + groupKey(book.name, c.name) })}>
            {groupKey(book.name, c.name)} <small>{c.points.length} 个考点 ›</small>
          </button>)}
      </div>
    </section>) :
    <section aria-label={tab === '按卷面' ? '卷面考点' : '领域考点'} className="ck-grid">
      {(tab === '按卷面' ? blocks : domains).filter(c => c.points.length).map(c =>
        <button type="button" className={'ck-card ck-' + c.color} key={c.name}
          onClick={() => change({ panel: (tab === '按领域' ? 'domain-' : 'block-') + c.name })}>
          <b>{c.name} <span>›</span></b>
          <small>{weight(c)}</small>
          <progress value={c.progress.lit} max={c.progress.total} aria-label={c.name + '拿下进度'}/>
          <Counts value={c.progress}/>
        </button>)}
    </section>}
    {papers.length > 0 && <div className="ck-papers">
      <h2>历年卷面</h2>
      <YearButtons info={info}/>
    </div>}
    {!!tracks.length && <details className="ck-skills" ref={evidence}>
      <summary>学习证据与下一步 · 已掌握 {skills.mastered}/{skills.total} 项</summary>
      <ul className="study-list">
        {tracks.map(task => {
          const fromCockpit: SkillOrigin = { s: subject, sec: 'skills', tp: task.topic, sk: task.name }
          return <SkillEntry key={task.topic + task.name} task={task} busy={false}
            onOpen={id => navigate({ to: '/item/$id', params: { id }, search: { fromCockpit } })}
            evidence={<Link to="/knowledge/$topic" params={{ topic: task.topic }} hash="practice"
              search={{ skill: task.name, fromCockpit }}>查看判定依据 ›</Link>}/>
        })}
      </ul>
    </details>}
    {(search.panel || search.point || invalid || /^(course|doc)=/.test(hash)) &&
      <StudyDrawer info={info} search={search} panelQuestion={panelQuestion} change={change} close={close} back={back}
        hash={hash} invalid={invalid} data={data} save={save} position={position} remember={remember}
        openDoc={(nextHash, view) => change(search, false, nextHash.slice(1), view ?? position)}/>}
  </div>
}
