// A07 持久化与离线学档升级共享核心：纯 JS、同步、无 Node 内建依赖，demos SQLite 与 Study KV 共用。
// 指纹计算由调用方（Node 离线适配器用 node:crypto）完成并以指纹表/函数传入，本层不做散列、不猜测版本。

export const PERSISTENCE_VERSION = 1;
export const PERSISTENCE_META_KEY = 'meta/persistence';
export const LEGACY_SCHEMA = 'a07-legacy-user/1';
// 元数据与索引键与用户数据键分前缀，userId 即使叫 users、__proto__ 或 content-releases 也绝不碰撞。
export const LEGACY_USERS_KEY = 'legacy/a07/meta/users';
export const LEGACY_RELEASES_KEY = 'legacy/a07/meta/content-releases';
export const legacyUserKey = userId => 'legacy/a07/user/' + encodeURIComponent(String(userId));

export const contentHashInput = item => (item?.doc && typeof item.doc === 'object' ? item.doc : item);

const dayOf = at => new Date(Date.parse(at) + 8 * 3600000).toISOString().slice(0, 10);
const dayRange = list => {
  const days = [...new Set(list)].filter(Boolean).sort();
  return { days, firstDate: days[0] ?? null, lastDate: days.at(-1) ?? null };
};

// 在线 R18 展示用安全摘要：只含数量、日期、版本与只读说明；不含快照、输入、payload、题号或分问。
export function legacySummary(bundle) {
  if (!bundle) return null;
  const attempts = Array.isArray(bundle.attempts) ? bundle.attempts : [];
  const aRange = dayRange(attempts.map(row => validIso(row.created_at) ? dayOf(row.created_at) : null));
  const versions = [...new Set(attempts.map(row => row.version).filter(v => Number.isFinite(v)))].sort((a, b) => a - b);
  const gRange = dayRange((bundle.dailyGoals ?? []).map(row => row.date).filter(validDay));
  return {
    schema: 'a07-legacy-summary/1',
    readOnly: true,
    notice: '旧学档为离线迁移的只读历史，不计入当前版掌握、错题、复测或达标；原始明细仅离线读取',
    attempts: { count: attempts.length, dates: aRange.days, firstDate: aRange.firstDate, lastDate: aRange.lastDate, versions },
    learnEvents: { count: (bundle.learnEvents ?? []).length },
    pointStates: { count: (bundle.pointStates ?? []).length },
    dailyGoals: { count: (bundle.dailyGoals ?? []).length, dates: gRange.days },
    studyIntervals: { count: (bundle.studyIntervals ?? []).length },
  };
}

const isObj = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const cloneJson = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const canonical = value => JSON.stringify(value);
const textOrNull = value => (typeof value === 'string' ? value : value == null ? null : String(value));
const numOrNull = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
const validBudget = value => [20, 40, 60].includes(value);
const POINT_STATES = new Set(['none', 'learning', 'lit', 'weak']);
const validDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const validIso = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
// __proto__ 等键作为普通自有数据键写入，不改变对象原型。
const defineData = (obj, key, value) => {
  Object.defineProperty(obj, String(key), { value, enumerable: true, writable: true, configurable: true });
  return obj;
};

export function mapStore(map = new Map()) {
  return {
    get: key => (map.has(key) ? cloneJson(map.get(key)) : null),
    set: (key, value) => { map.set(key, cloneJson(value)); },
    delete: key => { map.delete(key); },
  };
}

export function kvStore(kv) {
  return {
    get: key => kv.get(key) ?? null,
    set: (key, value) => { kv.put(key, value); },
    delete: key => { kv.delete(key); },
  };
}

// 通用 KV 多键写入：失败回滚已写键到调用前快照；回滚本身失败必须显式报错，不静默留下半迁移。
export function commitWrites(store, pending) {
  const entries = pending instanceof Map ? [...pending.entries()] : [...pending];
  const write = ([key, value]) => value === undefined ? store.delete(key) : store.set(key, value);
  if (typeof store.atomic === 'function') return store.atomic(() => entries.forEach(write));
  const prior = new Map();
  for (const [key] of entries) if (!prior.has(key)) prior.set(key, store.get(key));
  const done = [];
  try {
    for (const [key, value] of entries) {
      done.push(key);
      write([key, value]);
    }
  } catch (error) {
    const rollbackErrors = [];
    for (const key of done.reverse()) {
      const old = prior.get(key);
      try {
        if (old === null || old === undefined) store.delete(key);
        else store.set(key, old);
      } catch (rbError) {
        rollbackErrors.push(String(rbError?.message ?? rbError));
      }
    }
    if (rollbackErrors.length) {
      throw new Error('写入失败且回滚未完全成功：' + rollbackErrors.join('；') + '（原错误：' + String(error?.message ?? error) + '）');
    }
    throw error;
  }
}

