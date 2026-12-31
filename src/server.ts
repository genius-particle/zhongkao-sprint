import handler from '@tanstack/react-start/server-entry'
import { accessVerifier } from '../shared/runtime/access.mjs'
import { handleRequest, isApiPath } from '../shared/runtime/http.mjs'
import { createIdentity, sessionValue } from '../shared/runtime/identity.mjs'
import { assemblePractice, createPractice } from '../shared/runtime/practice.mjs'
import { publish } from '../catalog/catalog.mjs'
import { graphFor } from '../shared/runtime/bank-graphs.mjs'
import { reportTable } from '../planner/parts.mjs'
import { kvStore, upgradePersistence } from '../planner/archive-upgrade.mjs'
import { createStagedLessonStore } from '../shared/lessons/staged-lessons.mjs'

// 仅服务端入口使用 import.meta.glob：本地隔离测试副本显式放置 .local/lessons/manifest.json 时才注入，
// 默认构建 glob 为空对象 -> 装载器收到 undefined 返回 null；绝不进入浏览器包或 public。
const stagedLessonModules = import.meta.glob<unknown>('../.local/lessons/manifest.json', { eager: true, import: 'default' })
const stagedLessons = createStagedLessonStore(Object.values(stagedLessonModules)[0] ?? null)

const { catalog, items, drills, bank } = publish({
  bank: Object.values(import.meta.glob<object>('../bank/*.json', { eager: true, import: 'default' })),
  items: Object.values(import.meta.glob<object>('../content-v2/*.json', { eager: true, import: 'default' })),
  drills: Object.values(import.meta.glob<object>('../drills/*.json', { eager: true, import: 'default' })),
})
const preview = createPractice(items)

type Storage = { kv: {
  get(key: string): unknown
  put(key: string, value: unknown): void
  delete(key: string): void
} }

type Namespace = { getByName(id: string): { fetch(request: Request): Promise<Response> } }
type Env = {
  STUDY: Namespace, PART_REPORTS: Namespace, STUDY_INVITES?: string, APP_VERSION?: string,
  SITE_ORIGIN?: string, ACCESS_TEAM?: string, ACCESS_AUD?: string,
}
const verifyAccess = accessVerifier()

export class PartReports {
  private reports

  constructor(ctx: { storage: { sql: { exec(query: string, ...params: unknown[]): Iterable<unknown> } } }) {
    const { sql } = ctx.storage
    this.reports = reportTable((query: string, ...params: unknown[]) => sql.exec(query, ...params), catalog.reportItems)
  }

  async fetch(request: Request) {
    if (request.method === 'GET') return Response.json(this.reports.read())
    if (request.method !== 'POST') return new Response(null, { status: 405 })
    this.reports.replace(await request.json())
    return new Response(null, { status: 204 })
  }
}

export class Study {
  private practice
  private identity

  constructor(ctx: { storage: Storage }, private env: Env) {
    const store = kvStore(ctx.storage.kv)
    upgradePersistence(store)
    this.identity = createIdentity(store, env.STUDY_INVITES)
    this.practice = assemblePractice({ items, store, drills, bank, graphFor, stagedLessons })
  }

  fetch(request: Request) {
    const report = async (data?: object) => {
      const summary = new Request(new URL('/', request.url), data && { method: 'POST', body: JSON.stringify(data) })
      const scope = sessionValue(request) ? 'member-parts' : 'parts'
      const response = await this.env.PART_REPORTS.getByName(scope).fetch(summary)
      if (!response.ok) throw new Error('统计服务不可用')
      if (!data) return response.json()
    }
    return handleRequest(request, this.practice, catalog, { read: () => report(), replace: report }, this.identity, this.env.APP_VERSION)
  }
}

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url)
    // 站点准入不替代学档鉴权。私有构建即使缺失绑定也必须拒绝访问。
    if ((import.meta.env.VITE_PRIVATE_BUILD === '1' || env.SITE_ORIGIN) && !await verifyAccess(request, env)) {
      return new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store' } })
    }
    if (url.pathname === '/health') {
      return handleRequest(request, preview, catalog, undefined, undefined, env.APP_VERSION)
    }
    if (isApiPath(url.pathname)) {
      if (url.pathname.startsWith('/api/identity/') || url.pathname === '/api/me' || sessionValue(request)) {
        return env.STUDY.getByName('members').fetch(request)
      }
      const id = request.headers.get('x-study')
      if (url.pathname !== '/api' && id && id.length === 36) return env.STUDY.getByName(id).fetch(request)
      return handleRequest(request, preview, catalog, undefined, undefined, env.APP_VERSION)
    }
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 404 })
    return handler.fetch(request)
  },
}
