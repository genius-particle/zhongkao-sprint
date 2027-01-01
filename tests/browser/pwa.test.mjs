import { repoUrl } from '../../scripts/paths.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import vm from 'node:vm';
import { handleRequest, isApiPath } from '../../shared/runtime/http.mjs';
import { buildIcons, cacheDeclaration, computeCacheVersion, stampCacheVersion, writeIcons } from '../../scripts/generate-pwa-icons.mjs';
import product from '../../product.config.json' with { type: 'json' };

const origin = 'http://localhost:4328';
const swSource = readFileSync(new URL('./public/sw.js', repoUrl), 'utf8');
const offlineHtml = readFileSync(new URL('./public/offline.html', repoUrl), 'utf8');
const manifestText = readFileSync(new URL('./public/manifest.webmanifest', repoUrl), 'utf8');

test('双路径健康检查同源无鉴权、no-store、版本一致且可覆盖', async () => {
  let identityCalls = 0;
  const identity = { current: async () => { identityCalls++; return null; } };
  const untouched = new Proxy({}, { get() { throw new Error('健康检查不应访问学档'); } });
  for (const path of ['/health', '/api/health', '/health?probe=1']) {
    const res = await handleRequest(new Request(origin + path, { headers: { 'X-Study': 'invalid-header' } }), untouched, undefined, undefined, identity);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /json/i);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const body = await res.json();
    assert.deepEqual(Object.keys(body).sort(), ['status', 'version']);
    assert.deepEqual(body, { status: 'ok', version: product.version });
    assert.ok(body.version.trim());
  }
  const [a, b] = await Promise.all(['/health', '/api/health'].map(async path =>
    (await handleRequest(new Request(origin + path), untouched, undefined, undefined, undefined, '2027.1-custom')).json()));
  assert.deepEqual(a, b);
  assert.deepEqual(a, { status: 'ok', version: '2027.1-custom' });
  const blank = await handleRequest(new Request(origin + '/health'), untouched, undefined, undefined, undefined, '   ');
  assert.equal((await blank.json()).version, product.version);
  assert.equal(identityCalls, 0);
});

test('未知 API 与健康非 GET 保持 JSON 404 与 no-store，API 边界不含相似前缀', async () => {
  for (const [path, method] of [['/api/unknown-route-2027', 'GET'], ['/api', 'GET'], ['/health', 'POST'], ['/api/health', 'POST']]) {
    const res = await handleRequest(new Request(origin + path, { method }), undefined, undefined, undefined, { current: async () => null });
    assert.equal(res.status, 404);
    assert.match(res.headers.get('content-type'), /json/i);
    assert.doesNotMatch(res.headers.get('content-type'), /html/i);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  }
  assert.equal(isApiPath('/api'), true);
  assert.equal(isApiPath('/api/x'), true);
  assert.equal(isApiPath('/apiary'), false);
  assert.equal(isApiPath('/health'), false);
  assert.equal(isApiPath('/today'), false);
});

test('Node 宿主 HTTP 入口返回双健康、版本覆盖与未知 API JSON 404', async t => {
  const previous = process.env.APP_VERSION;
  t.after(() => {
    if (previous === undefined) delete process.env.APP_VERSION;
    else process.env.APP_VERSION = previous;
  });
  const { server } = await import('../../scripts/server.mjs');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;

  for (const override of [undefined, 'node-override-8']) {
    if (override) process.env.APP_VERSION = override;
    else delete process.env.APP_VERSION;
    const bodies = [];
    for (const path of ['/health', '/api/health']) {
      const res = await fetch(base + path);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type'), /json/i);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      bodies.push(await res.json());
    }
    assert.deepEqual(bodies[0], bodies[1]);
    assert.equal(bodies[0].status, 'ok');
    assert.equal(bodies[0].version, override || product.version);
  }
  for (const path of ['/api/unknown-route-2027', '/api']) {
    const res = await fetch(base + path);
    assert.equal(res.status, 404);
    assert.doesNotMatch(res.headers.get('content-type') || '', /html/i);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  }
});

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function parsePng(bytes) {
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  let offset = 8;
  let ihdr;
  const idat = [];
  const types = [];
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.subarray(offset + 4, offset + 8).toString('ascii');
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    const crc = bytes.readUInt32BE(offset + 8 + length);
    assert.equal(crc32(Buffer.concat([Buffer.from(type), data])), crc, type + ' CRC');
    types.push(type);
    if (type === 'IHDR') ihdr = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), color: data[9] };
    if (type === 'IDAT') idat.push(data);
    offset += 12 + length;
  }
  assert.equal(offset, bytes.length);
  assert.equal(types[0], 'IHDR');
  assert.equal(types.at(-1), 'IEND');
  return { ...ihdr, raw: inflateSync(Buffer.concat(idat)) };
}