export function planPersistenceMeta(store) {
  const meta = store.get(PERSISTENCE_META_KEY);
  const from = meta && Number.isInteger(meta.version) ? meta.version : 0;
  if (from > PERSISTENCE_VERSION) throw new Error('存储版本高于当前支持版本，拒绝降级覆盖');
  return { version: PERSISTENCE_VERSION, schema: 'study-kv/1' };
}

// 版本化元数据单键写入（单键原子），重复执行不重写，拒绝从高版本降级覆盖。
export function upgradePersistence(store) {
  const next = planPersistenceMeta(store);
  const current = store.get(PERSISTENCE_META_KEY);
  if (canonical(current) === canonical(next)) return { from: PERSISTENCE_VERSION, to: PERSISTENCE_VERSION, changed: false };
  store.set(PERSISTENCE_META_KEY, next);
  return { from: 0, to: PERSISTENCE_VERSION, changed: true };
}

function stage(pending, store, key, value) {
  const current = pending.has(key) ? pending.get(key) : store.get(key);
  if (canonical(current ?? null) !== canonical(value)) pending.set(key, value);
}

export function parseSubjectGoals(raw) {
  if (isObj(raw) && !Object.keys(raw).length) return null;
  let obj = raw;
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw); } catch { return null; }
  }
  if (!isObj(obj)) return null;
  const max = { math: 120, physics: 80, chemistry: 50 };
  const out = {};
  for (const [subject, scores] of Object.entries(obj)) {
    if (!Object.hasOwn(max, subject) || !isObj(scores)) continue;
    const clean = {};
    for (const key of ['recent', 'target']) {
      const v = scores[key];
      if (Number.isFinite(v) && v >= 0 && v <= max[subject]) clean[key] = v;
    }
    if (Object.keys(clean).length) defineData(out, subject, clean);
  }
  return Object.keys(out).length ? out : null;
}

function pickFn(source) {
  if (typeof source === 'function') return source;
  if (source instanceof Map) return id => source.get(id);
  if (isObj(source)) return id => (Object.hasOwn(source, id) ? source[id] : undefined);
  return () => undefined;
}

// 来源指纹解析：id@releaseId 精确发布映射优先于裸 id；返回是否发布级 specific 供回链门槛使用。
function sourceFpResolver(source) {
  if (typeof source === 'function') {
    return (id, releaseId) => {
      const raw = source(id, releaseId);
      const fp = typeof raw === 'string' && raw ? raw.toLowerCase() : null;
      // 单一返回值不能证明回调使用了发布号。
      return { fp, specific: false };
    };
  }
  const get = key => source instanceof Map
    ? (source.has(key) ? source.get(key) : undefined)
    : isObj(source) && Object.hasOwn(source, key) ? source[key] : undefined;
  return (id, releaseId) => {
    if (releaseId) {
      const exact = get(id + '@' + releaseId);
      if (typeof exact === 'string' && exact) return { fp: exact.toLowerCase(), specific: true };
    }
    const bare = get(id);
    if (typeof bare === 'string' && bare) return { fp: bare.toLowerCase(), specific: false };
    return { fp: null, specific: false };
  };
}

function validV1Snapshot(row) {
  if (row.schema_v !== 'v1' || typeof row.payload !== 'string' || !validIso(row.created_at)) return false;
  try { JSON.parse(row.payload); return true; } catch { return false; }
}

