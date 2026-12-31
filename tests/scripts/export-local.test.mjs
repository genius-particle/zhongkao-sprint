import { repoPath } from '../../scripts/paths.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { check, files, generated } from '../../scripts/check.mjs';
import { exportLocal } from '../../scripts/export-local.mjs';

function fixture(t) {
  mkdirSync(repoPath('.local'), { recursive: true });
  const tmp = mkdtempSync(repoPath('.local/sprint-export-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 12, retryDelay: 150 }));
  const root = join(tmp, '项目');
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    copyFileSync(repoPath(file), join(root, file));
  }
  const run = (...args) => spawnSync(process.execPath, ['scripts/export-local.mjs', ...args], {
    cwd: root, encoding: 'utf8',
  });
  return { root, local: join(root, '.local'), run, tmp };
}

test('只接受单个目录名，拒绝路径、设备名及参数缺失', () => {
  for (const name of [undefined, '', '.', '..', '../x', '..\\x', 'a/b', 'a\\b',
    '/x', 'x:y', 'x.', 'x ', 'CON.txt', 'LPT1', '.git', '.local']) {
    assert.throws(() => exportLocal(name), /单个有效目录名/);
  }
});

test('CLI 精确复制清单，排除 Git、缓存及本地记录，拒绝覆盖', t => {
  const { root, local, run } = fixture(t);
  execFileSync('git', ['init', '-q', root]);
  for (const dir of generated) {
    mkdirSync(join(root, dir));
    writeFileSync(join(root, dir, 'history.json'), '[]');
  }
  const target = join(local, '冲刺-2027');
  const result = run('冲刺-2027');
  assert.equal(result.status, 0, result.stderr);
  check(target);
  for (const file of files) {
    assert.deepEqual(readFileSync(join(target, file)), readFileSync(join(root, file)), file);
  }
  const keep = join(target, 'README.md');
  writeFileSync(keep, 'keep');
  assert.match(run('冲刺-2027').stderr, /拒绝覆盖/);
  assert.equal(readFileSync(keep, 'utf8'), 'keep');
  mkdirSync(join(local, 'empty'));
  assert.match(run('empty').stderr, /拒绝覆盖/);
  assert.deepEqual(readdirSync(join(local, 'empty')), []);
});

test('源目录含额外文件、敏感内容或链接时拒绝导出', t => {
  const { root, local, run, tmp } = fixture(t);
  const extra = join(root, 'src', 'extra');
  writeFileSync(extra, '');
  assert.match(run('extra').stderr, /清单外/);
  unlinkSync(extra);
  const readme = join(root, 'README.md');
  writeFileSync(readme, '\0');
  assert.match(run('binary').stderr, /二进制/);
  assert.equal(existsSync(local), false);
  writeFileSync(readme, 'ok');
  const other = join(tmp, 'other');
  linkSync(readme, other);
  assert.match(run('linked').stderr, /链接/);
  assert.equal(existsSync(local), false);
  unlinkSync(other);
  const result = run('clean');
  assert.equal(result.status, 0, result.stderr);
  check(join(local, 'clean'));
});

test('拒绝通过 .local 或目标目录链接写入外部目录', t => {
  const { local, tmp, run } = fixture(t);
  const outside = join(tmp, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, local, 'junction');
  assert.equal(run('out').status, 1);
  unlinkSync(local);
  mkdirSync(local);
  symlinkSync(outside, join(local, 'out'), 'junction');
  assert.equal(run('out').status, 1);
  assert.deepEqual(readdirSync(outside), []);
});
