import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { repoPath, repoRoot } from '../../scripts/paths.mjs';
import {
  estimateTokens, normalizeDocText, requiredAgentsSnippets, tokenBudget,
  validateAgentsDoc, validateClaudeEntrypoint, validateClaudeSkillStub, validateDocRefs,
} from '../../scripts/lib/onboarding-docs.mjs';
import { check, files } from '../../scripts/check.mjs';
import { checkNode } from '../../scripts/check-node.mjs';
import { buildIcons } from '../../scripts/generate-pwa-icons.mjs';
import { activities } from '../../shared/runtime/activities.mjs';

test('两个 CI 任务安装依赖前都检查 Node.js 下限，保留横屏验收入口', () => {
  for (const version of ['23.99.0', '24.0.0', '24.12.99']) {
    assert.throws(() => checkNode(version), /24\.13\.0/);
  }
  for (const version of ['24.13.0', '24.13.1', '25.0.0']) checkNode(version);
  const ci = readFileSync(repoPath('.gitea/workflows/ci.yml'), 'utf8');
  const jobs = ci.split('container: node:24-trixie').slice(1);
  assert.equal(jobs.length, 2);
  for (const job of jobs) assert.match(job, /run: node scripts\/check-node\.mjs\s+- run: npx .* install /);
  const { scripts } = JSON.parse(readFileSync(repoPath('package.json'), 'utf8'));
  assert.equal(scripts['browser:landscape'], 'node scripts/browser/first-draft.mjs');
  assert.equal(scripts['browser:landscape'], scripts['first-draft:check']);
  assert.equal(scripts['browser:public'], 'node scripts/browser/public-smoke.mjs');
});

const workspaceStep = '      - run: git config --global --add safe.directory "$GITHUB_WORKSPACE"';

test('GitHub CI 固定只读检出与 Node 版本，仅信任当前工作区，保留两组冻结安装及检查', () => {
  const readWorkflow = host => readFileSync(repoPath('.' + host + '/workflows/ci.yml'), 'utf8').replaceAll('\r\n', '\n');
  const github = readWorkflow('github');
  const gitea = readWorkflow('gitea');
  verifyWorkflow(github, gitea);
  const lines = github.split('\n');
  for (const [index, line] of lines.entries()) {
    if (line !== workspaceStep) continue;
    for (const replacement of [[], [line, line], [line.replace('$GITHUB_WORKSPACE', '*')]]) {
      const changed = lines.toSpliced(index, 1, ...replacement).join('\n');
      assert.throws(() => verifyWorkflow(changed, gitea), assert.AssertionError);
    }
  }
  for (const [before, after] of [
    ['contents: read', 'contents: write'],
    ['persist-credentials: false', 'persist-credentials: true'],
    ['3d3c42e5aac5ba805825da76410c181273ba90b1', 'v7'],
    ['--frozen-lockfile', '--no-frozen-lockfile'],
    ['budget:check', 'publish'],
    ['exec playwright-core', 'dlx playwright-core'],
    ['browser:public', 'browser:full'],
    ['browser:public', 'deploy'],
  ]) {
    assert.throws(() => verifyWorkflow(github.replace(before, after), gitea), assert.AssertionError);
  }
});

function verifyWorkflow(github, gitea) {
  const jobs = github.split('    container: node:24.13.0-trixie\n');
  assert.equal(jobs.length, 3);
  assert.doesNotMatch(jobs[0], /safe\.directory/i);
  assert.ok(jobs[0].includes('\non: [push, pull_request]\npermissions:\n  contents: read\njobs:\n'));
  for (const job of jobs.slice(1)) {
    const steps = job.split('    steps:\n')[1].split('\n');
    assert.deepEqual(steps.slice(0, 5), [
      '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
      '        with:',
      '          persist-credentials: false',
      workspaceStep,
      '      - run: node scripts/check-node.mjs',
    ]);
    assert.equal(job.match(/safe\.directory/gi)?.length, 1);
    assert.match(steps[5].trim(), /^- run: npx --yes pnpm@10\.34\.5 install (?:--prod )?--frozen-lockfile --ignore-scripts$/);
  }
  const commands = text => text.split('\n').filter(line => line.startsWith('      - run: '));
  assert.deepEqual(commands(github).filter(line => line !== workspaceStep), [
    ...commands(gitea),
    '      - run: npx --yes pnpm@10.34.5 exec playwright-core install --with-deps chromium',
    '      - run: npx --yes pnpm@10.34.5 browser:public',
  ]);
  assert.equal(github.match(/- uses:/g)?.length, 2);
  assert.doesNotMatch(github, /write|secrets|pull_request_target|publish|deploy|run: [|>]/i);
}