function normalizeLegacyAttempt(row, uid, ctx) {
  const itemId = textOrNull(row.item_id);
  const releaseId = textOrNull(row.release_id) || ctx.defaultReleaseId;
  const sourceFp = ctx.sourceFpOf(row, itemId, releaseId);
  const legacyFp = sourceFp.fp;
  const currentFp = ctx.currentFp(itemId);
  const currentItem = ctx.currentItems.get(itemId);
  const currentVersion = currentItem?.v !== undefined ? numOrNull(currentItem.v) : null;
  const version = numOrNull(row.version ?? row.v);
  const releaseRow = releaseId ? ctx.releaseRows.get(releaseId) : undefined;
  const releasePresent = releaseId ? Boolean(releaseRow) : null;
  const releasePublished = Boolean(releaseRow && releaseRow.status === 'published');
  let binding, notice;
  if (legacyFp && currentFp) {
    if (legacyFp === currentFp) {
      // 裸 id 同文也算 fingerprint-match，保留对账统计；是否可回链另行判定发布绑定门槛。
      binding = 'fingerprint-match';
      notice = '题面指纹与当前题一致；历史作答只读保留，不计入当前版掌握、错题或复测';
    } else {
      binding = 'fingerprint-mismatch';
      notice = '题面指纹与当前题不同（题号与 v 相同也可能已改题面），历史只读不回链';
    }
  } else if (!releaseId) {
    binding = 'no-release';
    notice = '缺少来源发布号与可信题面指纹，原版本不可确认，历史只读、禁止回链';
  } else {
    binding = 'unverified-release';
    notice = releasePresent
      ? '仅有来源发布号而缺少题面指纹核对，历史只读、禁止回链'
      : '来源发布记录缺失且题面指纹未核实，原版本不可用，历史只读、禁止回链';
  }

  const hiddenRetest = currentItem?.practice?.purpose === 'retest' || Boolean(currentItem?.practice?.retest_stage);
  let block = null;
  if (binding !== 'fingerprint-match') block = notice;
  else if (!releaseId) block = '仅有题号级指纹同文，缺少明确来源发布号与发布绑定，历史只读不回链';
  else if (!releasePresent) block = '来源发布记录缺失，历史只读不回链';
  else if (!releasePublished) block = '来源发布记录非已发布状态，历史只读不回链';
  else if (!sourceFp.specific) block = '指纹来自裸题号而非发布级映射，缺少可信发布绑定，历史只读不回链';
  else if (!currentItem) block = '现行题不存在，历史只读不回链';
  else if (row.bindingConflict) block = '来源版本或发布信息冲突，历史只读不回链';
  else if (version === null || currentVersion === null || version !== currentVersion) {
    block = version === null || currentVersion === null ? '缺少来源或当前题版本号，历史只读不回链' : '来源版本与当前题版本不一致，历史只读不回链';
  } else if (hiddenRetest) block = '当前对应题属保留或复测题，历史只读不回链、不暴露链接';

  let linkable = false;
  if (!block) {
    try { linkable = Boolean(ctx.canLinkItem && ctx.canLinkItem(itemId, { userId: uid, row }) === true); }
    catch { linkable = false; }
    if (!linkable) block = '题面指纹一致但未通过可见性校验（或为未解锁题），历史只读不回链';
  }
  if (!linkable && binding === 'fingerprint-match') notice = block;
  const href = linkable ? '/item/' + itemId : null;
  return {
    id: row.id, user_id: uid, item_id: itemId, part_id: row.part_id ?? null,
    ref: row.ref ?? null, source: row.source ?? null, grading: row.grading ?? null, grader: row.grader ?? null,
    result: row.result ?? null, given: row.given ?? null, response_ms: row.response_ms ?? null,
    client_ts: row.client_ts ?? null, created_at: row.created_at ?? null,
    topics: [], version, current_version: currentVersion, release_id: releaseId,
    release_status: releaseRow?.status ?? null, manifest_sha256: textOrNull(row.manifest_sha256),
    fingerprint: legacyFp, fingerprint_specific: sourceFp.specific, current_fingerprint: currentFp,
    binding, linkable, href, notice,
    legacy: true, readOnly: true, trusted: false, trustedResult: null,
  };
}

const CORE_FIELDS = {
  attempt: ['user_id', 'item_id', 'part_id', 'ref', 'source', 'grading', 'grader', 'result', 'given', 'response_ms', 'client_ts', 'created_at'],
  learn_event: ['id', 'user_id', 'client_event_id', 'kind', 'item_id', 'part_id', 'step_no', 'payload', 'created_at'],
  profile_snapshot: ['user_id', 'schema_v', 'payload', 'created_at'],
  daily_minutes_log: ['user_id', 'date', 'minutes', 'created_at', 'payload'],
  daily_goal: ['user_id', 'date', 'minutes', 'total'],
  study_interval: ['user_id', 'item_id', 'start_ms', 'end_ms'],
  content_release: ['manifest_sha256', 'status', 'published_at', 'created_at'],
};
function sameCore(a, b, keys) {
  return keys.every(key => (a?.[key] ?? null) === (b?.[key] ?? null));
}
function conflict(table, key, uid) {
  return { table, key, ...(uid !== undefined ? { user_id: uid } : {}) };
}

function newerTime(at, thanAt) {
  const nt = Date.parse(at ?? ''), ot = Date.parse(thanAt ?? '');
  if (!Number.isFinite(ot)) return Number.isFinite(nt);
  return Number.isFinite(nt) && nt > ot; // 时间相同保留原目标
}

// 对照 planner/point-state.mjs：auto 仅允许 lit，且不得覆盖 manual 非 none；同时间不覆盖目标。
function mergePointIntoMap(points, row) {
  const old = Object.hasOwn(points, row.point_id) ? points[row.point_id] : undefined;
  if (!old) { defineData(points, row.point_id, { state: row.state, source: row.source, updated_at: row.updated_at ?? '' }); return true; }
  if (row.source === 'auto' && old.source === 'manual' && old.state !== 'none') return false;
  if (!newerTime(row.updated_at, old.updated_at)) return false;
  defineData(points, row.point_id, { state: row.state, source: row.source, updated_at: row.updated_at ?? '' });
  return true;
}

