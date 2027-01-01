// 个人拍照题独立页（#32）：本机选图或拍照，对照可放大的原图手工录入题面，
// 确认后保存到本机 IndexedDB。仅图文复习：没有提交、判分、讲解、掌握或排程。
// 演示学档离线可用；邀请学档打开前先联网核实身份，未核实不读本机旧内容；
// 换档、退出、重置或异步回包都会先核对当前会话再更新界面并释放图像。
import { Link } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Zoom } from '../QuestionMedia'
import { PlayerStage } from '../player/PlayerStage'
import { prepareImage, type PreparedImage } from './image'
import {
  PERSONAL_CHANGED_KEY, PersonalAccessError, PersonalLibrary, PersonalSessionError,
  PersonalStorageError, type PersonalMeta, type PersonalView,
} from './store'
import '../personal.css'

const ACTIVE_KEY = 'zhongkao.active'
const privacyNote = '个人题只保存在本机浏览器里，不会上传、同步或进入题库；恢复联网后也不会补传。'
const reviewNote = '个人题没有可信标答：仅提供图文复习，没有提交、判分、讲解、掌握度或排程动作。'

const imageTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})

type Draft = { image: PreparedImage, url: string }
type Phase = 'loading' | 'ready' | 'failed' | 'signed-out' | 'unverified'

function readActive(): string {
  return localStorage.getItem(ACTIVE_KEY) ?? '1'
}

function readChange(): string {
  try {
    return localStorage.getItem(PERSONAL_CHANGED_KEY) ?? ''
  } catch {
    return ''
  }
}

