import { repoPath } from '../paths.mjs';
import { failureKind, progress } from './progress.mjs';
import product from '../../product.config.json' with { type: 'json' };
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, readdirSync, readFileSync } from 'node:fs';
import { collectPageErrors, localOrigin, tabletViewports, withChromium } from './common.mjs';
import { Miniflare } from 'miniflare';
import { resolve } from 'node:path';

if (process.send) process.once('uncaughtExceptionMonitor', error => {
  if (process.connected) process.send({ failure: failureKind(error) });
});
progress('静态资源', 1220);
const base = localOrigin(process.argv[2] ?? 4328);
const items = ['content-v2', 'drills', 'bank'].flatMap(dir => readdirSync(repoPath(dir)).map(name => JSON.parse(readFileSync(repoPath(dir + '/' + name)))));
const reserved = items.filter(item => item.practice.retest_stage);
const assets = repoPath('.cloudflare/output/v1/workers/default/assets/assets');
const publicFiles = readdirSync(assets).map(name => readFileSync(assets + '/' + name, 'utf8'));
const home = await (await fetch(base)).text();
// 页面主标题按 React SSR 的真实转义规则核对（&、单双引号都会被转义），默认与改名皆可校验。
const ssrTitle = renderToStaticMarkup(createElement('title', null, product.name + ' ' + product.examYear));
assert.ok(home.includes(ssrTitle));
assert.doesNotMatch(home, /A7s|starter|building/i);
for (const item of reserved) {
  for (const text of [...publicFiles, home]) {
    for (const part of [item.id, item.stem.text, ...(item.parts ?? [item]).flatMap(p =>
      [p.model.answer.text, ...p.model.steps.map(s => s.say)].filter(t => t.length >= 8))]) {
      assert.ok(!text.includes(part), '浏览器资源含保留题 ' + item.id);
    }
  }
  assert.equal((await fetch(base + '/content-v2/' + item.id + '.json')).status, 404);
}
mkdirSync(repoPath('.local'), { recursive: true });
const errors = [];
// 完整回归由父进程持有本轮目录，子进程超时时也能回收 Miniflare 数据。
const replayRoot = process.send && process.env.FIRST_EVIDENCE ? process.env.FIRST_EVIDENCE : repoPath('.local');
const storage = mkdtempDisposableSync(resolve(replayRoot, 'replay-'));
let worker;
let replayPort = 0;

async function startDay(day) {
  await worker?.dispose();
  const root = repoPath('.cloudflare/output/v1/workers/default');
  const config = JSON.parse(readFileSync(root + '/worker.config.json'));
  const bundle = root + '/bundle';
  const modules = {};
  for (const path of readdirSync(bundle, { recursive: true })) {
    if (path.endsWith('.js')) {
      modules[path.replaceAll('\\', '/')] = { type: 'esm', contents: readFileSync(resolve(bundle, path), 'utf8') };
    }
  }
  const clock = `globalThis.Date = class extends Date {
    constructor(...args) { super(...(args.length ? args : [${Date.UTC(2027, 0, day)}])); }
  };`;
  modules['test.mjs'] = { type: 'esm', contents: clock + "export { default, Study, PartReports } from './index.js';" };
  config.manifest = { mainModule: 'test.mjs', modules };
  config.assets = { hasUserWorker: true, directory: root + '/assets' };
  worker = new Miniflare({
    host: '127.0.0.1', port: replayPort,
    resourcePersistencePath: resolve(storage.path),
    workers: [{ config }],
    cf: false,
  });
  const url = await worker.ready;
  replayPort = Number(url.port);
  return url.href;
}
async function openLandscape(browser) {
  const page = await browser.newPage({ viewport: tabletViewports()[0], hasTouch: true });
  collectPageErrors(page, errors);
  page.setDefaultTimeout(8000);
  return page;
}
async function inspect(page, name) {
  const size = await page.evaluate(() => ({
    width: window.innerWidth, height: window.innerHeight,
    pageWidth: document.documentElement.scrollWidth,
    visibleWidth: document.documentElement.clientWidth,
  }));
  assert.deepEqual([size.width, size.height], [1220, 814]);
  assert.ok(size.pageWidth <= size.visibleWidth);
  if (await page.locator('article').count()) {
    const source = await page.locator('main footer').boundingBox();
    assert.ok(source && source.y + source.height <= size.height, name + ' 的来源超出首屏');
  }
  console.log(name, size);
  await page.screenshot({ path: resolve(process.env.FIRST_EVIDENCE || repoPath('.local'), name + '.png'), fullPage: false });
}
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function answer(page, key) {
  await page.locator('input[value="' + key + '"]').check();
  await page.locator('form button[type=submit]').click();
  await page.locator('.feedback h3').waitFor();
}

