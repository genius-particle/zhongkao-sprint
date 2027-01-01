// 个人拍照题专项（#32）：合成图覆盖校对、断网重开、持久化、换档与退出、
// 删题和清档、重置确认与取消、重连无上传，以及共享播放器舞台在原创题、真题
// 分问、数学/理化样例与个人图文页的实际入口与作答。不使用真实学生图片，不
// 依赖相机：拍照入口用合成 PNG 走同一文件选择流程。
// 运行：先 pnpm build 并启动宿主（默认加载公开真题包），Node 宿主用
//   node scripts/browser/personal-check.mjs 4317
// 端口合法性与基址由 common.mjs 校验；空包构建（SPRINT_EMPTY_EXAMS=1）
// 没有真题课片，真题与样例入口会失败。
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { collectErrors, localOrigin, tabletViewports, withChromium } from './common.mjs';
import { progress } from './progress.mjs';
import { repoPath } from '../paths.mjs';

const port = process.argv[2] ?? '4398';
const base = localOrigin(port);
const directory = process.env.PERSONAL_EVIDENCE || repoPath('.local/personal');
mkdirSync(directory, { recursive: true });

// 公开真题包中真实活跃的课片标识（与 public-smoke 使用的公开包样本一致）。
const mathLessonId = 'math-zx24q1-lifangkuai-fushitu-v2';
const physicsLessonId = 'phys-apparatus-friction';
const chemistryLessonId = 'chem-2024q11-chem-errata13-v1';

async function syntheticPng(page, label) {
  // 合成黑白题面图：白底、黑字，内容与题面录入一致。
  return page.evaluate(text => {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 480, 360);
    ctx.fillStyle = '#111111';
    ctx.font = '64px sans-serif';
    ctx.fillText(text, 120, 200);
    return canvas.toDataURL('image/png').split(',')[1];
  }, label);
}