test('图标脚本在目标目录生成全部有效 PNG 并按内容哈希切换 SW 版本', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pwa-icons-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const outDir = join(dir, 'icons');
  const tempSw = join(dir, 'sw.js');
  writeFileSync(tempSw, swSource);

  const expectedSizes = { 'icon-192.png': 192, 'icon-512.png': 512, 'icon-maskable-192.png': 192, 'icon-maskable-512.png': 512, 'apple-touch-icon.png': 180 };
  const first = writeIcons(outDir, { swFile: tempSw });
  assert.deepEqual(readdirSync(outDir).sort(), Object.keys(expectedSizes).sort());
  const generatedIcons = buildIcons();
  for (const [name, size] of Object.entries(expectedSizes)) {
    assert.ok(readFileSync(join(outDir, name)).equals(generatedIcons[name]), name + ' 字节与纯函数确定结果一致');
    const png = parsePng(generatedIcons[name]);
    assert.deepEqual([png.width, png.height, png.color], [size, size, 6]);
    const stride = size * 4 + 1;
    assert.equal(png.raw.length, stride * size);
    assert.equal(png.raw[4], name.startsWith('icon-maskable') || name.startsWith('apple') ? 255 : 0, name + ' 角标');
    let arrowPixels = 0;
    for (let y = 0; y < size; y++) {
      assert.equal(png.raw[y * stride], 0);
      for (let x = 0; x < size; x++) {
        const base = y * stride + 1 + x * 4;
        if (png.raw[base] > 180 && png.raw[base + 1] > 230 && png.raw[base + 3] > 200) arrowPixels++;
      }
    }
    assert.ok(arrowPixels > 50, name + ' 箭头笔划');
  }
  assert.ok(readFileSync(tempSw, 'utf8').includes("const CACHE_VERSION = '" + first.version + "';"));

  const manifest = JSON.parse(manifestText);
  assert.equal(manifest.display, 'standalone');
  assert.equal(new URL(manifest.start_url, origin).origin, origin);
  for (const size of ['192x192', '512x512']) {
    for (const purpose of ['any', 'maskable']) {
      const entry = manifest.icons.find(item => item.sizes === size && item.purpose === purpose);
      assert.ok(entry);
      assert.ok(Object.hasOwn(expectedSizes, entry.src.slice('/icons/'.length)));
    }
  }

  assert.equal(computeCacheVersion(manifestText, buildIcons()), first.version);
  const baseIcons = buildIcons();
  const changedIcons = { ...baseIcons, 'icon-192.png': Buffer.concat([baseIcons['icon-192.png'], Buffer.from([0])]) };
  assert.notEqual(computeCacheVersion(manifestText, changedIcons), first.version);
  assert.notEqual(computeCacheVersion(manifestText + '\n', baseIcons), first.version);
  const checkedIcons = Object.fromEntries(Object.keys(expectedSizes).map(name =>
    [name, readFileSync(new URL('./public/icons/' + name, repoUrl))]));
  const current = computeCacheVersion(manifestText, checkedIcons, offlineHtml);
  assert.ok(swSource.includes("const CACHE_VERSION = '" + current + "';"));
  assert.equal(current, first.version);
  const crlf = text => text.replace(/\r?\n/g, '\r\n');
  assert.equal(computeCacheVersion(crlf(manifestText), checkedIcons, crlf(offlineHtml)), current);
  const changed = computeCacheVersion(manifestText, checkedIcons, offlineHtml + '<!-- changed -->');
  assert.notEqual(changed, current);
  assert.notEqual(stampCacheVersion(swSource, changed), swSource);
  assert.throws(() => stampCacheVersion('const OTHER = 1;', 'abcd1234'), /CACHE_VERSION/);
});

function netResponse(body, { status = 200, type = 'text/html; charset=utf-8', cacheControl, headers: extra, redirected = false } = {}) {
  const headers = { 'content-type': type, ...extra };
  if (cacheControl) headers['cache-control'] = cacheControl;
  const response = new Response(body, { status, headers });
  Object.defineProperty(response, 'type', { value: 'basic' });
  if (redirected) Object.defineProperty(response, 'redirected', { value: true });
  return response;
}

function makeRequest(path, { method = 'GET', headers = {}, navigate = false } = {}) {
  const request = new Request(new URL(path, origin).href, { method, headers });
  if (navigate) Object.defineProperty(request, 'mode', { value: 'navigate' });
  return request;
}

function createCacheStorage() {
  const stores = new Map();
  const urlOf = input => new URL(typeof input === 'string' ? input : input.url, origin).href;
  function cacheObject(name) {
    if (!stores.has(name)) stores.set(name, new Map());
    const entries = stores.get(name);
    return {
      async put(request, response) {
        entries.set(urlOf(request), { url: urlOf(request), headers: new Headers(typeof request === 'string' ? {} : request.headers), response });
      },
      async match(request) {
        const entry = entries.get(urlOf(request));
        return entry ? entry.response.clone() : undefined;
      },
      async keys() {
        return [...entries.values()].map(entry => new Request(entry.url, { headers: entry.headers }));
      },
    };
  }
  const state = { globalMatchCalls: 0 };
  return {
    stores, state, cacheObject,
    api: {
      async open(name) { return cacheObject(name); },
      async match() { state.globalMatchCalls++; return undefined; },
      async keys() { return [...stores.keys()]; },
      async delete(name) { return stores.delete(name); },
    },
    names() { return [...stores.keys()]; },
    keysOf(name) { return [...(stores.get(name)?.keys() || [])]; },
  };
}

