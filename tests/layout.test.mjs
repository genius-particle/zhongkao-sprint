import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { test } from 'node:test';
import { repoPath, repoRoot } from '../scripts/paths.mjs';

function rootScripts(names) {
  return names.filter(name => /\.(?:[cm]?js|jsx)$/i.test(name));
}

function nodeImports(source) {
  const imports = /\b(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)['"\x60]([^'"\x60\r\n]+)['"\x60]/g;
  return [...source.matchAll(imports)].map(match => match[1])
    .filter(name => name.startsWith('node:') || isBuiltin(name));
}

test('根目录不放运行脚本，测试集中在 tests 下', () => {
  assert.deepEqual(rootScripts(readdirSync(repoRoot)), []);
  for (const dir of ['scripts', 'shared', 'catalog', 'papers', 'planner', 'src']) {
    const names = readdirSync(repoPath(dir), { recursive: true });
    assert.deepEqual(names.filter(name => /(?:^|[\\/.])test\.mjs$/.test(name)), [], dir);
  }
});

test('src 不直接导入 Node 内置模块', () => {
  for (const name of readdirSync(repoPath('src'), { recursive: true })) {
    if (!/\.[cm]?[jt]sx?$/.test(name)) continue;
    assert.deepEqual(nodeImports(readFileSync(repoPath('src', name), 'utf8')), [], name);
  }
});

test('目录检查能识别根脚本、静态与动态导入、转出和 require', () => {
  assert.deepEqual(rootScripts(['server.mjs', 'cli.cjs', 'vite.config.ts']), ['server.mjs', 'cli.cjs']);
  assert.deepEqual(nodeImports([
    "import { readFile } from 'node:fs/promises'",
    "import 'node:net'",
    "export * from 'os'",
    "await import('node:child_process')",
    "require('tls')",
    "import { useState } from 'react'",
  ].join('\n')), ['node:fs/promises', 'node:net', 'os', 'node:child_process', 'tls']);
});
