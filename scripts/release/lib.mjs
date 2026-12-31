// 本地内容发布与对账（D08 内容分离、D09 版本对账）。
// 只处理本仓原创 Item v2 与自制素材；不访问网络，不读取私有数据。
// 错误码：E_TRAVERSAL 路径越界、E_SYMLINK 软链、E_MISSING 缺少、E_EXTRA 多余、
// E_SIZE 大小不符、E_HASH 等长哈希不符、E_IMMUTABLE 发布 ID 不可覆盖、
// E_WHITELIST 白名单越界、E_BINDING 清单与发布绑定不符、E_STEM_LEAK 题面混入私有字段、
// E_POINTER 本地指针或历史异常。
import { createHash } from 'node:crypto';
import { notation } from '../../shared/notation.mjs';
import { publicInput } from '../../shared/runtime/player.mjs';
import {
  closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync,
  renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';

export const MANIFEST_FORMAT = 'zhongkao-release-manifest/1';
export const POINTER_NAME = 'current.json';
export const HISTORY_NAME = 'history.json';
export const CONTENT_DIRS = new Set(['items', 'papers', 'topics', 'materials']);

export class ReleaseError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ReleaseError';
    this.code = code;
  }
}

function fail(code, message) {
  throw new ReleaseError(code, message);
}

/* ---------- 规范序列化与摘要 ---------- */

// 递归排序对象键、无空白；同一份数据在任何机器上序列化结果一致。
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  return '{' + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
}

export function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

export function bytesOf(data) {
  return typeof data === 'string' ? Buffer.byteLength(data, 'utf8') : data.length;
}

/* ---------- 路径安全 ---------- */

const RESERVED_NAMES = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i;

// 清单路径必须是仓库内的相对正斜杠路径；拒绝盘符、反斜杠、绝对路径与 .. 段。
export function safeJoin(root, relPath) {
  if (typeof relPath !== 'string' || !relPath) fail('E_TRAVERSAL', '路径为空');
  if (relPath.includes('\\') || relPath.includes('\0') || relPath.startsWith('/') ||
      /^[a-zA-Z]:/.test(relPath)) {
    fail('E_TRAVERSAL', '路径越界或分隔符非法：' + relPath);
  }
  const parts = relPath.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || RESERVED_NAMES.test(part))) {
    fail('E_TRAVERSAL', '路径段非法：' + relPath);
  }
  const base = resolve(root);
  const target = resolve(base, ...parts);
  if (!target.startsWith(base + sep)) fail('E_TRAVERSAL', '路径越界：' + relPath);
  return target;
}

/* ---------- Item v2 白名单 ---------- */

const ITEM_KEYS = ['v', 'id', 'subject', 'title', 'source', 'knowledge_points',
  'practice', 'stem', 'model', 'shared', 'parts'];
const ID_RULE = /^[a-z][a-z0-9-]{0,79}$/;
const PAPER_ID_RULE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const MATERIAL_NAME_RULE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const MATERIAL_EXT = new Set(['.json', '.svg', '.png', '.txt', '.md', '.csv']);
const RELEASE_ID_RULE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const VERSION_RULE = /^[A-Za-z0-9][A-Za-z0-9.+-]{0,31}$/;

export function checkReleaseId(releaseId) {
  if (typeof releaseId !== 'string' || !RELEASE_ID_RULE.test(releaseId) ||
      RESERVED_NAMES.test(releaseId)) {
    fail('E_WHITELIST', '发布 ID 非法：' + releaseId);
  }
  return releaseId;
}

function checkVersion(version) {
  if (typeof version !== 'string' || !VERSION_RULE.test(version)) {
    fail('E_WHITELIST', '版本号非法：' + version);
  }
  return version;
}

function pick(object, keys) {
  const out = {};
  for (const key of keys) if (object && object[key] !== undefined) out[key] = object[key];
  return out;
}