const managedDocs = ['AGENTS.md', 'CLAUDE.md'];
const skillDocs = [
  '.agents/skills/content-change/SKILL.md',
  '.agents/skills/dual-host-check/SKILL.md',
  '.claude/skills/content-change/SKILL.md',
  '.claude/skills/dual-host-check/SKILL.md',
];

function fixture(t) {
  mkdirSync(repoPath('.local'), { recursive: true });
  const tmp = mkdtempSync(repoPath('.local/sprint-onb-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 12, retryDelay: 150 }));
  return tmp;
}

function copyManaged(root) {
  for (const name of managedDocs) copyFileSync(repoPath(name), join(root, name));
}

test('新增说明与辅助检查模块全部登记进清单', () => {
  for (const name of [...managedDocs, ...skillDocs,
    'LICENSE', 'CONTENT-LICENSE.md', 'STUDY.md', 'CONTRIBUTING.md', 'SECURITY.md', '.github/workflows/ci.yml',
    'scripts/check-node.mjs', 'scripts/lib/route-tree.mjs',
    'scripts/lib/onboarding-docs.mjs', 'tests/scripts/onboarding.test.mjs']) {
    assert.ok(files.has(name), name);
  }
});

test('许可文本仅接受固定原文和换行差异，协议链接不放行到其他文档', t => {
  const root = fixture(t);
  copyManaged(root);
  const url = 'https:' + '//creativecommons.org/licenses/by-sa/4.0/';
  for (const name of ['LICENSE', 'CONTENT-LICENSE.md']) {
    const path = join(root, name);
    const text = readFileSync(repoPath(name), 'utf8').replaceAll('\r\n', '\n');
    if (name === 'LICENSE') assert.ok(text.includes('Copyright (c) 2026 Zhongkao Sprint contributors'));
    else assert.ok(text.includes(url));
    for (const bad of [text + '改动', Buffer.concat([Buffer.from(text), Buffer.from([0xff])])]) {
      writeFileSync(path, bad);
      assert.throws(() => check(root), /许可声明摘要不匹配/);
    }
    writeFileSync(path, text.replaceAll('\n', '\r\n'));
    assert.throws(() => check(root), /缺少/);
  }
  writeFileSync(join(root, 'README.md'), url);
  assert.throws(() => check(root), /README.md 可能包含外部地址/);
});

const readText = name => readFileSync(repoPath(name), 'utf8');
const readJson = name => JSON.parse(readText(name));

test('教学许可列明开放材料、署名及排除范围，入口文档同步', () => {
  const license = readText('CONTENT-LICENSE.md');
  const [open, excluded] = license.split('## 排除范围');
  for (const path of [
    'STUDY.md', 'catalog/paper-practice.json', 'papers/physics-samples.json', 'papers/chemistry-samples.json',
    'papers/math-steps.json', 'papers/math.mjs', 'shared/runtime/activities.mjs', 'src/PointState.tsx',
    'catalog/lessons.json', 'catalog/concepts.json', 'shared/runtime/item-assets.mjs', 'shared/runtime/bank-graphs.mjs',
    'src/Knowledge.tsx', 'src/StudyPage.tsx',
  ]) {
    assert.ok(files.has(path) && open.includes(path), path);
  }
  assert.match(open, /默认署名为 Zhongkao Sprint contributors.*保留原署名/);
  assert.match(open, /混合文件.*原创教学表达.*渲染.*MIT/);
  assert.match(open, /第三条仅作整理.*不主张上游标题或正文为原创/);
  assert.match(open, /不授予上游作品的访问权或分发许可/);
  assert.match(open, /绿色上升箭头和四个导航图标.*CC BY-SA 4\.0.*不授予商标权/);
  assert.match(excluded, /事实本身、资料名称和上游内容不主张独占权.*不对上游作品再许可/);
  for (const term of ['历年原卷', '私有课片与解析', '第三方标识', '第三方权利', '商标权', '其他未登记内容']) {
    assert.ok(excluded.includes(term), term);
  }
  for (const path of ['CONTENT-LICENSE.md', 'README.md', 'NOTICE.md', 'catalog/README.md']) {
    const text = path === 'CONTENT-LICENSE.md' ? open : readText(path);
    for (const term of ['CC BY-SA 4.0', '183 个题位', '自编样例', '20 讲', '387 条考点说明',
      '目录索引', '卷面索引', '挂载', '参考映射', '原创选择与编排', '资讯标题表达', '绿色上升箭头', '四个导航图标',
      '默认署名为 Zhongkao Sprint contributors', '保留原署名', '商标权']) {
      assert.ok(text.includes(term), path + ' ' + term);
    }
    if (path !== 'catalog/README.md') {
      for (const term of ['223 道', '错题订正指南', '10 个动手实验', '3 道自测']) {
        assert.ok(text.includes(term), path + ' ' + term);
      }
    }
    assert.doesNotMatch(text, /额外样例.*待核/);
    assert.doesNotMatch(text, /排除与待核|尚不能随整仓分发|(?:目录索引|资讯|图标).*待核/);
  }
});

test('真题附件独立说明与各入口一致，明确第三方权利边界', () => {
  const license = readText('CONTENT-LICENSE.md').split('## 真题附件独立许可说明')[1];
  assert.match(license, /不扩大第三方权利许可范围/);
  for (const path of ['CONTENT-LICENSE.md', 'NOTICE.md', 'README.md']) {
    assert.match(readText(path), /不提供整卷 PDF/, path);
  }
  assert.match(license, /papers\/originals\/index\.json/);
  for (const path of ['CONTENT-LICENSE.md', 'NOTICE.md', 'README.md', 'AGENTS.md']) {
    const doc = readText(path);
    for (const term of ['GitHub', '公开分发', '来源平台', '183 份原解析', '103 张', '228 张', 'papers/originals/']) {
      assert.ok(doc.includes(term), path + ' ' + term);
    }
    assert.doesNotMatch(doc, /默认不含原题图文|未暂存时保持默认空内容|未收录原题图文/);
  }
});

test('新增自有内容沿用开放许可，外来材料和来源不明的材料不能套用默认值', () => {
  for (const path of ['CONTENT-LICENSE.md', 'CONTRIBUTING.md', '.agents/skills/content-change/SKILL.md']) {
    const text = readText(path);
    assert.match(text, /项目自有内容与图稿统一沿用 CC BY-SA 4\.0，无需逐次征询/, path);
    assert.match(text, /逐件核对作者、来源、取材依据和权利依据.*保留原署名/, path);
    assert.match(text, /外来材料须另核授权.*来源或权利不明时不收录/, path);
    assert.match(text, /不得.*默认值/, path);
  }
  for (const path of ['catalog/README.md', '.agents/skills/content-change/SKILL.md', 'SPEC.md']) {
    assert.match(readText(path), /不能通过清单检查或导出.*核对来源和权利依据.*source\.license.*不得从默认值/, path);
  }
});

// 同一路径可同时登记项目编排和参考索引，只比对数量栏，不固定说明措辞。
function registration() {
  const [open] = readText('CONTENT-LICENSE.md').split('## 排除范围');
  const [, tables] = open.split('## 逐路径登记');
  assert.match(tables, /以下各表均属 CC BY-SA 4\.0 开放清单/);
  const rows = [...tables.matchAll(/^\| `([^`]+)` \| ([^|]+) \| (.+) \|\r?$/gm)];
  return (path, ...expected) => {
    assert.ok(files.has(path), path);
    const matches = rows.filter(row => row[1] === path);
    assert.deepEqual(matches.flatMap(row => row[2].match(/\d+/g).map(Number)), expected, path);
    return matches.map(row => row[3]).join('\n');
  };
}

test('开放登记与目录、卷面、挂载、参考索引和资讯一致', () => {
  const verify = registration();
  const subjects = readJson('catalog/subjects.json');
  verify('catalog/subjects.json', subjects.length, subjects.flatMap(s => s.volumes).length);
  const topics = readJson('catalog/topics.json');
  const relations = verify('catalog/topics.json', topics.length);
  assert.deepEqual(relations.match(/\d+/g).map(Number),
    ['pre', 'unlocks', 'auxiliary'].map(key => topics.flatMap(topic => topic[key] ?? []).length));
  const contents = readJson('catalog/contents.json');
  const papers = new Set(contents.map(row => row.slot.split('/').slice(0, 2).join('/')));
  const resources = verify('catalog/contents.json', papers.size, contents.length, new Set(contents.flatMap(row => row.items)).size);
  const exceptions = contents.filter(row => row.items.length !== 1).sort((a, b) => a.items.length - b.items.length);
  assert.deepEqual(exceptions.map(row => row.items.length), [0, 2]);
  assert.deepEqual([...resources.matchAll(/`([^`]+)`/g)].map(match => match[1]), exceptions.map(row => row.slot));
  const mounts = readJson('catalog/mounts.json');
  const local = mounts.flatMap(row => row.items);
  const references = mounts.flatMap(row => row.references);
  const distinct = new Set(references);
  const { published, replacements, unmounted } = readJson('catalog/manifest.json');
  assert.deepEqual(local.sort(), published.toSorted());
  verify('catalog/mounts.json', new Set(mounts.map(row => row.topic)).size,
    mounts.filter(row => row.items.length).length, local.length, mounts.filter(row => row.references.length).length,
    references.length, distinct.size, published.filter(id => distinct.has(id)).length);
  verify('catalog/manifest.json', published.length, replacements.length, unmounted.length);
  const tags = Object.values(readJson('catalog/exam-tags.json'));
  const count = key => tags.reduce((sum, subject) => sum + Object.keys(subject[key]).length, 0);
  verify('catalog/exam-tags.json', tags.length, count('selfTests'), count('domains'),
    count('figDefaultOpen'), count('books'), count('groups'));
  verify('catalog/slices.json', readJson('catalog/slices.json').length);
  const titles = readJson('catalog/news.json').groups.flatMap(group => group.titles);
  const news = verify('catalog/news.json', titles.length);
  assert.deepEqual([...news.matchAll(/《([^》]+)》/g)].map(match => match[1]), titles);
  for (const path of ['README.md', 'NOTICE.md', 'catalog/README.md']) {
    const prefix = path === 'catalog/README.md' ? '../' : '';
    assert.ok(readText(path).includes('](' + prefix + 'CONTENT-LICENSE.md#逐路径登记)'), path);
  }
});

