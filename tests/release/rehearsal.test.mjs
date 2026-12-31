// 本地发布与迁移演练测试：只用临时目录与合成数据，核对真实指针、清单摘要、迁移表和冒烟结果。
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readPointer, switchPointer, verifyPointer } from '../../scripts/release/lib.mjs';
import {
  deployCandidate, listMigrations, openEnvironment, publishCandidate, readBinding, readVerified,
  rollbackEnvironment, runRehearsalDemo, smokeEnvironment,
} from '../../scripts/release/rehearsal.mjs';

const V1 = { releaseId: 'rel-local-a', version: '1.0.0', appVersion: 'app-1.0.0', text: '甲' };
const V2 = { releaseId: 'rel-local-b', version: '1.1.0', appVersion: 'app-1.1.0', text: '乙' };

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'rehearsal-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function tableExists(dbFile, name) {
  const db = new DatabaseSync(dbFile);
  try {
    return Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
  } finally {
    db.close();
  }
}

test('同号同内容可重试，改题面或版本都拒绝且保留原发布', async t => {
  const env = openEnvironment(workspace(t), 'preview');
  const first = await deployCandidate(env, V1);
  assert.ok(first.ok);
  const file = join(env.releasesDir, V1.releaseId, 'release.json');
  const original = readFileSync(file);
  assert.ok((await deployCandidate(env, V1)).ok);
  for (const change of [{ text: V2.text }, { version: V2.version }]) {
    const result = await deployCandidate(env, { ...V1, ...change });
    assert.equal(result.ok, false);
    assert.equal(result.stage, 'content');
    assert.equal(result.code, 'E_RELEASE_CONFLICT');
    assert.equal(result.liveUnchanged, true);
    assert.deepEqual(readFileSync(file), original);
    assert.equal(verifyPointer(env.releasesDir).release.manifestSha256, first.binding.contentManifestSha256);
  }
});

test('冒烟核对实际指针与本环境绑定，拒绝错版和错误摘要', async t => {
  const env = openEnvironment(workspace(t), 'preview');
  assert.ok((await deployCandidate(env, V1)).ok);
  const { binding } = await deployCandidate(env, V2);
  switchPointer(env.releasesDir, V1.releaseId);
  const mismatch = await smokeEnvironment(env);
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.failedStep, 'site-homepage');
  assert.equal(mismatch.stats.siteHealth, 0);
  switchPointer(env.releasesDir, V2.releaseId);
  for (const change of [{ contentVersion: V1.version }, { contentManifestSha256: '0'.repeat(64) },
    { environment: 'production' }]) {
    writeFileSync(env.bindingFile, JSON.stringify({ ...binding, ...change }));
    assert.equal((await smokeEnvironment(env)).ok, false);
    assert.equal((await smokeEnvironment(env, { binding })).ok, false);
  }
});

test('验证记录损坏或写入失败时，冒烟通过也要恢复原指针与绑定', async t => {
  const env = openEnvironment(workspace(t), 'preview');
  const first = await deployCandidate(env, V1);
  const original = readFileSync(env.verifiedFile, 'utf8');
  for (const text of ['{', '', '[{}]', original]) {
    writeFileSync(env.verifiedFile, text);
    if (text === original) mkdirSync(env.verifiedFile + '.tmp-' + process.pid);
    const result = await deployCandidate(env, V2);
    assert.equal(result.ok, false);
    assert.equal(result.stage, 'verified');
    assert.equal(result.restored, true);
    assert.equal(result.liveUnchanged, true);
    assert.equal(result.stats.siteHealth, 1);
    assert.equal(verifyPointer(env.releasesDir).release.id, V1.releaseId);
    assert.deepEqual(readBinding(env), first.binding);
    assert.equal(readFileSync(env.verifiedFile, 'utf8'), text);
  }
});

