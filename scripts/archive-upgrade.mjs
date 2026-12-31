// A07 离线升级 Node 入口（可在测试直接 import 调用）：
// 延续 demos SQLite 与 KV store；node:crypto 负责指纹计算，共享规则在 planner/archive-upgrade.mjs。
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  mapStore, kvStore, migrateLegacyTables, contentHashInput,
} from '../planner/archive-upgrade.mjs';

export * from '../planner/archive-upgrade.mjs';

const SQLITE_HANDLE = Symbol('a07SqliteHandle');

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  return '{' + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
}

export function sha256Hex(text) {
  return createHash('sha256').update(String(text)).digest('hex');
}

// 完整 Item（解包 doc 后的完整题对象）按 canonicalJson 计算 sha256 指纹；不能与发布时拆开的 stem/answer 等单分片摘要混用。
export function contentFingerprint(item) {
  if (!item || typeof item !== 'object') return null;
  return sha256Hex(canonicalJson(contentHashInput(item)));
}

// 本地 demos SQLite 表 KV 适配器：每次新实例都重新查库，天然验证重启/重开持久化。
export function sqliteStore(db) {
  db.exec('CREATE TABLE IF NOT EXISTS demos (id TEXT PRIMARY KEY, history TEXT NOT NULL)');
  const getStmt = db.prepare('SELECT history FROM demos WHERE id = ?');
  const setStmt = db.prepare('INSERT OR REPLACE INTO demos VALUES (?, ?)');
  const delStmt = db.prepare('DELETE FROM demos WHERE id = ?');
  const store = {
    get: key => {
      const row = getStmt.get(key);
      return row && row.history !== undefined ? JSON.parse(row.history) : null;
    },
    set: (key, value) => { setStmt.run(key, JSON.stringify(value ?? null)); },
    delete: key => { delStmt.run(key); },
  };
  Object.defineProperty(store, SQLITE_HANDLE, { value: db, enumerable: false });
  let spSeq = 0;
  Object.defineProperty(store, 'atomic', {
    enumerable: false,
    value: fn => {
      const sp = 'a07_sp_' + (++spSeq);
      db.exec('SAVEPOINT ' + sp);
      try {
        const out = fn();
        db.exec('RELEASE SAVEPOINT ' + sp);
        return out;
      } catch (error) {
        try {
          db.exec('ROLLBACK TO SAVEPOINT ' + sp);
          db.exec('RELEASE SAVEPOINT ' + sp);
        } catch (rbError) {
          throw new Error('SQLite SAVEPOINT 回滚失败：' + String(rbError?.message ?? rbError) +
            '（原错误：' + String(error?.message ?? error) + '）');
        }
        throw error;
      }
    },
  });
  return store;
}

export const createSqliteStore = sqliteStore;

function dbHandle(ref) {
  if (!ref || typeof ref !== 'object') return null;
  if (typeof ref.prepare === 'function') return ref;
  return ref[SQLITE_HANDLE] ?? null;
}

function mainFileOf(db) {
  try {
    const rows = db.prepare('PRAGMA database_list').all();
    const list = Array.isArray(rows) ? rows : (rows?.results ?? []);
    const main = list.find(row => row?.name === 'main') ?? list[0];
    const file = typeof main?.file === 'string' ? main.file : '';
    if (!file) return '';
    try { return realpathSync(resolve(file)); } catch { return resolve(file); }
  } catch { return null; }
}

// 同源保护：不仅比对象，也比较底层 SQLite 连接的 main 文件真实路径（不在错误或返回值中输出路径）。
export function isSameSqliteDatabase(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const da = dbHandle(a), db = dbHandle(b);
  if (!da || !db) return false;
  if (da === db) return true;
  const fa = mainFileOf(da), fb = mainFileOf(db);
  return Boolean(fa && fb && fa === fb); // ':memory:' 空串代表各自独立内存库，不算同一文件
}

function assertDistinctTarget(sourceDb, target, options) {
  if (isSameSqliteDatabase(sourceDb, target) || isSameSqliteDatabase(sourceDb, options.store)) {
    throw new Error('离线升级只读原库：目标与来源指向同一 SQLite 数据库');
  }
}

