// 完全离线的发布与迁移本地替身演练：只使用临时目录、合成数据、真实 scripts/release/lib.mjs 指针与校验机制，
// 以及进程内 Request/Response（不监听端口、不执行子进程或线上命令、不读取真实数据库与凭据）。
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  POINTER_NAME, atomicWrite, buildManifest, buildRelease, canonicalJson, checkReleaseId, manifestBinding,
  publishRelease, readHistory, readPointer,
  switchPointer, verifyPointer, verifyRelease,
} from './lib.mjs';
import { handleRequest } from '../../shared/runtime/http.mjs';

export const ENVIRONMENTS = Object.freeze(['preview', 'production']);

const BASE_URL = 'http://localhost';
const MIGRATIONS = [
  { id: '001_meta_table', run: db => db.exec('CREATE TABLE rehearsal_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)') },
  { id: '002_seed_marker', run: db => db.prepare("INSERT INTO rehearsal_meta (key, value) VALUES ('origin', 'synthetic-local')").run() },
  { id: '003_release_table', run: db => db.exec('CREATE TABLE rehearsal_release_tag (tag TEXT PRIMARY KEY)') },
];

export class RehearsalError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RehearsalError';
    this.code = code;
  }
}

function assertInside(base, target) {
  const b = resolve(base);
  const t = resolve(target);
  if (t !== b && !t.startsWith(b + sep)) throw new RehearsalError('E_PATH', '路径越出本地演练目录');
}

function writeJsonAtomic(file, value, { renameImpl = renameSync } = {}) {
  atomicWrite(file, canonicalJson(value) + '\n', {
    renameImpl, tmp: file + '.tmp-' + process.pid,
  });
}

function readTextIfExists(file) {
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}

function restoreTextIfExists(file, text, { renameImpl = renameSync } = {}) {
  if (readTextIfExists(file) === text) return;
  if (text === null) rmSync(file, { force: true });
  else atomicWrite(file, text, { renameImpl });
}

export function openEnvironment(rootDir, name) {
  if (!ENVIRONMENTS.includes(name)) throw new RehearsalError('E_ENV', '未知演练环境：' + name);
  const envDir = join(resolve(rootDir), name);
  mkdirSync(envDir, { recursive: true });
  const env = {
    name,
    label: name === 'preview' ? '预览' : '正式',
    envDir,
    releasesDir: join(envDir, 'releases'),
    dbFile: join(envDir, 'migration.sqlite'),
    bindingFile: join(envDir, 'binding.json'),
    verifiedFile: join(envDir, 'verified.json'),
  };
  for (const key of ['releasesDir', 'dbFile', 'bindingFile', 'verifiedFile']) assertInside(envDir, env[key]);
  return env;
}

export function readBinding(env) {
  const text = readTextIfExists(env.bindingFile);
  return text ? JSON.parse(text) : null;
}

export function readVerified(env) {
  const text = readTextIfExists(env.verifiedFile);
  if (text === null) return [];
  const list = JSON.parse(text);
  if (!Array.isArray(list) || !list.every(item =>
    typeof item?.releaseId === 'string' && typeof item.version === 'string' &&
    typeof item.appVersion === 'string' && /^[a-f0-9]{64}$/.test(item.manifestSha256))) {
    throw new RehearsalError('E_VERIFIED', '验证记录格式错误');
  }
  return list;
}

function recordVerified(env, entry, { renameImpl = renameSync } = {}) {
  const list = readVerified(env).filter(item => item.releaseId !== entry.releaseId);
  list.push(entry);
  writeJsonAtomic(env.verifiedFile, list, { renameImpl });
}

function applyMigrations(dbFile, count, failMigration) {
  if (!Number.isInteger(count) || count < 1 || count > MIGRATIONS.length) {
    throw new RehearsalError('E_MIGRATION', '迁移步数超出合成范围');
  }
  const db = new DatabaseSync(dbFile);
  try {
    db.exec('CREATE TABLE IF NOT EXISTS rehearsal_migration (id TEXT PRIMARY KEY)');
    db.exec('BEGIN');
    try {
      const applied = new Set(db.prepare('SELECT id FROM rehearsal_migration').all().map(row => row.id));
      for (const migration of MIGRATIONS.slice(0, count)) {
        if (applied.has(migration.id)) continue;
        migration.run(db);
        db.prepare('INSERT INTO rehearsal_migration (id) VALUES (?)').run(migration.id);
      }
      if (failMigration) throw new Error('模拟迁移步骤失败');
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw new RehearsalError('E_MIGRATION', error.message);
    }
  } finally {
    db.close();
  }
}