function mergeUserBundle(base, inc, skipped, conflicts, updatedPoints) {
  const bundle = {
    schema: LEGACY_SCHEMA,
    userId: inc.userId,
    profile: base?.profile ? cloneJson(base.profile) : null,
    attempts: cloneJson(base?.attempts ?? []),
    attemptTopics: cloneJson(base?.attemptTopics ?? []),
    learnEvents: cloneJson(base?.learnEvents ?? []),
    pointStates: cloneJson(base?.pointStates ?? []),
    profileSnapshots: cloneJson(base?.profileSnapshots ?? []),
    dailyMinutes: base?.dailyMinutes ?? null,
    dailyMinutesLogs: cloneJson(base?.dailyMinutesLogs ?? []),
    dailyGoals: cloneJson(base?.dailyGoals ?? []),
    studyIntervals: cloneJson(base?.studyIntervals ?? []),
    subjectGoals: base?.subjectGoals ? cloneJson(base.subjectGoals) : null,
  };
  const added = { attempts: 0, attemptTopics: 0, learnEvents: 0, pointStates: 0, profileSnapshots: 0,
    dailyMinutesLogs: 0, dailyGoals: 0, studyIntervals: 0 };
  if (inc.profile) {
    const old = bundle.profile;
    bundle.profile = old ? {
      user_id: old.user_id, nickname: inc.profile.nickname ?? old.nickname,
      role: inc.profile.role ?? old.role, created_at: old.created_at ?? inc.profile.created_at,
      daily_minutes: inc.profile.daily_minutes ?? old.daily_minutes,
      subject_goals: inc.profile.subject_goals ?? old.subject_goals,
      goals: inc.profile.goals ?? old.goals,
    } : inc.profile;
  }
  if (bundle.dailyMinutes === null && inc.dailyMinutes !== null) bundle.dailyMinutes = inc.dailyMinutes;
  if (!bundle.subjectGoals && inc.subjectGoals) bundle.subjectGoals = cloneJson(inc.subjectGoals);

  // 严格按真实主键/唯一约束：同源重复导入幂等；不同主键即使显示字段全同也各自保留；主键冲突不无声丢失。
  const aById = new Map(bundle.attempts.map(r => [r.id, r]));
  for (const row of inc.attempts) {
    const old = aById.get(row.id);
    if (!old) { aById.set(row.id, row); bundle.attempts.push(row); added.attempts++; continue; }
    if (!sameCore(old, row, CORE_FIELDS.attempt)) conflicts.push(conflict('attempt', row.id, inc.userId));
    else Object.assign(old, row, { topics: old.topics }); // 重导时重新核实当前可见性
  }
  bundle.attempts.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || (a.id - b.id));
  const byId = new Map(bundle.attempts.map(row => [row.id, row]));
  const tKeys = new Set(bundle.attemptTopics.map(r => r.attempt_id + '|' + r.topic_id));
  for (const row of inc.attemptTopics) {
    const key = row.attempt_id + '|' + row.topic_id;
    const target = byId.get(row.attempt_id);
    if (!target) { skipped.attemptTopics++; continue; }
    if (tKeys.has(key)) continue; // 复合主键重复即同源幂等
    tKeys.add(key);
    bundle.attemptTopics.push(row);
    added.attemptTopics++;
    if (!target.topics.includes(row.topic_id)) target.topics.push(row.topic_id);
  }
  for (const row of bundle.attempts) row.topics.sort();
  bundle.attemptTopics.sort((a, b) => a.attempt_id - b.attempt_id || a.topic_id.localeCompare(b.topic_id));

  const lByKey = new Map(bundle.learnEvents.map(r => [r.client_event_id, r]));
  const lById = new Map(bundle.learnEvents.map(r => [r.id, r]));
  for (const row of inc.learnEvents) {
    const old = lByKey.get(row.client_event_id) ?? lById.get(row.id);
    if (!old) { lByKey.set(row.client_event_id, row); lById.set(row.id, row); bundle.learnEvents.push(row); added.learnEvents++; continue; }
    if (!sameCore(old, row, CORE_FIELDS.learn_event)) conflicts.push(conflict('learn_event', row.client_event_id, inc.userId));
  }
  bundle.learnEvents.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || (a.id - b.id));

  // point_state 是状态表：同主键允许随 updated_at 更新，不算冲突也不计入 skipped；只读 bundle 保存最新可见态。
  const pMap = new Map(bundle.pointStates.map(r => [r.point_id, r]));
  for (const row of inc.pointStates) {
    const old = pMap.get(row.point_id);
    if (!old) { pMap.set(row.point_id, row); added.pointStates++; continue; }
    if (sameCore(old, row, ['user_id', 'point_id', 'state', 'source', 'updated_at'])) continue;
    if (newerTime(row.updated_at, old.updated_at)) {
      pMap.set(row.point_id, row);
      updatedPoints.add(row.point_id);
    }
  }
  bundle.pointStates = [...pMap.values()].sort((a, b) => a.point_id.localeCompare(b.point_id));

  const sById = new Map(bundle.profileSnapshots.map(r => [r.id, r]));
  for (const row of inc.profileSnapshots) {
    const old = sById.get(row.id);
    if (!old) { sById.set(row.id, row); bundle.profileSnapshots.push(row); added.profileSnapshots++; continue; }
    if (!sameCore(old, row, CORE_FIELDS.profile_snapshot)) conflicts.push(conflict('profile_snapshot', row.id, inc.userId));
  }
  bundle.profileSnapshots.sort((a, b) => a.id - b.id);

  const bById = new Map(bundle.dailyMinutesLogs.map(r => [r.id, r]));
  for (const row of inc.dailyMinutesLogs) {
    const old = bById.get(row.id);
    if (!old) { bById.set(row.id, row); bundle.dailyMinutesLogs.push(row); added.dailyMinutesLogs++; continue; }
    if (!sameCore(old, row, CORE_FIELDS.daily_minutes_log)) conflicts.push(conflict('daily_minutes_log', row.id, inc.userId));
  }
  bundle.dailyMinutesLogs.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || (a.id - b.id));

  const gByDate = new Map(bundle.dailyGoals.map(r => [r.date, r]));
  for (const row of inc.dailyGoals) {
    const old = gByDate.get(row.date);
    if (!old) { gByDate.set(row.date, row); bundle.dailyGoals.push(row); added.dailyGoals++; continue; }
    if (!sameCore(old, row, CORE_FIELDS.daily_goal)) conflicts.push(conflict('daily_goal', row.date, inc.userId));
  }
  bundle.dailyGoals = [...gByDate.values()].sort((a, b) => a.date.localeCompare(b.date));

  const iMap = new Map(bundle.studyIntervals.map(r => [r.start_ms + '|' + r.end_ms, r]));
  for (const row of inc.studyIntervals) {
    const key = row.start_ms + '|' + row.end_ms;
    const old = iMap.get(key);
    if (!old) { iMap.set(key, row); bundle.studyIntervals.push(row); added.studyIntervals++; continue; }
    if (!sameCore(old, row, CORE_FIELDS.study_interval)) conflicts.push(conflict('study_interval', key, inc.userId));
  }
  bundle.studyIntervals.sort((a, b) => a.start_ms - b.start_ms || a.end_ms - b.end_ms);
  return { bundle, added };
}

