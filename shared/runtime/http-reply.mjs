export function reply(status, value = null, type = 'application/json') {
  // 'raw' 是内部编码标记：body 原样透传（已验证 JSON 原文），响应头仍为 application/json。
  const raw = type === 'raw';
  const body = raw ? value : type === 'application/json' ? JSON.stringify(value) : value;
  return new Response(body, {
    status,
    headers: {
      'Content-Type': (raw ? 'application/json' : type) + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    },
  });
}