function resolveStore(target, options) {
  const ref = target ?? options.store ?? null;
  if (!ref) return mapStore(new Map());
  if (ref instanceof Map) return mapStore(ref);
  if (typeof ref.get === 'function' && typeof ref.set === 'function') return ref;
  if (typeof ref.prepare === 'function') return sqliteStore(ref);
  if (typeof ref.get === 'function' && typeof ref.put === 'function') return kvStore(ref);
  throw new Error('无法识别的目标存储类型');
}

// 严格对应 0001–0006 DDL 的 10 张业务表与真实列名；任一表或列缺失/读取失败立即抛错，不静默当空表。
const LEGACY_SELECT = {
  user: 'SELECT user_id, nickname, role, created_at, daily_minutes, subject_goals FROM user',
  attempt: 'SELECT id, user_id, item_id, part_id, ref, source, grading, grader, result, given, response_ms, client_ts, created_at FROM attempt',
  attempt_topics: 'SELECT attempt_id, topic_id FROM attempt_topics',
  learn_event: 'SELECT id, user_id, client_event_id, kind, item_id, part_id, step_no, payload, created_at FROM learn_event',
  point_state: 'SELECT user_id, point_id, state, source, updated_at FROM point_state',
  profile_snapshot: 'SELECT id, user_id, schema_v, payload, created_at FROM profile_snapshot',
  content_release: 'SELECT release_id, manifest_sha256, status, published_at, created_at FROM content_release',
  daily_minutes_log: 'SELECT id, user_id, date, minutes, created_at, payload FROM daily_minutes_log',
  daily_goal: 'SELECT user_id, date, minutes, total FROM daily_goal',
  study_interval: 'SELECT user_id, item_id, start_ms, end_ms FROM study_interval',
};

function readSourceTables(db) {
  const tables = {};
  for (const [name, sql] of Object.entries(LEGACY_SELECT)) {
    try {
      const out = db.prepare(sql).all();
      if (!Array.isArray(out)) throw new Error('non-array');
      tables[name] = out;
    } catch {
      throw new Error('旧库业务表缺失、列结构不符或读取失败（拒绝部分导入）：' + name);
    }
  }
  return tables;
}

/**
 * 离线受控导入旧 SQLite（或同结构行对象）。只读 sourceDb，不改原库，不写会话/口令。
 * 用法：importLegacySqlite(sourceDb, targetStoreOrDb, {
 *   items, currentFingerprints, fingerprints, sourceReleaseId, canLinkItem, attemptMeta,
 * })
 * 返回 { ...summary, summary, store, missingTables: [] }；源读取全部成功后才写目标。
 */
export function importLegacySqlite(source, target, options = {}) {
  if (!source || typeof source !== 'object') {
    throw new Error('来源须为只读 SQLite DatabaseSync 或旧表行对象');
  }
  if (source === target || source === options.store) {
    throw new Error('离线升级只读原库：目标与来源相同');
  }
  assertDistinctTarget(source, target, options);
  if (typeof source.prepare !== 'function') {
    const store = resolveStore(target, options);
    assertDistinctTarget(source, store, {});
    const summary = migrateLegacyTables(source, store, options);
    return { ...summary, summary, store, missingTables: [] };
  }
  const tables = readSourceTables(source); // 先完整读完并校验源，再触碰目标存储
  const store = resolveStore(target, options);
  if (isSameSqliteDatabase(source, store)) {
    throw new Error('离线升级只读原库：目标存储包装了来源数据库');
  }
  let currentFingerprints = options.currentFingerprints;
  if (!currentFingerprints && options.items) {
    const list = options.items instanceof Map ? [...options.items.values()]
      : Array.isArray(options.items) ? options.items : Object.values(options.items);
    currentFingerprints = new Map(list.filter(Boolean).map(item => [item.id, contentFingerprint(item)]));
  }
  const summary = migrateLegacyTables(tables, store, { ...options, currentFingerprints });
  return { ...summary, summary, store, missingTables: [] };
}

export const importLegacyDb = importLegacySqlite;
export const migrateLegacySqlite = importLegacySqlite;