// 输入侧严格白名单：未知顶层字段直接拒绝，避免上游改动静默丢失。
export function validateItem(item, origin) {
  const label = '题库 ' + (origin ?? item?.id ?? '未知');
  if (!item || typeof item !== 'object' || Array.isArray(item)) fail('E_WHITELIST', label + ' 不是对象');
  const unknown = Object.keys(item).filter(key => !ITEM_KEYS.includes(key));
  if (unknown.length) fail('E_WHITELIST', label + ' 字段越界：' + unknown.join(','));
  if (item.v !== 2) fail('E_WHITELIST', label + ' 不是 Item v2');
  if (typeof item.id !== 'string' || !ID_RULE.test(item.id)) fail('E_WHITELIST', label + ' 题号非法');
  if (typeof item.subject !== 'string' || !item.subject) fail('E_WHITELIST', label + ' 学科缺失');
  if (!item.stem || typeof item.stem.text !== 'string') fail('E_WHITELIST', label + ' 题面缺 text');
  if (item.parts !== undefined && !Array.isArray(item.parts)) fail('E_WHITELIST', label + ' parts 应为数组');
  if (Array.isArray(item.parts)) {
    const seen = new Set();
    for (const part of item.parts) {
      if (!part || typeof part.id !== 'string' || !ID_RULE.test(part.id)) {
        fail('E_WHITELIST', label + ' 分问编号非法');
      }
      if (seen.has(part.id)) fail('E_WHITELIST', label + ' 分问编号重复：' + part.id);
      seen.add(part.id);
      if (typeof part.ask !== 'string') fail('E_WHITELIST', label + ' 分问缺 ask');
    }
  }
  return item;
}

/* ---------- D08 内容分离 ---------- */

// 题面载荷只允许公开字段；scene 等自由结构单独走私有键哨兵。
const STEM_SHAPE = {
  root: ['v', 'id', 'subject', 'title', 'source', 'practice', 'stem', 'scene', 'parts', 'options', 'textInput', 'placeholder'],
  source: ['exam', 'region', 'author', 'license', 'books', 'note'],
  practice: ['topic', 'skill', 'difficulty'],
  stem: ['text', 'figures', 'materials', 'notes'],
  material: ['id', 'art', 'alt', 'rows'],
  note: ['before', 'id', 'label', 'ask'],
  part: ['id', 'label', 'ask', 'options', 'textInput', 'placeholder'],
  option: ['key', 'text', 'figure'],
};
const STEM_CHILD = {
  source: 'source', practice: 'practice', stem: 'stem',
  materials: 'material', notes: 'note', parts: 'part', options: 'option',
};
const STEM_TRIPWIRE = ['answer', 'accept', 'expr', 'why', 'steps', 'say', 'solution',
  'explanation', 'grading', 'retest_stage', 'purpose'];

function scanStrict(node, context) {
  if (node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) scanStrict(child, context);
    return;
  }
  const shape = STEM_SHAPE[context];
  if (!shape) fail('E_STEM_LEAK', '题面白名单缺少上下文：' + context);
  for (const [key, value] of Object.entries(node)) {
    if (!shape.includes(key)) fail('E_STEM_LEAK', '题面字段越界：' + context + ' 里的 ' + key);
    const child = STEM_CHILD[key] ?? 'free';
    if (child === 'free') scanFree(value);
    else scanStrict(value, child);
  }
}

function scanFree(node) {
  if (node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) scanFree(child);
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    if (STEM_TRIPWIRE.includes(key)) fail('E_STEM_LEAK', '题面自由结构携带私有键：' + key);
    scanFree(value);
  }
}

// 对外契约：任何将作为题面发布的数据都要通过这道扫描。
export function scanStem(stem) {
  const { formulas, ...plain } = stem;
  scanStrict(plain, 'root');
  if (formulas !== undefined && canonicalJson(stem) !== serializeShard(plain)) {
    fail('E_STEM_LEAK', '预渲染公式与题面不一致');
  }
  return stem;
}