function defaultNetwork(overrides = {}) {
  return async req => {
    const pathname = new URL(req.url).pathname;
    if (pathname === '/offline') return netResponse(overrides.offlineBody || offlineHtml);
    if (pathname === '/offline.html') return netResponse('', { status: 307, headers: { location: '/offline' } });
    if (pathname === '/manifest.webmanifest') return netResponse(manifestText, { type: 'application/manifest+json' });
    if (pathname.startsWith('/icons/')) return netResponse('png-bytes', { type: 'image/png' });
    if (pathname.endsWith('.js')) return netResponse(overrides.jsBody || 'console.log("ok")', { type: 'text/javascript' });
    return netResponse('<!doctype html><p>online shell</p>');
  };
}

function createWorker(source, storage, network = defaultNetwork()) {
  const handlers = {};
  const state = { skipped: 0, claimed: 0, network: [] };
  let networkImpl = network;
  const self = {
    location: new URL(origin + '/sw.js'),
    addEventListener(type, fn) { handlers[type] ??= []; handlers[type].push(fn); },
    async skipWaiting() { state.skipped++; },
    clients: { async claim() { state.claimed++; } },
  };
  async function fetchMock(input, init) {
    const req = typeof input === 'string' ? new Request(new URL(input, origin).href, init) : input;
    state.network.push(req);
    return networkImpl(req);
  }
  vm.runInContext(source, vm.createContext({
    self, caches: storage.api, fetch: fetchMock, URL, Request, Response, Headers,
  }), { filename: 'sw.js' });

  return {
    state,
    setNetwork(fn) { networkImpl = fn; },
    resetNetwork() { networkImpl = defaultNetwork(); },
    async lifecycle(type) {
      const waits = [];
      for (const fn of handlers[type] || []) fn({ waitUntil(value) { waits.push(Promise.resolve(value)); } });
      await Promise.all(waits);
    },
    async fetch(request) {
      let pending;
      for (const fn of handlers.fetch || []) fn({ request, respondWith(value) { pending = Promise.resolve(value); } });
      if (!pending) return { handled: false };
      return { handled: true, response: await pending };
    },
  };
}

test('SW 只读写和清理本应用命名缓存，外来同名路径不被命中也不被删除', async () => {
  const storage = createCacheStorage();
  await storage.cacheObject('other-app-cache').put(makeRequest('/offline'), netResponse('FOREIGN-OFFLINE'));
  await storage.cacheObject('other-app-cache').put(makeRequest('/assets/shared-hash.js'), netResponse('foreign-js', { type: 'text/javascript' }));
  await storage.cacheObject('zhongkao-sprint-other-tool').put(makeRequest('/keep-tool'), netResponse('tool'));
  await storage.cacheObject('zhongkao-sprint-pwa-shell-v0').put(makeRequest('/old'), netResponse('old'));

  const sw = createWorker(swSource, storage);
  await sw.lifecycle('install');
  await sw.lifecycle('activate');
  assert.deepEqual(sw.state.skipped, 1);
  assert.equal(sw.state.claimed, 1);
  assert.equal(storage.names().includes('zhongkao-sprint-pwa-shell-v0'), false, '旧版自身缓存已清理');
  assert.equal(storage.names().includes('other-app-cache'), true);
  assert.equal(storage.names().includes('zhongkao-sprint-other-tool'), true);
  assert.equal(await (await storage.cacheObject('other-app-cache').match(makeRequest('/offline'))).text(), 'FOREIGN-OFFLINE');

  // 自有 SHELL_CACHE 缺失规范离线页时，断网也不借用外来缓存里的 /offline。
  for (const [name, entries] of storage.stores) {
    if (name.startsWith('zhongkao-sprint-pwa-shell-')) entries.delete(origin + '/offline');
  }
  sw.setNetwork(async () => { throw new TypeError('network down'); });
  await assert.rejects(async () => {
    const result = await sw.fetch(makeRequest('/subject/chemistry', { navigate: true }));
    await result.response.text();
  }, /network down/);
  assert.equal(storage.state.globalMatchCalls, 0, '未调用全局 caches.match');

  // 静态资源同样不读外来缓存同名文件。
  sw.resetNetwork();
  const asset = await sw.fetch(makeRequest('/assets/shared-hash.js'));
  assert.equal((await asset.response.text()), 'console.log("ok")', '跳过外来缓存回源获取');
});

