import { useEffect, useState } from 'react'
import { accessRequired, resumeAccess, waitingForAccess } from './studyFetch'

export function AccessNotice() {
  const [visible, setVisible] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const show = () => setVisible(true)
    window.addEventListener(accessRequired, show)
    if (waitingForAccess) show()
    return () => window.removeEventListener(accessRequired, show)
  }, [])
  if (!visible) return null
  return <aside className="access-notice" aria-label="站点验证">
    <p role="alert">请在新窗口验证邮箱，回来后点“继续学习”。未提交的答案请手动重试。</p>
    <a href="/today?renew=1" target="_blank" rel="noopener noreferrer">验证邮箱</a>
    <button type="button" onClick={async () => {
      try {
        await resumeAccess()
        setFailed(false)
        setVisible(false)
      } catch { setFailed(true) }
    }}>继续学习</button>
    {failed && <p role="alert">尚未恢复访问。若应用与浏览器不共享登录，请先记下答案，再
      <a href={window.location.href}>在本页验证</a>。刷新会丢失未提交的答案。</p>}
  </aside>
}
