const lifetime = 30 * 86400;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

function cookieName(request) {
  const host = request.headers.get('host') ?? new URL(request.url).host;
  const port = /:(\d+)$/.exec(host)?.[1];
  return port ? 'study_session_' + port : 'study_session';
}

export function sessionValue(request) {
  const prefix = cookieName(request) + '=';
  return request.headers.get('cookie')?.split(';').map(part => part.trim())
    .find(part => part.startsWith(prefix))?.slice(prefix.length);
}

function sessionCookie(request, value) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return cookieName(request) + '=' + value + '; Path=/api; SameSite=Strict; HttpOnly; Max-Age=' +
    (value ? lifetime : 0) + secure;
}

export function createIdentity(store, configuration = '[]', clock = Date.now) {
  let invites;
  try {
    invites = JSON.parse(configuration);
    if (!Array.isArray(invites) || invites.some(row => !uuid.test(row.id) ||
      typeof row.nickname !== 'string' || !row.nickname.trim() || row.nickname !== row.nickname.trim() ||
      row.nickname.length > 40 || !/^[a-f0-9]{64}$/.test(row.digest)) ||
      new Set(invites.map(row => row.nickname)).size !== invites.length ||
      new Set(invites.map(row => row.id)).size !== invites.length) throw new Error();
  } catch {
    throw new Error('邀请配置无效');
  }
  const profile = row => ({ user_id: 'member-' + row.id, nickname: row.nickname, role: 'student' });
  async function sessionKey(request) {
    const value = sessionValue(request);
    if (value && uuid.test(value)) return 'session/' + await digest(value);
  }

  return {
    async login(request, input) {
      const nickname = typeof input?.nickname === 'string' && input.nickname.trim();
      const code = input?.invite_code;
      if (!nickname || typeof code !== 'string' || !code) return { status: 400 };
      const hash = await digest(code);
      const row = invites.find(person => person.nickname === nickname && person.digest === hash);
      if (!row) return { status: 401 };
      const previous = await sessionKey(request);
      const value = crypto.randomUUID();
      const key = 'session/' + await digest(value);
      if (previous) store.delete(previous);
      store.set(key, { id: row.id, digest: hash, until: clock() + lifetime * 1000 });
      return { status: 200, body: profile(row), cookie: sessionCookie(request, value) };
    },
    async current(request) {
      const key = await sessionKey(request);
      const session = key && store.get(key);
      if (!session) return null;
      const row = invites.find(person => person.id === session.id && person.digest === session.digest);
      if (!row || session.until <= clock()) {
        store.delete(key);
        return null;
      }
      return profile(row);
    },
    async logout(request) {
      const key = await sessionKey(request);
      if (key) store.delete(key);
      return { status: 200, body: { ok: true }, cookie: sessionCookie(request, '') };
    },
  };
}