export function listMigrations(env) {
  if (!existsSync(env.dbFile)) return [];
  const db = new DatabaseSync(env.dbFile);
  try {
    const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'rehearsal_migration'").get();
    if (!table) return [];
    return db.prepare('SELECT id FROM rehearsal_migration ORDER BY id').all().map(row => row.id);
  } finally {
    db.close();
  }
}

function syntheticItem(candidate) {
  return {
    v: 2,
    id: 'rehearsal-math-basic',
    subject: 'math',
    title: '本地演练合成题',
    source: { exam: '原创', author: '本地演练合成', license: '本机演练专用' },
    knowledge_points: [{ id: 'rehearsal_kp_001', why: '合成考点说明' }],
    practice: {
      topic: 'rehearsal_kp_001', skill: '合成技能', difficulty: 'basic',
      purpose: 'practice', order: 1, grading: 'server',
    },
    stem: { text: '合成演练题面 ' + candidate.text + '。', figures: [] },
    model: {
      scene: [],
      steps: [{ id: 's1', say: '合成演练步骤' }],
      answer: { kind: 'value', expr: '2', text: '合成演练答案' },
    },
  };
}

// 发布或复用不可变发布目录，并用 lib.mjs 真实核对清单、哈希与大小。
export function publishCandidate(env, candidate) {
  checkReleaseId(candidate.releaseId);
  const releaseDir = join(env.releasesDir, candidate.releaseId);
  assertInside(env.releasesDir, releaseDir);
  mkdirSync(env.releasesDir, { recursive: true });
  const { releaseId, version } = candidate;
  const items = [syntheticItem(candidate)];
  if (!existsSync(releaseDir)) return publishRelease({ releasesDir: env.releasesDir, releaseId, version, items });
  const info = verifyRelease(releaseDir);
  const { payloads } = buildRelease({ releaseId, version, items });
  const expected = manifestBinding(buildManifest({ releaseId, version, payloads }));
  if (info.id !== releaseId || info.version !== version || info.manifestSha256 !== expected.sha256) {
    throw new RehearsalError('E_RELEASE_CONFLICT', '已有发布与候选版本或内容不一致：' + releaseId);
  }
  return { releaseId: info.id, version: info.version, manifestSha256: info.manifestSha256, files: info.files };
}

