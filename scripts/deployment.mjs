import { isDeepStrictEqual } from 'node:util'

export class DeploymentError extends Error {}
export function ensure(condition, reason) {
  if (!condition) throw new DeploymentError(reason)
}

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const hostname = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

export function target(config) {
  const { account, worker, host, accessApp, team, audience, emails, freePlanConfirmed } = config
  ensure(typeof team === 'string' && /^[a-z0-9][a-z0-9-]{0,62}$/.test(team)
    && /^[a-f0-9]{64}$/.test(audience), '请核对 Access 团队名称和 AUD')
  ensure(/^[a-f0-9]{32}$/.test(account) && uuid.test(accessApp), '请核对账户和 Access 应用编号')
  ensure(typeof worker === 'string' && /^[a-z][a-z0-9-]{1,61}[a-z0-9]$/.test(worker)
    && worker !== 'zhongkao-sprint', '请指定独立的私有 Worker 名称')
  ensure(typeof host === 'string' && hostname.test(host) && !/(^|\.)(workers|pages)\.dev$/.test(host),
    '只接受小写自定义域名，不含协议、路径或端口')
  ensure(Array.isArray(emails) && emails.length > 0 && emails.length < 50
    && emails.every(s => typeof s === 'string' && /^[^\s@*]+@[^\s@*]+$/.test(s)), '请配置家庭邮箱白名单')
  ensure(freePlanConfirmed === true, '请先在控制台确认 Workers 和 Zero Trust 均为 Free')
  return { account, worker, host, accessApp, emails, team, audience, origin: 'https:' + '//' + host }
}

export function checkBuild(output, { worker, origin, team, audience }, version) {
  const { name, workersDev, previewUrls, env, exports: classes, compatibilityDate, compatibilityFlags, manifest, ...other } = output
  ensure(name === worker && workersDev === false && previewUrls === false && !Object.keys(other).length
    && compatibilityDate && compatibilityFlags && manifest?.mainModule, 'Worker 名称、入口或发布配置不符')
  const binding = exportName => ({ type: 'durable-object', worker, exportName })
  const sqlite = { type: 'durable-object', storage: 'sqlite' }
  ensure(isDeepStrictEqual(classes, { Study: sqlite, PartReports: sqlite }) && isDeepStrictEqual(env, {
    STUDY: binding('Study'), PART_REPORTS: binding('PartReports'), STUDY_INVITES: { type: 'secret' },
    SITE_ORIGIN: { type: 'text', value: origin }, APP_VERSION: { type: 'text', value: version },
    ACCESS_TEAM: { type: 'text', value: team }, ACCESS_AUD: { type: 'text', value: audience },
  }), '仅允许已登记的 SQLite 学档、版本和邀请绑定')
}

export function checkAccess(site, app, policies) {
  ensure(app?.type === 'self_hosted' && app.id === site.accessApp && app.domain === site.host && app.aud === site.audience,
    'Access 应用必须覆盖整个自定义域名')
  const approved = new Set(site.emails.map(email => email.toLowerCase()))
  ensure(policies.length > 0 && policies.every(policy => policy.decision === 'allow'
    && policy.include?.length && policy.include.every(rule =>
      Object.keys(rule).length === 1 && approved.has(rule.email?.email?.toLowerCase()))),
  'Access 仅允许指定家庭邮箱，请检查放行规则')
}

export function checkPlan(subscriptions) {
  // 免费账户可能没有订阅记录。拒绝付费、计量和无法识别的套餐。
  ensure(subscriptions.every(row => row.price === 0 && /(^|[-_])free($|[-_])/i.test(row.rate_plan?.id ?? '')
    && (row.component_values ?? []).every(component => component.price === 0)),
  '存在付费或无法确认免费的订阅，停止操作')
}

export function activeVersion(result) {
  const versions = result?.deployments?.[0]?.versions
  ensure(versions?.length === 1 && versions[0].percentage === 100 && uuid.test(versions[0].version_id),
    '无法确认唯一生效版本，请检查是否有分流或尚未发布')
  return versions[0].version_id
}

export function checkOwnership(site, state, active) {
  if (!state) {
    ensure(!active, '目标 Worker 已存在且没有本机回执，禁止覆盖')
    return
  }
  ensure(state.account === site.account && state.host === site.host && state.worker === site.worker
    && state.accessApp === site.accessApp && state.team === site.team && state.audience === site.audience
    && active && active === state.current?.id, '回执与云端不一致，请先人工核对，不要重复发布')
}

export function rollbackVersion(state) {
  const previous = state?.previous
  ensure(previous?.verified && previous.id !== state.current.id && uuid.test(previous.id),
    '没有该实例已验证的上一版本')
  return previous
}

export function edgeRedirect(response, team) {
  const location = response.headers.get('location')
  if (![302, 303, 307].includes(response.status) || !location) return false
  const url = new URL(location)
  return url.protocol === 'https:' && url.host === team + '.cloudflareaccess.com'
    && url.pathname.startsWith('/cdn-cgi/access/login/')
}