async function pickImage(page, button, label) {
  const base64 = await syntheticPng(page, label);
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator(button).click(),
  ]);
  await chooser.setFiles({ name: 'synthetic.png', mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') });
  await page.locator('[data-personal-compose]').waitFor();
}

async function transcribeAndSave(page, wrong, right) {
  const text = page.getByLabel('题面文字');
  await text.fill(wrong);
  await assert.equal(await page.locator('[data-personal-save]').isDisabled(), true, '未确认不能保存');
  await page.locator('[data-personal-confirm]').click();
  await page.locator('[data-personal-confirm][aria-pressed="true"]').waitFor();
  await text.fill(right);
  await assert.equal(await page.locator('[data-personal-save]').isDisabled(), true, '修改后必须重新确认');
  await page.locator('[data-personal-confirm]').click();
  await page.locator('[data-personal-save]').click();
  await page.locator('[data-personal-list]').waitFor();
}

async function journey(page, { width, context }) {
  page.setDefaultTimeout(15000);
  let offlineExpected = false;
  const errorGroups = [];
  const watchErrors = target => {
    const list = collectErrors(target, {
      ignore: () => offlineExpected,
      response: response => [response.status(), response.url()],
      ignoreFailure: request => request.failure()?.errorText === 'net::ERR_ABORTED',
    });
    errorGroups.push(list);
    return list;
  };
  watchErrors(page);
  const apiCalls = [];
  const trackApi = target => target.on('request', request => {
    if (request.url().includes('/api/')) apiCalls.push(request.method() + ' ' + request.url());
  });
  trackApi(page);
  const shot = async (name, target = page) => {
    await target.evaluate(() => document.fonts.ready);
    assert.ok(await target.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
      '横竖屏都不得出现横向滚动');
    await target.screenshot({ path: directory + '/' + [port, width, name].join('-') + '.png' });
  };
  const items = (target = page) => target.locator('[data-personal-item]');
  const stage = (source, target = page) => target.locator('.player-stage[data-player-source="' + source + '"]');
  let switcher;
  const switchSlot = async key => {
    if (!switcher) {
      switcher = await context.newPage();
      await switcher.goto(base + '/offline');
    }
    await switcher.evaluate(value => localStorage.setItem('zhongkao.active', value), key);
  };
  try {
    // 首次在线直达个人题页：不手动刷新，确认 SW 已把公共壳和页面声明的全部哈希脚本/样式放入缓存。
    await page.goto(base + '/personal');
    await page.locator('[data-personal-list]').waitFor();
    assert.equal(await items().count(), 0, '新学档个人题为空');
    const shellAssets = await page.evaluate(() => [...document.querySelectorAll('script[src], link[href]')]
      .map(element => new URL(element.src || element.href, location.origin))
      .filter(url => url.origin === location.origin && !url.search && url.pathname.startsWith('/assets/'))
      .map(url => url.pathname));
    assert.ok(shellAssets.some(path => path.endsWith('.js')), '个人题页应声明哈希脚本');
    assert.ok(shellAssets.some(path => path.endsWith('.css')), '个人题页应声明哈希样式');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await page.waitForFunction(async assets => {
      const names = await caches.keys();
      const cached = new Set();
      for (const name of names) {
        for (const request of await (await caches.open(name)).keys()) cached.add(new URL(request.url).pathname);
      }
      return cached.has('/personal') && assets.every(path => cached.has(path));
    }, shellAssets, { timeout: 15000 });

    // 校对：误录 → 确认 → 修改撤销确认 → 修正后重新确认 → 保存。
    await pickImage(page, '[data-personal-pick]', '1+2=?');
    await transcribeAndSave(page, '1+1=?', '1 + 2 = ?');
    assert.equal(await items().count(), 1);
    await shot('composed');

    // 断网重开：先证明网络不可达，再用显式上下文里的新页面打开缓存后的个人题页壳与全部哈希资源。
    await context.setOffline(true);
    offlineExpected = true;
    assert.equal(await page.evaluate(() => fetch('/api/health').then(() => false, () => true)), true, '必须确认页面已断网');
    const onlinePage = page;
    const reopened = await context.newPage();
    trackApi(reopened);
    watchErrors(reopened);
    await reopened.goto(base + '/personal');
    await reopened.locator('[data-personal-list]').waitFor();
    offlineExpected = false;
    assert.equal(await items(reopened).count(), 1, '离线重开仍能查阅');
    await items(reopened).first().getByRole('button', { name: '查看' }).click();
    await reopened.locator('[data-personal-view]').waitFor();
    await stage('personal', reopened).waitFor();
    assert.equal(await reopened.locator('[data-personal-view] article h1').innerText(), '1 + 2 = ?');
    assert.equal(await reopened.locator('[data-personal-view] .player-stage [data-player-label]').innerText(), '个人拍照题');
    assert.equal(await reopened.locator('[data-personal-view] .player-stage').getAttribute('data-player-mode'), 'review');
    assert.equal(await reopened.locator('[data-personal-view] .player-stage').getAttribute('data-player-answerable'), '0');
    assert.equal(await reopened.locator('[data-personal-view] .player-stage [data-player-note]').innerText(), '图文复习 · 仅本机保存');
    const reopenedImage = reopened.locator('[data-personal-view] .personal-figure img');
    await reopenedImage.waitFor();
    assert.equal(await reopenedImage.getAttribute('width'), '480', '重开个人题应保留已处理原图宽度');
    assert.equal(await reopenedImage.getAttribute('height'), '360', '重开个人题应保留已处理原图高度');
    assert.deepEqual(await reopenedImage.evaluate(async image => {
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    }), [480, 360]);
    const zoomValue = () => reopened.locator('[data-personal-view] [data-player-content]').evaluate(el => el.style.zoom);
    const beforeZoom = await zoomValue();
    await reopened.locator('[data-personal-view] [data-player-reader="grow"]').click();
    const grownZoom = await zoomValue();
    assert.ok(parseFloat(grownZoom) > (beforeZoom ? parseFloat(beforeZoom) : 1), '共用舞台阅读调节应实际放大内容');
    assert.equal(await reopened.evaluate(() => localStorage.getItem('zhongkao.reader')), '1');
    await reopened.locator('[data-personal-view] [data-player-reader="shrink"]').click();
    const shrunkZoom = await zoomValue();
    assert.ok(!shrunkZoom || parseFloat(shrunkZoom) <= 1, '阅读调节应可缩回默认');
    assert.equal(await reopened.evaluate(() => localStorage.getItem('zhongkao.reader')), '0');
    await shot('offline-view', reopened);
    await reopened.locator('[data-personal-view]').getByRole('button', { name: '返回列表' }).click();
    await pickImage(reopened, '[data-personal-photo]', '2+2=?');
    await transcribeAndSave(reopened, '2+3=?', '2 + 2 = ?');
    assert.equal(await items(reopened).count(), 2, '断网也能校对保存');
    await onlinePage.close();
    page = reopened;

    // 重连刷新：不得发生任何补传或读取个人数据的接口调用。
    const callsBeforeReconnect = apiCalls.length;
    await context.setOffline(false);
    await page.goto(base + '/personal');
    await page.locator('[data-personal-list]').waitFor();
    assert.equal(await items().count(), 2);
    assert.equal(apiCalls.length, callsBeforeReconnect, '演示学档个人题页重连不发起任何接口调用');
    await shot('reconnected');

    // 跨页换档：保留未保存草稿时另一页切到演示学档 2，旧草稿清除且看不到学档 1 的题。
    await pickImage(page, '[data-personal-pick]', '3+3=?');
    await page.getByLabel('题面文字').fill('3 + 3 = ?');
    await switchSlot('2');
    await page.getByText('本机演示学档 2 · 共 0 条 · 仅图文复习').waitFor();
    assert.equal(await page.locator('[data-personal-compose]').count(), 0, '跨页换档撤销旧草稿');
    assert.equal(await items().count(), 0, '学档 2 看不到学档 1 的个人题');
    await pickImage(page, '[data-personal-pick]', '1+1=?');
    await transcribeAndSave(page, '1+1=?', '1 + 1 = ?');
    await switchSlot('1');
    await page.getByText('本机演示学档 1 · 共 2 条 · 仅图文复习').waitFor();
    assert.equal(await items().count(), 2, '切回学档 1 原记录完整');
    assert.equal(await page.getByText('1 + 1 = ?').count(), 0, '同名新档不串入别档题面');

    // 退出学档：跨页切到 out 后立即锁定，旧记录不可见。
    await switchSlot('out');
    await page.locator('[data-personal-locked="out"]').waitFor();
    assert.equal(await items().count(), 0, '退出后个人题列表不可见');
    assert.equal((await page.locator('body').innerText()).includes('1 + 2 = ?'), false, '退出后旧题面不可见');
    await switchSlot('1');
    await page.getByText('本机演示学档 1 · 共 2 条 · 仅图文复习').waitFor();

    // 删题与清档：只影响本档，学档 2 保持完整。
    page.once('dialog', dialog => dialog.accept());
    await items().first().getByRole('button', { name: '删除' }).click();
    await page.waitForFunction(count => document.querySelectorAll('[data-personal-item]').length === count, 1);
    const clearPrompt = new Promise(resolve => page.once('dialog', async dialog => {
      resolve(dialog.message());
      await dialog.accept();
    }));
    await page.locator('[data-personal-clear]').click();
    assert.match(await clearPrompt, /清空 本机演示学档 1 的全部个人题？其他学档不受影响/, '清档前须明确提示范围与不可恢复');
    await page.locator('.personal-empty').waitFor();
    assert.equal(await items().count(), 0);
    await switchSlot('2');
    await page.getByText('本机演示学档 2 · 共 1 条 · 仅图文复习').waitFor();
    assert.equal(await items().count(), 1, '清档只清本档，学档 2 保留');
    await switchSlot('1');
    await page.getByText('本机演示学档 1 · 共 0 条 · 仅图文复习').waitFor();

    // 已有三类题的实际入口与共享舞台：原创题、数学样例作答、物理真题分问、化学样例自评。
    await page.goto(base + '/?view=bank');
    await page.getByRole('heading', { name: '分科题库' }).waitFor();
    await page.getByRole('link', { name: /个人拍照题/ }).click();
    await page.locator('[data-personal-list]').waitFor();

    await page.goto(base + '/?view=bank');
    await page.getByRole('heading', { name: '分科题库' }).waitFor();
    const firstItem = page.locator('[data-item]').first();
    await firstItem.waitFor();
    await firstItem.click();
    await stage('item').waitFor();
    await page.locator('[data-player-source="item"] [data-player-content] article').waitFor();
    assert.equal(await page.locator('[data-player-source="item"] [data-player-label]').innerText(), '原创练习');
    const itemMode = await page.locator('[data-player-source="item"]').getAttribute('data-player-mode');
    const itemAnswerable = await page.locator('[data-player-source="item"]').getAttribute('data-player-answerable');
    assert.equal(itemAnswerable, itemMode === 'answer' ? '1' : '0', '原创题舞台可答标记必须与形态一致');
    assert.match(await page.locator('[data-player-source="item"] [data-player-note]').innerText(),
      itemMode === 'answer' ? /可作答/ : /仅预览 · 不可提交/);
    await shot('item-entry');

    // 数学样例：从题库年卷入口进入数学真题解析，再切到自编样例作答页并实际提交判分。
    await page.goto(base + '/?view=bank');
    await page.getByRole('heading', { name: '分科题库' }).waitFor();
    const mathYearLink = page.locator('.bank-years a[href="/solve/2024"]');
    await mathYearLink.waitFor();
    await mathYearLink.click();
    await page.locator('.mp-slots a[href="/solve/2024/1"]').waitFor();
    await page.locator('.mp-slots a[href="/solve/2024/1"]').click();
    await page.locator('[data-testid="legacy-lesson"][data-lesson-id="' + mathLessonId + '"]').waitFor();
    await stage('lesson').waitFor();
    assert.equal(await page.locator('[data-player-source="lesson"] [data-player-label]').innerText(), '真题分问');
    await page.getByRole('button', { name: /查看自编样例/ }).click();
    await page.locator('.mp-paper > [data-lesson-source-note="sample"]').waitFor();
    await page.locator('.mp-paper .player-stage[data-player-source="sample"]').waitFor();
    assert.equal(await page.locator('.mp-paper [data-player-label]').innerText(), '数学样例作答');
    assert.equal(await page.locator('.mp-paper .player-stage').getAttribute('data-player-mode'), 'answer');
    assert.equal(await page.locator('.mp-paper .player-stage').getAttribute('data-player-answerable'), '1');
    assert.match(await page.locator('.mp-paper [data-player-note]').innerText(), /提交判分/);
    await page.locator('.mp-options label.choice-radio').nth(1).click();
    await page.locator('.mp-submit').click();
    await page.locator('.mp-form .mp-message.mp-ok').waitFor();
    assert.match(await page.locator('.mp-form .mp-message.mp-ok').innerText(), /回答正确/);
    await shot('math-sample');

    // 物理真题分问：从年卷题位直接进入公开课片，核对共享舞台的来源与真实动作。
    await page.goto(base + '/item/paper-physics-2026-20');
    await page.locator('[data-testid="legacy-lesson"][data-lesson-id="' + physicsLessonId + '"]').waitFor();
    await page.locator('[data-testid="legacy-lesson"] .player-stage[data-player-source="lesson"]').waitFor();
    assert.equal(await page.locator('[data-testid="legacy-lesson"] [data-player-label]').innerText(), '真题分问');
    const physicsMode = await page.locator('[data-testid="legacy-lesson"] .player-stage').getAttribute('data-player-mode');
    const physicsAnswerable = await page.locator('[data-testid="legacy-lesson"] .player-stage').getAttribute('data-player-answerable');
    assert.equal(physicsAnswerable, physicsMode === 'answer' ? '1' : '0', '舞台可答标记必须与形态一致');
    assert.ok(['answer', 'preview', 'review'].includes(physicsMode));
    await shot('physics-lesson');

    // 化学样例自评：从原解析切到样例作答，展开参考答案后标记做对，确认自评仍走原有接口。
    await page.goto(base + '/item/paper-chemistry-2024-11');
    await page.locator('[data-testid="legacy-lesson"][data-lesson-id="' + chemistryLessonId + '"]').waitFor();
    await page.locator('[data-testid="legacy-lesson"] .player-stage[data-player-source="lesson"]').waitFor();
    await page.getByRole('button', { name: /查看自编样例/ }).click();
    await page.locator('.science-question > p.science-meta[role="status"]').filter({ hasText: '自编练习样例' }).waitFor();
    await page.locator('.science-question .player-stage[data-player-source="sample"]').waitFor();
    assert.equal(await page.locator('.science-question [data-player-label]').innerText(), '化学样例作答');
    assert.equal(await page.locator('.science-question .player-stage').getAttribute('data-player-mode'), 'answer');
    assert.equal(await page.locator('.science-question .player-stage').getAttribute('data-player-answerable'), '1');
    assert.match(await page.locator('.science-question [data-player-note]').innerText(), /对照自评/);
    const firstPart = page.locator('.science-part[data-part="p1"]');
    await firstPart.locator('details.science-ref summary').click();
    await firstPart.getByRole('button', { name: '做对了' }).waitFor();
    await firstPart.getByRole('button', { name: '做对了' }).click();
    await page.locator('.science-part[data-part="p1"][data-state="right"]').waitFor();
    await shot('chemistry-sample');

    // 重置确认与取消：今日页实际重置入口须写明本档个人题及图片一并删除且不可恢复，
    // 其他学档不受影响；取消不得删除，接受后本档个人题随学档一并清空。
    await page.goto(base + '/personal');
    await page.locator('[data-personal-list]').waitFor();
    await pickImage(page, '[data-personal-pick]', '5+5=?');
    await transcribeAndSave(page, '5+6=?', '5 + 5 = ?');
    assert.equal(await items().count(), 1, '重置检查前本档应有一道个人题');
    await page.goto(base + '/');
    const resetButton = page.getByRole('button', { name: '重置本组练习' });
    await resetButton.waitFor();
    const resetPrompt = new Promise(resolve => page.once('dialog', async dialog => {
      resolve(dialog.message());
      await dialog.dismiss();
    }));
    await resetButton.click();
    const resetMessage = await resetPrompt;
    assert.match(resetMessage, /本机当前学档的个人题及图片将一并删除，无法恢复，其他学档不受影响/,
      '重置确认须写明个人题及图片不可恢复');
    assert.match(resetMessage, /每日计划预算和科目目标会保留/, '重置确认须保留原有保留项说明');
    await page.goto(base + '/personal');
    await page.locator('[data-personal-list]').waitFor();
    assert.equal(await items().count(), 1, '取消重置不得删除本档个人题');
    await shot('reset-cancel');

    page.once('dialog', dialog => dialog.accept());
    await page.goto(base + '/');
    await page.getByRole('button', { name: '重置本组练习' }).click();
    await page.getByRole('button', { name: '重置本组练习' }).waitFor({ state: 'hidden' });
    await page.goto(base + '/personal');
    await page.locator('.personal-empty').waitFor();
    assert.equal(await items().count(), 0, '接受重置后本档个人题清空');

    // 邀请学档离线未核实：即使本机存有旧记录也不得显示，只展示待核实提示。
    await page.goto(base + '/personal');
    await page.locator('[data-personal-list]').waitFor();
    await page.evaluate(async () => {
      await new Promise((resolve, reject) => {
        const request = indexedDB.open('zhongkao-personal', 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(['records', 'images'], 'readwrite');
          const key = 'member-offline-check/personal-member-old';
          tx.objectStore('records').put({
            key, profile: 'member-offline-check', id: 'personal-member-old',
            text: 'MEMBER-OLD-CONTENT', createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z',
          });
          tx.objectStore('images').put(new Blob(['x'], { type: 'image/png' }), key);
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onerror = () => reject(tx.error);
        };
      });
    });
    await page.evaluate(() => localStorage.setItem('zhongkao.active', 'member-offline-check'));
    await context.setOffline(true);
    offlineExpected = true;
    await page.goto(base + '/personal');
    await page.locator('[data-personal-locked="member"]').waitFor();
    offlineExpected = false;
    assert.equal(await items().count(), 0, '未核实邀请身份不显示列表');
    assert.equal((await page.locator('body').innerText()).includes('MEMBER-OLD-CONTENT'), false, '未核实邀请身份不可见旧内容');
    await shot('member-unverified');

    assert.deepEqual(errorGroups.flat(), []);
    console.log(port, width, '个人题校对、断网重开、换档隔离、删题清档、重置确认取消、退出锁定、邀请核实与四类共享舞台通过');
  } catch (error) {
    await shot('failure');
    console.error(page.url(), errorGroups.flat(), apiCalls.slice(-5));
    throw error;
  } finally {
    await context.setOffline(false).catch(() => {});
    if (switcher && !switcher.isClosed()) await switcher.close();
  }
}

async function withTabletContext(browser, viewport, run) {
  progress('页面', viewport.width);
  const context = await browser.newContext({ viewport, hasTouch: true });
  try {
    const page = await context.newPage();
    return await run(page, viewport, context);
  } finally {
    await context.close();
  }
}

await withChromium(async browser => {
  for (const viewport of tabletViewports()) {
    await withTabletContext(browser, viewport, (page, size, context) => journey(page, { ...size, context }));
  }
});