// 进程内站点与 API 替身：API 与站点健康直接复用 http.mjs 的 handleRequest；首页为本地合成静态页。
export async function smokeEnvironment(env, { binding: expected, faults = {} } = {}) {
  const stats = { api: 0, homepage: 0, siteHealth: 0 };
  const steps = [];
  let failure = null;
  let binding;
  try {
    binding = readBinding(env);
  } catch (error) {
    return { ok: false, steps, stats, failedStep: 'api-health', code: 'E_BINDING', reason: error.message };
  }

  const apiFetch = async request => {
    stats.api++;
    if (faults.apiHealthFail) {
      return new Response(JSON.stringify({ status: 'error' }), {
        status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    return handleRequest(request, undefined, undefined, undefined, undefined, faults.wrongApiVersion ?? binding.appVersion);
  };

  const siteFetch = async request => {
    const pathname = new URL(request.url).pathname;
    if (pathname === '/') {
      stats.homepage++;
      if (faults.homepageFail) {
        return new Response('<!doctype html><p>本地模拟首页故障</p>', {
          status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }
      const { pointer, release: info } = verifyPointer(env.releasesDir);
      if (pointer.release.id !== binding.releaseId || info.id !== binding.releaseId ||
          info.version !== binding.contentVersion || info.manifestSha256 !== binding.contentManifestSha256) {
        throw new RehearsalError('E_HOMEPAGE_BINDING', '当前指针、发布版本或清单摘要与环境绑定不符');
      }
      const versionTag = faults.wrongHomepageVersion ?? binding.appVersion;
      const manifestTag = faults.wrongHomepageManifest ? '0'.repeat(64) : info.manifestSha256;
      const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
        '<meta name="app-version" content="' + versionTag + '">' +
        '<meta name="content-manifest-sha256" content="' + manifestTag + '">' +
        '<title>本地合成首页</title></head><body>本地合成首页（离线替身）</body></html>';
      return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    if (pathname === '/health') {
      stats.siteHealth++;
      if (faults.siteHealthFail) {
        return new Response(JSON.stringify({ status: 'error' }), {
          status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }
      return handleRequest(request, undefined, undefined, undefined, undefined, binding.appVersion);
    }
    return new Response('not found', { status: 404 });
  };

  const runStep = async (name, action) => {
    try {
      steps.push({ name, ok: true, ...(await action()) });
    } catch (error) {
      steps.push({ name, ok: false, reason: error.message });
      failure = { failedStep: name, code: error.code || 'E_SMOKE', reason: error.message };
    }
  };

  if (!binding?.appVersion || binding.environment !== env.name ||
      (expected !== undefined && canonicalJson(expected) !== canonicalJson(binding))) {
    failure = { failedStep: 'api-health', code: 'E_BINDING', reason: '环境绑定缺失或不符' };
  } else {
    await runStep('api-health', async () => {
      const res = await apiFetch(new Request(BASE_URL + '/api/health'));
      if (res.status !== 200 || !/json/i.test(res.headers.get('content-type') || '')) {
        throw new RehearsalError('E_API_HEALTH', 'API 健康返回非 200 JSON：' + res.status);
      }
      if (!/no-store/i.test(res.headers.get('cache-control') || '')) {
        throw new RehearsalError('E_API_HEALTH', 'API 健康缺少 no-store');
      }
      const data = await res.json();
      if (data.status !== 'ok' || data.version !== binding.appVersion) {
        throw new RehearsalError('E_VERSION_MISMATCH', 'API 版本与绑定不符：' + data.version);
      }
      return { version: data.version };
    });
    if (!failure) {
      await runStep('site-homepage', async () => {
        const res = await siteFetch(new Request(BASE_URL + '/'));
        const html = await res.text();
        if (res.status !== 200 || !/html/i.test(res.headers.get('content-type') || '') || !html.includes('本地合成首页')) {
          throw new RehearsalError('E_HOMEPAGE', '首页返回异常：' + res.status);
        }
        const versionMeta = '<meta name="app-version" content="' + binding.appVersion + '">';
        const manifestMeta = '<meta name="content-manifest-sha256" content="' + binding.contentManifestSha256 + '">';
        if (!html.includes(versionMeta) || !html.includes(manifestMeta)) {
          throw new RehearsalError('E_HOMEPAGE_BINDING', '首页版本或内容清单摘要与绑定不符');
        }
        return { releaseId: binding.releaseId };
      });
    }
    if (!failure) {
      await runStep('site-health', async () => {
        const res = await siteFetch(new Request(BASE_URL + '/health'));
        const data = res.status === 200 ? await res.json() : null;
        if (!data || data.status !== 'ok' || data.version !== binding.appVersion ||
            !/no-store/i.test(res.headers.get('cache-control') || '')) {
          throw new RehearsalError('E_SITE_HEALTH', '站点健康检查未通过');
        }
        return { version: data.version };
      });
    }
  }
  return { ok: !failure, steps, stats, ...(failure ? failure : {}) };
}

function liveStateMatches(env, beforePointer, beforeBindingText) {
  const pointer = readPointer(env.releasesDir);
  const pointerSame = beforePointer === null
    ? pointer === null
    : Boolean(pointer) && pointer.release.id === beforePointer.release.id &&
      pointer.manifest.sha256 === beforePointer.manifest.sha256;
  return pointerSame && readTextIfExists(env.bindingFile) === beforeBindingText;
}

function restoreLiveState(env, beforePointer, beforeBindingText, { renameImpl = renameSync } = {}) {
  if (beforePointer) switchPointer(env.releasesDir, beforePointer.release.id, { renameImpl });
  else rmSync(join(env.releasesDir, POINTER_NAME), { force: true });
  restoreTextIfExists(env.bindingFile, beforeBindingText, { renameImpl });
}

// 单环境部署演练：内容与迁移在切指针前失败时不动线上替身状态；切换后冒烟失败则还原指针与绑定快照。
export async function deployCandidate(env, candidate, { renameImpl = renameSync } = {}) {
  const beforePointer = readPointer(env.releasesDir);
  const beforeBindingText = readTextIfExists(env.bindingFile);
  const steps = [];

  let info;
  try {
    if (typeof candidate.version !== 'string' || !candidate.version.trim() ||
        typeof candidate.appVersion !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(candidate.appVersion) ||
        typeof candidate.text !== 'string' || !candidate.text.trim()) {
      throw new RehearsalError('E_CANDIDATE', '候选版本或应用版本标识非法');
    }
    info = publishCandidate(env, candidate);
    steps.push({ name: 'content', ok: true, manifestSha256: info.manifestSha256 });
  } catch (error) {
    steps.push({ name: 'content', ok: false, reason: error.message });
    return { ok: false, stage: 'content', code: error.code || 'E_CONTENT', steps, liveUnchanged: liveStateMatches(env, beforePointer, beforeBindingText) };
  }

  try {
    applyMigrations(env.dbFile, candidate.migrationCount ?? MIGRATIONS.length, Boolean(candidate.faults?.migrationFail));
    steps.push({ name: 'migration', ok: true, applied: listMigrations(env) });
  } catch (error) {
    steps.push({ name: 'migration', ok: false, reason: error.message });
    return { ok: false, stage: 'migration', code: error.code || 'E_MIGRATION', steps, liveUnchanged: liveStateMatches(env, beforePointer, beforeBindingText) };
  }

  const nextBinding = {
    environment: env.name,
    releaseId: info.releaseId,
    appVersion: candidate.appVersion,
    contentVersion: info.version,
    contentManifestSha256: info.manifestSha256,
  };
  try {
    switchPointer(env.releasesDir, candidate.releaseId, { renameImpl });
    steps.push({ name: 'pointer', ok: true });
    writeJsonAtomic(env.bindingFile, nextBinding, { renameImpl });
    steps.push({ name: 'binding', ok: true });
  } catch (error) {
    steps.push({ name: 'pointer', ok: false, reason: error.message });
    restoreLiveState(env, beforePointer, beforeBindingText, { renameImpl });
    return { ok: false, stage: 'pointer', code: error.code || 'E_POINTER', steps, restored: true, liveUnchanged: liveStateMatches(env, beforePointer, beforeBindingText) };
  }

  const smoke = await smokeEnvironment(env, { binding: nextBinding, faults: candidate.faults || {} });
  steps.push(...smoke.steps);
  if (!smoke.ok) {
    restoreLiveState(env, beforePointer, beforeBindingText, { renameImpl });
    return {
      ok: false, stage: 'smoke', failedStep: smoke.failedStep, code: smoke.code || 'E_SMOKE', reason: smoke.reason,
      steps, stats: smoke.stats, restored: true, liveUnchanged: liveStateMatches(env, beforePointer, beforeBindingText),
    };
  }

  try {
    recordVerified(env, {
      releaseId: info.releaseId, version: info.version, appVersion: nextBinding.appVersion, manifestSha256: info.manifestSha256,
    }, { renameImpl });
  } catch (error) {
    restoreLiveState(env, beforePointer, beforeBindingText, { renameImpl });
    steps.push({ name: 'verified', ok: false, reason: error.message });
    return { ok: false, stage: 'verified', code: 'E_VERIFIED', reason: error.message,
      steps, stats: smoke.stats, restored: true, liveUnchanged: liveStateMatches(env, beforePointer, beforeBindingText) };
  }
  return { ok: true, environment: env.name, releaseId: info.releaseId, binding: nextBinding, steps, stats: smoke.stats };
}

// 只回滚到本环境已验证过（verified.json 中存在且清单摘要一致）的旧发布，不跨环境借用验证结论。
export async function rollbackEnvironment(env, { faults = {}, renameImpl = renameSync } = {}) {
  const beforePointer = readPointer(env.releasesDir);
  const beforeBindingText = readTextIfExists(env.bindingFile);
  if (!beforePointer) return { ok: false, code: 'E_NO_POINTER', message: '当前环境无内容指针' };

  const currentId = beforePointer.release.id;
  const candidates = [];
  for (const entry of [...readHistory(env.releasesDir)].reverse()) {
    const id = entry.from?.id;
    if (id && id !== currentId && !candidates.includes(id)) candidates.push(id);
  }
  const verifiedById = new Map(readVerified(env).map(item => [item.releaseId, item]));
  const targetId = candidates.find(id => verifiedById.has(id));
  if (!targetId) {
    return {
      ok: false, code: candidates.length ? 'E_UNVERIFIED_TARGET' : 'E_NO_VERIFIED_PREVIOUS',
      currentId, liveUnchanged: liveStateMatches(env, beforePointer, beforeBindingText),
    };
  }

  let info;
  try {
    info = verifyRelease(join(env.releasesDir, targetId));
  } catch (error) {
    return { ok: false, code: error.code || 'E_CONTENT', currentId, liveUnchanged: liveStateMatches(env, beforePointer, beforeBindingText) };
  }
  if (info.manifestSha256 !== verifiedById.get(targetId).manifestSha256) {
    return { ok: false, code: 'E_UNVERIFIED_TARGET', currentId, liveUnchanged: liveStateMatches(env, beforePointer, beforeBindingText) };
  }

  const nextBinding = {
    environment: env.name,
    releaseId: info.id,
    appVersion: verifiedById.get(targetId).appVersion,
    contentVersion: info.version,
    contentManifestSha256: info.manifestSha256,
  };
  try {
    switchPointer(env.releasesDir, targetId, { renameImpl });
    verifyPointer(env.releasesDir);
    writeJsonAtomic(env.bindingFile, nextBinding, { renameImpl });
  } catch (error) {
    restoreLiveState(env, beforePointer, beforeBindingText, { renameImpl });
    return { ok: false, code: error.code || 'E_POINTER', steps: [], restored: true, liveUnchanged: liveStateMatches(env, beforePointer, beforeBindingText) };
  }

  const smoke = await smokeEnvironment(env, { binding: nextBinding, faults });
  if (!smoke.ok) {
    restoreLiveState(env, beforePointer, beforeBindingText, { renameImpl });
    return { ok: false, code: smoke.code || 'E_SMOKE', failedStep: smoke.failedStep, steps: smoke.steps, restored: true, liveUnchanged: liveStateMatches(env, beforePointer, beforeBindingText) };
  }
  return { ok: true, from: currentId, to: targetId, binding: nextBinding, steps: smoke.steps, stats: smoke.stats };
}

// 默认一键演练：预览与正式两套临时环境跑正常升级、失败即停还原、回滚与隔离，结束后清理临时目录。
export async function runRehearsalDemo({ log = console.log } = {}) {
  const workspace = mkdtempSync(join(tmpdir(), 'zhongkao-local-rehearsal-'));
  const line = message => log('[本地模拟] ' + message);
  let result;
  try {
    line('开始：完全离线本地替身演练（非真实部署，不连接远端、不读真实数据库）');
    const preview = openEnvironment(workspace, 'preview');
    const production = openEnvironment(workspace, 'production');

    const v1 = { releaseId: 'rel-local-a', version: '1.0.0', appVersion: 'app-1.0.0', text: '甲' };
    const v2 = { releaseId: 'rel-local-b', version: '1.1.0', appVersion: 'app-1.1.0', text: '乙' };
    assert.equal((await deployCandidate(preview, v1)).ok, true);
    assert.equal((await deployCandidate(production, v1)).ok, true);
    line('预览与正式分别完成基线迁移、内容核对、绑定与 API→首页→站点健康冒烟');

    const previewV2 = await deployCandidate(preview, v2);
    assert.equal(previewV2.ok, true);
    assert.equal(readPointer(production.releasesDir).release.id, 'rel-local-a');
    assert.equal(readBinding(production).appVersion, 'app-1.0.0');
    line('预览升级到 app-1.1.0，正式仍保持 app-1.0.0，两套数据库与发布目录互不污染');

    const failed = await deployCandidate(preview, { ...v1, releaseId: 'rel-local-c', version: '1.2.0', appVersion: 'app-1.2.0', text: '丙', faults: { homepageFail: true } });
    assert.equal(failed.ok, false);
    assert.equal(failed.failedStep, 'site-homepage');
    assert.equal(failed.liveUnchanged, true);
    line('预览候选 app-1.2.0 首页故障：失败即停并还原指针与绑定到 rel-local-b（app-1.1.0）');

    const rolledBack = await rollbackEnvironment(preview);
    assert.equal(rolledBack.ok, true);
    assert.equal(rolledBack.to, 'rel-local-a');
    assert.equal(readBinding(preview).appVersion, 'app-1.0.0');
    assert.equal(readPointer(production.releasesDir).release.id, 'rel-local-a');
    line('预览切回已验证旧版 rel-local-a（app-1.0.0），正式环境未改动');

    result = { ok: true };
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
  const cleaned = !existsSync(workspace);
  assert.equal(cleaned, true);
  line(result.ok ? '结果：全部本地模拟场景通过；临时目录已清理，未上线、未执行任何线上命令' : '结果：失败');
  return { ...result, cleaned };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await runRehearsalDemo();
  } catch (error) {
    console.error('[本地模拟失败] ' + (error?.message ?? String(error)));
    process.exitCode = 1;
  }
}