test('一键演练入口完成全部场景并清理临时目录', async () => {
  const lines = [];
  const result = await runRehearsalDemo({ log: line => lines.push(line) });
  assert.deepEqual(result, { ok: true, cleaned: true });
  assert.ok(lines.every(line => line.startsWith('[本地模拟] ')));
  assert.ok(lines.some(line => line.includes('未上线')));
});

test('预览与正式迁移库、发布目录和验证记录互不污染', async t => {
  const root = workspace(t);
  const preview = openEnvironment(root, 'preview');
  const production = openEnvironment(root, 'production');
  assert.notEqual(preview.dbFile, production.dbFile);
  assert.notEqual(preview.releasesDir, production.releasesDir);

  const p1 = await deployCandidate(preview, { ...V1, migrationCount: 3 });
  const prod1 = await deployCandidate(production, { ...V1, migrationCount: 2 });
  assert.equal(p1.ok, true);
  assert.equal(prod1.ok, true);
  assert.deepEqual(p1.steps.map(step => step.name), [
    'content', 'migration', 'pointer', 'binding', 'api-health', 'site-homepage', 'site-health',
  ]);
  assert.equal(listMigrations(preview).length, 3);
  assert.equal(listMigrations(production).length, 2);
  assert.equal(tableExists(preview.dbFile, 'rehearsal_release_tag'), true);
  assert.equal(tableExists(production.dbFile, 'rehearsal_release_tag'), false);

  const p2 = await deployCandidate(preview, V2);
  assert.equal(p2.ok, true);
  assert.equal(readPointer(preview.releasesDir).release.id, 'rel-local-b');
  assert.equal(readBinding(preview).appVersion, 'app-1.1.0');
  assert.notEqual(readBinding(preview).contentManifestSha256, readBinding(production).contentManifestSha256);
  assert.equal(readPointer(production.releasesDir).release.id, 'rel-local-a');
  assert.equal(readBinding(production).appVersion, 'app-1.0.0');
  assert.equal(listMigrations(preview).length, 3, '重复迁移保持幂等');
  assert.equal(listMigrations(production).length, 2);
  assert.equal(readVerified(preview).length, 2);
  assert.equal(readVerified(production).length, 1);
  assert.equal(verifyPointer(preview.releasesDir).release.id, 'rel-local-b');
  assert.equal(verifyPointer(production.releasesDir).release.id, 'rel-local-a');
});

test('迁移失败回滚事务内 DDL 与记录，失败即停且不触碰指针、绑定和另一环境', async t => {
  const root = workspace(t);
  const preview = openEnvironment(root, 'preview');
  const production = openEnvironment(root, 'production');
  assert.equal((await deployCandidate(preview, { ...V1, migrationCount: 2 })).ok, true);

  const beforeBinding = readFileSync(preview.bindingFile, 'utf8');
  const failed = await deployCandidate(preview, { ...V2, migrationCount: 3, faults: { migrationFail: true } });
  assert.equal(failed.ok, false);
  assert.equal(failed.stage, 'migration');
  assert.equal(failed.code, 'E_MIGRATION');
  assert.equal(failed.liveUnchanged, true);
  assert.deepEqual(listMigrations(preview), ['001_meta_table', '002_seed_marker']);
  assert.equal(tableExists(preview.dbFile, 'rehearsal_release_tag'), false, '事务回滚后 003 建表不得残留');
  assert.equal(readFileSync(preview.bindingFile, 'utf8'), beforeBinding);
  assert.equal(readPointer(preview.releasesDir).release.id, 'rel-local-a');
  assert.equal(existsSync(production.dbFile), false, '预览迁移失败不得创建或改动正式库');
});

