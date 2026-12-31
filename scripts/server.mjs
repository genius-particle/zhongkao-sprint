import { examText } from './lib/exam-pack.mjs';
import { repoRoot, repoUrl } from './paths.mjs';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync, readdirSync } from 'node:fs';
import { handleRequest, isApiPath, reply } from '../shared/runtime/http.mjs';
import { createIdentity, sessionValue } from '../shared/runtime/identity.mjs';
import { graphFor } from '../shared/runtime/bank-graphs.mjs';
import { assemblePractice } from '../shared/runtime/practice.mjs';
import { publish } from '../catalog/catalog.mjs';
import { reportTable } from '../planner/parts.mjs';
import { sqliteStore, upgradePersistence } from './archive-upgrade.mjs';
import { createStagedLessonStore } from '../shared/lessons/staged-lessons.mjs';

function loadItems(path) {
  const folder = new URL(path, repoUrl);
  return readdirSync(folder).filter(file => file.endsWith('.json'))
    .map(file => JSON.parse(readFileSync(new URL(file, folder), 'utf8')));
}

const local = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (local) mkdirSync(new URL('./.local/', repoUrl), { recursive: true });
const envFile = new URL('./.local/.dev.vars', repoUrl);
if (local && existsSync(envFile)) process.loadEnvFile(fileURLToPath(envFile));
const db = new DatabaseSync(local ? new URL('./.local/demo.sqlite', repoUrl) : ':memory:');
db.exec('PRAGMA busy_timeout = 1500');
db.exec('CREATE TABLE IF NOT EXISTS demos (id TEXT PRIMARY KEY, history TEXT NOT NULL)');
const { catalog, items, drills, bank } = publish({
  items: loadItems('./content-v2/'), drills: loadItems('./drills/'), bank: loadItems('./bank/'),
});
const execute = (sql, ...params) => db.prepare(sql).all(...params);
const reports = reportTable(execute, catalog.reportItems);
const memberReports = reportTable(execute, catalog.reportItems, true);
const store = sqliteStore(db);
upgradePersistence(store);
const identity = createIdentity(store, process.env.STUDY_INVITES);
// 仅启动本机服务时接受显式课片覆盖。独立空包验收不读取任何课片。
const stageFile = new URL('./.local/lessons/manifest.json', repoUrl);
const stagedLessons = process.env.SPRINT_EMPTY_EXAMS === '1' ? null : createStagedLessonStore(
  JSON.parse(local && existsSync(stageFile) ? readFileSync(stageFile, 'utf8') : examText(repoRoot)));
const practice = assemblePractice({ items, store, drills, bank, graphFor, stagedLessons });

function dispatch(request) {
  const { method, url, headers } = request;
  const origin = new URL('http://localhost');
  if (headers.host) {
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(headers.host)) return reply(403);
    origin.host = headers.host;
  }
  const target = origin.origin + url;
  if (!url.startsWith('/') || new URL(target).href !== target) return reply(404);
  if (!['GET', 'POST', 'PUT'].includes(method)) return reply(404);

  // POST/PUT 都把 body 送入共享处理器；不相关路径仍由路由器统一拒绝。
  const body = method === 'GET' ? null : Readable.toWeb(request);
  const incoming = new Request(target, { method, headers, body, duplex: 'half' });
  return handleRequest(incoming, practice, catalog, sessionValue(incoming) ? memberReports : reports, identity, process.env.APP_VERSION);
}

export const server = createServer(async (request, response) => {
  let result;
  try {
    result = await dispatch(request);
  } catch (error) {
    const busy = error.code === 'ERR_SQLITE_ERROR' && [5, 6].includes(error.errcode);
    if (!busy) console.error('处理本地练习请求失败', error.code ?? error.name);
    result = reply(busy ? 503 : 500);
  }
  response.writeHead(result.status, Object.fromEntries(result.headers));
  response.end(new Uint8Array(await result.arrayBuffer()));
});

if (local) {
  // Node 学档使用自己的 SQLite，页面预览不与独立 Worker 争用持久状态。
  process.env.SPRINT_NODE_PREVIEW = '1';
  const { preview } = await import('vite');
  const app = await preview({
    root: repoRoot,
    preview: { port: Number(process.env.PORT || 4317), host: '127.0.0.1', strictPort: true },
    plugins: [{
      name: 'local-study',
      enforce: 'pre',
      configurePreviewServer({ middlewares }) {
        middlewares.use((req, res, next) => {
          const pathname = (req.url || '').split('?')[0];
          if (pathname === '/health' || isApiPath(pathname)) server.emit('request', req, res);
          else next();
        });
      },
    }],
  });
  app.printUrls();
}
