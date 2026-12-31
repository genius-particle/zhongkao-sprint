import { useEffect } from 'react'

const limit = 30000

export function trackActivity(win: Window, doc: Document, send: (start: number, end: number) => void, now = Date.now) {
  const foreground = () => doc.visibilityState === 'visible' && doc.hasFocus()
  let start = foreground() ? now() : null
  let last = start
  let idle: number | undefined

  function flush() {
    win.clearTimeout(idle)
    if (start !== null && last !== null && last > start) send(start, last)
    start = last = null
  }

  function interact(event: Event) {
    if (!event.isTrusted || ('repeat' in event && event.repeat)) return
    if (!foreground()) return flush()
    const at = now()
    if (start === null || last === null || at < last || at - last > limit) {
      flush()
      start = at
    }
    last = at
    if (at - start >= limit) {
      send(start, start + limit)
      start += limit
    }
    if ((event.target as Element | null)?.closest?.('a[href]')) return flush()
    win.clearTimeout(idle)
    idle = win.setTimeout(flush, limit + 1)
  }

  const inputs = ['pointerdown', 'keydown', 'input', 'wheel', 'touchmove']
  for (const type of inputs) win.addEventListener(type, interact, { capture: true, passive: true })
  win.addEventListener('blur', flush)
  win.addEventListener('pagehide', flush)
  doc.addEventListener('visibilitychange', flush)
  return () => {
    flush()
    for (const type of inputs) win.removeEventListener(type, interact, true)
    win.removeEventListener('blur', flush)
    win.removeEventListener('pagehide', flush)
    doc.removeEventListener('visibilitychange', flush)
  }
}

export function useStudyTime(id: string | undefined, send: (id: string, start: number, end: number) => void) {
  useEffect(() => {
    if (id) return trackActivity(window, document, (start, end) => send(id, start, end))
  }, [id, send])
}
