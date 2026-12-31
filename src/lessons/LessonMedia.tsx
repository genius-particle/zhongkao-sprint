import { useEffect, useState } from 'react'
import { selectedKey } from '../Identity'
import { useRefresh } from '../useRefresh'
import { studyFetch } from '../studyFetch'
import { Zoom } from '../QuestionMedia'
import { FrameSvg } from './FrameSvg'
import type { FigureView } from './types'

// 演示学档使用 X-Study 请求头而非 Cookie：原生 <img src> 会漏带 X-Study 而 401。
// 改为同源 fetch + 显式 X-Study/Cookie 头取 Blob -> ObjectURL，切人/取消/卸载时 abort 并 revoke。
function activeDemoOrUserHeader(explicitUser?: string): Record<string, string> {
  if (explicitUser) return { 'X-Study': explicitUser }
  try {
    const active = localStorage.getItem(selectedKey) ?? '1'
    if (active === '1') {
      const id = localStorage.getItem('zhongkao.demo.v2')
      return id ? { 'X-Study': id } : {}
    }
    if (active === '2') {
      const id = localStorage.getItem('zhongkao.demo.v2.second')
      return id ? { 'X-Study': id } : {}
    }
  } catch { /* 隐私模式下回退 Cookie */ }
  return {}
}

export function AuthAssetImg({ assetRef, alt, userId, backdrop }: { assetRef: string, alt: string, userId?: string, backdrop?: boolean }) {
  const [query, reload] = useRefresh(assetRef)
  const [src, setSrc] = useState<string>()
  const [status, setStatus] = useState<'loading' | 'ready' | 'unauthorized' | 'error'>('loading')
  useEffect(() => {
    let cancelled = false
    let objectUrl: string | null = null
    const ctrl = new AbortController()
    setSrc(undefined)
    setStatus('loading')
    const headers = activeDemoOrUserHeader(userId)
    studyFetch('/api/me/lessons/asset/' + encodeURIComponent(query.value), {
      method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: ctrl.signal, headers,
    }).then(async res => {
      if (cancelled) return
      if (res.status === 401) { setStatus('unauthorized'); return }
      if (!res.ok) { setStatus('error'); return }
      const mime = res.headers.get('content-type') || ''
      if (!mime.startsWith('image/')) { setStatus('error'); return }
      const blob = await res.blob()
      if (cancelled) return
      objectUrl = URL.createObjectURL(blob)
      setSrc(objectUrl)
      setStatus('ready')
    }).catch(err => {
      if (!cancelled && err?.name !== 'AbortError') setStatus('error')
    })
    return () => {
      cancelled = true
      ctrl.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [query, userId])

  const retry = !backdrop && <button type="button" className="ll-btn" onClick={reload}>重试加载</button>

  if (status === 'unauthorized') {
    return <p className="ll-missing" data-asset-status="unauthorized" role="status">原题图鉴权未通过（401），请确认当前学档身份后重试。{retry}</p>
  }
  if (status === 'error') return <p className="ll-missing" data-asset-status="error" role="status">原题图读取失败。{retry}</p>
  if (status !== 'ready' || !src) return <p className="ll-meta" data-asset-status="loading">正在读取原题图…</p>
  if (backdrop) return <img className="ll-wire-layer" src={src} alt={alt} data-asset-ref={assetRef} data-asset-status="ready"/>
  return <Zoom label={alt || '原题图'}>
    <img className="ll-img" onError={() => setStatus('error')} src={src} alt={alt || '原题图'} data-asset-ref={assetRef} data-asset-status="ready"/>
  </Zoom>
}

export function FigureBlock({ fig, userId, altLabel }: { fig: FigureView, userId?: string, altLabel?: string }) {
  const label = (altLabel ?? '').trim() || fig.alt
  if (fig.kind === 'asset') {
    if (!fig.assetRef) return <p className="ll-missing" role="status">题图缺件（{label || '原图'}），未用样例图替代。</p>
    return <div className="ll-figure"><AuthAssetImg assetRef={fig.assetRef} alt={label || '原题图'} userId={userId}/><small>点图可放大</small></div>
  }
  return fig.frame ? <div className="ll-figure"><Zoom label={label || '原题示意图'}>
    <FrameSvg frame={fig.frame} label={label || '原题示意图'}/>
  </Zoom><small>点图可放大</small></div> : null
}