test('SW 透传 API、健康与敏感头请求，限制公共壳与静态资源隐私边界', async () => {
  const storage = createCacheStorage();
  const sw = createWorker(swSource, storage);
  await sw.lifecycle('install');
  await sw.lifecycle('activate');

  for (const path of ['/api', '/api/me/profile', '/api/health', '/api/unknown-x', '/health', 'http://127.0.0.1:4328/assets/cross.js']) {
    assert.equal((await sw.fetch(makeRequest(path))).handled, false, path + ' 必须透传');
  }
  assert.equal((await sw.fetch(makeRequest('/api/me/profile', { method: 'PUT' }))).handled, false);
  assert.equal((await sw.fetch(makeRequest('/today', { method: 'POST' }))).handled, false);
  for (const headers of [{ authorization: 'Basic credential-value-123' }, { 'x-study': 'study-header-value' }]) {
    assert.equal((await sw.fetch(makeRequest('/assets/headers.js', { headers }))).handled, false);
    assert.equal((await sw.fetch(makeRequest('/today', { headers, navigate: true }))).handled, false);
  }

  // 带查询参数或私有/动态路由即使联网返回含标记的 HTML，也不写入任何缓存。
  const marker = 'synthetic-marker-77';
  sw.setNetwork(async () => netResponse('<!doctype html><p>' + marker + '</p>'));
  for (const path of ['/today?from=' + marker, '/subject/physics', '/login', '/today?q=1']) {
    const result = await sw.fetch(makeRequest(path, { navigate: true }));
    assert.equal(result.handled, true);
    assert.ok((await result.response.text()).includes(marker));
  }
  for (const entries of storage.stores.values()) {
    for (const [url, entry] of entries) {
      assert.ok(!url.includes(marker), 'URL 不得含合成标记');
      if ((entry.response.headers.get('content-type') || '').includes('html')) {
        assert.ok(!(await entry.response.clone().text()).includes(marker), 'HTML 缓存不得含合成标记');
      }
    }
  }
  const expectedPageCache = 'zhongkao-sprint-pwa-pages-' + cacheVersionOf();
  assert.equal(storage.keysOf(expectedPageCache).length, 0, '非公共壳导航不写页面缓存');

  // 明确的无参数公共壳只写干净键（无请求头、无查询），no-store/private/Set-Cookie/错误不缓存。
  sw.resetNetwork();
  sw.setNetwork(async () => netResponse('<!doctype html><p>clean public shell</p>'));
  await sw.fetch(makeRequest('/today', { headers: { cookie: 'session-cookie=plain-cookie-value-123' }, navigate: true }));
  const pageCacheName = storage.names().find(name => name.startsWith('zhongkao-sprint-pwa-pages-'));
  assert.equal(pageCacheName, expectedPageCache, '检查空缓存和写入公共壳时必须使用同一版本键');
  assert.deepEqual(storage.keysOf(pageCacheName), [origin + '/today']);
  const cachedKey = (await storage.cacheObject(pageCacheName).keys())[0];
  assert.equal([...cachedKey.headers.keys()].length, 0, '缓存键不保留原始请求头');

  sw.setNetwork(async () => netResponse('<!doctype html><p>no-store body</p>', { cacheControl: 'no-store' }));
  await sw.fetch(makeRequest('/today', { navigate: true }));
  assert.match(await (await storage.cacheObject(pageCacheName).match(makeRequest('/today'))).text(), /clean public shell/);

  sw.resetNetwork();
  await sw.fetch(makeRequest('/assets/valid-baseline.js'));
  const assetCacheName = storage.names().find(name => name.startsWith('zhongkao-sprint-pwa-assets-'));
  assert.ok(assetCacheName);
  for (const [path, init] of [
    ['/assets/nostore.js', { type: 'text/javascript', cacheControl: 'no-store' }],
    ['/assets/private.js', { type: 'text/javascript', cacheControl: 'private' }],
    ['/assets/missing.js', { type: 'text/html' }],
    ['/today', { type: 'text/html', headers: { 'set-cookie': 'a=b' } }],
    ['/assets/non-error-status.js', { status: 503, type: 'text/javascript' }],
  ]) {
    sw.setNetwork(async () => netResponse('payload', init));
    await sw.fetch(makeRequest(path, { navigate: path === '/today' }));
  }
  assert.deepEqual(storage.keysOf(assetCacheName), [origin + '/assets/valid-baseline.js'], '只有合法静态响应进入资源缓存');

  // 带任意查询的静态资源不缓存。
  assert.equal((await sw.fetch(makeRequest('/assets/app-hash.js?v=123'))).handled, false);

  // 无哈希变化的合法 JS 缓存后走缓存，不重复回源。
  sw.resetNetwork();
  await sw.fetch(makeRequest('/assets/app-hash.js'));
  const countBefore = sw.state.network.filter(r => r.url.endsWith('/assets/app-hash.js')).length;
  await sw.fetch(makeRequest('/assets/app-hash.js'));
  const countAfter = sw.state.network.filter(r => r.url.endsWith('/assets/app-hash.js')).length;
  assert.equal(countBefore, 1);
  assert.equal(countAfter, 1);
  assert.equal(storage.state.globalMatchCalls, 0);
});