test('损坏内容被真实哈希核对拦截，发布目录存在也不切换', async t => {
  const root = workspace(t);
  const preview = openEnvironment(root, 'preview');
  assert.equal((await deployCandidate(preview, V1)).ok, true);
  const published = publishCandidate(preview, V2);
  const releaseDir = join(preview.releasesDir, published.releaseId);
  const manifest = JSON.parse(readFileSync(join(releaseDir, 'manifest.json'), 'utf8'));
  const shard = join(releaseDir, manifest.files[0].path);
  const original = readFileSync(shard, 'utf8');
  const flipped = (original.startsWith('{') ? '[' : '{') + original.slice(1);
  writeFileSync(shard, flipped);

  const failed = await deployCandidate(preview, V2);
  assert.equal(failed.ok, false);
  assert.equal(failed.stage, 'content');
  assert.equal(failed.code, 'E_HASH', '等长篡改应由 sha256 核对拒绝');
  assert.equal(failed.liveUnchanged, true);
  assert.equal(readPointer(preview.releasesDir).release.id, 'rel-local-a');
  assert.deepEqual(readVerified(preview).map(item => item.releaseId), ['rel-local-a']);
});

test('API 健康失败或版本不符时先停且站点零请求，并还原指针与绑定', async t => {
  const root = workspace(t);
  const preview = openEnvironment(root, 'preview');
  assert.equal((await deployCandidate(preview, V1)).ok, true);

  const apiDown = await deployCandidate(preview, { ...V2, faults: { apiHealthFail: true } });
  assert.equal(apiDown.ok, false);
  assert.equal(apiDown.failedStep, 'api-health');
  assert.deepEqual(apiDown.stats, { api: 1, homepage: 0, siteHealth: 0 });
  assert.equal(apiDown.restored, true);
  assert.equal(apiDown.liveUnchanged, true);
  assert.deepEqual(apiDown.steps.slice(-1).map(step => step.name), ['api-health']);

  const wrongVersion = await deployCandidate(preview, { ...V2, faults: { wrongApiVersion: 'app-wrong-9' } });
  assert.equal(wrongVersion.ok, false);
  assert.equal(wrongVersion.failedStep, 'api-health');
  assert.deepEqual(wrongVersion.stats, { api: 1, homepage: 0, siteHealth: 0 });
  assert.equal(wrongVersion.liveUnchanged, true);
  assert.equal(readPointer(preview.releasesDir).release.id, 'rel-local-a');
  assert.equal(readBinding(preview).appVersion, 'app-1.0.0');
  assert.deepEqual(readVerified(preview).map(item => item.releaseId), ['rel-local-a']);
});

test('首页与站点健康故障时按序停止并还原指针与绑定，恢复后环境健康', async t => {
  const root = workspace(t);
  const preview = openEnvironment(root, 'preview');
  assert.equal((await deployCandidate(preview, V1)).ok, true);

  for (const [faults, expectedStep, expectedStats] of [
    [{ homepageFail: true }, 'site-homepage', { api: 1, homepage: 1, siteHealth: 0 }],
    [{ wrongHomepageVersion: 'app-wrong-2' }, 'site-homepage', { api: 1, homepage: 1, siteHealth: 0 }],
    [{ wrongHomepageManifest: true }, 'site-homepage', { api: 1, homepage: 1, siteHealth: 0 }],
    [{ siteHealthFail: true }, 'site-health', { api: 1, homepage: 1, siteHealth: 1 }],
  ]) {
    const failed = await deployCandidate(preview, { ...V2, faults });
    assert.equal(failed.ok, false);
    assert.equal(failed.failedStep, expectedStep);
    assert.deepEqual(failed.stats, expectedStats);
    assert.equal(failed.restored, true);
    assert.equal(failed.liveUnchanged, true);
    assert.equal(readPointer(preview.releasesDir).release.id, 'rel-local-a');
    assert.equal(verifyPointer(preview.releasesDir).release.id, 'rel-local-a');
    assert.equal(readBinding(preview).appVersion, 'app-1.0.0');
    assert.deepEqual(readVerified(preview).map(item => item.releaseId), ['rel-local-a']);
  }
  const healthy = await smokeEnvironment(preview);
  assert.equal(healthy.ok, true);
  assert.deepEqual(healthy.steps.map(step => step.name), ['api-health', 'site-homepage', 'site-health']);
});

