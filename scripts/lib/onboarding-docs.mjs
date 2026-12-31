// 受管指令文件的契约：两种 3000 tokens 预算、关键约束、技能入口语气与命令、路径引用核对。
// 由 scripts/check.mjs 在清单检查与导出前强制；负例与正例见 tests/scripts/onboarding.test.mjs。
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const tokenBudget = 3000;

const cjkRe = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

// 与参考实现一致的两种估算：字符数除四，中文按 1.5 倍加权。
export function estimateTokens(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const cjk = (source.match(cjkRe) ?? []).length;
  return {
    chars: source.length,
    div4: Math.ceil(source.length / 4),
    weighted: Math.ceil(cjk * 1.5 + (source.length - cjk) / 4),
  };
}

// BOM 与 CRLF 换行视为等价，与 THIRD_PARTY_NOTICES 摘要的归一口径一致。
export function normalizeDocText(raw) {
  const text = typeof raw === 'string' ? raw : raw.toString('utf8');
  return text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

// AGENTS.md 不得缺失的关键约束；放宽或删改任一条即视为弱化。
export const requiredAgentsSnippets = Object.freeze([
  '## 六项安全基线',
  '不部署',
  '不调用产品模型',
  '只追加',
  '学档隔离',
  '私有响应不缓存',
  'requestId',
  '无支付模块',
  '.local/.dev.vars',
  '.agents/skills/content-change/SKILL.md',
  '.agents/skills/dual-host-check/SKILL.md',
  'node scripts/check.mjs',
]);

const fileRefRe = /(?<![\w@./-])([\w@][\w@./-]*\.(?:mjs|cjs|json|md|tsx?|ya?ml|html|css|webmanifest))(?![\w@./-])/g;
const dirRefRe = /(?<![\w@./-])([\w@][\w@./-]*\/)(?![\w@./-])/g;
const nodeCmdRe = /(?:^|[\s;&|(])(?:node)\s+(?:--[\w-]+\s+)*([\w@./-]+\.(?:mjs|cjs))(?=\s|$)/g;
const pmCmdRe = /(?:^|[\s;&|(])(?:pnpm|npm)\s+(?:run\s+)?([a-z][\w:.-]*)(?=\s|$)/gi;
const packageManagerBuiltins = new Set([
  'install', 'exec', 'run', 'dlx', 'create', 'init', 'add', 'remove', 'update', 'outdated',
  'link', 'ci', 'list', 'why', 'store', 'rebuild', 'env', 'setup', 'bin', 'config', 'help',
]);

// 把薄入口目录与相对引用合成 posix 相对路径，越过仓库根的 .. 标记为越界。
function posixResolve(fromDir, ref) {
  const stack = fromDir === '' ? [] : fromDir.split('/');
  let escaped = false;
  for (const seg of ref.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length) stack.pop();
      else escaped = true;
    } else {
      stack.push(seg);
    }
  }
  return escaped ? '..' + stack.join('/') : stack.join('/');
}

function codeSpans(source) {
  const spans = new Set();
  for (const match of source.matchAll(/```[^\n]*\n([\s\S]*?)\n```/g)) spans.add(match[1]);
  for (const match of source.matchAll(/`([^`\n]+)`/g)) spans.add(match[1]);
  return spans;
}

function refExists(root, ref, kind, label) {
  const stat = lstatSync(join(root, ref), { throwIfNoEntry: false });
  if (kind === 'dir' ? stat?.isDirectory() : stat?.isFile()) return;
  throw new Error(label + ' 引用的' + (kind === 'dir' ? '目录' : '文件') + '不存在：' + ref);
}

// 只核对反引号代码段与围栏代码块里的仓库相对路径、node 脚本与包脚本。
// 根目录缺 package.json 时视为非项目根（如微型夹具），跳过引用核对。
export function validateDocRefs(text, root, label) {
  if (!root) return;
  if (!lstatSync(join(root, 'package.json'), { throwIfNoEntry: false })?.isFile()) return;
  const source = normalizeDocText(text);
  const scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts ?? {};
  for (const span of codeSpans(source)) {
    for (const match of span.matchAll(fileRefRe)) refExists(root, match[1], 'file', label);
    for (const match of span.matchAll(dirRefRe)) refExists(root, match[1], 'dir', label);
    for (const match of span.matchAll(nodeCmdRe)) refExists(root, match[1], 'file', label);
    for (const match of span.matchAll(pmCmdRe)) {
      const name = match[1];
      if (packageManagerBuiltins.has(name)) continue;
      if (!(name in scripts)) throw new Error(label + ' 引用的包脚本不存在：' + name);
    }
  }
}

export function validateAgentsDoc(text, root, label = 'AGENTS.md') {
  const source = normalizeDocText(text);
  const tokens = estimateTokens(source);
  if (tokens.div4 > tokenBudget || tokens.weighted > tokenBudget) {
    throw new Error(label + ' 超出 ' + tokenBudget + ' tokens 预算（div4=' + tokens.div4 + '，weighted=' + tokens.weighted + '）');
  }
  for (const snippet of requiredAgentsSnippets) {
    if (!source.includes(snippet)) throw new Error(label + ' 缺少关键约束：' + snippet);
  }
  for (const line of source.split('\n')) {
    if (line.includes('.agents/skills/') && !/必须|先读/.test(line)) {
      throw new Error(label + ' 的技能入口指令必须保持必须先读的语气：' + line.trim());
    }
  }
  validateDocRefs(source, root, label);
}

export function validateClaudeEntrypoint(text, label = 'CLAUDE.md') {
  const firstLine = normalizeDocText(text).split('\n', 1)[0];
  if (firstLine !== '@AGENTS.md') {
    throw new Error(label + ' 首行必须严格为 @AGENTS.md，当前为 ' + JSON.stringify(firstLine));
  }
}

export function validateClaudeSkillStub(text, name, label, root) {
  const source = normalizeDocText(text);
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!new RegExp('^name:\\s*' + escaped + '\\s*$', 'm').test(source)) {
    throw new Error(label + ' 的 frontmatter name 必须为 ' + name);
  }
  const canonical = '.agents/skills/' + name + '/SKILL.md';
  const dir = label.split(/[\\/]/).slice(0, -1).join('/');
  const refs = new Set();
  for (const match of source.matchAll(/`([^`\n]+)`/g)) {
    const ref = match[1].trim();
    if (/\.md$/i.test(ref)) refs.add(ref);
  }
  for (const match of source.matchAll(/\]\(([^)\s]+)\)/g)) refs.add(match[1].trim());
  if (!refs.size) throw new Error(label + ' 必须以可从本文件目录解析的相对路径引用正文 ' + canonical);
  for (const ref of refs) {
    if (ref.startsWith('/') || /^[a-z]:/i.test(ref)) {
      throw new Error(label + ' 必须以相对路径引用正文，当前为 ' + ref);
    }
    const resolved = posixResolve(dir, ref);
    if (resolved !== canonical) {
      throw new Error(label + ' 从本文件目录解析 ' + ref + ' 得到 ' + (resolved || '仓库根') + '，必须严格等于 ' + canonical);
    }
    // root 缺省时由清单检查的 missing 机制保障正文存在，调用方传 root 时在此直接验证。
    if (root) {
      const stat = lstatSync(join(root, canonical), { throwIfNoEntry: false });
      if (!stat?.isFile()) throw new Error(label + ' 引用的正文不存在：' + canonical);
    }
  }
}