export function PersonalQuestions() {
  const [profileLabel, setProfileLabel] = useState('')
  const [phase, setPhase] = useState<Phase>('loading')
  const [records, setRecords] = useState<PersonalMeta[]>([])
  const [draft, setDraft] = useState<Draft>()
  const [text, setText] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [viewing, setViewing] = useState<{ view: PersonalView, url: string }>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [online, setOnline] = useState(true)
  const [storageNote, setStorageNote] = useState('')
  const library = useRef<PersonalLibrary | undefined>(undefined)
  const slot = useRef('')
  const seenChange = useRef('')
  const enterRun = useRef(0)
  const openRun = useRef(0)
  const imageRun = useRef(0)
  const urls = useRef(new Set<string>())
  const pickImage = useRef<HTMLInputElement>(null)
  const takePhoto = useRef<HTMLInputElement>(null)

  const revoke = useCallback((url: string | undefined) => {
    if (url) {
      URL.revokeObjectURL(url)
      urls.current.delete(url)
    }
  }, [])

  const keep = useCallback((blob: Blob) => {
    const url = URL.createObjectURL(blob)
    urls.current.add(url)
    return url
  }, [])

  const sameSession = (target: PersonalLibrary, at: string, version: number) =>
    library.current === target && slot.current === at && target.version === version

  const dropDraft = useCallback(() => {
    library.current?.abandonDraft()
    setDraft(previous => {
      revoke(previous?.url)
      return undefined
    })
    setText('')
    setConfirmed(false)
  }, [revoke])

  // 进入当前学档：演示档只读本机标识；邀请档在 open 内先联网核实身份再开库。
  // 换档、退出或同名新档：先清旧界面和旧会话，再按旧请求序号丢弃迟到回包。
  const enter = useCallback(async () => {
    const run = ++enterRun.current
    openRun.current++
    imageRun.current++
    let active: string
    try {
      active = readActive()
    } catch {
      setPhase('failed')
      setError('请允许浏览器保存本机学档标识。')
      return
    }
    slot.current = active
    const previous = library.current
    library.current = undefined
    previous?.close()
    setDraft(old => {
      revoke(old?.url)
      return undefined
    })
    setViewing(old => {
      revoke(old?.url)
      return undefined
    })
    setText('')
    setConfirmed(false)
    setError('')
    setNotice('')
    setStorageNote('')
    setProfileLabel('')
    setRecords([])
    setPhase('loading')
    try {
      const next = await PersonalLibrary.open(() =>
        enterRun.current === run && readActive() === active)
      if (enterRun.current !== run) {
        next.close()
        return
      }
      library.current = next
      setProfileLabel(next.profile.label)
      setRecords(next.list())
      setPhase('ready')
      const note = await next.estimate().catch(() => '')
      if (enterRun.current === run && library.current === next) setStorageNote(note)
    } catch (cause) {
      if (enterRun.current !== run) return
      if (cause instanceof PersonalSessionError) {
        try {
          const current = readActive()
          if (current !== slot.current) {
            slot.current = current
            void enter()
          }
        } catch {}
        return
      }
      if (cause instanceof PersonalAccessError) {
        setError(cause.message)
        setPhase(cause.reason === 'out' ? 'signed-out' : 'unverified')
        return
      }
      if (cause instanceof PersonalStorageError) {
        setPhase('failed')
        setError(cause.message)
        return
      }
      setPhase('failed')
      setError('无法读取本机个人题库，请检查浏览器存储后重试。')
    }
  }, [revoke])

  // 仅在挂载时进入本机学档；换档、退出和跨页清档由 storage/pageshow 监听触发。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 挂载只进入一次，重进由监听器和 enter 内部序号负责。
  useEffect(() => {
    try {
      slot.current = readActive()
      seenChange.current = readChange()
    } catch {
      setPhase('failed')
      setError('请允许浏览器保存本机学档标识。')
      return
    }
    void enter()
    return () => {
      enterRun.current++
      const current = library.current
      library.current = undefined
      current?.close()
      for (const url of urls.current) URL.revokeObjectURL(url)
      urls.current.clear()
    }
  }, [])

  // 换档、退出、同名新档或另一页清档/改动：本机标识或变更标记一变即整体重进，
  // 旧草稿、旧回包与旧视图全部失效。
  useEffect(() => {
    const check = () => {
      try {
        const current = readActive()
        const change = readChange()
        if (current !== slot.current || change !== seenChange.current) {
          slot.current = current
          seenChange.current = change
          void enter()
        }
      } catch {}
    }
    const markOnline = () => setOnline(navigator.onLine)
    markOnline()
    window.addEventListener('storage', check)
    window.addEventListener('pageshow', check)
    window.addEventListener('online', markOnline)
    window.addEventListener('offline', markOnline)
    return () => {
      window.removeEventListener('storage', check)
      window.removeEventListener('pageshow', check)
      window.removeEventListener('online', markOnline)
      window.removeEventListener('offline', markOnline)
    }
  }, [enter])

  async function readImage(file: File | undefined, mode: 'start' | 'replace') {
    const target = library.current
    if (!file || phase !== 'ready' || !target) return
    const at = slot.current
    const version = target.version
    const run = ++imageRun.current
    setError('')
    setNotice('')
    try {
      const prepared = await prepareImage(file)
      if (run !== imageRun.current || !sameSession(target, at, version)) return
      if (mode === 'start') target.start(prepared, '')
      else target.replaceImage(prepared)
      setDraft(previous => {
        revoke(previous?.url)
        return { image: prepared, url: keep(prepared.blob) }
      })
      const state = target.draft()
      setText(state?.text ?? '')
      setConfirmed(false)
      if (prepared.note) setNotice(prepared.note)
    } catch (cause) {
      if (run !== imageRun.current || !sameSession(target, at, version)) return
      setError(cause instanceof Error ? cause.message : '读取图片失败，请换一张试试。')
    } finally {
      if (pickImage.current) pickImage.current.value = ''
      if (takePhoto.current) takePhoto.current.value = ''
    }
  }

  function writeText(value: string) {
    setText(value)
    library.current?.edit(value)
    setConfirmed(false)
  }

  function confirmDraft() {
    setError('')
    try {
      library.current?.confirm()
      setConfirmed(true)
    } catch {
      setError('题面还没有文字，请先对照原图填写题面。')
    }
  }

  async function saveDraft() {
    const current = library.current
    if (!current || !draft) return
    const at = slot.current
    const version = current.version
    setError('')
    try {
      const { id } = await current.save(draft.image)
      if (!sameSession(current, at, version)) return
      revoke(draft.url)
      setDraft(undefined)
      setText('')
      setConfirmed(false)
      setRecords(current.list())
      setNotice(`已保存到本机（${current.profile.label}），题号 ${id}。`)
      const note = await current.estimate().catch(() => storageNote)
      if (sameSession(current, at, version)) setStorageNote(note)
    } catch (cause) {
      if (!sameSession(current, at, version)) return
      setError(cause instanceof Error ? cause.message : '保存失败，请重试。')
    }
  }

  async function openRecord(id: string) {
    const current = library.current
    if (!current) return
    const at = slot.current
    const version = current.version
    const run = ++openRun.current
    setError('')
    try {
      const view = await current.openView(id)
      if (run !== openRun.current || !sameSession(current, at, version)) return
      if (!view) return
      setViewing(previous => {
        revoke(previous?.url)
        return { view, url: keep(view.blob) }
      })
    } catch (cause) {
      if (run !== openRun.current || !sameSession(current, at, version)) return
      setError(cause instanceof Error ? cause.message : '无法打开这条个人题。')
    }
  }

  async function eraseRecord(id: string) {
    const current = library.current
    if (!current) return
    if (!window.confirm('删除这条个人题？删除后本机原图一并清除，无法恢复。')) return
    const at = slot.current
    const version = current.version
    setError('')
    try {
      if (await current.remove(id)) {
        if (!sameSession(current, at, version)) return
        setRecords(current.list())
        setViewing(previous => {
          if (previous?.view.id !== id) return previous
          revoke(previous.url)
          return undefined
        })
        setNotice('已删除。')
        const note = await current.estimate().catch(() => storageNote)
        if (sameSession(current, at, version)) setStorageNote(note)
      }
    } catch (cause) {
      if (!sameSession(current, at, version)) return
      setError(cause instanceof Error ? cause.message : '删除失败，请重试。')
    }
  }

  async function eraseAll() {
    const current = library.current
    if (!current) return
    if (!window.confirm(`清空 ${current.profile.label} 的全部个人题？其他学档不受影响，删除后无法恢复。`)) return
    const at = slot.current
    const version = current.version
    setError('')
    try {
      await current.clear()
      if (!sameSession(current, at, version)) return
      setRecords(current.list())
      setViewing(previous => {
        revoke(previous?.url)
        return undefined
      })
      setNotice(`已清空本档个人题（${current.profile.label}）。`)
      const note = await current.estimate().catch(() => storageNote)
      if (sameSession(current, at, version)) setStorageNote(note)
    } catch (cause) {
      if (!sameSession(current, at, version)) return
      setError(cause instanceof Error ? cause.message : '清空失败，请重试。')
    }
  }

  if (phase === 'signed-out') {
    return <section className="recovery" data-personal-locked="out">
      <h1>个人题库已锁定</h1>
      <p role="alert">{error || '已退出学档，本机个人题不可读取。请重新登录或选择本机学档。'}</p>
      <Link to="/login">重新登录或选择本机学档</Link>
      <Link to="/">返回今日</Link>
    </section>
  }

  if (phase === 'unverified') {
    return <section className="recovery" data-personal-locked="member">
      <h1>等待核实邀请学档身份</h1>
      <p role="alert">{error || '邀请学档需要联网核实身份后才能查看个人题；未核实前不会显示本机旧内容。'}</p>
      <button type="button" onClick={() => void enter()}>重新核实</button>
      <Link to="/login">重新登录</Link>
      <Link to="/">返回今日</Link>
    </section>
  }

  if (phase !== 'ready') {
    return phase === 'failed' ? <section className="recovery" data-personal-failed>
      <h1>个人题库未能打开</h1>
      <p role="alert">{error || '本机浏览器存储不可用，请检查设置后重试。'}</p>
      <button type="button" onClick={() => window.location.reload()}>重新加载</button>
      <Link to="/">返回今日</Link>
    </section> : <p role="status">正在准备个人题库…</p>
  }

  const view = viewing?.view
  if (view) {
    return <div className="personal-page" data-personal-view={view.id}>
      <Link className="back" to="/personal" onClick={event => {
        event.preventDefault()
        revoke(viewing?.url)
        setViewing(undefined)
      }}>‹ 返回列表</Link>
      <PlayerStage of={{ source: 'personal', id: view.id }} mode="review">
        <article className="personal-article">
          <strong data-personal-profile>{profileLabel}</strong>
          <h1>{view.text}</h1>
          <div className="personal-figure">
            <Zoom label="个人题原图">
              <img src={viewing?.url} alt="个人题原图" width={view.width || undefined} height={view.height || undefined}/>
            </Zoom>
          </div>
          <ul className="personal-panels">
            {view.panels.map(panel => <li key={panel.id} data-personal-panel>
              {panel.label} · {panel.ask}：无需作答，对照原图复习这条题面。
            </li>)}
          </ul>
          <footer>{reviewNote} 保存于 {imageTime.format(new Date(view.createdAt))}，最近修改 {imageTime.format(new Date(view.updatedAt))}。</footer>
          <div className="personal-actions">
            <button type="button" onClick={() => {
              revoke(viewing?.url)
              setViewing(undefined)
            }}>返回列表</button>
            <button type="button" className="personal-danger" onClick={() => void eraseRecord(view.id)}>删除这条</button>
          </div>
        </article>
      </PlayerStage>
      {error && <p role="alert" className="personal-message">{error}</p>}
    </div>
  }

  if (draft) {
    const canConfirm = text.trim() !== ''
    return <div className="personal-page" data-personal-compose>
      <Link className="back" to="/personal" onClick={event => {
        event.preventDefault()
        dropDraft()
      }}>‹ 放弃本次录入</Link>
      <article className="personal-article">
        <strong data-personal-profile>个人拍照题 · {profileLabel} · 校对中</strong>
        <h1>对照原图录入题面</h1>
        <div className="personal-compose">
          <div className="personal-figure">
            <Zoom label="待校对原图">
              <img src={draft.url} alt="待校对原图"/>
            </Zoom>
            <small>放大核对后再录入文字。{draft.image.width}×{draft.image.height}</small>
          </div>
          <div>
            <label>题面文字
              <textarea data-personal-text value={text} rows={4} maxLength={4000}
                placeholder="按原样录入题面文字，例如：1+2=?"
                onChange={event => writeText(event.target.value)}/>
            </label>
            <p className="personal-hint">修改文字或换图后需要重新确认。空白题面不能保存。</p>
            <div className="personal-actions">
              <button type="button" aria-pressed={confirmed} data-personal-confirm
                disabled={!canConfirm} onClick={confirmDraft}>
                {confirmed ? '已确认校对' : '确认无误'}
              </button>
              <button type="button" data-personal-save disabled={!confirmed} onClick={() => void saveDraft()}>保存到本机</button>
              <button type="button" onClick={() => pickImage.current?.click()}>换一张图</button>
              <button type="button" onClick={() => takePhoto.current?.click()}>重新拍照</button>
              <button type="button" onClick={dropDraft}>放弃</button>
            </div>
            {confirmed && <p role="status" className="personal-hint">已确认：可以保存，或继续修改（修改后需重新确认）。</p>}
          </div>
        </div>
        {notice && <p role="status" className="personal-message">{notice}</p>}
        {error && <p role="alert" className="personal-message">{error}</p>}
        <footer>{privacyNote}</footer>
      </article>
      <input ref={pickImage} type="file" accept="image/png,image/jpeg,image/webp" hidden
        onChange={event => void readImage(event.target.files?.[0], draft ? 'replace' : 'start')}/>
      <input ref={takePhoto} type="file" accept="image/png,image/jpeg,image/webp" capture="environment" hidden
        onChange={event => void readImage(event.target.files?.[0], draft ? 'replace' : 'start')}/>
    </div>
  }

  return <div className="personal-page" data-personal-list>
    <div className="study-banner personal-head">
      <div>
        <h1>个人拍照题</h1>
        <p>{profileLabel} · 共 {records.length} 条 · 仅图文复习</p>
        <p>把纸质错题拍下来，对照原图录入题面，存在本机随时翻看。</p>
      </div>
      <div className="personal-buttons">
        <button type="button" className="study-start" data-personal-pick onClick={() => pickImage.current?.click()}>选一张图 ›</button>
        <button type="button" className="study-start" data-personal-photo onClick={() => takePhoto.current?.click()}>拍照录入 ›</button>
      </div>
    </div>
    <p role="status" className="personal-message" data-personal-offline hidden={online}>
      当前离线：仍可拍照、校对、查看和删除，数据保存在本机。
    </p>
    {notice && <p role="status" className="personal-message">{notice}</p>}
    {error && <p role="alert" className="personal-message">{error}</p>}
    {records.length > 0 ? <ul className="personal-list" data-personal-count={records.length}>
      {records.map(record => <li key={record.id} data-personal-item={record.id}>
        <div>
          <h3>{record.text}</h3>
          <small>保存于 {imageTime.format(new Date(record.updatedAt))}</small>
        </div>
        <div className="personal-actions">
          <button type="button" onClick={() => void openRecord(record.id)}>查看</button>
          <button type="button" className="personal-danger" onClick={() => void eraseRecord(record.id)}>删除</button>
        </div>
      </li>)}
    </ul> : <p className="personal-empty">还没有个人题。选一张图或直接拍照，录入题面后保存到本机。</p>}
    <div className="personal-foot">
      {storageNote && <small>{storageNote}</small>}
      <small>{privacyNote} {reviewNote}</small>
      {records.length > 0 && <button type="button" className="personal-danger" data-personal-clear onClick={() => void eraseAll()}>清空本档个人题</button>}
      <Link to="/">返回学习首页</Link>
    </div>
    <input ref={pickImage} type="file" accept="image/png,image/jpeg,image/webp" hidden
      onChange={event => void readImage(event.target.files?.[0], 'start')}/>
    <input ref={takePhoto} type="file" accept="image/png,image/jpeg,image/webp" capture="environment" hidden
      onChange={event => void readImage(event.target.files?.[0], 'start')}/>
  </div>
}