test('正常升级、回滚前健康、正常回滚恢复配套应用版本与内容清单', async t => {
  const root = workspace(t);
  const preview = openEnvironment(root, 'preview');
  const first = await deployCandidate(preview, V1);
  assert.equal(first.ok, true);
  const firstSha = first.binding.contentManifestSha256;
  assert.equal((await deployCandidate(preview, V2)).ok, true);

  const failedRollback = await rollbackEnvironment(preview, { faults: { homepageFail: true } });
  assert.equal(failedRollback.ok, false);
  assert.equal(failedRollback.failedStep, 'site-homepage');
  assert.equal(failedRollback.liveUnchanged, true);
  assert.equal(readPointer(preview.releasesDir).release.id, 'rel-local-b');
  assert.equal(readBinding(preview).appVersion, 'app-1.1.0');

  const rolledBack = await rollbackEnvironment(preview);
  assert.equal(rolledBack.ok, true);
  assert.deepEqual([rolledBack.from, rolledBack.to], ['rel-local-b', 'rel-local-a']);
  assert.equal(readBinding(preview).appVersion, 'app-1.0.0');
  assert.equal(readBinding(preview).contentManifestSha256, firstSha);
  assert.equal(verifyPointer(preview.releasesDir).release.id, 'rel-local-a');
  const smoke = await smokeEnvironment(preview);
  assert.equal(smoke.ok, true);
  assert.ok(smoke.steps.every(step => step.ok));
});

test('拒绝退回未在本环境验证的旧发布，也不借用预览环境的验证结论', async t => {
  const root = workspace(t);
  const preview = openEnvironment(root, 'preview');
  const production = openEnvironment(root, 'production');

  // 预览已验证 rel-local-a；正式目录里虽有该发布文件，但正式从未部署验证过它。
  assert.equal((await deployCandidate(preview, V1)).ok, true);
  assert.equal((await publishCandidate(production, V1)).releaseId, 'rel-local-a');
  assert.deepEqual(readVerified(production), []);

  // 用真实 switchPointer 在正式环境形成 from=rel-local-a 的指针历史，再升级正式到自有已验证版本。
  switchPointer(production.releasesDir, 'rel-local-a');
  assert.equal((await deployCandidate(production, V2)).ok, true);

  const cross = await rollbackEnvironment(production);
  assert.equal(cross.ok, false);
  assert.equal(cross.code, 'E_UNVERIFIED_TARGET');
  assert.equal(cross.liveUnchanged, true);
  assert.equal(readPointer(production.releasesDir).release.id, 'rel-local-b');
  assert.equal(readPointer(preview.releasesDir).release.id, 'rel-local-a');
});

test('已验证旧发布文件事后损坏时拒绝回滚且指针保持不动', async t => {
  const root = workspace(t);
  const preview = openEnvironment(root, 'preview');
  assert.equal((await deployCandidate(preview, V1)).ok, true);
  assert.equal((await deployCandidate(preview, V2)).ok, true);

  const manifest = JSON.parse(readFileSync(join(preview.releasesDir, V1.releaseId, 'manifest.json'), 'utf8'));
  writeFileSync(join(preview.releasesDir, V1.releaseId, manifest.files[0].path), 'broken');
  const result = await rollbackEnvironment(preview);
  assert.equal(result.ok, false);
  assert.ok(['E_HASH', 'E_SIZE'].includes(result.code));
  assert.equal(result.liveUnchanged, true);
  assert.equal(readPointer(preview.releasesDir).release.id, 'rel-local-b');
});

