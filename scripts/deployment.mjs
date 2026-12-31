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
  ensure(freePlanConfirmed === true, '请先核实 Workers 免费计划和 Access 无付费订阅')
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

export function checkAccess(site, app, policies, organization, providers) {
  ensure(organization?.auth_domain === site.team + '.cloudflareaccess.com', 'Access 组织与本机配置不符')
  const otp = providers.filter(provider => provider.type === 'onetimepin' && provider.id)
  ensure(otp.length === 1 && app?.allowed_idps?.length === 1 && app.allowed_idps[0] === otp[0].id,
    'Access 应用须只启用本组织的邮箱验证码')
  ensure(app?.type === 'self_hosted' && app.id === site.accessApp && app.domain === site.host && app.aud === site.audience,
    'Access 应用必须覆盖整个自定义域名')
  const approved = new Set(site.emails.map(email => email.toLowerCase()))
  ensure(policies.length > 0 && policies.every(policy => policy.decision === 'allow'
    && policy.include?.length && policy.include.every(rule =>
      Object.keys(rule).length === 1 && approved.has(rule.email?.email?.toLowerCase()))),
  'Access 仅允许指定家庭邮箱，请检查放行规则')
}

function planName(value) {
  return typeof value === 'string'
    ? value.trim().toLowerCase().replace(/[-_\s]+/g, ' ').replace(/^cloudflare /, '').replace(/ plan$/, '')
    : ''
}

export function checkPlan(subscriptions, warn = console.warn) {
  ensure(Array.isArray(subscriptions), '无法读取账户订阅')
  const required = new Set(['Workers', 'Zero Trust'])
  for (const row of subscriptions) {
    const names = [row?.rate_plan?.id, row?.rate_plan?.public_name].map(planName).filter(Boolean)
    const workers = names.some(name => /\bworkers?\b/.test(name))
    const access = names.some(name => /\b(zero trust|zerotrust|teams|access)\b/.test(name))
    // 域名免费计划不能证明 Workers 或 Access 套餐。旧 R2 由 checkBuild 禁止绑定。
    if (row?.rate_plan?.scope === 'zone' && names.length && names.every(name => name === 'free')
      && row.price === 0 && (row.component_values ?? []).every(c => c.price === undefined || c.price === 0)) continue
    if (names.length && names.every(name => /^r2 (paid|free)$/.test(name))) {
      warn('账户另有 R2 订阅，其用量可能产生费用。本项目禁止绑定 R2。')
      continue
    }
    const free = workers ? /^workers free$/ : /^(zero trust|zerotrust|teams|access) free$/
    ensure(workers !== access && names.some(name => free.test(name))
      && !names.some(name => /\b(paid|standard|trial|enterprise|pro|premium)\b/.test(name))
      && row.price === 0 && (row.component_values ?? []).every(c => c.price === undefined || c.price === 0)
      // API 的 Paid 是结算状态，套餐仍须同时满足 Free 名称和零价格。
      && (row.state === undefined || ['Provisioned', 'Paid', 'active'].includes(row.state)),
    '存在付费、未生效或无法确认的套餐，停止操作')
    required.delete(workers ? 'Workers' : 'Zero Trust')
  }
  // 免费权益可能不单列。target 仍要求人工核费，inspect 还要核对真实组织和目标应用。
  if (required.size) warn('订阅未单列 ' + [...required].join('、') + '，请核对本机免费确认和账户用量。')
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
