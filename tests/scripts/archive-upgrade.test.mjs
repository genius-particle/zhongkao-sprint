import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPractice } from '../../shared/runtime/practice.mjs';
import { handleRequest } from '../../shared/runtime/http.mjs';
import {
  PERSISTENCE_META_KEY, legacyUserKey, mapStore, upgradePersistence, migrateLegacyTables, legacySummary,
  readLegacyArchive,
} from '../../planner/archive-upgrade.mjs';
import { importLegacySqlite, sqliteStore, contentFingerprint } from '../../scripts/archive-upgrade.mjs';

// 与 0001–0006 六个 DDL 对齐的 14 张表结构（纯合成行，绝不使用真实学档）。
const DDL = `
CREATE TABLE user (
  user_id TEXT PRIMARY KEY, nickname TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL CHECK (role IN ('student','admin')), invite_code_hash TEXT, password_hash TEXT,
  created_at TEXT NOT NULL, daily_minutes INTEGER NOT NULL DEFAULT 40 CHECK (daily_minutes IN (20,40,60)),
  subject_goals TEXT
);
CREATE TABLE session (
  session_id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES user(user_id),
  token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, revoked_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE attempt (
  id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES user(user_id), item_id TEXT NOT NULL,
  part_id TEXT, ref TEXT, source TEXT NOT NULL, grading TEXT NOT NULL CHECK (grading IN ('server','client','self')),
  grader TEXT, result TEXT, given TEXT, response_ms INTEGER, client_ts TEXT, created_at TEXT NOT NULL
);
CREATE TABLE attempt_topics (
  attempt_id INTEGER NOT NULL REFERENCES attempt(id), topic_id TEXT NOT NULL, PRIMARY KEY (attempt_id, topic_id)
);
CREATE TABLE learn_event (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES user(user_id),
  client_event_id TEXT NOT NULL, kind TEXT NOT NULL, item_id TEXT, part_id TEXT, step_no INTEGER,
  payload TEXT, created_at TEXT NOT NULL, UNIQUE (user_id, client_event_id)
);
CREATE TABLE point_state (
  user_id TEXT NOT NULL REFERENCES user(user_id), point_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('none','learning','lit','weak')),
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','auto')), updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, point_id)
);
CREATE TABLE profile_snapshot (
  id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES user(user_id),
  schema_v TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE content_release (
  release_id TEXT PRIMARY KEY, manifest_sha256 TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','published','rolled_back')),
  published_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE deploy_log (
  deploy_id TEXT PRIMARY KEY, deployed_at TEXT NOT NULL, rel_id TEXT, player_versions TEXT NOT NULL, pages_deployment_id TEXT
);
CREATE TABLE job_cursor (job TEXT PRIMARY KEY, cursor_created_at TEXT, cursor_id TEXT, updated_at TEXT NOT NULL);
CREATE TABLE daily_minutes_log (
  id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES user(user_id), date TEXT NOT NULL,
  minutes INTEGER NOT NULL CHECK (minutes IN (20,40,60)), created_at TEXT NOT NULL, payload TEXT
);
CREATE TABLE daily_goal (
  user_id TEXT NOT NULL REFERENCES user(user_id), date TEXT NOT NULL,
  minutes INTEGER NOT NULL CHECK (minutes IN (20,40,60)), total INTEGER NOT NULL CHECK (total > 0),
  PRIMARY KEY (user_id, date)
);
CREATE TABLE study_interval (
  user_id TEXT NOT NULL REFERENCES user(user_id), item_id TEXT NOT NULL,
  start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL CHECK (end_ms > start_ms AND end_ms - start_ms <= 60000),
  PRIMARY KEY (user_id, start_ms, end_ms)
) WITHOUT ROWID;
`;

const CURRENT = [
  { id: 'synth-item-a', v: 2, title: '同号新题', stem: { text: '新版题面' }, model: { answer: 'A' }, practice: { purpose: 'practice' } },
  { id: 'synth-item-b', v: 2, title: '同号同文题', stem: { text: '同文题面' }, model: { answer: 'C' }, practice: { purpose: 'practice' } },
  { id: 'synth-item-c', v: 3, title: '缺来源题', stem: { text: '未提供指纹题' }, model: { answer: 'B' }, practice: { purpose: 'practice' } },
  { id: 'synth-reserved', v: 2, title: '保留题', stem: { text: '保留题面' }, model: { answer: 'D' }, practice: { purpose: 'retest', retest_stage: 'next' } },
];
const OLD_A = { ...CURRENT[0], stem: { text: '旧版题面' } }; // 同 id 且 v 同为 2，内容不同

function createSourceDb(db = new DatabaseSync(':memory:')) {
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(DDL);
  return db;
}

