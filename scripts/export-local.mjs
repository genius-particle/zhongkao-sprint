import { repoRoot } from './paths.mjs';
import { constants, copyFileSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { check, files } from './check.mjs';

const root = repoRoot;

export function exportLocal(name) {
  if (typeof name !== 'string' || !/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(name) ||
      name.endsWith('.') || /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i.test(name)) {
    throw new Error('请提供单个有效目录名，用法为 node scripts/export-local.mjs <目录名>');
  }
  if (realpathSync(process.cwd()) !== root) throw new Error('请在项目根目录运行');
  check(root, true);
  for (const file of files) {
    const source = join(root, file);
    const stat = lstatSync(source);
    if (!stat.isFile() || stat.nlink !== 1 || realpathSync(source) !== source) {
      throw new Error('拒绝导出链接或非普通文件 ' + file);
    }
  }

  const local = join(root, '.local');
  if (!lstatSync(local, { throwIfNoEntry: false })) mkdirSync(local);
  if (!lstatSync(local).isDirectory() || realpathSync(local) !== local) {
    throw new Error('.local 必须是项目内的普通目录');
  }
  const target = join(local, name);
  mkdirSync(target);

  const created = new Set();
  for (const file of files) {
    let parent = target;
    for (const part of file.split('/').slice(0, -1)) {
      parent = join(parent, part);
      if (!created.has(parent)) {
        mkdirSync(parent);
        created.add(parent);
      }
    }
    copyFileSync(join(root, file), join(target, file), constants.COPYFILE_EXCL);
  }
  check(target);
  return target;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const name = process.argv.length === 3 ? process.argv[2] : undefined;
    exportLocal(name);
    console.log('导出并检查通过 .local/' + name);
  } catch (error) {
    console.error(error.code === 'EEXIST' ? '目录或文件已存在，拒绝覆盖' : error.message);
    process.exitCode = 1;
  }
}
