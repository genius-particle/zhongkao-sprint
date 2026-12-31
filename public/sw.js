/* 学习终端 Service Worker：只缓存明确安全的同源公共静态资源与无参数公共壳，其余请求不缓存。 */
const CACHE_PREFIX = 'zhongkao-sprint-pwa-';
const CACHE_VERSION = 'b39e515dfd1764db';
const SHELL_CACHE = CACHE_PREFIX + 'shell-' + CACHE_VERSION;
const ASSET_CACHE = CACHE_PREFIX + 'assets-' + CACHE_VERSION;
const PAGE_CACHE = CACHE_PREFIX + 'pages-' + CACHE_VERSION;
const CURRENT_CACHES = [SHELL_CACHE, ASSET_CACHE, PAGE_CACHE];
const OFFLINE_URL = '/offline';
const PUBLIC_SHELL_PATHS = new Set(['/today']);
const PRECACHE_URLS = [
  OFFLINE_URL,
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-192.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    // 先全部拉取并校验，再写入新版本缓存；离线页等任一缺失都会拒绝安装并保留旧版缓存。
    const prepared = await Promise.all(PRECACHE_URLS.map(async url => {
      const response = await fetch(url);
      if (!isExpectedResponse(response, mimeRule(url))) throw new Error('预缓存资源无效: ' + url);
      return [url, response];
    }));
    const cache = await caches.open(SHELL_CACHE);
    for (const [url, response] of prepared) {
      await cache.put(new Request(self.location.origin + url, { method: 'GET' }), response);
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(key => key.startsWith(CACHE_PREFIX) && !CURRENT_CACHES.includes(key))
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

function isCleanResponse(response) {
  return Boolean(response) && response.status === 200 && response.type === 'basic' &&
    !response.redirected && !response.headers.has('set-cookie') &&
    !/private|no-store/i.test(response.headers.get('cache-control') || '');
}

function mimeRule(pathname) {
  if (pathname === OFFLINE_URL) return /text\/html\b/i;
  if (pathname === '/manifest.webmanifest') return /application\/(?:manifest\+json|json)\b/i;
  if (pathname.startsWith('/icons/')) return /\.png$/.test(pathname) ? /image\/png\b/i : null;
  if (pathname.startsWith('/assets/')) {
    if (/\.js$/.test(pathname)) return /(?:text|application)\/javascript\b/i;
    if (/\.css$/.test(pathname)) return /text\/css\b/i;
    if (/\.png$/.test(pathname)) return /image\/png\b/i;
    if (/\.woff2$/.test(pathname)) return /font\/woff2\b/i;
  }
  return null;
}

function isExpectedResponse(response, rule) {
  return Boolean(rule) && isCleanResponse(response) && rule.test(response.headers.get('content-type') || '');
}

function bypassRequest(request, url) {
  if (request.method !== 'GET') return true;
  if (url.origin !== self.location.origin) return true;
  if (url.pathname === '/api' || url.pathname.startsWith('/api/') || url.pathname === '/health') return true;
  if (request.headers.has('authorization') || request.headers.has('x-study')) return true;
  return false;
}

function cleanKey(url) {
  return new Request(url.origin + url.pathname, { method: 'GET' });
}

// 运行时缓存不可用时继续使用网络响应。安装阶段仍要求完整写入。
async function readCached(name, key) {
  try {
    return await (await caches.open(name)).match(key);
  } catch {
    return undefined;
  }
}

async function cacheResponse(name, key, response) {
  try {
    const cache = await caches.open(name);
    await cache.put(key, response.clone());
  } catch {}
}

async function networkFirstShell(request, url) {
  const key = cleanKey(url);
  let response;
  try {
    response = await fetch(request);
  } catch (error) {
    const cached = await readCached(PAGE_CACHE, key);
    if (cached) return cached;
    return offlineResponse(error);
  }
  if (isExpectedResponse(response, /text\/html\b/i)) {
    await cacheResponse(PAGE_CACHE, key, response);
  }
  return response;
}

// 网络可达时优先取最新规范离线页并覆盖同键缓存；不可达才读自身 SHELL_CACHE。
async function offlineResponse(fallbackError) {
  const key = new Request(self.location.origin + OFFLINE_URL, { method: 'GET' });
  try {
    const fresh = await fetch(OFFLINE_URL);
    if (isExpectedResponse(fresh, mimeRule(OFFLINE_URL))) {
      await cacheResponse(SHELL_CACHE, key, fresh);
      return fresh;
    }
  } catch {}
  const cached = await readCached(SHELL_CACHE, key);
  if (cached) return cached;
  throw fallbackError || new Error('离线页不可用');
}

async function networkOnlyNavigation(request) {
  try {
    return await fetch(request);
  } catch (error) {
    return offlineResponse(error);
  }
}

async function cacheFirstAsset(request, url) {
  const rule = mimeRule(url.pathname);
  const key = cleanKey(url);
  const cached = (await readCached(SHELL_CACHE, key)) || (await readCached(ASSET_CACHE, key));
  if (cached) return cached;
  const response = await fetch(request);
  if (isExpectedResponse(response, rule)) {
    const target = PRECACHE_URLS.includes(url.pathname) ? SHELL_CACHE : ASSET_CACHE;
    await cacheResponse(target, key, response);
  }
  return response;
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (bypassRequest(request, url)) return;

  if (request.mode === 'navigate') {
    if (url.search === '' && PUBLIC_SHELL_PATHS.has(url.pathname)) {
      event.respondWith(networkFirstShell(request, url));
    } else {
      event.respondWith(networkOnlyNavigation(request));
    }
    return;
  }
  if (url.pathname === OFFLINE_URL || request.headers.has('range') || url.search !== '' || !mimeRule(url.pathname)) return;
  event.respondWith(cacheFirstAsset(request, url));
});