function fillTwoAccounts(db) {
  const uA = 'synthetic-acct-alpha', uB = 'synthetic-acct-beta';
  const insUser = db.prepare('INSERT INTO user (user_id, nickname, role, invite_code_hash, password_hash, created_at, daily_minutes, subject_goals) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  insUser.run(uA, '合成甲', 'student', 'sentinel-invite-hash', 'sentinel-pass-hash', '2026-12-01T00:00:00Z', 60, '{"math":{"recent":70,"target":100},"physics":{"target":65}}');
  insUser.run(uB, '合成乙', 'student', 'sentinel-invite-b', 'sentinel-pass-b', '2026-12-02T00:00:00Z', 20, null);
  db.prepare('INSERT INTO session (session_id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .run('sess-1', uA, 'sentinel-session-hash', '2027-01-01T00:00:00Z', '2026-12-01T00:00:00Z');

  const insA = db.prepare('INSERT INTO attempt (id, user_id, item_id, part_id, ref, source, grading, grader, result, given, response_ms, client_ts, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  // id 1 与 id 2 显示字段完全相同但主键不同，必须两行都保留。
  for (const id of [1, 2]) {
    insA.run(id, uA, 'synth-item-b', 'p1', 'cw:synth-item-b#p1', 'practice', 'server', 'shared-grade-kernel', 'wrong', 'D', 1200, '2026-12-30T03:00:00Z', '2026-12-30T03:00:01Z');
  }
  // 同 id 同 v 但指纹内容不同（id 3）；保留题同指纹（id 4）；无发布号无指纹（id 5）；原发布缺失（id 6）；他人（id 7）。
  insA.run(3, uA, 'synth-item-a', 'p2-old', 'cw:synth-item-a#p2-old', 'practice', 'server', 'shared-grade-kernel', 'ok', 'B', 900, null, '2026-12-30T04:00:00Z');
  insA.run(4, uA, 'synth-reserved', null, null, 'practice', 'server', 'shared-grade-kernel', 'wrong', 'A', null, null, '2026-12-30T05:00:00Z');
  insA.run(5, uA, 'synth-item-c', 'p1', null, 'practice', 'client', 'client', 'ok', 'B', null, null, '2026-12-30T06:00:00Z');
  insA.run(6, uA, 'synth-item-c', 'p9', null, 'practice', 'self', 'self', 'stuck', null, null, null, '2026-12-30T07:00:00Z');
  insA.run(7, uB, 'synth-item-b', 'p2', null, 'practice', 'self', 'self', 'wrong', 'X', null, null, '2026-12-31T01:00:00Z');

  const insT = db.prepare('INSERT INTO attempt_topics (attempt_id, topic_id) VALUES (?, ?)');
  insT.run(1, 'topic-alpha'); insT.run(1, 'topic-beta'); insT.run(7, 'topic-beta');

  const insL = db.prepare('INSERT INTO learn_event (id, user_id, client_event_id, kind, item_id, part_id, step_no, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  insL.run(1, uA, 'ev-1', 'start', 'synth-item-a', 'p1', 0, null, '2026-12-30T03:00:00Z');
  insL.run(2, uA, 'ev-2', 'hint', 'synth-item-a', 'p1', 1, '{"k":1}', '2026-12-30T03:01:00Z');
  insL.run(3, uB, 'ev-1', 'start', 'synth-item-b', 'p1', 0, null, '2026-12-30T03:00:00Z'); // 同 client_event_id 不同账户各存各的

  const insP = db.prepare('INSERT INTO point_state (user_id, point_id, state, source, updated_at) VALUES (?, ?, ?, ?, ?)');
  insP.run(uA, 'kt-learn', 'learning', 'manual', '2026-12-30T04:00:00Z');
  insP.run(uA, 'kt-weak', 'weak', 'manual', '2026-12-30T04:01:00Z');
  insP.run(uB, 'kt-learn', 'weak', 'auto', '2026-12-30T04:00:00Z');

  const insS = db.prepare('INSERT INTO profile_snapshot (id, user_id, schema_v, payload, created_at) VALUES (?, ?, ?, ?, ?)');
  insS.run(11, uA, 'v1', '{"n": 1}', '2026-12-28T00:00:00Z');
  insS.run(12, uA, 'v1', '{"n":9007199254740993, "pad": "  keep  "}', '2026-12-29T00:00:00Z');

  db.prepare('INSERT INTO content_release (release_id, manifest_sha256, status, published_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .run('rel-live', 'manifest-sha-live', 'published', '2026-12-20T00:00:00Z', '2026-12-19T00:00:00Z');
  db.prepare('INSERT INTO content_release (release_id, manifest_sha256, status, published_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .run('rel-old', 'manifest-sha-old', 'rolled_back', '2026-12-10T00:00:00Z', '2026-12-09T00:00:00Z');

  const insLog = db.prepare('INSERT INTO daily_minutes_log (id, user_id, date, minutes, created_at, payload) VALUES (?, ?, ?, ?, ?, ?)');
  insLog.run(1, uA, '2027-01-02', 60, '2027-01-02T01:00:00Z', null);
  insLog.run(2, uA, '2027-01-02', 40, '2027-01-02T02:00:00Z', '["pkg-1","pkg-2"]');

  db.prepare('INSERT INTO daily_goal (user_id, date, minutes, total) VALUES (?, ?, ?, ?)').run(uA, '2027-01-02', 40, 3);

  const insI = db.prepare('INSERT INTO study_interval (user_id, item_id, start_ms, end_ms) VALUES (?, ?, ?, ?)');
  insI.run(uA, 'synth-item-a', 1000000, 1045000); // 45 秒
  insI.run(uA, 'synth-item-a', 2000000, 2020000); // 20 秒，不重叠

  const attemptMeta = {
    1: { release_id: 'rel-live', version: 2 },
    3: { version: 2, release_id: 'rel-live' },
    4: { release_id: 'rel-live', version: 2 },
    5: { version: 1 },
    6: { version: 2, release_id: 'rel-missing' },
  };
  return { uA, uB, attemptMeta };
}

function importOptions(extra = {}) {
  const fpB = contentFingerprint(CURRENT[1]), fpA = contentFingerprint(OLD_A), fpR = contentFingerprint(CURRENT[3]);
  return {
    items: CURRENT,
    fingerprints: new Map([
      ['synth-item-a', fpA], ['synth-item-b', fpB], ['synth-reserved', fpR],
      ['synth-item-a@rel-live', fpA], ['synth-item-b@rel-live', fpB], ['synth-reserved@rel-live', fpR],
    ]),
    attemptMeta: extra.attemptMeta,
    canLinkItem: extra.canLinkItem ?? (id => id === 'synth-item-b'),
  };
}

function snapshotSource(db) {
  const names = ['user', 'session', 'attempt', 'attempt_topics', 'learn_event', 'point_state',
    'profile_snapshot', 'content_release', 'daily_minutes_log', 'daily_goal', 'study_interval'];
  return Object.fromEntries(names.map(n => [n, db.prepare('SELECT * FROM ' + n).all()]));
}

test('A07 空旧库按 6 个 DDL 结构升级，重开目标库仍可读版本且业务数据干净', () => {
  const source = createSourceDb();
  const targetDb = new DatabaseSync(':memory:');
  const first = importLegacySqlite(source, targetDb);
  assert.equal(first.version, 1);
  assert.deepEqual(first.missingTables, []);
  assert.deepEqual(first.users, []);
  assert.equal(first.totals.contentReleases, 0);
  assert.equal(first.store.get(PERSISTENCE_META_KEY).version, 1);

  // 重新包装同一 SQLite 目标库并新建 practice，验证非内存假持久化。
  const reopened = sqliteStore(targetDb);
  const practice = createPractice([],  reopened, () => new Date('2027-01-02T08:00:00Z'));
  assert.equal(reopened.get(PERSISTENCE_META_KEY).version, 1);
  assert.equal(practice.legacyArchive('nobody'), null);
  assert.deepEqual(practice.legacyContentReleases(), []);
  const study = practice.study('nobody');
  assert.equal(study.archive.independent, 0);
  assert.equal(study.archive.legacy, undefined);

  // 目标也支持纯 KV（DO KV 形态）离线调用。
  const kvData = new Map();
  const fakeKv = { get: k => kvData.get(k), put: (k, v) => kvData.set(k, v), delete: k => kvData.delete(k) };
  const kvResult = importLegacySqlite(source, fakeKv);
  assert.deepEqual(kvResult.users, []);
  assert.equal(kvData.get(PERSISTENCE_META_KEY).version, 1);
  source.close(); targetDb.close();
});

test('A07 合成双账户各表离线升级、重开逐表还原、幂等、主键保留与源库零改动', () => {
  const source = createSourceDb();
  const { uA, uB, attemptMeta } = fillTwoAccounts(source);
  const beforeSource = snapshotSource(source);
  const targetDb = new DatabaseSync(':memory:');

  const r1 = importLegacySqlite(source, targetDb, importOptions({ attemptMeta }));
  assert.deepEqual(r1.users, [uA, uB].sort());
  assert.equal(r1.perUser[uA].attempts, 6);
  assert.equal(r1.perUser[uB].attempts, 1);
  assert.equal(r1.imported.contentReleases, 2);

  // 重开存储与 practice（模拟进程重启），按真实业务字段逐表读取验证。
  const practice = createPractice([], sqliteStore(targetDb), () => new Date('2027-01-02T08:00:00Z'));
  const la = practice.legacyArchive(uA), lb = practice.legacyArchive(uB);
  assert.equal(la.profile.nickname, '合成甲');
  assert.equal(lb.profile.nickname, '合成乙');
  assert.equal(la.profile.daily_minutes, 60);
  assert.equal(la.subjectGoals.math.target, 100);
  assert.equal(la.attempts.length, 6);
  // 主键 1、2 时间答案相同但均保留，且 attempt_topics 精确关联到 1 而非他人。
  const a1 = la.attempts.find(r => r.id === 1), a2 = la.attempts.find(r => r.id === 2);
  assert.ok(a1 && a2 && a1.id !== a2.id);
  assert.deepEqual(a1.topics, ['topic-alpha', 'topic-beta']);
  assert.deepEqual(a2.topics, []);
  assert.equal(la.attemptTopics.length, 2);
  assert.ok(!la.attempts.some(r => r.id === 7)); // 不串账户
  assert.ok(!lb.attempts.some(r => r.id === 1));
  assert.equal(lb.attempts[0].part_id, 'p2');

  // 原始 ID、失效分问、原始时间、来源字段完整保留且标只读、非可信当前掌握。
  const a3 = la.attempts.find(r => r.id === 3);
  assert.equal(a3.part_id, 'p2-old');
  assert.equal(a3.item_id, 'synth-item-a');
  assert.equal(a3.created_at, '2026-12-30T04:00:00Z');
  assert.equal(a3.version, 2);
  assert.equal(a3.readOnly, true);
  assert.equal(a3.trusted, false);
  assert.equal(a3.trustedResult, null);

  // 现行学情零污染：错题、独立掌握、复测均不引用迁移作答。
  const study = practice.study(uA);
  assert.equal(study.archive.independent, 0);
  assert.equal(study.archive.mistakes.filter(m => JSON.stringify(m).includes('synth-item')).length, 0);
  assert.equal(study.archive.legacy.attempts.count, 6);
  assert.deepEqual(study.archive.legacy, legacySummary(la));
  const sourceFk = source.prepare('PRAGMA foreign_key_check').all();
  assert.deepEqual(sourceFk, []);

  // learn_event / point_state / 快照原文 / 预算日志 / 首达缺时间 / 区间时长 / 科目目标 / 发布记录。
  assert.equal(la.learnEvents.length, 2);
  assert.equal(lb.learnEvents.length, 1); // 同 client_event_id 分账户隔离
  assert.equal(la.learnEvents[1].payload, '{"k":1}');
  assert.ok(study.archive.learningItems.some(r => r.pid === 'kt-learn'));
  assert.ok(study.archive.suggestedItems.some(r => r.pid === 'kt-weak'));
  assert.ok(!practice.study(uB).archive.learningItems.some(r => r.pid === 'kt-learn'));
  assert.equal(practice.profileSnapshot(uA), '{"n":9007199254740993, "pad": "  keep  "}');
  assert.equal(la.profileSnapshots.length, 2);
  assert.equal(la.profileSnapshots[0].payload, '{"n": 1}');
  assert.equal(study.settings.budget, 60);
  assert.equal(study.settings.goals.math.target, 100);
  assert.equal(study.settings.goals.physics.target, 65);
  assert.equal(la.dailyMinutesLogs[1].payload, '["pkg-1","pkg-2"]');
  assert.deepEqual(la.dailyMinutesLogs[1].donePkgs, ['pkg-1', 'pkg-2']);
  assert.equal(la.dailyMinutesLogs[0].from, null);
  assert.equal(la.dailyMinutesLogs[1].from, null);
  assert.deepEqual(sqliteStore(targetDb).get('settings/' + uA).history, []); // 不用当前预算冒充历史 from
  assert.deepEqual(study.budgetHistory, []);
  assert.deepEqual(study.feedback.firstGoal, { at: null, minutes: 40, total: 3 });
  assert.equal(study.time.totalSeconds, 65);
  assert.equal(practice.legacyContentReleases().length, 2);
  assert.deepEqual(practice.legacyUsers().map(r => r.user_id).sort(), [uA, uB].sort());

  // 快照与首达不被补写：改预算、再导入两次仍保持 at:null、总时长不变、无重复事件。
  practice.saveSettings(uA, { budget: 60, goals: study.settings.goals });
  const bundleBefore = practice.legacyArchive(uA);
  for (let i = 0; i < 2; i++) {
    const again = importLegacySqlite(source, sqliteStore(targetDb), importOptions({ attemptMeta }));
    assert.equal(again.imported.attempts, 0);
    assert.equal(again.imported.studyIntervals, 0);
    assert.equal(again.imported.profileSnapshots, 0);
    assert.equal(again.imported.contentReleases, 0);
  }
  const revived = createPractice([], sqliteStore(targetDb), () => new Date('2027-01-02T08:00:00Z'));
  assert.deepEqual(revived.legacyArchive(uA), bundleBefore);
  assert.equal(revived.study(uA).feedback.firstGoal.at, null);
  assert.equal(revived.study(uA).time.totalSeconds, 65);
  assert.equal(revived.profileSnapshot(uA), '{"n":9007199254740993, "pad": "  keep  "}');

  // 源库完全未被修改；目标任何键中都不含口令、邀请码哈希或会话令牌哈希。
  assert.deepEqual(snapshotSource(source), beforeSource);
  const dump = targetDb.prepare('SELECT id, history FROM demos').all().map(r => r.id + '=' + r.history).join('\n');
  for (const secret of ['sentinel-invite-hash', 'sentinel-pass-hash', 'sentinel-session-hash', 'password_hash', 'token_hash']) {
    assert.ok(!dump.includes(secret), secret);
  }

  // 重置仅清本人学档（含本人 legacy 包），另一账户仍在。
  revived.reset(uA);
  assert.equal(revived.legacyArchive(uA), null);
  assert.equal(revived.legacyArchive(uB).attempts.length, 1);
  source.close(); targetDb.close();
});

test('A07 同 id 同 v 内容不同、无原发布号、保留题与缺可见性校验均不回链', () => {
  const source = createSourceDb();
  const { uA, attemptMeta } = fillTwoAccounts(source);
  const target = mapStore(new Map());
  importLegacySqlite(source, target, importOptions({ attemptMeta }));
  const p = createPractice([], target, () => new Date('2027-01-02T08:00:00Z'));
  const byId = id => p.legacyArchive(uA).attempts.find(r => r.id === id);

  // 指纹命中且可见性放行：只给回链地址，仍永不伪造当前 trusted/mastered。
  const ok = byId(1);
  assert.equal(ok.binding, 'fingerprint-match');
  assert.equal(ok.linkable, true);
  assert.equal(ok.href, '/item/synth-item-b');
  assert.equal(ok.trusted, false);
  assert.equal(p.study(uA).archive.independent, 0);

  // 同 item_id 且 v 都为 2，但题面不同 -> 指纹不符、禁止回链、保留原始 ID/分问/时间/版本。
  const diff = byId(3);
  assert.equal(diff.binding, 'fingerprint-mismatch');
  assert.equal(diff.linkable, false);
  assert.equal(diff.href, null);
  assert.equal(diff.version, 2);
  assert.equal(diff.current_version, 2);
  assert.match(diff.notice, /指纹与当前题不同/);

  // 保留复测题即便回调返回 true 也不回链；无指纹无发布号、发布缺失均只读且明确告知。
  const reserved = byId(4);
  assert.equal(reserved.binding, 'fingerprint-match');
  assert.equal(reserved.href, null);
  assert.equal(reserved.linkable, false);
  assert.match(reserved.notice, /保留或复测/);
  const noRel = byId(5);
  assert.equal(noRel.binding, 'no-release');
  assert.equal(noRel.href, null);
  assert.match(noRel.notice, /缺少来源发布号/);
  const missingRel = byId(6);
  assert.equal(missingRel.binding, 'unverified-release');
  assert.equal(missingRel.release_id, 'rel-missing');
  assert.equal(missingRel.href, null);
  assert.match(missingRel.notice, /发布记录缺失/);

  // 即使指纹匹配，缺少可见性校验回调时全部历史保持只读、href 为空。
  const noGate = mapStore(new Map());
  importLegacySqlite(source, noGate, { ...importOptions({ attemptMeta }), canLinkItem: undefined });
  const gatedPractice = createPractice([], noGate, () => new Date('2027-01-02T08:00:00Z'));
  for (const row of gatedPractice.legacyArchive(uA).attempts) {
    assert.equal(row.linkable, false);
    assert.equal(row.href, null);
  }
  source.close();
});

test('A07 特殊 userId 不与元数据键碰撞、原生快照优先保留、失败回滚与降级拒绝', () => {
  const metaKey = PERSISTENCE_META_KEY;
  const store = mapStore(new Map());
  store.set('profile/collision-user', { schema_v: 'v1', payload: '{"native":true}', created_at: '2027-01-01T00:00:00Z' });
  migrateLegacyTables({
    user: [
      { user_id: 'users', nickname: 'U1', role: 'student', daily_minutes: 20, created_at: '2027-01-01T00:00:00Z' },
      { user_id: 'content-releases', nickname: 'U2', role: 'student', daily_minutes: 20, created_at: '2027-01-01T00:00:00Z' },
      { user_id: 'collision-user', nickname: 'U3', role: 'student', daily_minutes: 40, created_at: '2027-01-01T00:00:00Z' },
    ],
    profile_snapshot: [
      { id: 5, user_id: 'collision-user', schema_v: 'v1', payload: '{"old":1}', created_at: '2026-12-01T00:00:00Z' },
    ],
  }, store);
  assert.equal(store.get(legacyUserKey('users')).profile.nickname, 'U1');
  assert.equal(store.get(legacyUserKey('content-releases')).profile.nickname, 'U2');
  assert.ok(Array.isArray(store.get('legacy/a07/meta/users')));
  assert.ok(Array.isArray(store.get('legacy/a07/meta/content-releases')));
  assert.equal(store.get('profile/collision-user').payload, '{"native":true}'); // 原生快照不被覆盖

  // 注入中途写失败：晚写入的 goal 键抛错后，先前已写的 legacy bundle 回滚，不残留半迁移。
  const failingBase = mapStore(new Map());
  failingBase.set(legacyUserKey('u-fail'), { schema: 'before' });
  const flaky = {
    get: k => failingBase.get(k),
    set: (k, v) => { if (k === 'goal/u-fail') throw new Error('injected write failure'); failingBase.set(k, v); },
    delete: k => failingBase.delete(k),
  };
  assert.throws(() => migrateLegacyTables({
    user: [{ user_id: 'u-fail', nickname: 'X', role: 'student', daily_minutes: 20, created_at: '2027-01-01T00:00:00Z' }],
    daily_goal: [{ user_id: 'u-fail', date: '2027-01-02', minutes: 40, total: 2 }],
  }, flaky), /injected write failure/);
  assert.deepEqual(failingBase.get(legacyUserKey('u-fail')), { schema: 'before' });

  // 高于当前版本的元数据拒绝降级覆盖。
  const newer = mapStore(new Map());
  newer.set(metaKey, { version: 999 });
  assert.throws(() => upgradePersistence(newer), /拒绝降级/);
  assert.equal(newer.get(metaKey).version, 999);
});

test('A07 正常 SQLite 库无外键孤儿（foreign_key_check 为空），孤儿与超长区间仅用纯行夹具拒绝', () => {
  const source = createSourceDb();
  const { attemptMeta } = fillTwoAccounts(source);
  assert.deepEqual(source.prepare('PRAGMA foreign_key_check').all(), []);
  const targetDb = new DatabaseSync(':memory:');
  importLegacySqlite(source, targetDb, importOptions({ attemptMeta }));
  assert.deepEqual(targetDb.prepare('PRAGMA foreign_key_check').all(), []);
  source.close(); targetDb.close();

  // 纯行输入模拟损坏旧导出：孤儿 attempt_topics 不挂任何账户，超 60 秒区间拒绝、不无限切分。
  const pure = mapStore(new Map());
  const r = migrateLegacyTables({
    user: [{ user_id: 'u-pure', nickname: '纯行', role: 'student', daily_minutes: 40, created_at: '2027-01-01T00:00:00Z' }],
    attempt: [{ id: 10, user_id: 'u-pure', item_id: 'old-item-x', source: 'practice', grading: 'self',
      result: 'wrong', created_at: '2027-01-01T01:00:00Z' }],
    attempt_topics: [{ attempt_id: 10, topic_id: 't-keep' }, { attempt_id: 99999, topic_id: 't-orphan' }],
    study_interval: [
      { user_id: 'u-pure', item_id: 'old-item-x', start_ms: 1000, end_ms: 61000 }, // 60 秒合法上限
      { user_id: 'u-pure', item_id: 'old-item-x', start_ms: 100000, end_ms: 100000 + 3600000 }, // 1 小时拒绝
    ],
  }, pure);
  assert.equal(r.skipped.attemptTopics, 1);
  assert.equal(r.skipped.studyIntervals, 1);
  assert.equal(r.perUser['u-pure'].attempts, 1);
  const bundle = pure.get(legacyUserKey('u-pure'));
  assert.deepEqual(bundle.attempts[0].topics, ['t-keep']);
  assert.equal(bundle.studyIntervals.length, 1);
});

test('A07 拒绝同一 SQLite 文件的不同连接（含 options.store 包装），缺表或缺列在读阶段失败且目标零写入', () => {
  const dir = mkdtempSync(join(tmpdir(), 'a07-same-'));
  const file = join(dir, 'legacy.db');
  const db1 = new DatabaseSync(file);
  const db2 = new DatabaseSync(file);
  let target = null;
  try {
    createSourceDb(db1);
    db2.exec('PRAGMA busy_timeout = 1000');
    fillTwoAccounts(db1);
    // db2 直接作为目标（不同连接对象，同一磁盘文件）。
    assert.throws(() => importLegacySqlite(db1, db2), err => {
      assert.match(err.message, /同一 SQLite/);
      assert.ok(!err.message.includes(dir)); // 错误不泄露真实文件路径
      return true;
    });
    // options.store 包装同一文件的另一连接也必须拦截。
    const wrappedTarget = sqliteStore(db2);
    assert.throws(() => importLegacySqlite(db1, undefined, { store: wrappedTarget }), /同一 SQLite/);
    assert.deepEqual(db2.prepare('PRAGMA foreign_key_check').all(), []);

    // 目标库预先写入哨兵数据，源库缺表或缺列时必须原样保留。
    target = new DatabaseSync(':memory:');
    const kv = sqliteStore(target);
    kv.set('existing/sentinel', { keep: true });
    const bad = new DatabaseSync(':memory:');
    bad.exec('CREATE TABLE user (user_id TEXT PRIMARY KEY, nickname TEXT)'); // 缺其余业务表
    assert.throws(() => importLegacySqlite(bad, target), /拒绝部分导入/);
    assert.throws(() => importLegacySqlite(bad, undefined, { store: kv }), /拒绝部分导入/);
    assert.deepEqual(target.prepare('SELECT id, history FROM demos').all().map(r => ({ ...r })),
      [{ id: 'existing/sentinel', history: JSON.stringify({ keep: true }) }]);
    // 源库表在但列结构不符（非 6 DDL 完整结构）也拒绝，不当空表导入。
    const wrongCols = createSourceDb();
    wrongCols.exec('ALTER TABLE learn_event RENAME COLUMN client_event_id TO broken_col');
    assert.throws(() => importLegacySqlite(wrongCols, target), /拒绝部分导入/);
    assert.equal(target.prepare('SELECT COUNT(*) AS n FROM demos').get().n, 1);
    wrongCols.close(); bad.close();
  } finally {
    db1.close(); db2.close(); target?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('A07 在线 archive.legacy 仅安全摘要且无快照/题号/输入，PUT 快照不改变 study 与两动态接口', async () => {
  const source = createSourceDb();
  const uA = crypto.randomUUID(); // HTTP 层 X-Study 要求 UUID 形态学号
  source.prepare('INSERT INTO user (user_id, nickname, role, created_at, daily_minutes) VALUES (?, ?, ?, ?, ?)')
    .run(uA, 'HTTP合成用户', 'student', '2027-01-01T00:00:00Z', 40);
  source.prepare('INSERT INTO attempt (id, user_id, item_id, part_id, source, grading, result, given, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(1, uA, 'synth-item-a', 'p2-old', 'practice', 'self', 'wrong', 'given-secret-value', '2027-01-02T01:00:00Z');
  source.prepare('INSERT INTO profile_snapshot (id, user_id, schema_v, payload, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(3, uA, 'v1', '{"old":"9007199254740993"}', '2027-01-01T00:00:00Z');
  const targetDb = new DatabaseSync(':memory:');
  importLegacySqlite(source, targetDb, { items: CURRENT });
  const p = createPractice([], sqliteStore(targetDb), () => new Date('2027-01-02T08:00:00Z'));

  const summary = p.study(uA).archive.legacy;
  assert.deepEqual(Object.keys(summary).sort(),
    ['attempts', 'dailyGoals', 'learnEvents', 'notice', 'pointStates', 'readOnly', 'schema', 'studyIntervals'].sort());
  assert.equal(summary.readOnly, true);
  assert.equal(summary.attempts.count, 1);
  assert.match(summary.notice, /只读/);
  const summaryJson = JSON.stringify(summary);
  for (const secret of ['synth-item', 'p2-old', '9007199254740993', 'given-secret-value', 'item_id', 'part_id', 'given', 'payload']) {
    assert.ok(!summaryJson.includes(secret), 'online summary leaked ' + secret);
  }
  // 全历史（含老 ID 与原始分问、快照原文）仅离线方法可读。
  const full = p.legacyArchive(uA);
  assert.ok(full.attempts.some(r => r.item_id === 'synth-item-a' && r.part_id === 'p2-old'));
  assert.equal(full.profileSnapshots.length, 1);

  const req = (method, path, body) => handleRequest(new Request('http://127.0.0.1/api/' + path, {
    method,
    headers: { 'X-Study': uA, ...(body !== undefined && { 'Content-Type': 'application/json',
      'X-Study-Revision': String(p.revision(uA)) }) },
    ...(body !== undefined && { body }),
  }), p, {});

  await req('GET', 'study'); // 预热 shown，避免 display 副作用干扰比较
  const httpStudyBefore = await (await req('GET', 'study')).json();
  const studyBefore = p.study(uA, false);
  const aBefore = await (await req('GET', 'me/archive')).json();
  const bBefore = await (await req('GET', 'me/profile/archive')).json();
  assert.deepEqual(bBefore, aBefore);
  for (const row of [aBefore, bBefore]) {
    assert.ok(!('profileSnapshots' in row.legacy));
    assert.ok(!JSON.stringify(row).includes('9007199254740993'));
  }

  const put = await req('PUT', 'me/profile', '{"put":"snapshot-marker-only","big":9007199254740993}');
  assert.equal(put.status, 200);
  assert.equal(p.profileSnapshot(uA), '{"put":"snapshot-marker-only","big":9007199254740993}');

  const httpStudyAfter = await (await req('GET', 'study')).json();
  assert.deepEqual(httpStudyAfter, httpStudyBefore);
  assert.deepEqual(p.study(uA, false), studyBefore);
  assert.deepEqual(await (await req('GET', 'me/archive')).json(), aBefore);
  assert.deepEqual(await (await req('GET', 'me/profile/archive')).json(), bBefore);

  source.close(); targetDb.close();
});

test('A07 风险复现基线：无发布绑定不回链、manual 不被 auto 覆盖、坏快照不入在线档、__proto__ 原型安全', () => {
  const item = { id: 'risk-item', v: 2, practice: { purpose: 'practice' } };
  const fp = contentFingerprint(item);
  const when = '2026-12-28T08:01:03Z';
  const s = mapStore(new Map());
  s.set('states/synthetic', { points: { pid: { state: 'weak', source: 'manual', updated_at: when } } });
  const summary = migrateLegacyTables({
    user: [{ user_id: 'synthetic' }, { user_id: '__proto__' }],
    attempt: [{ release_id: null }, { release_id: 'old', version: 1 }].map((r, i) => ({
      id: i + 1, user_id: 'synthetic', item_id: 'risk-item', grading: 'server', result: 'wrong', created_at: when, ...r })),
    point_state: [{ user_id: 'synthetic', point_id: 'pid', state: 'lit', source: 'auto', updated_at: when }],
    profile_snapshot: [{ user_id: 'synthetic', id: 1, payload: '{incomplete', schema_v: 'v1', created_at: when }],
  }, s, {
    items: [item], currentFingerprints: new Map([['risk-item', fp]]),
    fingerprints: new Map([['risk-item', fp], ['risk-item@old', '0'.repeat(64)]]), canLinkItem: () => true,
  });
  const links = readLegacyArchive(s, 'synthetic').attempts.map(r => [r.binding, r.linkable, r.href]);
  assert.ok(links.every(r => !r[1] && !r[2]));
  assert.equal(links[0][0], 'fingerprint-match'); // 裸 id 同文保留对账统计
  assert.equal(s.get('states/synthetic').points.pid.source, 'manual');
  assert.equal(s.get('profile/synthetic'), null);
  assert.equal(Object.hasOwn(summary.perUser, '__proto__'), true);
  assert.equal(Object.getPrototypeOf(summary.perUser), Object.prototype);
});

test('A07 指纹 id@releaseId 优先、发布绑定/版本/可见性门槛与 attemptMeta 白名单', () => {
  const item = { id: 'g-item', v: 3, practice: { purpose: 'practice' } };
  const fp = contentFingerprint(item);
  const otherFp = 'a'.repeat(64);
  const releases = [
    { release_id: 'rel-pub', status: 'published', manifest_sha256: 'm1', created_at: '2026-12-01T00:00:00Z' },
    { release_id: 'rel-draft', status: 'draft', manifest_sha256: 'm2', created_at: '2026-12-02T00:00:00Z' },
  ];
  const row = (id, extra = {}) => ({ id, user_id: 'u-link', item_id: 'g-item', part_id: 'p1',
    source: 'practice', grading: 'server', result: 'wrong', given: 'X', created_at: '2026-12-10T00:00:00Z', ...extra });
  const s = mapStore(new Map());
  migrateLegacyTables({
    content_release: releases,
    attempt: [
      row(1, { release_id: 'rel-pub', version: 3 }), // 正例：全部满足
      row(2, { release_id: 'rel-pub', version: 3 }), // 版本不符（下方 meta 改 2）
      row(3, { release_id: 'rel-pub' }),             // 缺版本号 -> 不回链
      row(4, { release_id: 'rel-missing', version: 3 }),
      row(5, { release_id: 'rel-draft', version: 3 }),
      row(6, {}),                                   // 裸 id 同文、无发布号
      row(7, { release_id: 'rel-pub', version: 3 }), // 指纹不符优先于裸 id
      row(8, { release_id: 'rel-pub' }),             // 无版本号 -> 不回链
    ],
  }, s, {
    items: [item],
    currentFingerprints: new Map([['g-item', fp]]),
    fingerprints: new Map([
      ['g-item', fp],
      ['g-item@rel-pub', fp],
      ['g-item@rel-missing', fp],
      ['g-item@rel-draft', fp],
    ]),
    attemptMeta: {
      1: { version: 3, release_id: 'rel-pub', id: 999, user_id: 'attacker', item_id: 'other-item' },
      2: { version: 2, release_id: 'rel-pub' },
      6: {},
      7: { fingerprint: otherFp, version: 3, release_id: 'rel-pub' },
      8: { release_id: 'rel-pub' },
    },
    canLinkItem: () => true,
  });
  const list = readLegacyArchive(s, 'u-link').attempts;
  const byId = id => list.find(r => r.id === id);
  // attemptMeta 不可覆盖 id / user_id / item_id
  assert.equal(byId(1).user_id, 'u-link');
  assert.equal(byId(1).item_id, 'g-item');
  assert.equal(byId(1).id, 1);
  assert.equal(byId(1).linkable, true);
  assert.equal(byId(1).href, '/item/g-item');

  assert.equal(byId(2).linkable, false); // 版本冲突
  assert.match(byId(2).notice, /版本/);
  assert.equal(byId(4).binding, 'fingerprint-match');
  assert.equal(byId(4).linkable, false); // 发布记录缺失
  assert.equal(byId(5).linkable, false); // 非已发布（draft）
  assert.equal(byId(6).binding, 'fingerprint-match');
  assert.equal(byId(6).linkable, false); // 无发布号
  assert.equal(byId(7).binding, 'fingerprint-mismatch');
  assert.equal(byId(8).linkable, false); // 缺版本号

  // 具体 id@releaseId 指纹与裸 id 指纹优先级：specific 优先（裸 id 对，specific 错 -> 判 mismatch）
  const prio = mapStore(new Map());
  migrateLegacyTables({
    content_release: [releases[0]],
    attempt: [row(1, { release_id: 'rel-pub', version: 3 }), row(2, { release_id: 'rel-pub', version: 3 })],
  }, prio, {
    items: [item], currentFingerprints: new Map([['g-item', fp]]),
    fingerprints: new Map([['g-item', otherFp], ['g-item@rel-pub', fp]]), // specific 对裸 id 错 -> specific 优先命中
    attemptMeta: { 1: { fingerprint: undefined } },
    canLinkItem: () => true,
  });
  assert.equal(readLegacyArchive(prio, 'u-link').attempts[0].linkable, true);
  assert.equal(readLegacyArchive(prio, 'u-link').attempts[0].version, 3);

  // 只有裸 id 指纹（无 id@rel-pub）即使 release 已发布也不回链，但保留 fingerprint-match。
  const bareOnly = mapStore(new Map());
  migrateLegacyTables({
    content_release: [releases[0]], attempt: [row(3, { release_id: 'rel-pub', version: 3 })],
  }, bareOnly, {
    items: [item], currentFingerprints: new Map([['g-item', fp]]),
    fingerprints: new Map([['g-item', fp]]), canLinkItem: () => true,
  });
  const bareRow = readLegacyArchive(bareOnly, 'u-link').attempts[0];
  assert.equal(bareRow.binding, 'fingerprint-match');
  assert.equal(bareRow.fingerprint_specific, false);
  assert.equal(bareRow.linkable, false);
  for (const extra of [
    { attemptMeta: { 1: { fingerprint: fp } } },
    { fingerprints: () => fp },
    { fingerprints: new Map([['g-item@rel-pub', fp]]), attemptMeta: { 1: { version: 3 } }, version: 2 },
    { fingerprints: new Map([['g-item@rel-pub', otherFp]]), attemptMeta: { 1: { fingerprint: fp } } },
  ]) {
    const target = mapStore();
    migrateLegacyTables({ content_release: releases,
      attempt: [row(1, { release_id: 'rel-pub', version: extra.version ?? 3 })] },
    target, { items: [item], currentFingerprints: { 'g-item': fp }, canLinkItem: () => true, ...extra });
    assert.equal(readLegacyArchive(target, 'u-link').attempts[0].href, null);
  }
});

test('A07 point_state 合并遵循人工优先/auto 仅 lit/同时间留目标，更新不计 skipped 且旧态只读保留', () => {
  const t1 = '2027-01-01T08:00:00Z', t0 = '2027-01-01T07:00:00Z', t2 = '2027-01-01T09:00:00Z';
  const s = mapStore(new Map());
  s.set('states/u-p', { points: {
    manualKeep: { state: 'weak', source: 'manual', updated_at: t1 },
    manualNone: { state: 'none', source: 'manual', updated_at: t1 },
    tiePoint: { state: 'learning', source: 'manual', updated_at: t1 },
    olderPoint: { state: 'lit', source: 'manual', updated_at: t2 },
    autoLit: { state: 'weak', source: 'auto', updated_at: t1 },
  }, events: [] });
  const summary = migrateLegacyTables({
    point_state: [
      { user_id: 'u-p', point_id: 'manualKeep', state: 'lit', source: 'auto', updated_at: t2 },
      { user_id: 'u-p', point_id: 'manualNone', state: 'lit', source: 'auto', updated_at: t1 }, // 同时间 -> 留目标
      { user_id: 'u-p', point_id: 'tiePoint', state: 'weak', source: 'manual', updated_at: t1 }, // 同时间 -> 留目标
      { user_id: 'u-p', point_id: 'olderPoint', state: 'weak', source: 'manual', updated_at: t0 }, // 更旧 -> 不覆盖
      { user_id: 'u-p', point_id: 'autoLit', state: 'lit', source: 'manual', updated_at: t2 }, // 更新 manual 时间更晚 -> 覆盖
      { user_id: 'u-p', point_id: 'badAuto', state: 'weak', source: 'auto', updated_at: t2 }, // auto 非 lit 不入原生
    ],
  }, s);
  const pts = s.get('states/u-p').points;
  assert.equal(pts.manualKeep.state, 'weak'); assert.equal(pts.manualKeep.source, 'manual');
  assert.equal(pts.manualNone.state, 'none');
  assert.equal(pts.tiePoint.state, 'learning');
  assert.equal(pts.olderPoint.state, 'lit');
  assert.equal(pts.autoLit.state, 'lit'); assert.equal(pts.autoLit.source, 'manual');
  assert.equal(pts.badAuto, undefined);
  assert.equal(summary.skipped.pointStates, 0, '状态合并/保留目标不得计为 skipped');
  assert.ok(summary.updated.pointStates >= 1, 'point_state 状态更新单独统计');
  const hist = readLegacyArchive(s, 'u-p').pointStates;
  assert.equal(hist.length, 6, '只读历史保留全部来源 point_state（含未覆盖人工态的行）');
  assert.ok(hist.some(r => r.point_id === 'manualKeep' && r.state === 'lit'));
  const change = { point_state: [{ user_id: 'u-p', point_id: 'manualNone', state: 'lit', source: 'auto', updated_at: t2 }] };
  assert.equal(migrateLegacyTables(change, s).updated.pointStates, 1);
  assert.equal(migrateLegacyTables(change, s).updated.pointStates, 0);
  assert.equal(s.get('states/u-p').points.manualNone.state, 'lit');
});

test('A07 快照仅有效 v1 按 created_at 真时序投影且不改写原文；字典 __proto__ 与 attemptTopics 汇总', () => {
  const s = mapStore(new Map());
  const pA = '{"who":"offset-later-string"}', pB = '{"who":"true-later-time","big":9007199254740993}';
  const summary = migrateLegacyTables({
    user: [{ user_id: '__proto__', nickname: '原型键用户', role: 'student' }],
    point_state: [{ user_id: '__proto__', point_id: '__proto__', state: 'learning', source: 'manual', updated_at: '2026-12-01T00:00:00Z' }],
    attempt: [
      { id: 1, user_id: '__proto__', item_id: 'q', created_at: '2026-12-01T00:00:00Z' },
      { id: 2, user_id: '__proto__', item_id: 'q', created_at: '2026-12-01T00:00:00Z' },
    ],
    attempt_topics: [
      { attempt_id: 1, topic_id: 't1' }, { attempt_id: 1, topic_id: 't2' }, { attempt_id: 2, topic_id: 't1' },
    ],
    profile_snapshot: [
      { id: 1, user_id: '__proto__', schema_v: 'v2', payload: '{"nonv1":true}', created_at: '2027-01-01T00:00:00Z' },
      { id: 2, user_id: '__proto__', schema_v: 'v1', payload: '{broken', created_at: '2027-01-02T00:00:00Z' },
      { id: 3, user_id: '__proto__', schema_v: 'v1', payload: pA, created_at: '2026-12-01T23:00:00+08:00' }, // 15:00Z 字符串较大
      { id: 4, user_id: '__proto__', schema_v: 'v1', payload: pB, created_at: '2026-12-01T16:00:00Z' }, // 16:00Z 实际更晚
    ],
  }, s);
  assert.equal(s.get('profile/__proto__').payload, pB); // 时序取 B 且原文不改写
  assert.equal(Object.getPrototypeOf(s.get('states/__proto__').points), Object.prototype);
  assert.equal(Object.hasOwn(s.get('states/__proto__').points, '__proto__'), true);
  assert.equal(s.get('states/__proto__').points.__proto__.state, 'learning');
  assert.equal(summary.imported.attemptTopics, 3);
  assert.equal(summary.totals.attemptTopics, 3);
  assert.equal(summary.perUser.__proto__.attemptTopics, 3);
});

test('A07 meta 随失败回滚、回滚失败显式报错、主键冲突整批拒写、SQLite SAVEPOINT 原子回滚', () => {
  // 通用 KV：预存 meta 与业务键，晚键写失败时 meta 一并回滚到原值。
  const backing = new Map();
  const base = mapStore(backing);
  base.set(PERSISTENCE_META_KEY, { version: 1, custom: 'prior-meta' });
  base.set('existing', { keep: true });
  const metaBefore = base.get(PERSISTENCE_META_KEY);
  const flaky = {
    get: k => base.get(k),
    set: (k, v) => { if (k === 'goal/u-rb') throw new Error('late write fail'); base.set(k, v); },
    delete: k => base.delete(k),
  };
  assert.throws(() => migrateLegacyTables({
    user: [{ user_id: 'u-rb', nickname: 'R', role: 'student', created_at: '2026-12-01T00:00:00Z' }],
    daily_goal: [{ user_id: 'u-rb', date: '2027-01-02', minutes: 40, total: 2 }],
  }, flaky), /late write fail/);
  assert.deepEqual(base.get(PERSISTENCE_META_KEY), metaBefore, 'meta/persistence 必须随写失败回滚');
  assert.equal(backing.has(legacyUserKey('u-rb')), false);
  assert.deepEqual(base.get('existing'), { keep: true });

  // 回滚本身失败 -> 必须显式报错而非静默吞掉。
  let failRollback = false;
  const rbFail = {
    get: k => base.get(k),
    set: (k, v) => {
      if (failRollback && k === PERSISTENCE_META_KEY) throw new Error('rollback broken');
      if (k === 'goal/u-rb') { failRollback = true; throw new Error('first write broke'); }
      base.set(k, v);
    },
    delete: k => base.delete(k),
  };
  assert.throws(() => migrateLegacyTables({
    user: [{ user_id: 'u-rb', nickname: 'R', role: 'student', created_at: '2026-12-01T00:00:00Z' }],
    daily_goal: [{ user_id: 'u-rb', date: '2027-01-02', minutes: 40, total: 2 }],
  }, rbFail), /回滚未完全成功/);

  // 同主键内容冲突：显式报告、不部分写入；同输入内完全相同的重复行幂等；旧数据保持原样。
  const conflictBacking = new Map();
  const conflictStore = mapStore(conflictBacking);
  const baseRow = { id: 1, user_id: 'uc', item_id: 'item-a', created_at: '2026-12-01T00:00:00Z', result: 'wrong' };
  migrateLegacyTables({ attempt: [baseRow] }, conflictStore);
  const snapshotBefore = JSON.stringify([...conflictBacking.entries()]);
  let conflictErr = null;
  try {
    migrateLegacyTables({ attempt: [{ ...baseRow, result: 'ok' }] }, conflictStore);
  } catch (e) { conflictErr = e; }
  assert.ok(conflictErr && /主键冲突/.test(conflictErr.message));
  assert.ok(Array.isArray(conflictErr.conflicts) && conflictErr.conflicts.length === 1);
  assert.equal(JSON.stringify([...conflictBacking.entries()]), snapshotBefore);
  // 同批内两个不同内容同 id 也拒绝写入。
  assert.throws(() => migrateLegacyTables({
    attempt: [{ ...baseRow, id: 9 }, { ...baseRow, id: 9, result: 'ok' }],
  }, mapStore(new Map())), /主键冲突/);

  // SQLite 适配器 SAVEPOINT：中途注入失败，整张 demos 表零残留。
  const db = new DatabaseSync(':memory:');
  const sqlKv = sqliteStore(db);
  db.exec('CREATE TABLE audit(k TEXT); CREATE TRIGGER log_write AFTER INSERT ON demos BEGIN INSERT INTO audit VALUES (NEW.id); END');
  let count = 0;
  const wrapped = {
    get: k => sqlKv.get(k),
    set: (k, v) => { sqlKv.set(k, v); if (++count === 2) throw new Error('sql injected fail'); },
    delete: k => sqlKv.delete(k),
    atomic: fn => sqlKv.atomic(fn),
  };
  assert.throws(() => migrateLegacyTables({
    user: [{ user_id: 'u-sql', nickname: 'S', role: 'student', created_at: '2026-12-01T00:00:00Z' }],
  }, wrapped), /sql injected fail/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM demos').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM audit').get().n, 0);
  db.close();
});

test('A07 写后报错也还原失败键，事件唯一键与主键交叉冲突不写入', () => {
  const data = new Map(), store = mapStore(data);
  assert.throws(() => migrateLegacyTables({ user: [{ user_id: 'x' }] }, {
    ...store, set(k, v) { store.set(k, v); if (k === 'settings/x') throw Error('after write'); },
  }), /after write/);
  assert.equal(data.size, 0);
  const event = { id: 1, user_id: 'x', client_event_id: 'a' };
  migrateLegacyTables({ learn_event: [event, { ...event, id: 2, client_event_id: 'b' }] }, store);
  const before = structuredClone(data);
  assert.throws(() => migrateLegacyTables({ learn_event: [{ ...event, id: 2 }] }, store), /主键冲突/);
  assert.deepEqual(data, before);
});
