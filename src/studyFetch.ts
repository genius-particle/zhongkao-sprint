// 学档接口从不重定向。手动拦下站点验证，避免将 POST 和学档头转发到登录页。
export const accessRequired = 'study-access-required'
export const accessRestored = 'study-access-restored'
export let waitingForAccess = false

export async function studyFetch(path: string, options: RequestInit) {
  const response = await fetch(path, { ...options, redirect: 'manual', mode: 'same-origin', cache: 'no-store' })
  const html = /^text\/html\b/i.test(response.headers.get('content-type') ?? '')
  if (response.type === 'opaqueredirect' || html && [200, 401, 403].includes(response.status)) {
    waitingForAccess = true
    window.dispatchEvent(new Event(accessRequired))
    // 沿用断网时的处理，保留尚未提交的考点标记。
    throw new TypeError('请重新验证站点访问权限')
  }
  return response
}

export async function resumeAccess() {
  const response = await studyFetch('/api/health', {})
  if (!response.ok || (await response.json())?.status !== 'ok') throw new Error('验证未完成')
  waitingForAccess = false
  window.dispatchEvent(new Event(accessRestored))
}