test('绑定、验证记录与指针历史的短暂占用重试后真实文件一致', async t => {
  const env = openEnvironment(workspace(t), 'preview');
  assert.ok((await deployCandidate(env, V1)).ok);
  const pointerFile = join(env.releasesDir, 'current.json');
  const flaky = {
    [env.bindingFile]: ['EPERM', 'EPERM'],
    [env.verifiedFile]: ['EACCES', 'EACCES'],
    [pointerFile]: ['EBUSY', 'EBUSY'],
  };
  const hits = {};
  const result = await deployCandidate(env, V2, {
    renameImpl: (from, to) => {
      if (to in flaky) hits[to] = (hits[to] || 0) + 1;
      const queue = flaky[to];
      if (queue?.length) {
        const error = new Error('短暂占用');
        error.code = queue.shift();
        throw error;
      }
      renameSync(from, to);
    },
  });
  assert.equal(result.ok, true);
  assert.equal(hits[env.bindingFile], 3);
  assert.equal(hits[env.verifiedFile], 3);
  assert.equal(hits[pointerFile], 3);

  const bindingOnDisk = JSON.parse(readFileSync(env.bindingFile, 'utf8'));
  const pointerOnDisk = JSON.parse(readFileSync(pointerFile, 'utf8'));
  const historyOnDisk = JSON.parse(readFileSync(join(env.releasesDir, 'history.json'), 'utf8'));
  const verifiedOnDisk = JSON.parse(readFileSync(env.verifiedFile, 'utf8'));
  assert.equal(pointerOnDisk.release.id, V2.releaseId);
  assert.equal(bindingOnDisk.releaseId, pointerOnDisk.release.id);
  assert.equal(bindingOnDisk.contentManifestSha256, pointerOnDisk.manifest.sha256);
  assert.equal(historyOnDisk.at(-1).to.id, V2.releaseId);
  assert.ok(verifiedOnDisk.some(row =>
    row.releaseId === V2.releaseId && row.manifestSha256 === pointerOnDisk.manifest.sha256));
  assert.equal(verifyPointer(env.releasesDir).release.id, V2.releaseId);
  assert.deepEqual(readdirSync(env.envDir).filter(name => name.includes('.tmp-')), []);
  assert.deepEqual(readdirSync(env.releasesDir).filter(name => name.includes('.tmp-')), []);
});

