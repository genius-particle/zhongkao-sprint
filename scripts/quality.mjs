import { readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { checkItem } from '../catalog/quality.mjs';
import { repoPath } from './paths.mjs';

if (import.meta.main) {
  const files = process.argv.slice(2);
  if (!files.length) {
    for (const dir of ['bank', 'content-v2', 'drills']) {
      const root = repoPath(dir);
      for (const file of readdirSync(root)) if (file.endsWith('.json')) files.push(join(root, file));
    }
  }
  const ids = new Set();
  let local = 0;
  let open = 0;
  for (const path of files) {
    const name = basename(path);
    try {
      let item;
      try {
        item = JSON.parse(readFileSync(path, 'utf8'));
      } catch {
        throw new Error('无法读取或解析题目');
      }
      const warnings = new Set();
      const rights = checkItem(item, warnings);
      for (const warning of warnings) console.warn(name, warning);
      if (name !== item.id + '.json' || ids.has(item.id)) throw new Error('id 题号重复或文件名不符');
      ids.add(item.id);
      if (rights === 'CC-BY-SA-4.0') open++;
      else if (rights === '仅供本地验证') local++;
    } catch (error) {
      console.error(name, error.message);
      process.exitCode = 1;
    }
  }
  console.log('教学检查通过 ' + ids.size + '/' + files.length + '，CC-BY-SA-4.0 ' + open + '，仅供本地验证 ' + local + '，许可待核 ' + (ids.size - local - open) + '。');
}