function cacheVersionOf(source = swSource) {
  return cacheDeclaration(source).version;
}

test('SW 前置块注释中的伪版本不能改变页面缓存断言所用的键', async () => {
  const source = "/*\nconst CACHE_VERSION = 'comment-version';\n*/\n" + stampCacheVersion(swSource, 'actual-version');
  const storage = createCacheStorage();
  const sw = createWorker(source, storage);
  await sw.lifecycle('install');
  await sw.lifecycle('activate');
  sw.setNetwork(async () => netResponse('<!doctype html><p>public shell</p>'));
  await sw.fetch(makeRequest('/today', { navigate: true }));
  assert.equal(cacheVersionOf(source), 'actual-version');
  assert.deepEqual(storage.keysOf('zhongkao-sprint-pwa-pages-' + cacheVersionOf(source)), [origin + '/today']);
});

test('SW 运行时缓存打开、读取或写入失败仍返回网络新壳、脚本与离线页', async () => {
  for (const operation of ['open', 'match', 'put']) {
    const storage = createCacheStorage();
    const sw = createWorker(swSource, storage);
    await sw.lifecycle('install');
    const today = makeRequest('/today', { navigate: true });
    await sw.fetch(today);
    let failures = 0;
    const fail = async () => { failures++; throw new Error('缓存故障 ' + operation); };
    storage.api.open = operation === 'open' ? fail : async name =>
      ({ ...storage.cacheObject(name), [operation]: fail });
    sw.setNetwork(async req => {
      const path = new URL(req.url).pathname;
      if (path === '/today') return netResponse('新壳');
      if (path === '/offline') return netResponse('新版离线页');
      if (path.endsWith('.js')) return netResponse('fresh()', { type: 'text/javascript' });
      throw new TypeError('连接失败');
    });
    assert.equal(await (await sw.fetch(today)).response.text(), '新壳', operation);
    assert.equal(await (await sw.fetch(makeRequest('/assets/new.js'))).response.text(), 'fresh()', operation);
    const fallback = await sw.fetch(makeRequest('/subject/math', { navigate: true }));
    assert.equal(await fallback.response.text(), '新版离线页', operation);
    assert.ok(failures > 0);
    if (operation === 'put') {
      sw.resetNetwork();
      await assert.rejects(sw.lifecycle('install'), /缓存故障/);
    }
  }
});

test('SW 断网未访学科页给可读离线页、联网恢复且离线学习队列逻辑不受影响', async () => {
  const storage = createCacheStorage();
  const sw = createWorker(swSource, storage);
  await sw.lifecycle('install');
  await sw.lifecycle('activate');
  await sw.fetch(makeRequest('/assets/app-hash.js'));

  sw.setNetwork(async () => { throw new TypeError('network down'); });
  const offlineNav = await sw.fetch(makeRequest('/subject/physics?offline-probe=1', { navigate: true }));
  assert.equal(offlineNav.response.status, 200);
  assert.match(offlineNav.response.headers.get('content-type'), /html/);
  const body = await offlineNav.response.text();
  assert.match(body, /离线/);
  assert.match(body, /网络/);
  assert.ok(!storage.keysOf(storage.names().find(n => n.includes('pages'))).some(url => url.includes('offline-probe=1')));

  // 离线 API 透传（不 respondWith），由浏览器原生 fetch 拒绝，离线队列继续依赖原有 localStorage 重放。
  assert.equal((await sw.fetch(makeRequest('/api/me/profile'))).handled, false);
  // 离线已缓存图标仍可读，不请求网络。
  const icon = await sw.fetch(makeRequest('/icons/icon-192.png'));
  assert.equal(icon.response.status, 200);
  assert.equal(icon.response.headers.get('content-type'), 'image/png');

  sw.resetNetwork();
  const online = await sw.fetch(makeRequest('/subject/physics?offline-probe=1', { navigate: true }));
  assert.match(await online.response.text(), /online shell/);
});