test('冒烟失败回切遇到历史与绑定短暂占用时重试成功且现场一致', async t => {
  const env = openEnvironment(workspace(t), 'preview');
  assert.ok((await deployCandidate(env, V1)).ok);
  assert.ok((await deployCandidate(env, V2)).ok);

  const historyFile = join(env.releasesDir, 'history.json');
  let historyHits = 0;
  let bindingHits = 0;
  const failed = await deployCandidate(env, {
    releaseId: 'rel-local-c', version: '1.2.0', appVersion: 'app-1.2.0', text: '丙',
    faults: { homepageFail: true },
  }, {
    renameImpl: (from, to) => {
      if (to === historyFile && historyHits < 2) {
        historyHits++;
        const error = new Error('短暂占用');
        error.code = 'EPERM';
        throw error;
      }
      if (to === env.bindingFile && bindingHits < 1) {
        bindingHits++;
        const error = new Error('短暂占用');
        error.code = 'EBUSY';
        throw error;
      }
      renameSync(from, to);
    },
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.stage, 'smoke');
  assert.equal(failed.restored, true);
  assert.equal(failed.liveUnchanged, true);
  assert.ok(historyHits >= 2);
  assert.ok(bindingHits >= 1);

  const pointerOnDisk = JSON.parse(readFileSync(join(env.releasesDir, 'current.json'), 'utf8'));
  const bindingOnDisk = JSON.parse(readFileSync(env.bindingFile, 'utf8'));
  const historyOnDisk = JSON.parse(readFileSync(historyFile, 'utf8'));
  assert.ok(Array.isArray(historyOnDisk));
  assert.equal(pointerOnDisk.release.id, V2.releaseId);
  assert.equal(bindingOnDisk.releaseId, V2.releaseId);
  assert.equal(bindingOnDisk.appVersion, V2.appVersion);
  assert.equal(bindingOnDisk.contentManifestSha256, pointerOnDisk.manifest.sha256);
  assert.deepEqual(readBinding(env), bindingOnDisk);
  assert.equal(verifyPointer(env.releasesDir).release.manifestSha256, bindingOnDisk.contentManifestSha256);
  assert.deepEqual(readdirSync(env.envDir).filter(name => name.includes('.tmp-')), []);
  assert.deepEqual(readdirSync(env.releasesDir).filter(name => name.includes('.tmp-')), []);
});

test('验证记录与绑定持续占用或不可重试失败时保留原文件并清理本次临时文件', async t => {
  const env = openEnvironment(workspace(t), 'preview');
  assert.ok((await deployCandidate(env, V1)).ok);
  const verifiedBefore = readFileSync(env.verifiedFile, 'utf8');
  const bindingBefore = readFileSync(env.bindingFile, 'utf8');

  let verifiedCalls = 0;
  const busyVerified = await deployCandidate(env, V2, {
    renameImpl: (from, to) => {
      if (to === env.verifiedFile) {
        verifiedCalls++;
        const error = new Error('持续占用');
        error.code = 'EBUSY';
        throw error;
      }
      renameSync(from, to);
    },
  });
  assert.equal(busyVerified.ok, false);
  assert.equal(busyVerified.stage, 'verified');
  assert.equal(busyVerified.restored, true);
  assert.equal(busyVerified.liveUnchanged, true);
  assert.equal(verifiedCalls, 6);
  assert.equal(readFileSync(env.verifiedFile, 'utf8'), verifiedBefore);
  assert.equal(readFileSync(env.bindingFile, 'utf8'), bindingBefore);
  assert.equal(verifyPointer(env.releasesDir).release.id, V1.releaseId);
  assert.deepEqual(readdirSync(env.envDir).filter(name => name.includes('.tmp-')), []);

  let bindingCalls = 0;
  const brokenBinding = await deployCandidate(env, V2, {
    renameImpl: (from, to) => {
      if (to === env.bindingFile) {
        bindingCalls++;
        const error = new Error('不可重试输入输出故障');
        error.code = 'EIO';
        throw error;
      }
      renameSync(from, to);
    },
  });
  assert.equal(brokenBinding.ok, false);
  assert.equal(brokenBinding.stage, 'pointer');
  assert.equal(brokenBinding.code, 'EIO');
  assert.equal(brokenBinding.liveUnchanged, true);
  assert.equal(bindingCalls, 1);
  assert.equal(readFileSync(env.bindingFile, 'utf8'), bindingBefore);
  assert.equal(verifyPointer(env.releasesDir).release.id, V1.releaseId);
  assert.deepEqual(readdirSync(env.envDir).filter(name => name.includes('.tmp-')), []);
});

test('预先存在的同名临时冲突文件不被覆盖或删除', async t => {
  const env = openEnvironment(workspace(t), 'preview');
  assert.ok((await deployCandidate(env, V1)).ok);
  const verifiedBefore = readFileSync(env.verifiedFile, 'utf8');
  const conflict = env.verifiedFile + '.tmp-' + process.pid;
  writeFileSync(conflict, 'conflict-sentinel', { flag: 'wx' });

  const result = await deployCandidate(env, V2);
  assert.equal(result.ok, false);
  assert.equal(result.stage, 'verified');
  assert.equal(result.liveUnchanged, true);
  assert.equal(readFileSync(conflict, 'utf8'), 'conflict-sentinel');
  assert.equal(readFileSync(env.verifiedFile, 'utf8'), verifiedBefore);
  assert.equal(verifyPointer(env.releasesDir).release.id, V1.releaseId);
  assert.deepEqual(readVerified(env).map(row => row.releaseId), [V1.releaseId]);
});
