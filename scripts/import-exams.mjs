import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createStagedLessonStore } from '../shared/lessons/staged-lessons.mjs';

export function validateExamPack(manifest, examBindings) {
  const store = createStagedLessonStore(manifest, examBindings);
  const rows = store?.listActiveSummaries() ?? [];
  if (rows.length !== 183 || rows.some(row => !row.originalExam) || store.stats().distinctSlots !== 183
      || new Set(rows.map(row => row.slot.slice(0, row.slot.lastIndexOf('/')))).size !== 9
      || new Set(manifest.entries.map(entry => entry.id)).size !== manifest.entries.length) {
    throw new Error('原卷课片不完整或重复');
  }
}

export function installExams(root, file, expected) {
  const src = realpathSync(file);
  const rel = relative(realpathSync(root), src);
  if (!(isAbsolute(rel) || rel.startsWith('..' + sep)) || !lstatSync(src).isFile()) throw new Error('需要项目外文件');
  const bytes = readFileSync(src);
  if (createHash('sha256').update(bytes).digest('hex') !== expected) throw new Error('清单摘要不符');
  validateExamPack(JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)));
  let dir = root;
  for (const name of ['.local', 'lessons']) {
    dir = join(dir, name);
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) mkdirSync(dir, { mode: 0o700 });
    else if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('挂载目录异常');
  }
  if (readdirSync(dir).length) throw new Error('挂载目录非空');
  writeFileSync(join(dir, 'manifest.json'), bytes, { flag: 'wx', mode: 0o600 });
}

if (import.meta.main) {
  try {
    if (process.argv.length !== 4) throw new Error('参数不符');
    installExams(fileURLToPath(new URL('../', import.meta.url)), resolve(process.argv[2]), process.argv[3]);
    console.log('已在本机挂载 9 卷、183 题。请重启 Node，Worker 需重新构建。');
  } catch {
    console.error('未完成导入。请检查外部清单文件、独立 SHA-256、九卷题面和空挂载目录。');
    process.exitCode = 1;
  }
}