test('SW 升级失败保留旧版与缓存，成功升级清理旧版，回滚恢复旧缓存且不动外部缓存', async () => {
  const storage = createCacheStorage();
  await storage.cacheObject('other-app-cache').put(makeRequest('/other'), netResponse('keep'));

  const srcV1 = stampCacheVersion(swSource, 'release-v1-test');
  const srcV2 = stampCacheVersion(swSource, 'release-v2-test');
  const namesFor = version => ['shell', 'assets', 'pages'].map(kind => 'zhongkao-sprint-pwa-' + kind + '-' + version);
  const v1 = createWorker(srcV1, storage, defaultNetwork({ offlineBody: '<html><body>离线 v1</body></html>' }));
  await v1.lifecycle('install');
  await v1.lifecycle('activate');
  await v1.fetch(makeRequest('/today', { navigate: true }));
  await v1.fetch(makeRequest('/assets/app-hash.js'));
  for (const name of namesFor('release-v1-test')) assert.ok(storage.names().includes(name), name);

  // 失败场景 1：新版离线页缺失（404），安装必须拒绝且不建新版缓存、不删旧版缓存。
  const broken404 = createWorker(srcV2, storage, async req => new URL(req.url).pathname === '/offline'
    ? netResponse('missing', { status: 404 }) : defaultNetwork()(req));
  await assert.rejects(broken404.lifecycle('install'), /预缓存资源无效/);
  // 失败场景 2：离线页网络不可达；失败场景 3：图标 MIME 被 HTML 兜底替换。
  const brokenNet = createWorker(srcV2, storage, async req => {
    if (new URL(req.url).pathname === '/offline') throw new TypeError('network down');
    return defaultNetwork()(req);
  });
  await assert.rejects(brokenNet.lifecycle('install'), /network down/);
  const brokenMime = createWorker(srcV2, storage, async req => new URL(req.url).pathname.startsWith('/icons/')
    ? netResponse('<html>spa fallback</html>', { type: 'text/html' }) : defaultNetwork()(req));
  await assert.rejects(brokenMime.lifecycle('install'), /预缓存资源无效/);

  for (const name of namesFor('release-v2-test')) assert.equal(storage.names().includes(name), false, '失败安装不遗留新版缓存 ' + name);
  for (const name of namesFor('release-v1-test')) assert.ok(storage.names().includes(name), '旧版缓存完整保留 ' + name);

  // 旧版 worker 仍能在断网时给离线提示。
  v1.setNetwork(async () => { throw new TypeError('network down'); });
  const stillServed = await v1.fetch(makeRequest('/subject/chemistry', { navigate: true }));
  assert.match(await stillServed.response.text(), /离线 v1/);

  // 正常升级到 v2：清理 v1 自身缓存，保留外部缓存。
  const v2 = createWorker(srcV2, storage, defaultNetwork({ offlineBody: '<html><body>离线 v2</body></html>' }));
  await v2.lifecycle('install');
  await v2.lifecycle('activate');
  for (const name of namesFor('release-v1-test')) assert.equal(storage.names().includes(name), false, 'v1 缓存已清理 ' + name);
  assert.ok(storage.names().includes('zhongkao-sprint-pwa-shell-release-v2-test'));
  assert.equal(v2.state.claimed, 1);
  v2.setNetwork(async () => { throw new TypeError('network down'); });
  assert.match(await (await v2.fetch(makeRequest('/subject/chemistry', { navigate: true }))).response.text(), /离线 v2/);

  // 回滚到 v1：重新安装旧版脚本并激活，清理 v2 缓存并恢复 v1 离线能力。
  const rollback = createWorker(srcV1, storage, defaultNetwork({ offlineBody: '<html><body>离线 v1</body></html>' }));
  await rollback.lifecycle('install');
  await rollback.lifecycle('activate');
  assert.equal(storage.names().includes('zhongkao-sprint-pwa-shell-release-v2-test'), false);
  assert.ok(storage.names().includes('zhongkao-sprint-pwa-shell-release-v1-test'));
  assert.equal(storage.names().includes('other-app-cache'), true);
  assert.equal(await (await storage.cacheObject('other-app-cache').match(makeRequest('/other'))).text(), 'keep');
  rollback.setNetwork(async () => { throw new TypeError('network down'); });
  assert.match(await (await rollback.fetch(makeRequest('/subject/chemistry', { navigate: true }))).response.text(), /离线 v1/);
});

