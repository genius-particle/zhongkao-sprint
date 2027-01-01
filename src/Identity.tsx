import { Link } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'
import { clearMarks } from './offline'
import { studyFetch } from './studyFetch'

export type Student = { id: string, slot: string, nickname?: string }
export const selectedKey = 'zhongkao.active'
const invited = (id: string | null) => id?.startsWith('member-')

function clearPositions() {
  for (const key of Object.keys(sessionStorage)) {
    if (key.startsWith('cockpit-position-')) sessionStorage.removeItem(key)
  }
}

function switchTo(slot: string) {
  const previous = localStorage.getItem(selectedKey)
  if (previous && invited(previous)) clearMarks(previous)
  clearPositions()
  localStorage.setItem(selectedKey, slot)
}

function leave() {
  clearPositions()
  window.location.replace('/login')
}

export function watchAccount() {
  const selected = localStorage.getItem(selectedKey)
  function changed() {
    const current = localStorage.getItem(selectedKey)
    if (current !== selected && (invited(selected) || invited(current) || current === 'out')) leave()
  }
  window.addEventListener('storage', changed)
  window.addEventListener('pageshow', changed)
  return () => {
    window.removeEventListener('storage', changed)
    window.removeEventListener('pageshow', changed)
  }
}

export class StudyConnectionError extends TypeError {}

export async function api(id: string, path: string, data?: object, revision = 0, isCurrent?: () => boolean, signal?: AbortSignal) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-Study': id, 'X-Study-Revision': String(revision) }
  let body = data
  if (data && /^me\/lessons\/item\/[a-z0-9-]+\/(submit|help|position|preview)$/.test(path) && '__lessonProgressKey' in data) {
    const { __lessonProgressKey, ...input } = data
    if (typeof __lessonProgressKey !== 'string') throw new TypeError('invalid-lesson-progress-key')
    headers['X-Lesson-Progress-Key'] = __lessonProgressKey
    body = input
  }
  const response = await studyFetch('/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers,
    keepalive: path === 'time',
    body: JSON.stringify(body),
    signal,
  }).catch((cause: unknown) => {
    if (!data && (path === 'me' || path === 'study') && cause instanceof TypeError) {
      throw new StudyConnectionError(cause.message)
    }
    throw cause
  })
  // 旧页面的回包不能清除新学档、重置阅读位置或把当前页面带到登录页。
  if (isCurrent && !isCurrent()) throw new Error('request-scope-expired')
  const current = localStorage.getItem(selectedKey)
  if (invited(id) && current !== id) {
    leave()
    throw new Response(null, { status: 409 })
  }
  if (response.status === 401) {
    if (current === id) switchTo('out')
    leave()
  }
  if (!response.ok) throw response
  return response.json()
}

export async function identity(slot: string, isCurrent?: () => boolean): Promise<Student> {
  if (slot === 'out') {
    leave()
    throw new Response(null, { status: 401 })
  }
  if (invited(slot)) {
    const profile = await api(slot, 'me', undefined, 0, isCurrent)
    return { slot, id: profile.user_id, nickname: profile.nickname }
  }
  const key = slot === '2' ? 'zhongkao.demo.v2.second' : 'zhongkao.demo.v2'
  const id = localStorage.getItem(key) || crypto.randomUUID()
  localStorage.setItem(key, id)
  return { id, slot }
}

async function logout() {
  const id = localStorage.getItem(selectedKey)
  const response = await studyFetch('/api/identity/logout', {
    method: 'POST', headers: id && invited(id) ? { 'X-Study': id } : {},
  })
  if (!response.ok) throw response
  switchTo('out')
}

export function Account({ student, busy, select, fail }: {
  student: Student, busy: boolean, select: (slot: string) => void, fail: (message: string) => void
}) {
  const [leaving, setLeaving] = useState(false)
  if (!student.nickname) return <>
    <label>本机学档
      <select disabled={busy} value={student.slot} onChange={event => select(event.target.value)}>
        <option value="1">学习者 1</option>
        <option value="2">学习者 2</option>
      </select>
    </label>
    <Link to="/login">登录</Link>
  </>
  return <>
    <strong title={student.nickname}>{student.nickname}</strong>
    <button type="button" disabled={busy || leaving} onClick={async () => {
      setLeaving(true)
      try {
        await logout()
        leave()
      } catch {
        fail('退出未成功，请联网后重试。')
        setLeaving(false)
      }
    }}>退出</button>
  </>
}

export function Login() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function enter(event?: FormEvent<HTMLFormElement>, demo?: string) {
    event?.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (event) {
        const form = new FormData(event.currentTarget)
        const response = await studyFetch('/api/identity/login', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nickname: form.get('nickname'), invite_code: form.get('invite_code') }),
        })
        if (!response.ok) throw response
        switchTo((await response.json()).user_id)
      } else if (demo) {
        await logout()
        switchTo(demo)
      }
      window.location.replace('/today')
    } catch (cause) {
      setError(cause instanceof Response && [400, 401].includes(cause.status)
        ? '昵称或邀请码不正确，请核对后重试。' : '无法登录，请检查网络和浏览器存储。')
      setBusy(false)
    }
  }
  return <section className="login-card">
    <h1>登录学习档案</h1>
    <p>使用老师提供的昵称和邀请码，在本机继续学习。</p>
    <form onSubmit={enter}>
      <label>昵称<input name="nickname" required maxLength={40} autoComplete="username"/></label>
      <label>邀请码<input name="invite_code" required type="password" maxLength={128} autoComplete="current-password"/></label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={busy}>登录</button>
    </form>
    <h2>本机演示</h2>
    <p>演示学档与登录学档分开保存。切换后会退出当前账号，并清除待同步标记。</p>
    <div>{['1', '2'].map(slot => <button type="button" key={slot} disabled={busy}
      onClick={() => enter(undefined, slot)}>学习者 {slot}</button>)}</div>
  </section>
}