// 每个分片只附带自身用到的公式，避免题面通过公式表暴露答案。
function serializeShard(value) {
  const formulas = new Map();
  JSON.stringify(value, (_, text) => {
    if (typeof text === 'string' && /\$|\\[(\[]/.test(text)) {
      for (const part of notation(text)) {
        if (part.html) formulas.set(JSON.stringify([part.text, part.block]), part);
      }
    }
    return text;
  });
  // 原始数据与规范 JSON 的键顺序可能不同，公式表同样需要稳定排序。
  const ordered = [...formulas.keys()].sort().map(key => formulas.get(key));
  return canonicalJson(ordered.length ? { ...value, formulas: ordered } : value);
}

// 把 Item v2 投影为题面、答案、步骤、知识点 why 四份独立载荷。
export function separateItem(item, prefix = 'items') {
  validateItem(item);
  const hasParts = Array.isArray(item.parts);
  const stem = {
    v: 2,
    id: item.id,
    subject: item.subject,
    title: item.title,
    source: pick(item.source, ['exam', 'region', 'author', 'license', 'books', 'note']),
    practice: pick(item.practice, ['topic', 'skill', 'difficulty']),
    stem: pick(item.stem, ['text', 'figures', 'materials', 'notes']),
  };
  const scene = hasParts ? item.shared?.scene : item.model?.scene;
  if (scene !== undefined) stem.scene = scene;
  if (hasParts) stem.parts = item.parts.map(part => ({
    ...pick(part, ['id', 'label', 'ask']), ...publicInput(part.model),
  }));
  else Object.assign(stem, publicInput(item.model));
  scanStem(stem);

  const answer = hasParts
    ? { id: item.id, parts: item.parts.map(part => ({ id: part.id, answer: part.model?.answer })) }
    : { id: item.id, answer: item.model?.answer };
  const steps = hasParts
    ? { id: item.id, parts: item.parts.map(part => ({
        id: part.id, steps: part.model?.steps ?? [], events: part.model?.events ?? [],
      })) }
    : { id: item.id, steps: item.model?.steps ?? [] };
  const points = { id: item.id,
    points: (item.knowledge_points ?? []).map(point => ({ id: point.id, why: point.why })) };
  if (hasParts) {
    points.parts = item.parts.map(part => ({
      id: part.id,
      points: (part.knowledge_points ?? []).map(point => ({ id: point.id, why: point.why })),
    }));
  }
  return {
    payloads: [
      { path: prefix + '/' + item.id + '.stem.json', data: serializeShard(stem) },
      { path: prefix + '/' + item.id + '.answer.json', data: serializeShard(answer) },
      { path: prefix + '/' + item.id + '.steps.json', data: serializeShard(steps) },
      { path: prefix + '/' + item.id + '.points.json', data: serializeShard(points) },
    ],
  };
}

/* ---------- 构建（纯函数，不落盘） ---------- */

export function buildRelease({ releaseId, version, items = [], topics = [], papers = [],
  materials = [], now = new Date().toISOString() }) {
  checkReleaseId(releaseId);
  checkVersion(version);
  if (typeof now !== 'string' || Number.isNaN(Date.parse(now))) fail('E_WHITELIST', '发布时间非法');
  const payloads = [];
  const figures = new Set();
  for (const [bucket, prefix] of [[items, 'items'], [topics, 'topics']]) {
    for (const item of bucket) {
      const separated = separateItem(item, prefix);
      payloads.push(...separated.payloads);
      for (const name of item.stem?.figures ?? []) {
        if (name?.id === 'graph' && typeof name.alt === 'string' && name.alt.trim() &&
            Object.keys(name).every(key => key === 'id' || key === 'alt')) continue;
        if (typeof name !== 'string') fail('E_WHITELIST', '题图名非法：' + prefix + '/' + item.id);
        figures.add(name);
      }
    }
  }
  const paperIds = new Set();
  for (const paper of papers) {
    if (!paper || typeof paper.id !== 'string' || !PAPER_ID_RULE.test(paper.id)) {
      fail('E_WHITELIST', '卷号非法');
    }
    if (paperIds.has(paper.id)) fail('E_WHITELIST', '卷号重复：' + paper.id);
    paperIds.add(paper.id);
    if (!paper.doc || typeof paper.doc !== 'object' || Array.isArray(paper.doc)) {
      fail('E_WHITELIST', '整卷清单不是对象：' + paper.id);
    }
    const { title, slots, itemIds } = paper.doc;
    if (Object.keys(paper.doc).some(key => !['title', 'slots', 'itemIds'].includes(key)) ||
        typeof title !== 'string' || !title.trim() ||
        (itemIds !== undefined && (!Array.isArray(itemIds) || itemIds.some(id => typeof id !== 'string' || !ID_RULE.test(id)))) ||
        (slots !== undefined && (!Array.isArray(slots) || slots.some((row, i) =>
          !row || row.number !== i + 1 || typeof row.hasFig !== 'boolean' ||
          (row.score !== null && typeof row.score !== 'string') ||
          Object.keys(row).some(key => !['number', 'hasFig', 'score'].includes(key)))))) {
      fail('E_WHITELIST', '整卷清单字段无效：' + paper.id);
    }
    payloads.push({ path: 'papers/' + paper.id + '.json', data: canonicalJson(paper.doc) });
  }
  const materialNames = new Set();
  for (const material of materials) {
    const name = material?.name;
    if (typeof name !== 'string' || !MATERIAL_NAME_RULE.test(name) ||
        !MATERIAL_EXT.has(name.slice(name.lastIndexOf('.')))) {
      fail('E_WHITELIST', '素材名或扩展名不在白名单：' + name);
    }
    if (materialNames.has(name)) fail('E_WHITELIST', '素材名重复：' + name);
    materialNames.add(name);
    if (typeof material.data !== 'string' && !Buffer.isBuffer(material.data)) {
      fail('E_WHITELIST', '素材数据缺失：' + name);
    }
    payloads.push({ path: 'materials/' + name, data: material.data });
  }
  for (const name of figures) {
    if (!MATERIAL_NAME_RULE.test(name)) fail('E_WHITELIST', '题图名非法：' + name);
    if (!materialNames.has(name)) fail('E_WHITELIST', '题图缺少素材：' + name);
  }
  payloads.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { releaseId, version, now, payloads };
}

/* ---------- 清单 ---------- */

const PATH_RULES = [
  ['items', /^[a-z0-9][a-z0-9-]{0,79}\.(?:stem|answer|steps|points)\.json$/],
  ['topics', /^[a-z0-9][a-z0-9-]{0,79}\.(?:stem|answer|steps|points)\.json$/],
  ['papers', /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.json$/],
  ['materials', /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.(?:json|svg|png|txt|md|csv)$/],
];

export function validateManifestPath(path) {
  const slash = path.indexOf('/');
  const dir = slash < 0 ? '' : path.slice(0, slash);
  const rule = PATH_RULES.find(([name]) => name === dir);
  if (!rule || !rule[1].test(path.slice(slash + 1))) {
    fail('E_WHITELIST', '清单路径不在白名单：' + path);
  }
  return path;
}

export function buildManifest({ releaseId, version, payloads }) {
  checkReleaseId(releaseId);
  checkVersion(version);
  const seen = new Set();
  const files = [];
  for (const payload of payloads) {
    if (seen.has(payload.path)) fail('E_WHITELIST', '清单路径重复：' + payload.path);
    seen.add(payload.path);
    validateManifestPath(payload.path);
    files.push({
      path: payload.path,
      bytes: bytesOf(payload.data),
      sha256: sha256(payload.data),
    });
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { format: MANIFEST_FORMAT, release: { id: releaseId, version }, files };
}

// 清单自身的规范字节摘要，写入 release.json 作为版本绑定。
export function manifestBinding(manifest) {
  const text = canonicalJson(manifest);
  return { bytes: Buffer.byteLength(text, 'utf8'), sha256: sha256(text) };
}

/* ---------- 核对 ---------- */

function readJsonFile(file, code, label) {
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) fail('E_SYMLINK', label + ' 是软链');
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    fail(code, label + '无法读取');
  }
  try {
    return JSON.parse(text);
  } catch {
    fail(code, label + '无法解析');
  }
}

const TOP_FILES = new Set(['release.json', 'manifest.json']);

function scanPhysical(dir, entries, prefix = '') {
  for (const dirent of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix + dirent.name;
    if (dirent.isSymbolicLink()) fail('E_SYMLINK', '发布目录含软链：' + rel);
    if (!prefix && dirent.isFile() && TOP_FILES.has(dirent.name)) continue;
    if (dirent.isDirectory()) {
      if (prefix || !CONTENT_DIRS.has(dirent.name)) {
        fail('E_EXTRA', '发布目录含多余目录：' + rel);
      }
      scanPhysical(join(dir, dirent.name), entries, rel + '/');
      continue;
    }
    if (!entries.has(rel)) fail('E_EXTRA', '发布目录含清单外文件：' + rel);
  }
}

// 核对一个发布目录：绑定、白名单、越界、软链、缺少、多余、大小、等长哈希。
export function verifyRelease(releaseDir) {
  if (lstatSync(releaseDir, { throwIfNoEntry: false })?.isSymbolicLink()) fail('E_SYMLINK', '发布目录是软链');
  const meta = lstatSync(join(releaseDir, 'release.json'), { throwIfNoEntry: false });
  if (!meta) fail('E_MISSING', '发布目录缺少 release.json：' + basename(releaseDir));
  const releaseJson = readJsonFile(join(releaseDir, 'release.json'), 'E_BINDING', 'release.json');
  if (releaseJson?.format !== MANIFEST_FORMAT || typeof releaseJson.manifest?.sha256 !== 'string' ||
      typeof releaseJson.manifest?.bytes !== 'number') {
    fail('E_BINDING', 'release.json 格式不符');
  }
  const id = releaseJson.release?.id;
  const version = releaseJson.release?.version;
  checkReleaseId(id);
  checkVersion(version);
  if (basename(releaseDir) !== id && !basename(releaseDir).startsWith('.stage-')) {
    fail('E_BINDING', '目录和发布 ID 不一致');
  }
  const manifest = readJsonFile(join(releaseDir, 'manifest.json'), 'E_BINDING', 'manifest.json');
  if (manifest?.format !== MANIFEST_FORMAT || manifest.release?.id !== id ||
      manifest.release?.version !== version || !Array.isArray(manifest.files)) {
    fail('E_BINDING', 'manifest.json 与 release.json 不一致');
  }
  const binding = manifestBinding(manifest);
  if (readFileSync(join(releaseDir, 'manifest.json'), 'utf8') !== canonicalJson(manifest) ||
      binding.sha256 !== releaseJson.manifest.sha256 || binding.bytes !== releaseJson.manifest.bytes) {
    fail('E_BINDING', '清单摘要与版本绑定不符');
  }
  const entries = new Map();
  for (const file of manifest.files) {
    if (typeof file?.path !== 'string' || typeof file?.bytes !== 'number' ||
        typeof file?.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(file.sha256)) {
      fail('E_WHITELIST', '清单条目字段非法：' + file?.path);
    }
    safeJoin(releaseDir, file.path);
    validateManifestPath(file.path);
    if (entries.has(file.path)) fail('E_WHITELIST', '清单路径重复：' + file.path);
    entries.set(file.path, file);
  }
  scanPhysical(releaseDir, entries);
  for (const [path, file] of entries) {
    const full = safeJoin(releaseDir, path);
    const stat = lstatSync(full, { throwIfNoEntry: false });
    if (!stat) fail('E_MISSING', '缺少清单文件：' + path);
    if (stat.isSymbolicLink()) fail('E_SYMLINK', '清单文件是软链：' + path);
    if (!stat.isFile()) fail('E_EXTRA', '清单路径不是普通文件：' + path);
    if (stat.size !== file.bytes) fail('E_SIZE', '大小不符：' + path);
    if (sha256(readFileSync(full)) !== file.sha256) fail('E_HASH', '内容哈希不符（大小相同）：' + path);
  }
  return { id, version, manifestSha256: releaseJson.manifest.sha256, files: entries.size };
}

/* ---------- 发布（暂存目录 + 原子改名） ---------- */

// Windows 并行构建时目录句柄可能还未释放。
// 只针对这三类短暂占用做有限次短延迟重试；同步等待用 Atomics.wait（仅本地 CLI）。
const RENAME_RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RENAME_RETRY_DELAYS_MS = [10, 25, 50, 100, 200];

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// 每次尝试前都核对目标不存在：已有发布绝不被覆盖或替换。
// 目标已出现视为他人发布完成，报 E_IMMUTABLE；重试耗尽或永久故障保留原始错误。
function renameStageIntoPlace(rename, stage, target, releaseId) {
  for (let attempt = 0; ; attempt++) {
    if (lstatSync(target, { throwIfNoEntry: false })) {
      fail('E_IMMUTABLE', '发布 ID 已存在，不可覆盖：' + releaseId);
    }
    try {
      rename(stage, target);
      return;
    } catch (error) {
      if (error instanceof ReleaseError) throw error;
      if (lstatSync(target, { throwIfNoEntry: false })) {
        fail('E_IMMUTABLE', '发布 ID 已存在，不可覆盖：' + releaseId);
      }
      if (!RENAME_RETRY_CODES.has(error.code) || attempt >= RENAME_RETRY_DELAYS_MS.length) {
        throw error;
      }
      sleepSync(RENAME_RETRY_DELAYS_MS[attempt]);
    }
  }
}

export function publishRelease({ releasesDir, releaseId, version, items, topics, papers,
  materials, now, renameImpl = renameSync }) {
  checkReleaseId(releaseId);
  const target = join(releasesDir, releaseId);
  if (lstatSync(target, { throwIfNoEntry: false })) {
    fail('E_IMMUTABLE', '发布 ID 已存在，不可覆盖：' + releaseId);
  }
  const built = buildRelease({ releaseId, version, items, topics, papers, materials, now });
  const manifest = buildManifest({ releaseId, version, payloads: built.payloads });
  const binding = manifestBinding(manifest);
  const releaseJson = {
    format: MANIFEST_FORMAT,
    release: { id: releaseId, version },
    manifest: binding,
    createdUtc: built.now,
  };
  mkdirSync(releasesDir, { recursive: true });
  if (lstatSync(releasesDir).isSymbolicLink()) fail('E_SYMLINK', '版本根目录是软链');
  const stage = mkdtempSync(join(releasesDir, '.stage-'));
  try {
    writeFileSync(join(stage, 'release.json'), canonicalJson(releaseJson));
    writeFileSync(join(stage, 'manifest.json'), canonicalJson(manifest));
    for (const payload of built.payloads) {
      const file = safeJoin(stage, payload.path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, payload.data);
    }
    verifyRelease(stage);
    renameStageIntoPlace(renameImpl, stage, target, releaseId);
  } catch (error) {
    rmSync(stage, { recursive: true, force: true, maxRetries: 3, retryDelay: 25 });
    throw error;
  }
  return { releaseId, version, manifestSha256: binding.sha256, files: manifest.files.length };
}

/* ---------- 本地指针与回退 ---------- */

const nowIso = () => new Date().toISOString();

// 独占创建同目录临时文件后原子替换目标；只对短暂占用做有界重试。
// 临时文件写入成功才进入清理范围，冲突文件与旧目标均不被删除。
export function atomicWrite(file, text, { renameImpl = renameSync, tmp } = {}) {
  const tempPath = tmp ?? join(dirname(file), '.' + basename(file) + '.tmp-' + process.pid + '-' + Date.now());
  const fd = openSync(tempPath, 'wx');
  try {
    try {
      writeFileSync(fd, text);
    } finally {
      closeSync(fd);
    }
    for (let attempt = 0; ; attempt++) {
      try {
        renameImpl(tempPath, file);
        return;
      } catch (error) {
        if (!RENAME_RETRY_CODES.has(error?.code) || attempt >= RENAME_RETRY_DELAYS_MS.length) {
          throw error;
        }
        sleepSync(RENAME_RETRY_DELAYS_MS[attempt]);
      }
    }
  } catch (error) {
    try {
      rmSync(tempPath, { force: true, maxRetries: 3, retryDelay: 25 });
    } catch {
      // 清理失败不覆盖原始错误
    }
    throw error;
  }
}

export function readPointer(releasesDir) {
  const file = join(releasesDir, POINTER_NAME);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  if (stat.isSymbolicLink() || !stat.isFile()) fail('E_POINTER', '本地指针不是普通文件');
  const pointer = readJsonFile(file, 'E_POINTER', '本地指针');
  if (pointer?.format !== MANIFEST_FORMAT || typeof pointer.release?.id !== 'string' ||
      typeof pointer.release?.version !== 'string') {
    fail('E_POINTER', '本地指针格式不符');
  }
  checkReleaseId(pointer.release.id);
  return pointer;
}

// 指针所指向的发布必须完整通过核对，且绑定与指针一致。
export function verifyPointer(releasesDir) {
  const pointer = readPointer(releasesDir);
  if (!pointer) fail('E_POINTER', '还没有本地指针');
  const release = verifyRelease(join(releasesDir, pointer.release.id));
  if (release.version !== pointer.release.version ||
      release.manifestSha256 !== pointer.manifest?.sha256) {
    fail('E_POINTER', '本地指针与发布不一致：' + pointer.release.id);
  }
  return { pointer, release };
}

export function readHistory(releasesDir) {
  const file = join(releasesDir, HISTORY_NAME);
  if (!lstatSync(file, { throwIfNoEntry: false })) return [];
  const history = readJsonFile(file, 'E_POINTER', '本地历史');
  if (!Array.isArray(history)) fail('E_POINTER', '本地历史格式不符');
  return history;
}

export function switchPointer(releasesDir, releaseId, { now = nowIso(), renameImpl = renameSync } = {}) {
  checkReleaseId(releaseId);
  const release = verifyRelease(join(releasesDir, releaseId));
  const previous = readPointer(releasesDir);
  const history = readHistory(releasesDir);
  const pointer = {
    format: MANIFEST_FORMAT,
    release: { id: release.id, version: release.version },
    manifest: { sha256: release.manifestSha256 },
    switchedUtc: now,
  };
  if (previous && previous.release.id === release.id &&
      previous.manifest?.sha256 === release.manifestSha256) {
    return { switched: false, pointer: previous, release };
  }
  mkdirSync(releasesDir, { recursive: true });
  history.push({
    switchedUtc: now,
    from: previous ? previous.release : null,
    to: pointer.release,
    manifestSha256: release.manifestSha256,
  });
  atomicWrite(join(releasesDir, HISTORY_NAME), canonicalJson(history), { renameImpl });
  atomicWrite(join(releasesDir, POINTER_NAME), canonicalJson(pointer), { renameImpl });
  return { switched: true, previous, pointer, release };
}

// 回退只改本地指针：核对目标发布后原子改写 current.json，历史保持只增。
// 远端或仓库状态不在本工具范围内，不得据此宣称远端已回退。
export function rollbackPointer(releasesDir, { now = nowIso(), renameImpl = renameSync } = {}) {
  const current = readPointer(releasesDir);
  if (!current) fail('E_POINTER', '没有本地指针，无需回退');
  const history = readHistory(releasesDir);
  const last = [...history].reverse().find(entry => entry.to?.id === current.release.id) ??
    history[history.length - 1];
  const back = last?.from;
  if (!back?.id) fail('E_POINTER', '本地历史没有更早的版本可回退');
  checkReleaseId(back.id);
  if (back.id === current.release.id) fail('E_POINTER', '本地指针已在最早版本，无可回退');
  const release = verifyRelease(join(releasesDir, back.id));
  if (release.version !== back.version) fail('E_BINDING', '回退版本不匹配');
  const pointer = {
    format: MANIFEST_FORMAT,
    release: { id: release.id, version: release.version },
    manifest: { sha256: release.manifestSha256 },
    switchedUtc: now,
    rolledBack: true,
  };
  atomicWrite(join(releasesDir, POINTER_NAME), canonicalJson(pointer), { renameImpl });
  return {
    rolledBack: true,
    from: current.release,
    to: pointer.release,
    note: '仅回退本地指针；远端与仓库状态未改动',
  };
}

/* ---------- 从仓库目录收集 Item v2 ---------- */

const SOURCE_DIRS = [['bank', 'items'], ['content-v2', 'items'], ['drills', 'topics']];

export function collectItems(sourceRoot) {
  const items = [];
  const topics = [];
  for (const [dir, bucket] of SOURCE_DIRS) {
    const full = join(sourceRoot, dir);
    const stat = lstatSync(full, { throwIfNoEntry: false });
    if (!stat) continue;
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      fail('E_WHITELIST', '题库目录必须是本仓普通目录：' + dir);
    }
    for (const name of readdirSync(full).sort()) {
      if (!name.endsWith('.json')) continue;
      if (!lstatSync(join(full, name)).isFile()) fail('E_SYMLINK', '题库输入必须是普通文件');
      let item;
      try {
        item = JSON.parse(readFileSync(join(full, name), 'utf8'));
      } catch {
        fail('E_WHITELIST', '题库文件无法解析：' + dir + '/' + name);
      }
      (bucket === 'items' ? items : topics).push(item);
    }
  }
  return { items, topics };
}