function projectNative(store, pending, bundle, updatedPoints) {
  const uid = bundle.userId;
  const settingsKey = 'settings/' + uid;
  const curSettings = store.get(settingsKey);
  const goals = { ...(bundle.subjectGoals ?? {}), ...(isObj(curSettings?.goals) ? curSettings.goals : {}) };
  const budget = validBudget(curSettings?.budget) ? curSettings.budget
    : validBudget(bundle.dailyMinutes) ? bundle.dailyMinutes : 40;
  const history = Array.isArray(curSettings?.history) ? [...curSettings.history] : [];
  const nextSettings = { budget, goals, history };
  if (curSettings?.weekly !== undefined) nextSettings.weekly = curSettings.weekly;
  stage(pending, store, settingsKey, nextSettings);

  const goalKey = 'goal/' + uid;
  const curGoal = isObj(store.get(goalKey)) ? store.get(goalKey) : {};
  const nextGoal = { ...curGoal };
  for (const row of bundle.dailyGoals) {
    if (!Object.hasOwn(nextGoal, row.date)) defineData(nextGoal, row.date, { at: null, minutes: row.minutes, total: row.total });
  }
  if (Object.keys(nextGoal).length) stage(pending, store, goalKey, nextGoal);

  // 快照：仅有效 v1 合法 JSON 且带可读 created_at 才可投影到在线 profile；按 created_at 真时序（再按 id）取最新，payload 原文不改写。
  const profileKey = 'profile/' + uid;
  const valid = bundle.profileSnapshots.filter(validV1Snapshot)
    .sort((a, b) => (Date.parse(a.created_at) - Date.parse(b.created_at)) || (a.id - b.id));
  const latest = valid.at(-1);
  if (!store.get(profileKey) && latest) {
    pending.set(profileKey, { schema_v: 'v1', payload: latest.payload, created_at: latest.created_at, legacy: true });
  }

  if (bundle.pointStates.length) {
    const stateKey = 'states/' + uid;
    const cur = store.get(stateKey);
    const points = { ...(isObj(cur?.points) ? cur.points : isObj(cur) ? cur : {}) };
    let applied = 0;
    for (const row of bundle.pointStates) {
      // auto 仅允许 lit（point-state.mjs validMark 口径），其余保持原生规则与人工优先。
      const src = row.source === 'auto' ? (row.state === 'lit' ? 'auto' : null) : 'manual';
      if (!src) continue;
      const existed = Object.hasOwn(points, row.point_id);
      if (mergePointIntoMap(points, { ...row, source: src })) {
        applied++;
        if (existed) updatedPoints.add(row.point_id);
      }
    }
    if (applied) {
      stage(pending, store, stateKey, { points, events: Array.isArray(cur?.events) ? cur.events : [] });
    }
  }

  if (bundle.studyIntervals.length) {
    const timeKey = 'time/' + uid;
    const curTime = Array.isArray(store.get(timeKey)) ? store.get(timeKey) : [];
    const nextTime = [...curTime];
    const seen = new Set(curTime.map(row => row?.id + '|' + row?.start + '|' + row?.end));
    for (const row of bundle.studyIntervals) {
      for (let s = row.start_ms; s < row.end_ms; s += 30000) {
        const e = Math.min(s + 30000, row.end_ms);
        const key = row.item_id + '|' + s + '|' + e;
        if (!seen.has(key)) { seen.add(key); nextTime.push({ id: row.item_id, start: s, end: e }); }
      }
    }
    nextTime.sort((a, b) => a.start - b.start || a.end - b.end);
    stage(pending, store, timeKey, nextTime);
  }
}

