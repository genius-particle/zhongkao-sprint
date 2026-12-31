// 仅处理 Access 默认的 RS256 应用令牌。固定信任本机配置的团队，不读取令牌中的密钥地址。
const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
const bytes = part => Uint8Array.from(atob(part.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))
const decode = part => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes(part)))

export function accessVerifier(load = fetch) {
  let cache
  async function keyFor(issuer, kid, now) {
    if (!cache || cache.issuer !== issuer || cache.until <= now) {
      const response = await load(issuer + '/cdn-cgi/access/certs', {
        // 当前 Workers 兼容配置支持 manual。跳转响应由下方的 ok 检查拒绝。
        redirect: 'manual', signal: AbortSignal.timeout(5000),
      })
      if (!response.ok) throw new Error('无法获取站点公钥')
      const { keys } = await response.json()
      const available = new Map()
      for (const key of keys) {
        if (key.kty !== 'RSA' || !key.kid || key.alg && key.alg !== 'RS256') continue
        available.set(key.kid, await crypto.subtle.importKey('jwk', key, algorithm, false, ['verify']))
      }
      if (!available.size) throw new Error('站点公钥不可用')
      cache = { issuer, until: now + 300, available }
    }
    return cache.available.get(kid)
  }

  return async (request, env) => {
    const { SITE_ORIGIN: origin, ACCESS_TEAM: team, ACCESS_AUD: audience } = env
    if (!origin || new URL(request.url).origin !== origin || !audience ||
        !/^[a-z0-9][a-z0-9-]{0,62}$/.test(team ?? '')) return false
    const assertion = request.headers.get('Cf-Access-Jwt-Assertion')
    if (!assertion || assertion.length > 16384) return false
    const parts = assertion.split('.')
    if (parts.length !== 3 || !parts.every(part => /^[\w-]+$/.test(part))) return false
    try {
      const [head, payload, signature] = parts
      const { alg, kid, crit } = decode(head)
      if (alg !== 'RS256' || !kid || crit !== undefined) return false
      const issuer = 'https:' + '//' + team + '.cloudflareaccess.com'
      const now = Math.floor(Date.now() / 1000)
      const key = await keyFor(issuer, kid, now)
      if (!key || !await crypto.subtle.verify(algorithm, key, bytes(signature),
        new TextEncoder().encode(head + '.' + payload))) return false
      const { iss, aud, type, exp, nbf, email } = decode(payload)
      return iss === issuer && type === 'app' && typeof email === 'string' && email.length > 0 &&
        (Array.isArray(aud) ? aud.includes(audience) : aud === audience) &&
        Number.isSafeInteger(exp) && exp > now && (nbf === undefined || Number.isSafeInteger(nbf) && nbf <= now)
    } catch {
      return false
    }
  }
}