// 接口台账阶段核对：每阶段独立限时轮询台账，成立即过；超时抛阶段名，预算不超原 8 秒默认值。
async function journaled(journal, probe, stage) {
  for (let waited = 0; waited < 8000; waited += 100) {
    const row = journal.find(probe);
    if (row) return row;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(stage);
}

async function checkInitialBank(page) {
  const bank = page.locator('.bank-columns');
  const groups = bank.locator('.bank-groups button');
  const list = bank.locator('.study-list');
  const locked = list.locator('[data-locked-retest]');
  const ids = new Set();
  const closedIds = items.filter(i => i.practice.purpose === 'retest').map(i => i.id);
  let listed = 0;
  let pending = 0;
  for (const subject of ['数学', '物理', '化学']) {
    await button(page, subject).click();
    await page.locator('.bank-head button[aria-pressed=true]').filter({ hasText: subject }).waitFor();
    let rows = 0;
    let open = 0;
    const groupCount = await groups.count();
    for (let i = 0; i < groupCount; i++) {
      const group = groups.nth(i);
      await group.click();
      await bank.locator('.bank-groups button:nth-child(' + (i + 1) + ')[aria-pressed=true]').waitFor();
      const name = await group.locator('span').evaluate(span => span.firstChild.textContent.trim());
      const available = await list.locator('[data-item]').evaluateAll(nodes => nodes.map(n => n.dataset.item));
      for (const id of available) ids.add(id);
      const count = await list.locator('li').count();
      const summary = `列出 ${count} 题 · 可练 ${available.length} 题`;
      assert.equal(await group.locator('span small').textContent(), summary);
      assert.equal(await bank.locator('section h2 small').textContent(), summary);
      const markup = await list.innerHTML();
      assert.ok(!closedIds.some(id => markup.includes(id)), '未开放复测题号出现在题目列表');
      rows += count;
      open += available.length;
      const expected = name === '先修短题' ? 0 : 1;
      assert.equal(count, available.length + expected);
      assert.equal(await locked.count(), expected);
      if (expected) {
        const required = available.filter(id => !items.find(item => item.id === id).practice.recovery);
        pending++;
        assert.equal(await locked.locator('a, button, [data-item], [href], [role=button]').count(), 0);
        assert.equal((await locked.textContent()).replace(/\s/g, ''),
          `即时复测${name}·未开放还需做对${required.length}道常规练习`.replace(/\s/g, ''));
      }
    }
    assert.ok((await page.locator('.bank-head').textContent()).includes(`${subject}列出 ${rows} 题 · 可练 ${open} 题`));
    listed += rows;
  }
  assert.deepEqual([listed, ids.size, pending], [161, 126, 35]);
  assert.match(await page.locator('.bank-head').textContent(), /三科共列出 161 题 · 可练 126 题/);
}

// 可选全库回放。用真实接口解锁后续阶段，核对每道题的初始排版和可见范围。
async function checkBank(browser) {
  const student = crypto.randomUUID();
  const headers = { 'X-Study': student, 'Content-Type': 'application/json' };
  const pages = await Promise.all(Array.from({ length: 4 }, () => openLandscape(browser)));
  for (const page of pages) {
    await page.addInitScript(id => localStorage.setItem('zhongkao.demo.v2', id), student);
  }
  const seen = new Set();
  const sets = [undefined, 'immediate', 'next', 'transfer'];
  for (const [index, day] of [1, 1, 2, 4].entries()) {
    const url = await startDay(day);
    const study = async () => (await fetch(url + 'api/study', { headers })).json();
    const state = await study();
    const available = state.tasks.flatMap(t => t.questions).concat(state.drills);
    const ids = new Set(available.map(q => q.id));
    const expected = items.filter(i => sets.indexOf(i.practice.retest_stage ??
      (i.practice.purpose === 'retest' ? 'immediate' : undefined)) <= index);
    assert.deepEqual(ids, new Set(expected.map(i => i.id)));
    assert.equal(available.length, ids.size);
    const opened = expected.filter(i => !seen.has(i.id));
    await Promise.all(pages.map(async (page, n) => {
      for (let j = n; j < opened.length; j += pages.length) {
        const item = opened[j];
        for (const p of item.parts ?? [null]) {
          await page.goto(url + '?view=bank&q=' + item.id + (p ? '&part=' + p.id : ''));
          await page.locator('article form').waitFor();
          if (p) assert.equal(await page.locator('[aria-pressed=true]').getAttribute('data-part'), p.id);
          const size = await page.evaluate(() => [
            document.documentElement.scrollWidth, document.querySelector('main footer').getBoundingClientRect().bottom,
          ]);
          assert.ok(size[0] <= 1220 && size[1] <= 814, item.id + ' 横屏超出首屏 ' + size);
        }
        seen.add(item.id);
      }
    }));
    for (const item of opened) {
      for (const entry of item.parts ?? [item]) {
        const a = entry.model.answer;
        // 精确分数分问（value+input.exact）的正例取精确式：标称小数在练习口径正是被拒写法。
        const given = String(a.key ?? a.accept?.[0] ?? (a.input?.exact === true ? a.expr : a.value) ?? a.expr);
        const response = await fetch(url + 'api/grade', { method: 'POST', headers, body: JSON.stringify({
          id: item.id, partId: item.parts && entry.id, given, requestId: crypto.randomUUID(),
        }) });
        assert.equal((await response.json())?.result, 'ok', item.id);
      }
    }
    const after = await study();
    assert.equal(after.archive.todayCompleted, day === 1 ? seen.size : opened.length);
    assert.equal(after.archive.independent, seen.size);
    assert.ok(after.tasks.every(t => t.level === ['independent', 'independent', 'consolidated', 'mastered'][index]));
    console.log('第', day, '天新增', opened.length, '题，累计', seen.size, '题，技能数', after.tasks.length);
  }
  assert.equal(seen.size, items.length);
  await Promise.all(pages.map(p => p.close()));
}

async function run(browser) {
  if (process.env.CHECK_BANK === '1') {
    progress('全库', 1220);
    await checkBank(browser);
  }
  progress('横屏交互', 1220);
  const page = await openLandscape(browser);
  await page.goto(base);
  const nav = name => page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name, exact: true });
  const plan = page.getByTestId('plan');
  const profile = page.getByLabel('本机学档');
  await plan.waitFor();
  assert.equal(await button(page, '40 分钟').getAttribute('aria-pressed'), 'true');
  await inspect(page, 'today');
  await button(page, '60 分钟').click();
  await page.locator('.study-banner').getByText(/已完成 0 \/ 7/).waitFor();
  await button(page, '20 分钟').click();
  await page.locator('.study-banner').getByText(/已完成 0 \/ 2/).waitFor();
  await plan.locator('button').first().click();
  const back = page.getByRole('link', { name: /返回今日/ });
  await back.waitFor();
  await page.waitForTimeout(1150);
  const timed = page.waitForResponse(r => r.url().endsWith('/api/time') && r.ok());
  await back.click();
  await timed;
  await button(page, '继续上次学习').waitFor();
  await nav('存档').click();
  await page.getByText(/今天学习 0 分 [1-9]\d* 秒/).waitFor();
  await nav('今日').click();
  await page.locator('[data-skill="判断增减性"]').click();
  await page.getByText('来源：原创练习，八年级下册').waitFor();
  await inspect(page, 'landscape');
  await answer(page, 'A');
  await button(page, '查看讲解').click();
  await button(page, '下一步').click();
  await page.getByText('第 2 / 3 步').waitFor();
  await page.getByRole('link', { name: /返回今日/ }).click();
  await page.reload();
  await button(page, '继续上次学习').click();
  await page.getByText('第 2 / 3 步').waitFor();
  await button(page, '下一步').click();
  await page.getByText(/只有第三个系数/).waitFor();
  await page.reload();
  await button(page, '提交订正').waitFor();
  await inspect(page, 'correction');
  await answer(page, 'C');
  for (const [left, value] of [[3, '9'], [2, '-2'], [1, '3']]) {
    await button(page, '继续专项（还剩 ' + left + ' 题）').click();
    await page.getByLabel('数值答案').fill(value);
    await button(page, '提交答案').click();
    await page.getByText(/答对了/).waitFor();
    await button(page, '返回原题').click();
    await page.getByText(/已订正/).waitFor();
  }
  await button(page, '换题复测').click();
  await page.getByLabel('数值答案').fill('2');
  await button(page, '提交答案').click();
  await button(page, '返回今日').click();
  await page.getByText('本轮已完成').waitFor();
  await page.reload();
  await page.getByText('本轮已完成').waitFor();
  assert.equal(await button(page, '20 分钟').getAttribute('aria-pressed'), 'true');
  await nav('存档').click();
  const archive = page.getByTestId('archive');
  const metric = title => archive.locator('.archive-metric').filter({ hasText: title });
  await archive.waitFor();
  assert.match(await archive.innerText(), /订正 1 题 · 求助 1 次/);
  await page.getByLabel('数学最近成绩').fill('89');
  await page.getByLabel('数学目标分').fill('110');
  await button(page, '保存目标').click();
  await page.getByText('目标已保存').waitFor();
  await inspect(page, 'archive');
  await button(page, '回看原题').first().click();
  await page.getByRole('link', { name: /返回学档/ }).click();
  await profile.selectOption('2');
  await archive.getByText('暂无学习记录', { exact: true }).waitFor();
  await archive.getByText('还没有有效学习动态。有效判分（含错答与样例自评）会记录在这里，浏览与标记不计学习日。', { exact: true }).waitFor();
  assert.equal(await profile.inputValue(), '2');
  for (const title of ['学习天数', '连续学习', '今日完成', '练习累计作答', '练习独立首答', '练习订正']) {
    assert.equal(await metric(title).locator('strong').innerText(), '0', '第二档应为空：' + title);
  }
  for (const id of ['archive-events', 'archive-point-events', 'archive-pending', 'archive-history']) {
    assert.equal(await archive.getByTestId(id).locator('li').count(), 0, '第二档不应出现第一档的记录：' + id);
  }
  assert.equal(await page.getByLabel('数学目标分').inputValue(), '');
  await nav('今日').click();
  await button(page, '60 分钟').click();
  await page.locator('.study-banner').getByText(/已完成 0 \/ 7/).waitFor();
  for (const [name, key] of [['判断增减性', 'C'], ['辨别一次函数与正比例函数', 'A'], ['由点求解析式', 'A']]) {
    await page.locator('[data-skill="' + name + '"]').click();
    await answer(page, key);
    await page.getByText('继续专项', { exact: false }).waitFor();
    assert.equal(await button(page, '换题复测').count(), 0);
    await page.getByRole('link', { name: /返回今日/ }).click();
  }
  await button(page, '20 分钟').click();
  await page.getByText('调整前已完成').waitFor();
  await page.reload();
  await page.getByText('调整前已完成').waitFor();
  assert.equal(await plan.locator('li').count(), 3);
  assert.match(await plan.locator('li').first().innerText(), /判断增减性/);
  assert.match(await plan.locator('li').last().innerText(), /由点求解析式/);
  assert.equal(await page.getByTestId('skills').locator('.schedule').filter({ hasText: /隔日巩固/ }).count(), 3);
  await inspect(page, 'short-plan');
  await nav('存档').click();
  assert.match(await archive.innerText(), /今日完成\s*3 题/);
  await profile.selectOption('1');
  await archive.getByText(/订正 1 题 · 求助 1 次/).first().waitFor();
  assert.equal(await profile.inputValue(), '1');
  await button(page, '回看原题').first().waitFor();
  await page.reload();
  await archive.waitFor();
  assert.equal(await profile.inputValue(), '1');
  assert.equal(await page.getByLabel('数学目标分').inputValue(), '110');
  await nav('今日').click();
  page.once('dialog', dialog => dialog.accept());
  await button(page, '重置本组练习').click();
  await page.locator('.study-banner').getByText(/已完成 0 \/ 2/).waitFor();
  console.log('本地 Worker 通过三档计划、订正、学档切换、科目目标、刷新、原题回看与重置');

  await page.locator('[data-skill="判断增减性"]').click();
  await answer(page, 'A');
  await page.getByRole('link', { name: /补练相关考点/ }).click();
  await button(page, '返回原题').waitFor();
  await button(page, '考点').click();
  await page.reload();
  await button(page, '返回原题').waitFor();
  await page.locator('[data-drill$="slope-start"]').click();
  await page.getByLabel('数值答案').fill('3');
  await button(page, '提交答案').click();
  await page.locator('[data-check$="change-check"]').click();
  await page.reload();
  await answer(page, 'A');
  await button(page, '返回原题').click();
  await page.getByLabel('数值答案').waitFor();
  assert.equal(await page.getByLabel('数值答案').inputValue(), '3');
  await page.reload();
  await page.getByLabel('数值答案').fill('9');
  await button(page, '提交订正').click();
  await button(page, '返回原题').click();
  await page.getByText(/哪个函数的值随/).waitFor();
  await answer(page, 'C');
  await button(page, '继续专项（还剩 2 题）').waitFor();
  await page.getByRole('link', { name: /返回今日/ }).click();
  page.once('dialog', dialog => dialog.accept());
  await button(page, '重置本组练习').click();
  await button(page, '重置本组练习').waitFor({ state: 'hidden' });

  await button(page, '考点').click();
  await page.locator('[data-drill$="concept-variant"]').waitFor();
  assert.equal(await page.locator('[data-drill]').count(), 4);
  await page.locator('[data-drill$="concept-variant"]').click();
  await page.locator('h1 .katex:has(msup) .katex-html .msupsub').first().waitFor();
  await page.getByRole('link', { name: /返回考点/ }).click();
  await page.getByLabel('切换考点').selectOption('mt_8b_ch23_002');
  await page.locator('[data-drill$=intercept-start]').waitFor();
  const exercise = suffix => page.locator('[data-drill$="' + suffix + '"]');
  const short = suffix => page.locator('[data-check$="' + suffix + '"]');
  assert.equal(await page.locator('[data-drill]').count(), 12);
  assert.equal(await page.locator('[data-check]').count(), 4);
  const bottom = await page.locator('[data-check]').last().boundingBox();
  assert.ok(bottom && bottom.y + bottom.height <= 814, '先修入口超出横屏首屏');
  await inspect(page, 'knowledge');
  await exercise('intercept-start').click();
  await page.getByLabel('数值答案').fill('-2');
  await button(page, '提交答案').click();
  await short('constant-term-check').waitFor();
  await inspect(page, 'recommend');
  await page.getByRole('link', { name: /补练相关考点/ }).click();
  await button(page, '返回原题').waitFor();
  await short('constant-term-check').click();
  await page.reload();
  await page.getByRole('link', { name: /返回原题/ }).waitFor();
  await inspect(page, 'check');
  await answer(page, 'A');
  await button(page, '返回原题').click();
  await button(page, '提交订正').waitFor();
  assert.equal(await page.getByLabel('数值答案').inputValue(), '-2');
  await page.getByText(/独立检查已通过/).waitFor();
  await page.getByLabel('数值答案').fill('4');
  await button(page, '提交订正').click();
  await page.getByText(/已订正/).waitFor();
  assert.equal(await page.locator('[data-check]').count(), 0);
  await button(page, '返回考点').click();
  await exercise('formula-standard').click();
  await page.getByRole('table').waitFor();
  assert.equal(await page.getByRole('table').locator('tr').count(), 2);
  await inspect(page, 'table');
  await page.getByRole('link', { name: /返回考点/ }).click();
  await exercise('formula-variant').click();
  await page.getByRole('img', { name: /直角坐标系/ }).waitFor();
  await answer(page, 'A');
  await short('coord-check').waitFor();
  await inspect(page, 'line-error');
  await short('coord-check').click();
  await answer(page, 'A');
  await page.getByRole('link', { name: /返回原题/ }).click();
  await button(page, '提交订正').waitFor();
  assert.ok(await page.locator('input[value=A]').isChecked());
  await answer(page, 'B');
  await button(page, '返回考点').waitFor();
  await page.reload();
  await page.locator('.review-answer').waitFor();
  assert.equal(await page.locator('.review-answer input:disabled').count(), 4);
  assert.ok(await page.locator('.review-answer input[value=B]').isChecked());
  await inspect(page, 'line-review');
  await button(page, '返回考点').click();
  await nav('存档').click();
  // 专项和先修短题既保留技能进度，也能从动态回看。
  const dynamics = archive.getByTestId('archive-events');
  await dynamics.getByText(/^专项 · /).first().waitFor();
  for (const title of ['一次函数的常数项', '读点坐标']) {
    await dynamics.getByText('先修短题 · ' + title, { exact: true }).waitFor();
    const skill = archive.locator('.skill-scroll li').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
    await skill.getByText('作答 1 次 · 独立首答正确 1 题 · 订正 0 题 · 求助 0 次', { exact: true }).waitFor();
  }
  assert.match(await metric('练习订正').innerText(), /练习订正\s*2 题/);
  await nav('今日').click();
  page.once('dialog', dialog => dialog.accept());
  await button(page, '重置本组练习').click();
  await button(page, '重置本组练习').waitFor({ state: 'hidden' });
  console.log('专项、先修短题、刷新后返回原题、表格、坐标图与学档通过');

  await button(page, '题库').click();
  await checkInitialBank(page);
  const item = id => page.locator('[data-item="' + id + '"]');
  await button(page, '物理').click();
  await page.getByRole('button', { name: /计算平均速度/ }).click();
  await item('phys-motion-basic').waitFor();
  await inspect(page, 'bank');
  await item('phys-motion-basic').click();
  await page.locator('[data-part="p2"]').click();
  await page.getByText(/可先作答/).waitFor();
  assert.ok(await button(page, '看答案').isDisabled());
  await page.locator('[data-part="p1"]').click();
  await page.getByLabel('数值答案').fill('3');
  await page.getByLabel('数值答案').press('Enter');
  await button(page, '继续第2问').waitFor();
  await page.reload();
  await button(page, '继续第2问').click();
  await page.getByText('已完成 1 / 2 问').waitFor();
  await inspect(page, 'physics');
  await page.getByLabel('数值答案').fill('1');
  await button(page, '提交答案').click();
  await page.getByRole('link', { name: /返回题库/ }).click();
  await nav('存档').click();
  await page.getByLabel('筛选错题科目').selectOption('physics');
  await page.waitForURL(url => url.searchParams.get('msub') === 'physics');
  await archive.getByText('1 题组 · 1 个待订正位置', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('筛选错题科目').inputValue(), 'physics');
  const pending = archive.getByTestId('archive-pending');
  assert.equal(await pending.locator(':scope > li').count(), 1);
  await pending.getByRole('button', { name: /去订正 · 巡线车过弯 · 第2问/ }).waitFor();
  await inspect(page, 'mistakes');
  const topic = 'pt_8a_ch1_006';
  const anchor = await pending.locator(':scope > li').getAttribute('data-archive-anchor');
  assert.ok(anchor?.startsWith('skill:' + topic + ':'));
  await page.getByLabel('筛选错题考点或技能').selectOption(topic);
  const filtered = url => url.searchParams.get('msub') === 'physics' && url.searchParams.get('mtopic') === topic;
  const original = url => filtered(url) && url.searchParams.get('focus') === anchor &&
    url.searchParams.get('q') === 'phys-motion-basic' && url.searchParams.get('part') === 'p2';
  await page.waitForURL(filtered);
  await pending.getByRole('button', { name: /去订正 · 巡线车过弯 · 第2问/ }).click();
  await page.waitForURL(original);
  await page.getByRole('link', { name: /补练相关考点/ }).click();
  await page.waitForURL(url => filtered(url) && url.searchParams.get('view') === 'knowledge');
  await page.reload();
  await page.getByRole('button', { name: '返回原题' }).click();
  await page.waitForURL(original);
  await page.locator('[data-archive-target="true"][data-part="p2"][aria-pressed="true"]').waitFor();
  await page.getByRole('link', { name: /返回学档/ }).click();
  await page.waitForURL(url => url.pathname === '/archive' && filtered(url) && url.searchParams.get('focus') === anchor && url.searchParams.get('part') === 'p2');
  await pending.locator('[data-return-focus="true"]').waitFor();
  assert.equal(await page.getByLabel('筛选错题科目').inputValue(), 'physics');
  assert.equal(await page.getByLabel('筛选错题考点或技能').inputValue(), topic);
  await button(page, '题库').click();
  await button(page, '物理').click();
  await page.getByRole('button', { name: /计算平均速度/ }).click();
  await item('phys-motion-basic').click();
  await page.reload();
  assert.equal(await item('phys-motion-retest').count(), 0);
  await button(page, '提交订正').waitFor();
  assert.equal(await page.getByLabel('数值答案').inputValue(), '1');
  await page.getByLabel('数值答案').fill('2.4');
  await button(page, '提交订正').click();
  await page.getByText('整题已完成').waitFor();
  await button(page, '独立练新题').waitFor();
  await page.reload();
  await button(page, '独立练新题').waitFor();
  await page.getByRole('link', { name: /同技能练习/ }).click();
  await item('phys-motion-retest').waitFor();
  assert.equal(await page.locator('.bank-columns [data-locked-retest]').count(), 0);
  const immediate = page.locator('.bank-columns .study-kind').filter({ hasText: /^即时复测$/ });
  assert.equal(await immediate.count(), 1);
  const retestRow = page.locator('.bank-columns li').filter({ has: item('phys-motion-retest') });
  assert.equal(await retestRow.locator('.study-kind').textContent(), '即时复测');
  await item('phys-motion-retest').click();
  await page.reload();
  await page.getByRole('link', { name: /返回原题/ }).click();
  await page.getByText('整题已完成').waitFor();
  await button(page, '返回题库').click();
  await button(page, '化学').click();
  await item('chem-classification-basic').click();
  await inspect(page, 'chemistry');
  await answer(page, 'C');
  await button(page, '继续第2问').click();
  await answer(page, 'A');
  await page.getByText('整题已完成').waitFor();
  await button(page, '返回题库').click();
  await button(page, '数学').click();
  await page.getByRole('button', { name: /按不同条件筛选有序结果/ }).click();
  // 接口台账自打开题目与切问前开始记录：请求发出即记行，响应到达补状态与结果。
  // 填答与提交保持即刻，不等写回；提交后逐段核对写回、判分请求、响应结果与分问进度。
  const probJournal = [];
  const trackProb = res => {
    const path = res.url().replace(/^https?:\/\/[^/]+/, '');
    if (!path.endsWith('/api/grade') && !path.includes('/integrated-probability-basic/events')) return;
    const request = res.request();
    const row = { path, method: request.method(), status: res.status(), body: JSON.parse(request.postData() ?? '{}') };
    probJournal.push(row);
    res.json().then(json => { row.result = json?.result; }, () => {});
  };
  page.on('response', trackProb);
  await item('integrated-probability-basic').click();
  await page.getByPlaceholder('可填分数').fill('1/4');
  await button(page, '提交答案').click();
  const p1Saved = await journaled(probJournal,
    row => row.path.includes('/integrated-probability-basic/events') && row.method === 'POST', '第1问位置写回未确认');
  assert.equal(p1Saved.status, 200);
  assert.equal(p1Saved.body.kind, 'start');
  assert.equal(p1Saved.body.part_id, 'p1');
  const p1Graded = await journaled(probJournal,
    row => row.path.endsWith('/api/grade') && row.body.id === 'integrated-probability-basic' &&
      row.body.partId === 'p1' && row.body.given === '1/4' && row.result !== undefined, '第1问判分请求未确认');
  assert.equal(p1Graded.status, 200);
  assert.equal(p1Graded.result, 'ok');
  await page.locator('.feedback h3').waitFor();
  await page.getByText('已完成 1 / 2 问').waitFor();
  await button(page, '继续第2问').click();
  await page.getByPlaceholder('可填分数').fill('5/12');
  await button(page, '提交答案').click();
  const p2Saved = await journaled(probJournal,
    row => row.path.includes('/integrated-probability-basic/events') && row.method === 'POST' &&
      row.body.kind === 'start' && row.body.part_id === 'p2', '第2问位置写回未确认');
  assert.equal(p2Saved.status, 200);
  const p2Graded = await journaled(probJournal,
    row => row.path.endsWith('/api/grade') && row.body.id === 'integrated-probability-basic' &&
      row.body.partId === 'p2' && row.body.given === '5/12' && row.result !== undefined, '第2问判分请求未确认');
  assert.equal(p2Graded.status, 200);
  assert.equal(p2Graded.result, 'ok');
  await page.locator('.feedback h3').waitFor();
  await page.getByText('整题已完成').waitFor();
  page.off('response', trackProb);
  await button(page, '返回题库').click();
  await page.getByRole('button', { name: /读交点解方程组/ }).click();
  await item('math-mt8b-ch23-003-system-basic').click();
  await page.locator('.knowledge-graph').waitFor();
  await inspect(page, 'system');
  await page.getByRole('link', { name: /返回题库/ }).click();
  await nav('存档').click();
  await archive.waitFor();
  assert.match(await archive.innerText(), /今日完成\s*3 题/);
  assert.match(await metric('练习累计作答').innerText(), /练习累计作答\s*7 次/);
  await button(page, '回看原题').first().click();
  await page.getByText('整题已完成').waitFor();
  assert.equal(await page.locator('[data-part=p2]').getAttribute('aria-pressed'), 'true');
  console.log('三科题库、分问键盘作答、订正后整题统计、分数和学档回看通过');

  const replay = await openLandscape(browser);
  progress('跨日回放', 1220);
  const origin = await startDay(1);
  await replay.goto(origin);
  await replay.locator('[data-skill="判断增减性"]').click();
  await answer(replay, 'C');
  await replay.getByRole('link', { name: /返回今日/ }).click();
  await replay.getByTestId('skills').getByText(/01-02 隔日巩固/).waitFor();
  await inspect(replay, 'schedule');
  await button(replay, '20 分钟').click();
  await replay.locator('button[aria-pressed=true]').filter({ hasText: '20 分钟' }).waitFor();
  const multi = await openLandscape(browser);
  async function motion(id, a, b, restart) {
    await multi.goto(origin + '?q=phys-motion-' + id);
    await multi.getByLabel('数值答案').fill(a);
    await button(multi, '提交答案').click();
    await button(multi, '继续第2问').click();
    if (restart) {
      await multi.locator('[data-part=p2][aria-pressed=true]').waitFor();
      await startDay(2);
      await multi.reload();
    }
    await multi.getByLabel('数值答案').fill(b);
    await button(multi, '提交答案').click();
    await multi.getByText('整题已完成').waitFor();
    await multi.getByRole('link', { name: /返回今日/ }).click();
    await multi.getByTestId('skills').waitFor();
  }
  await motion('basic', '3', '2.4');
  const helped = await openLandscape(browser);
  await helped.goto(origin);
  await helped.locator('[data-skill="判断增减性"]').click();
  await answer(helped, 'C');
  await button(helped, '继续专项（还剩 3 题）').waitFor();

  for (const [date, action, key, expected] of [
    [2, '隔日巩固', 'B', '01-04 延迟变式'], [4, '延迟变式', 'D', '已掌握'],
  ]) {
    assert.equal(await startDay(date), origin);
    if (date === 2) await motion('next', '160', '2', true);
    else await motion('transfer', '50', '7.5');
    await replay.reload();
    await replay.getByTestId('skills').getByText(action + '到期', { exact: false }).waitFor();
    assert.equal(await button(replay, '20 分钟').getAttribute('aria-pressed'), 'true');
    const first = replay.getByTestId('plan').locator('li').first();
    assert.match(await first.innerText(), /复测到期/);
    await first.locator('button').click();
    if (date === 2) {
      await helped.goto(origin);
      await button(helped, '隔日巩固').click();
      await button(helped, '看提示').click();
      await helped.locator('.feedback').waitFor();
      await helped.getByRole('link', { name: /返回今日/ }).click();
      await button(helped, '继续跟练').waitFor();
      assert.doesNotMatch(await helped.locator('main').innerText(), /复测到期/);
    }
    await inspect(replay, 'day-' + date);
    await answer(replay, key);
    await button(replay, '返回今日').click();
    await replay.getByTestId('skills').getByText(expected, { exact: false }).waitFor();
    if (date === 2) {
      assert.equal(await startDay(3), origin);
      await helped.reload();
      await helped.getByText(/缺少未见隔日巩固题/).waitFor();
      assert.doesNotMatch(await helped.locator('main').innerText(), /复测到期/);
      await inspect(helped, 'day-3');
    }
  }
  assert.equal(await replay.getByText(/已掌握/).count(), 1);
  await replay.locator('.first-transfer').filter({ hasText: '首次独立通过延迟变式' }).waitFor();
  await replay.getByRole('link', { name: '存档' }).click();
  await replay.getByTestId('archive').locator('.first-transfer').filter({ hasText: '判断增减性' }).waitFor();
  await multi.getByTestId('skills').getByText(/已掌握/).waitFor();
  assert.deepEqual(errors, []);
  progress('跨日重启', 1220);
  console.log('本地 Worker 跨日重启后保留三份进度，物理分问与数学单问分别独立掌握，求助后缺题不误报到期');
}

try {
  await withChromium(run);
} finally {
  try {
    await worker?.dispose();
  } finally {
    storage.remove();
  }
}