test('离线页使用规范 /offline 安装，原始 307 与跟随后的 redirected 200 均拒绝且不删旧缓存', async () => {
  const okStorage = createCacheStorage();
  const okWorker = createWorker(swSource, okStorage);
  await okWorker.lifecycle('install');
  await okWorker.lifecycle('activate');
  const requestedPaths = okWorker.state.network.map(request => new URL(request.url).pathname);
  assert.ok(requestedPaths.includes('/offline'));
  assert.equal(requestedPaths.includes('/offline.html'), false, '安装不得请求会重定向的旧入口');
  const okShell = okStorage.names().find(name => name.startsWith('zhongkao-sprint-pwa-shell-'));
  assert.ok(okStorage.keysOf(okShell).includes(origin + '/offline'));
  assert.equal(okStorage.keysOf(okShell).includes(origin + '/offline.html'), false);
  assert.equal(await (await okStorage.cacheObject(okShell).match(makeRequest('/offline'))).text(), offlineHtml);

  const baselineStorage = createCacheStorage();
  const baselineSrc = stampCacheVersion(swSource, 'keep-before-redirect');
  const baseline = createWorker(baselineSrc, baselineStorage, defaultNetwork({ offlineBody: '<html><body>保留的旧离线页 baseline-keep</body></html>' }));
  await baseline.lifecycle('install');
  await baseline.lifecycle('activate');

  for (const mode of ['raw-307', 'followed-307-200']) {
    const tag = 'reject-' + mode + '-case';
    const source = stampCacheVersion(swSource, tag);
    const worker = createWorker(source, baselineStorage, async req => {
      if (new URL(req.url).pathname === '/offline') {
        if (mode === 'raw-307') return netResponse('', { status: 307, headers: { location: '/offline-target' } });
        return netResponse(offlineHtml, { redirected: true });
      }
      return defaultNetwork()(req);
    });
    await assert.rejects(worker.lifecycle('install'), /预缓存资源无效/);
    assert.equal(worker.state.skipped, 0);
    assert.equal(worker.state.claimed, 0);
    assert.equal(baselineStorage.names().some(name => name.endsWith(tag)), false);
    assert.equal(baselineStorage.names().some(name => name.endsWith('keep-before-redirect')), true);

    // 旧版 SW 仍持有原离线页并可在断网时使用。
    const oldShell = baselineStorage.names().find(name => name.endsWith('shell-keep-before-redirect'));
    assert.match(await (await baselineStorage.cacheObject(oldShell).match(makeRequest('/offline'))).text(), /baseline-keep/);
  }
});

test('同版本离线页内容变化时刷新覆盖自身缓存键，旧离线内容不长期驻留', async () => {
  const storage = createCacheStorage();
  const sw = createWorker(swSource, storage, defaultNetwork({ offlineBody: '<html><body>第一版离线提示 offline-v-one</body></html>' }));
  await sw.lifecycle('install');
  await sw.lifecycle('activate');
  const shellNames = storage.names().filter(name => name.includes('-shell-'));
  assert.equal(shellNames.length, 1);
  const shellName = shellNames[0];

  // 完全断网时先使用第一版。
  sw.setNetwork(async () => { throw new TypeError('full offline'); });
  assert.match(await (await sw.fetch(makeRequest('/subject/physics', { navigate: true }))).response.text(), /offline-v-one/);

  // 不改 SW 脚本与 CACHE_VERSION，只把服务端 /offline 改为第二版；断网回退会先用网络刷新缓存。
  sw.setNetwork(async req => {
    if (new URL(req.url).pathname === '/offline') {
      return netResponse('<html><body>第二版离线提示 offline-v-two</body></html>');
    }
    throw new TypeError('navigation unreachable');
  });
  const refreshed = await sw.fetch(makeRequest('/subject/chemistry', { navigate: true }));
  assert.match(await refreshed.response.text(), /offline-v-two/);
  assert.deepEqual(storage.names().filter(name => name.includes('-shell-')), [shellName], '同版本刷新不新建缓存目录');
  assert.equal(storage.keysOf(shellName).filter(url => url === origin + '/offline').length, 1, '同一干净键覆盖不累积多份');
  assert.equal(storage.keysOf(shellName).includes(origin + '/offline.html'), false);

  // 随后彻底断网，命中的也是更新后的第二版而非旧版。
  sw.setNetwork(async () => { throw new TypeError('full offline again'); });
  const later = await sw.fetch(makeRequest('/subject/chemistry', { navigate: true }));
  const laterText = await later.response.text();
  assert.match(laterText, /offline-v-two/);
  assert.doesNotMatch(laterText, /offline-v-one/);
});

test('个人题页壳尽力预取，断网直达公共壳且不缓存个人数据', async () => {
  const storage = createCacheStorage();
  const sw = createWorker(swSource, storage);
  await sw.lifecycle('install');
  await sw.lifecycle('activate');
  const shellName = storage.names().find(name => name.includes('-shell-'));
  assert.equal(storage.keysOf(shellName).includes(origin + '/personal'), true, '安装时预取个人题页壳');
  assert.equal(storage.keysOf(shellName).includes(origin + '/personal.html'), false);

  // 首次离线重开：网络不可达也直接命中预取壳，不退回离线页。
  sw.setNetwork(async () => { throw new TypeError('full offline'); });
  const offline = await sw.fetch(makeRequest('/personal', { navigate: true }));
  assert.equal(offline.response.status, 200);
  assert.match(offline.response.headers.get('content-type') || '', /html/);
  assert.match(await offline.response.text(), /online shell/);
  // 带查询或私有头仍走直连，不读壳缓存也不写缓存。
  const withQuery = await sw.fetch(makeRequest('/personal?from=x', { navigate: true }));
  assert.equal(withQuery.handled, true);
  assert.match(await withQuery.response.text(), /离线/);
  assert.ok(!storage.keysOf(storage.names().find(name => name.includes('pages'))).some(url => url.includes('from=x')), '带查询的导航不写任何缓存');
});

