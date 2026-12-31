#!/usr/bin/env node
import { repoRoot } from '../paths.mjs';
// 本地发布工具命令行。只使用本仓原创内容与自制素材，发布目录建议
// 放在 .local/releases（生成目录，不入 Git）。命令：
//   build    --id <发布ID> --version <版本> [--source <仓根>] [--dir <发布目录>]
//            [--papers <整卷清单目录>] [--materials <素材目录>]
//   verify   [--id <发布ID>]        缺省核对当前指针指向的发布
//   switch   --id <发布ID>          核对通过后原子切换本地指针
//   rollback                        回退本地指针到上一版本
//   current                         显示当前本地指针
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import contents from '../../catalog/contents.json' with { type: 'json' };
import { itemAssets } from '../../shared/runtime/item-assets.mjs';
import process from 'node:process';
import {
  ReleaseError, canonicalJson, checkReleaseId, collectItems, publishRelease, readPointer,
  rollbackPointer, switchPointer, verifyPointer, verifyRelease,
} from './lib.mjs';


function fail(code, message) {
  throw new ReleaseError(code, message);
}

function readJsonDir(dir, label) {
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat?.isDirectory() || stat.isSymbolicLink()) fail('E_WHITELIST', label + '目录不存在：' + dir);
  const papers = [];
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith('.json')) continue;
    if (!lstatSync(join(dir, name)).isFile()) fail('E_SYMLINK', '整卷清单必须是普通文件');
    let doc;
    try {
      doc = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    } catch {
      fail('E_WHITELIST', label + '文件无法解析：' + name);
    }
    papers.push({ id: name.slice(0, -5), doc });
  }
  return papers;
}

function readMaterialDir(dir) {
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat?.isDirectory() || stat.isSymbolicLink()) fail('E_WHITELIST', '素材目录不存在：' + dir);
  const materials = [];
  const entries = readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const entry of entries) {
    if (entry.isSymbolicLink()) fail('E_SYMLINK', '素材目录含软链：' + entry.name);
    if (!entry.isFile()) fail('E_WHITELIST', '素材目录含子目录：' + entry.name);
    materials.push({ name: entry.name, data: readFileSync(join(dir, entry.name)) });
  }
  return materials;
}

function main(argv) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      id: { type: 'string' },
      version: { type: 'string' },
      dir: { type: 'string' },
      source: { type: 'string' },
      papers: { type: 'string' },
      materials: { type: 'string' },
    },
  });
  const [command] = positionals;
  if (values.id !== undefined) checkReleaseId(values.id);
  const releasesDir = values.dir ? resolve(values.dir) : join(repoRoot, '.local', 'releases');
  if (command === 'build') {
    if (!values.id || !values.version) fail('E_WHITELIST', 'build 需要 --id 与 --version');
    const source = values.source ? resolve(values.source) : repoRoot;
    const { items, topics } = collectItems(source);
    const papers = values.papers ? readJsonDir(resolve(values.papers), '整卷清单') : [];
    const materials = values.materials ? readMaterialDir(resolve(values.materials)) : [];
    if (source === repoRoot && !values.papers) {
      const index = new Map();
      for (const { slot, hasFig, score } of contents) {
        const [subject, year, n] = slot.split('/');
        const id = subject + '-' + year;
        if (!index.has(id)) index.set(id, []);
        index.get(id).push({ number: Number(n), hasFig, score });
      }
      for (const [id, slots] of index) {
        papers.push({ id, doc: { title: id, slots: slots.sort((a, b) => a.number - b.number) } });
      }
    }
    if (source === repoRoot && !values.materials) {
      for (const [path, asset] of itemAssets) {
        if (!items.some(item => item.id === asset.id && item.v === asset.version &&
            item.stem.materials?.some(entry => entry.id === asset.material))) {
          fail('E_BINDING', '素材与题目版本不符');
        }
        materials.push({ name: path.replaceAll('/', '-'), data: Buffer.from(asset.bytes()) });
      }
    }
    const result = publishRelease({
      releasesDir, releaseId: values.id, version: values.version,
      items, topics, papers, materials,
    });
    console.log('已发布 ' + result.releaseId + ' v' + result.version + '：' +
      result.files + ' 个文件，清单摘要 ' + result.manifestSha256.slice(0, 16));
    console.log('下一步：node scripts/release/cli.mjs switch --id ' + result.releaseId);
    return;
  }
  if (command === 'verify') {
    const result = values.id
      ? verifyRelease(join(releasesDir, values.id))
      : verifyPointer(releasesDir).release;
    console.log('核对通过 ' + result.id + ' v' + result.version + '：' + result.files + ' 个文件');
    return;
  }
  if (command === 'switch') {
    if (!values.id) fail('E_WHITELIST', 'switch 需要 --id');
    const result = switchPointer(releasesDir, values.id);
    console.log(result.switched
      ? '本地指针已切换到 ' + result.pointer.release.id + ' v' + result.pointer.release.version
      : '本地指针已在 ' + result.pointer.release.id + '，未重复切换');
    return;
  }
  if (command === 'rollback') {
    const result = rollbackPointer(releasesDir);
    console.log(result.from.id + ' → ' + result.to.id + '：' + result.note +
      '。');
    return;
  }
  if (command === 'current') {
    const pointer = readPointer(releasesDir);
    console.log(pointer ? canonicalJson(pointer) : '暂无本地指针');
    return;
  }
  fail('E_WHITELIST', '未知命令：' + command + '。可用：build verify switch rollback current');
}

try {
  main(process.argv.slice(2));
} catch (error) {
  if (error instanceof ReleaseError) console.error(error.code + ' ' + error.message);
  else console.error('CLI ' + (error?.message ?? String(error)));
  process.exitCode = 1;
}