// source：按旧 6 个 DDL 表名（snake_case）组织的行数组对象。options：
// currentFingerprints, fingerprints（支持 id@releaseId 优先）, canLinkItem, sourceReleaseId, attemptMeta（仅 version/release_id/fingerprint 等元数据）。
export function migrateLegacyTables(source = {}, targetStore, options = {}) {
  const store = targetStore instanceof Map ? mapStore(targetStore) : targetStore;
  if (typeof store?.get !== 'function' || typeof store?.set !== 'function' || typeof store?.delete !== 'function') {
    throw new Error('离线升级目标须为 get/set/delete KV 存储');
  }
  const nextMeta = planPersistenceMeta(store); // 纯计算校验版本，先不写入，随整批一并提交或回滚

  const currentItems = new Map();
  if (options.items instanceof Map) for (const [k, v] of options.items) currentItems.set(String(v?.id ?? k), v);
  else if (Array.isArray(options.items)) {
    for (const item of options.items) if (item?.id) currentItems.set(item.id, item);
  }
  else if (isObj(options.items)) for (const [k, v] of Object.entries(options.items)) if (Object.hasOwn(options.items, k)) currentItems.set(String(v?.id ?? k), v);

  const fpMapFn = pickFn(options.currentFingerprints);
  const lookupSourceFp = sourceFpResolver(options.fingerprints);
  const currentFpCache = new Map();
  const storedReleases = Array.isArray(store.get(LEGACY_RELEASES_KEY)) ? store.get(LEGACY_RELEASES_KEY) : [];
  const releaseRows = new Map(storedReleases.map(r => [r.release_id, r]));
  const rowsOf = name => (Array.isArray(source?.[name]) ? source[name] : []);
  const releases = rowsOf('content_release');
  for (const row of releases) if (row?.release_id) releaseRows.set(row.release_id, row);

  const ctx = {
    currentItems,
    currentFp: id => {
      if (!currentFpCache.has(id)) {
        const fp = fpMapFn(id, null);
        currentFpCache.set(id, typeof fp === 'string' && fp ? fp.toLowerCase() : null);
      }
      return currentFpCache.get(id);
    },
    sourceFpOf: (row, itemId, releaseId) => {
      const explicit = row.fingerprint ?? row.item_sha256;
      const mapped = lookupSourceFp(itemId, releaseId);
      if (typeof explicit !== 'string' || !explicit) return mapped;
      const fp = explicit.toLowerCase();
      return { fp, specific: mapped.specific && fp === mapped.fp };
    },
    defaultReleaseId: textOrNull(options.sourceReleaseId) || null,
    canLinkItem: typeof options.canLinkItem === 'function' ? options.canLinkItem : null,
    releaseIds: new Set([...releaseRows.keys()]),
    releaseRows,
  };

  const users = rowsOf('user'), attempts = rowsOf('attempt'), aTopics = rowsOf('attempt_topics');
  const learns = rowsOf('learn_event'), points = rowsOf('point_state'), snaps = rowsOf('profile_snapshot');
  const logs = rowsOf('daily_minutes_log'), goals = rowsOf('daily_goal'), intervals = rowsOf('study_interval');

  const uidOf = row => textOrNull(row?.user_id);
  const userSet = new Set();
  for (const list of [users, attempts, learns, points, snaps, logs, goals, intervals]) {
    for (const row of list) if (uidOf(row)) userSet.add(uidOf(row));
  }

  const attemptOwner = new Map();
  const conflicts = [];
  const seenAttemptIds = new Map();
  for (const row of attempts) {
    if (!uidOf(row) || row.id == null) continue;
    if (seenAttemptIds.has(row.id)) {
      const prev = seenAttemptIds.get(row.id);
      if (prev.user_id !== uidOf(row) || !sameCore(prev, row, CORE_FIELDS.attempt)) {
        conflicts.push(conflict('attempt', row.id, uidOf(row)));
      }
      continue;
    }
    seenAttemptIds.set(row.id, row);
    attemptOwner.set(row.id, uidOf(row));
  }
  const topicsByUser = new Map();
  const skipped = { attempts: 0, attemptTopics: 0, learnEvents: 0, pointStates: 0, profileSnapshots: 0,
    dailyMinutesLogs: 0, dailyGoals: 0, studyIntervals: 0 };
  const seenPair = new Set();
  for (const row of aTopics) {
    const owner = attemptOwner.get(Number(row?.attempt_id));
    if (!owner || typeof row?.topic_id !== 'string') { skipped.attemptTopics++; continue; }
    const pair = row.attempt_id + '|' + row.topic_id;
    if (seenPair.has(pair)) continue; // 同一输入内复合主键重复行幂等
    seenPair.add(pair);
    if (!topicsByUser.has(owner)) topicsByUser.set(owner, []);
    topicsByUser.get(owner).push({ attempt_id: row.attempt_id, topic_id: row.topic_id });
  }

  const addedTotal = { attempts: 0, attemptTopics: 0, learnEvents: 0, pointStates: 0, profileSnapshots: 0,
    dailyMinutesLogs: 0, dailyGoals: 0, studyIntervals: 0 };
  const totals = { ...addedTotal };
  const updatedStats = { pointStates: 0 };
  const perUser = {};
  const pending = new Map();
  stage(pending, store, PERSISTENCE_META_KEY, nextMeta); // 元数据入同一批写队列，失败随业务键一起回滚
  const userIds = [...userSet].sort();
  const metaMap = isObj(options.attemptMeta) ? options.attemptMeta : {};

  for (const uid of userIds) {
    const forUser = list => list.filter(row => uidOf(row) === uid);
    const uRow = forUser(users)[0] ?? null;
    const subjectGoals = uRow ? parseSubjectGoals(uRow.subject_goals) : null;
    const dailyMinutes = uRow && validBudget(uRow.daily_minutes) ? uRow.daily_minutes : null;
    const profile = uRow ? { user_id: uid, nickname: textOrNull(uRow.nickname),
      role: uRow.role === 'admin' ? 'admin' : 'student', created_at: textOrNull(uRow.created_at),
      daily_minutes: dailyMinutes, subject_goals: textOrNull(uRow.subject_goals), goals: subjectGoals } : null;

    const incAttempts = [];
    for (const row of forUser(attempts)) {
      if (!Number.isInteger(row.id) || typeof row.item_id !== 'string') { skipped.attempts++; continue; }
      // attemptMeta 只补 version/release_id/fingerprint 等元数据，绝不覆盖 id、user_id、item_id 等主键与身份字段。
      const meta = Object.hasOwn(metaMap, String(row.id)) ? metaMap[row.id] : null;
      const versions = [row.version, row.v, meta?.version, meta?.v].filter(v => v != null).map(numOrNull);
      const releases = [row.release_id, meta?.release_id, meta?.releaseId].filter(Boolean);
      const fingerprints = [row.fingerprint, row.item_sha256, meta?.fingerprint].filter(Boolean).map(v => String(v).toLowerCase());
      const mergedRow = { ...row, version: versions[0], release_id: releases[0], fingerprint: fingerprints[0],
        bindingConflict: [versions, releases, fingerprints].some(values => new Set(values).size > 1) };
      incAttempts.push(normalizeLegacyAttempt(mergedRow, uid, ctx));
    }
    const incLearn = [], incPoints = [], incSnaps = [], incLogs = [], incGoals = [], incIntervals = [];
    for (const row of forUser(learns)) {
      if (!row.client_event_id || !Number.isInteger(row.id)) { skipped.learnEvents++; continue; }
      incLearn.push({ id: row.id, user_id: uid, client_event_id: row.client_event_id, kind: row.kind ?? null,
        item_id: row.item_id ?? null, part_id: row.part_id ?? null, step_no: row.step_no ?? null,
        payload: row.payload ?? null, created_at: row.created_at ?? null, legacy: true, readOnly: true });
    }
    for (const row of forUser(points)) {
      if (typeof row.point_id !== 'string' || !POINT_STATES.has(row.state)) { skipped.pointStates++; continue; }
      incPoints.push({ user_id: uid, point_id: row.point_id, state: row.state,
        source: row.source === 'auto' ? 'auto' : 'manual', updated_at: row.updated_at ?? null });
    }
    for (const row of forUser(snaps)) {
      if (!Number.isInteger(row.id) || typeof row.payload !== 'string') { skipped.profileSnapshots++; continue; }
      incSnaps.push({ id: row.id, user_id: uid, schema_v: row.schema_v, payload: row.payload,
        created_at: row.created_at ?? null });
    }
    for (const row of forUser(logs)) {
      if (!Number.isInteger(row.id)) { skipped.dailyMinutesLogs++; continue; }
      let donePkgs = [];
      try { const p = typeof row.payload === 'string' ? JSON.parse(row.payload) : null; if (Array.isArray(p)) donePkgs = p.filter(x => typeof x === 'string'); } catch {}
      incLogs.push({ id: row.id, user_id: uid, date: row.date, minutes: row.minutes, created_at: row.created_at,
        from: null, payload: row.payload ?? null, donePkgs });
    }
    for (const row of forUser(goals)) {
      if (!validDay(row.date) || !validBudget(row.minutes) || !(row.total > 0)) { skipped.dailyGoals++; continue; }
      incGoals.push({ user_id: uid, date: row.date, minutes: row.minutes, total: row.total, at: null, timeKnown: false });
    }
    for (const row of forUser(intervals)) {
      if (typeof row.item_id !== 'string' || !Number.isSafeInteger(row.start_ms) || !Number.isSafeInteger(row.end_ms) ||
          row.end_ms <= row.start_ms || row.end_ms - row.start_ms > 60000) { skipped.studyIntervals++; continue; }
      incIntervals.push({ user_id: uid, item_id: row.item_id, start_ms: row.start_ms, end_ms: row.end_ms });
    }

    const incoming = { userId: uid, profile, attempts: incAttempts, attemptTopics: topicsByUser.get(uid) ?? [],
      learnEvents: incLearn, pointStates: incPoints, profileSnapshots: incSnaps, dailyMinutes,
      dailyMinutesLogs: incLogs, dailyGoals: incGoals, studyIntervals: incIntervals, subjectGoals };
    const updatedPoints = new Set();
    const { bundle, added } = mergeUserBundle(store.get(legacyUserKey(uid)), incoming, skipped, conflicts, updatedPoints);
    for (const key of Object.keys(addedTotal)) {
      addedTotal[key] += added[key];
      totals[key] += bundle[key].length;
    }
    defineData(perUser, uid, Object.fromEntries(Object.keys(totals).map(k => [k, bundle[k].length])));
    pending.set(legacyUserKey(uid), bundle);
    projectNative(store, pending, bundle, updatedPoints);
    updatedStats.pointStates += updatedPoints.size;
  }

  // 全局发布记录：同 release_id 内容不同报冲突，不静默丢弃；同源相同幂等。
  const curReleases = Array.isArray(store.get(LEGACY_RELEASES_KEY)) ? store.get(LEGACY_RELEASES_KEY) : [];
  const allReleases = [...curReleases];
  const relMap = new Map(allReleases.map(r => [r.release_id, r]));
  let relAdded = 0;
  const seenSrcRel = new Map();
  for (const row of releases) {
    if (!row?.release_id) continue;
    if (seenSrcRel.has(row.release_id)) {
      if (!sameCore(seenSrcRel.get(row.release_id), row, CORE_FIELDS.content_release)) {
        conflicts.push(conflict('content_release', row.release_id));
      }
      continue;
    }
    seenSrcRel.set(row.release_id, row);
    const old = relMap.get(row.release_id);
    if (old) {
      if (!sameCore(old, row, CORE_FIELDS.content_release)) conflicts.push(conflict('content_release', row.release_id));
      continue;
    }
    const rec = { release_id: row.release_id, manifest_sha256: row.manifest_sha256,
      status: row.status, published_at: row.published_at ?? null, created_at: row.created_at, legacy: true };
    relMap.set(row.release_id, rec);
    allReleases.push(rec);
    relAdded++;
  }
  allReleases.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || a.release_id.localeCompare(b.release_id));
  stage(pending, store, LEGACY_RELEASES_KEY, allReleases);

  const prevIdx = Array.isArray(store.get(LEGACY_USERS_KEY)) ? store.get(LEGACY_USERS_KEY) : [];
  const index = [...new Set([...prevIdx, ...userIds])].sort();
  stage(pending, store, LEGACY_USERS_KEY, index);

  // 主键冲突：在任何目标写入（含 meta/persistence）之前整批拒绝。
  if (conflicts.length) {
    const err = new Error('迁移主键冲突，拒绝部分写入（共 ' + conflicts.length + ' 处，首项 ' +
      conflicts[0].table + '#' + conflicts[0].key + '）');
    err.conflicts = conflicts;
    throw err;
  }

  commitWrites(store, pending);

  return {
    version: PERSISTENCE_VERSION,
    users: index,
    importedUsers: userIds,
    imported: { ...addedTotal, contentReleases: relAdded },
    totals: { ...totals, contentReleases: allReleases.length },
    updated: updatedStats,
    conflicts: [],
    perUser,
    skipped,
  };
}

export function readLegacyArchive(store, userId) {
  if (!store || typeof userId !== 'string' || !userId) return null;
  return store.get(legacyUserKey(userId)) ?? null;
}

export function readLegacyReleases(store) {
  if (!store) return [];
  const rows = store.get(LEGACY_RELEASES_KEY);
  return Array.isArray(rows) ? rows : [];
}

export function listLegacyUsers(store) {
  if (!store) return [];
  const index = store.get(LEGACY_USERS_KEY);
  if (!Array.isArray(index)) return [];
  return index.map(uid => store.get(legacyUserKey(uid))?.profile ?? null).filter(Boolean);
}

export function clearLegacyArchive(store, userId) {
  if (!store || typeof userId !== 'string' || !userId) return;
  store.delete(legacyUserKey(userId));
  const index = store.get(LEGACY_USERS_KEY);
  if (Array.isArray(index) && index.includes(userId)) store.set(LEGACY_USERS_KEY, index.filter(id => id !== userId));
}