test('开放登记覆盖生成图标、共用的站内标志和导航图标', () => {
  const verify = registration();
  const icons = buildIcons();
  assert.deepEqual(readdirSync(repoPath('public/icons')).sort(), Object.keys(icons).sort());
  for (const [name, bytes] of Object.entries(icons)) {
    const path = 'public/icons/' + name;
    const png = readFileSync(repoPath(path));
    assert.ok(png.equals(bytes), path);
    verify(path, png.readUInt32BE(16), png.readUInt32BE(20));
  }
  const root = readText('src/routes/__root.tsx');
  const inline = text => text.match(/data:image\/svg\+xml,[^"'\s]+/g) ?? [];
  const site = inline(root);
  const offline = inline(readText('public/offline.html'));
  assert.equal(site.length, 1);
  assert.deepEqual(offline, site);
  assert.match(root, /rel:\s*'icon'[^}]*href:\s*icon\b/);
  assert.match(root, /<img\s+src=\{icon\}/);
  verify('src/routes/__root.tsx', site.length);
  verify('public/offline.html', offline.length);
  const navigation = readText('src/StudyHome.tsx').match(/const navigation\s*=\s*\[([\s\S]*?)^\]/m);
  assert.ok(navigation);
  verify('src/StudyHome.tsx', [...navigation[1].matchAll(/'M[^']+'/g)].length);
});

test('三份自编样例互不重叠，逐题对应全部 183 个卷面题位', () => {
  const slots = new Set();
  for (const [path, counts] of [
    ['catalog/paper-practice.json', { math: 69, physics: 24, chemistry: 11 }],
    ['papers/physics-samples.json', { physics: 48 }],
    ['papers/chemistry-samples.json', { chemistry: 31 }],
  ]) {
    const samples = readJson(path);
    const actual = {};
    for (const [slot, sample] of Object.entries(samples)) {
      const [subject] = slot.split('/');
      actual[subject] = (actual[subject] ?? 0) + 1;
      assert.ok(!slots.has(slot), '重复题位 ' + slot);
      slots.add(slot);
      assert.ok(sample.stem && sample.answer && sample.explain, slot);
    }
    assert.deepEqual(actual, counts, path);
  }
  assert.equal(slots.size, 183);
  assert.deepEqual([...slots].sort(), readJson('catalog/contents.json').map(row => row.slot).sort());
  const steps = Object.entries(readJson('papers/math-steps.json'));
  assert.equal(steps.length, 24);
  for (const [slot, parts] of steps) assert.ok(slot.startsWith('math/') && slots.has(slot) && parts.length, slot);
});

test('开放实验、自测、讲解和考点说明与登记数量相符', () => {
  assert.equal(activities.size, 10);
  const concepts = readJson('catalog/concepts.json');
  assert.equal(Object.keys(concepts).length, 387);
  assert.deepEqual(Object.keys(concepts).sort(), readJson('catalog/topics.json').map(topic => topic.id).sort());
  for (const [id, entry] of Object.entries(concepts)) assert.ok(entry.concept && entry.goal, id);
  const lessons = Object.entries(readJson('catalog/lessons.json'));
  assert.equal(lessons.length, 20);
  for (const [id, lesson] of lessons) assert.ok(concepts[id] && lesson.steps.length && lesson.hint, id);
  // 仅检查 examples 中的考点键，生产依赖环境无需加载 TSX。
  const examples = readText('src/PointState.tsx').match(/const examples\b[^=]*=\s*\{([\s\S]*?)^\}/m);
  assert.ok(examples);
  const ids = [...examples[1].matchAll(/^\s*(\w+)\s*:\s*\{/gm)].map(match => match[1]);
  assert.deepEqual(ids.sort(), ['ct_9a_ch5_001', 'mt_8b_ch23_002', 'pt_9_ch17_002']);
});

test('清单逐题拒绝缺失、本地专用和错误许可', t => {
  const root = fixture(t);
  copyManaged(root);
  mkdirSync(join(root, 'bank'));
  const path = 'bank/chem-classification-basic.json';
  const item = JSON.parse(readFileSync(repoPath(path), 'utf8'));
  for (const license of [undefined, '仅供本地验证', '原创', 'CC-BY-4.0', 'CC-BY-SA-4.0 ']) {
    item.source.license = license;
    writeFileSync(join(root, path), JSON.stringify(item));
    assert.throws(() => check(root), /source\.license/);
  }
});

test('仓库根通过清单检查，受管摘要与契约在检查前强制', () => {
  check(repoRoot, true);
});

test('AGENTS.md 在两种口径下都不超预算并满足关键约束', () => {
  const text = readFileSync(repoPath('AGENTS.md'), 'utf8');
  const tokens = estimateTokens(text);
  assert.ok(tokens.div4 <= tokenBudget, 'div4=' + tokens.div4);
  assert.ok(tokens.weighted <= tokenBudget, 'weighted=' + tokens.weighted);
  validateAgentsDoc(text, repoRoot);
  for (const path of skillDocs) validateDocRefs(readFileSync(repoPath(path), 'utf8'), repoRoot, path);
  for (const snippet of requiredAgentsSnippets) assert.ok(text.includes(snippet), snippet);
});

test('两种 3000 tokens 口径分别拦住超预算文本', () => {
  assert.throws(() => validateAgentsDoc('a'.repeat(4 * tokenBudget + 4), null), /3000 tokens 预算/);
  assert.throws(() => validateAgentsDoc('标'.repeat(2 * tokenBudget + 1), null), /3000 tokens 预算/);
  const ascii = estimateTokens('a'.repeat(4 * tokenBudget));
  const cjkOnly = estimateTokens('标'.repeat(Math.floor(tokenBudget / 1.5)));
  assert.equal(ascii.div4, tokenBudget);
  assert.equal(ascii.weighted, tokenBudget);
  assert.equal(cjkOnly.div4, 500);
  assert.equal(cjkOnly.weighted, tokenBudget);
});

test('弱化关键约束或技能语气会被拒绝', () => {
  const text = readFileSync(repoPath('AGENTS.md'), 'utf8');
  assert.throws(() => validateAgentsDoc(text.replaceAll('只追加', '按需改写'), null), /缺少关键约束：只追加/);
  assert.throws(() => validateAgentsDoc(text.replaceAll('必须先读', '可以再读'), null), /必须先读的语气/);
  assert.throws(() => validateAgentsDoc(text.replace('不部署', '部署前再议'), null), /缺少关键约束：不部署/);
});

test('CLAUDE.md 首行契约：精确匹配，容忍 BOM，拒绝变体', () => {
  validateClaudeEntrypoint(readFileSync(repoPath('CLAUDE.md'), 'utf8'));
  validateClaudeEntrypoint('\uFEFF' + '@AGENTS.md\n正文');
  assert.throws(() => validateClaudeEntrypoint('@AGENTS.md \n正文'), /首行/);
  assert.throws(() => validateClaudeEntrypoint('# CLAUDE.md\n' + '@AGENTS.md'), /首行/);
});

test('技能薄入口从本文件目录解析出同名校验正文且真实存在', () => {
  for (const path of skillDocs) {
    const name = path.split('/')[2];
    const text = readFileSync(repoPath(path), 'utf8');
    if (path.startsWith('.claude/')) {
      validateClaudeSkillStub(text, name, path, repoRoot);
      const other = name === 'content-change' ? 'dual-host-check' : 'content-change';
      // 旧浅一级引用从本文件目录解析到 .claude/.agents，不能通过
      assert.throws(() => validateClaudeSkillStub(text.replace('../../../.agents/', '../../.agents/'), name, path, repoRoot), /必须严格等于/);
      // 引用串名不能通过
      assert.throws(() => validateClaudeSkillStub(text.replace('/' + name + '/SKILL.md', '/' + other + '/SKILL.md'), name, path, repoRoot), /必须严格等于/);
      // 链接指向错误时，即使说明文字提及正确路径也不能通过
      const withLink = text + '另见 [正文](../../.agents/skills/' + name + '/SKILL.md)\n';
      assert.throws(() => validateClaudeSkillStub(withLink, name, path, repoRoot), /必须严格等于/);
      // 没有任何可解析引用不能通过
      assert.throws(() => validateClaudeSkillStub('---\nname: ' + name + '\n---\n\n本文件只是入口。\n', name, path, repoRoot), /相对路径引用正文/);
      assert.throws(() => validateClaudeSkillStub(text.replace('name: ' + name, 'name: other'), name, path, repoRoot), /frontmatter name/);
    }
  }
});

test('薄入口引用的正文必须真实存在', t => {
  const root = join(fixture(t), 'stub');
  mkdirSync(join(root, '.claude', 'skills', 'content-change'), { recursive: true });
  const label = '.claude/skills/content-change/SKILL.md';
  assert.throws(() => validateClaudeSkillStub(readFileSync(repoPath(label), 'utf8'), 'content-change', label, root), /引用的正文不存在/);
});

test('引用核对拦截不存在的脚本、路径与包脚本', () => {
  assert.throws(() => validateDocRefs('见 `scripts/nope.mjs`', repoRoot, '测试'), /引用的文件不存在：scripts\/nope\.mjs/);
  assert.throws(() => validateDocRefs('看 `nope/` 目录', repoRoot, '测试'), /引用的目录不存在：nope\//);
  assert.throws(() => validateDocRefs('运行 `node scripts/nope.mjs`', repoRoot, '测试'), /引用的文件不存在/);
  assert.throws(() => validateDocRefs('运行 `pnpm not-a-script`', repoRoot, '测试'), /引用的包脚本不存在：not-a-script/);
  validateDocRefs('运行 `node scripts/check.mjs` 与 `npm test`，见 `README.md` 与 `bank/`', repoRoot, '测试');
});

test('受管摘要拦截本机同名替换，BOM 与换行视为等价', t => {
  const root = join(fixture(t), '摘要');
  mkdirSync(root);
  copyManaged(root);
  assert.throws(() => check(root), /缺少/);
  const original = readFileSync(repoPath('AGENTS.md'), 'utf8');
  writeFileSync(join(root, 'AGENTS.md'), original + '\n本机追加的一行\n');
  assert.throws(() => check(root), /与受管摘要不一致，疑似本机同名替换/);
  writeFileSync(join(root, 'AGENTS.md'), '\uFEFF' + normalizeDocText(original).replace(/\n/g, '\r\n'));
  assert.throws(() => check(root), /缺少/);
});

test('AGENTS.override.md 仅在真实 Git 工作树根目录、被忽略且未跟踪时接受', t => {
  const root = join(fixture(t), 'override');
  mkdirSync(root);
  copyManaged(root);
  const override = join(root, 'AGENTS.override.md');
  writeFileSync(override, '# 本机专用指令\n');

  assert.throws(() => check(root), /本机专用文件/);
  assert.throws(() => check(root, true), /真实 Git 工作树/);

  execFileSync('git', ['init', '-q', root]);
  assert.throws(() => check(root, true), /未被 Git 忽略/);

  const exclude = join(root, '.git', 'info', 'exclude');
  mkdirSync(join(root, '.git', 'info'), { recursive: true });
  writeFileSync(exclude, 'AGENTS.override.md\n');
  assert.throws(() => check(root, true), /缺少/);
  execFileSync('git', ['-C', root, 'add', '-f', 'AGENTS.override.md']);
  assert.throws(() => check(root, true), /已被 Git 跟踪/);
  execFileSync('git', ['-C', root, 'rm', '--cached', '-q', 'AGENTS.override.md']);
  assert.throws(() => check(root, true), /缺少/);

  mkdirSync(join(root, 'nested'));
  copyFileSync(override, join(root, 'nested', 'AGENTS.override.md'));
  assert.throws(() => check(root, true), /清单外/);
  rmSync(join(root, 'nested'), { recursive: true, force: true });

  rmSync(override);
  linkSync(join(root, 'CLAUDE.md'), override);
  assert.throws(() => check(root, true), /普通单链接文件/);
});

test('假 .git 外观和父仓子目录不构成真实工作树根', t => {
  const fake = join(fixture(t), 'fake');
  mkdirSync(join(fake, '.git'), { recursive: true });
  copyManaged(fake);
  writeFileSync(join(fake, 'AGENTS.override.md'), '# 本机专用指令\n');
  assert.throws(() => check(fake, true), /真实 Git 工作树/);

  const outer = join(fixture(t), 'outer');
  mkdirSync(outer);
  execFileSync('git', ['init', '-q', outer]);
  const inner = join(outer, 'inner');
  mkdirSync(inner);
  copyManaged(inner);
  writeFileSync(join(inner, 'AGENTS.override.md'), '# 本机专用指令\n');
  assert.throws(() => check(inner, true), /真实 Git 工作树/);
});

test('导出目标出现 override 一律拒绝，归一导出不受影响', t => {
  const root = join(fixture(t), '导出目标');
  mkdirSync(root);
  copyManaged(root);
  writeFileSync(join(root, 'AGENTS.override.md'), '# 本机专用指令\n');
  assert.throws(() => check(root), /本机专用文件/);
});