test('个人题页壳预取失败或响应不干净都不阻塞安装', async () => {
  const storage = createCacheStorage();
  const sw = createWorker(swSource, storage, async req => {
    const pathname = new URL(req.url).pathname;
    if (pathname === '/personal') return netResponse('<!doctype html><p>private shell</p>', { cacheControl: 'no-store' });
    return defaultNetwork()(req);
  });
  await sw.lifecycle('install');
  const shellName = storage.names().find(name => name.includes('-shell-'));
  assert.equal(storage.keysOf(shellName).includes(origin + '/personal'), false, 'no-store 页壳不预取');

  const broken = createWorker(swSource, createCacheStorage(), async req => {
    if (new URL(req.url).pathname === '/personal') throw new TypeError('shell unreachable');
    return defaultNetwork()(req);
  });
  await broken.lifecycle('install');
  await broken.lifecycle('activate');
  broken.setNetwork(async () => { throw new TypeError('network down'); });
  const fallback = await broken.fetch(makeRequest('/subject/physics', { navigate: true }));
  assert.match(await fallback.response.text(), /离线/, '预取失败不阻塞安装，断网仍回退规范离线页');
});

test('首次在线加载后个人题页壳及其哈希脚本样式一并预缓存，离线重开可直接加载', async () => {
  const shellHtml = '<!doctype html><html><head>' +
    '<link rel="stylesheet" crossorigin href="/assets/index-1111.css">' +
    '<link rel="modulepreload" crossorigin href="/assets/vendor-2222.js">' +
    '<script type="module" crossorigin src="/assets/index-3333.js"></script>' +
    '<script src="/api/me/profile"></script>' +
    '<link rel="stylesheet" href="http://localhost:9999/assets/remote.js">' +
    '</head><body><div id="root"></div></body></html>';
  const assets = {
    '/assets/index-1111.css': ['body{color:#123}', 'text/css'],
    '/assets/vendor-2222.js': ['export const v=1', 'text/javascript'],
    '/assets/index-3333.js': ['import{v}from"/assets/vendor-2222.js";console.log(v)', 'text/javascript'],
  };
  const storage = createCacheStorage();
  const sw = createWorker(swSource, storage, async req => {
    const pathname = new URL(req.url).pathname;
    if (pathname === '/personal') return netResponse(shellHtml);
    if (Object.hasOwn(assets, pathname)) return netResponse(assets[pathname][0], { type: assets[pathname][1] });
    if (pathname === '/api/me/profile') throw new Error('不得预取接口');
    return defaultNetwork()(req);
  });
  await sw.lifecycle('install');
  await sw.lifecycle('activate');
  const shellName = storage.names().find(name => name.includes('-shell-'));
  const cached = storage.keysOf(shellName);
  assert.ok(cached.includes(origin + '/personal'));
  for (const path of Object.keys(assets)) assert.ok(cached.includes(origin + path), '需缓存 ' + path);
  assert.equal(cached.some(url => url.includes('/api/')), false, '不预取敏感接口');
  assert.equal(cached.some(url => url.startsWith('http://localhost:9999/')), false, '不预取跨源地址');
  assert.equal(sw.state.network.some(req => new URL(req.url).pathname === '/api/me/profile'), false);

  // 未手动刷新页面，直接断网打开新导航并加载哈希资源。
  sw.setNetwork(async () => { throw new TypeError('full offline'); });
  const nav = await sw.fetch(makeRequest('/personal', { navigate: true }));
  assert.match(await nav.response.text(), /index-3333\.js/);
  for (const [path, [body]] of Object.entries(assets)) {
    const result = await sw.fetch(makeRequest(path));
    assert.equal(result.handled, true, path);
    assert.equal(await result.response.text(), body, path);
  }
});

test('个人题页壳引用的哈希资源不干净时整组放弃预缓存，不缓存敏感响应也不阻塞安装', async () => {
  const shellHtml = '<!doctype html><link rel="stylesheet" href="/assets/index-4444.css">' +
    '<script type="module" src="/assets/index-5555.js"></script>';
  const storage = createCacheStorage();
  const sw = createWorker(swSource, storage, async req => {
    const pathname = new URL(req.url).pathname;
    if (pathname === '/personal') return netResponse(shellHtml);
    if (pathname === '/assets/index-4444.css') return netResponse('body{}', { type: 'text/css' });
    if (pathname === '/assets/index-5555.js') {
      return netResponse('secret()', { type: 'text/javascript', cacheControl: 'private' });
    }
    return defaultNetwork()(req);
  });
  await sw.lifecycle('install');
  await sw.lifecycle('activate');
  assert.equal(sw.state.skipped, 1, '安装仍完成');
  const shellName = storage.names().find(name => name.includes('-shell-'));
  const cached = storage.keysOf(shellName);
  assert.equal(cached.includes(origin + '/personal'), false, '资源不完整时不缓存半套页壳');
  assert.equal(cached.some(url => url.includes('/assets/index-4')), false);
  assert.equal(cached.some(url => url.includes('/assets/index-5')), false);
});
