import { repoPath } from '../paths.mjs';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { collectErrors, collectPageErrors, forEachTabletPage, localOrigin, withChromium, withTouchPage } from './common.mjs';
import { contrast } from './contrast.mjs';

const base = localOrigin(process.argv[2] ?? 4317);
const folder = process.env.SCIENCE_EVIDENCE ?? repoPath('.local/science-paper');
mkdirSync(folder, { recursive: true });

// 切换年份链接实测：44px 最小触控、非当前项白底、深绿边框、无下划线、对比度 >=4.5；
// 当前年份 aria-pressed=true 高亮且与未选态区分，相邻实测间距 >=8px，容器可换行。
async function checkYearSwitch(page, year) {
  const group = page.locator('.science-paper .science-years[aria-label="切换年份"]');
  const links = group.locator('> a.ck-light');
  await links.first().waitFor();
  assert.ok(await links.count() >= 2, '切换年份链接数量异常');
  const boxes = [];
  for (let i = 0; i < await links.count(); i++) {
    const item = links.nth(i);
    await item.scrollIntoViewIfNeeded();
    const info = await item.evaluate(el => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const p = getComputedStyle(el.parentElement);
      return {
        text: el.textContent.trim(), pressed: el.getAttribute('aria-pressed'),
        path: new URL(el.href).pathname,
        left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height,
        bg: s.backgroundColor, borderWidth: parseFloat(s.borderTopWidth), borderColor: s.borderTopColor,
        decoration: s.textDecorationLine, parentWrap: p.flexWrap, parentRowGap: parseFloat(p.rowGap),
      };
    });
    assert.ok(info.w >= 43.9 && info.h >= 43.9, '切换年份触控不足 ' + info.w + 'x' + info.h + ' ' + info.text);
    assert.ok(info.borderWidth >= 1 && (() => {
      const [r, g, b] = info.borderColor.match(/[\d.]+/g).map(Number);
      return r < 100 && g > r && g > b;
    })(), '切换年份边框非深绿 ' + info.borderColor);
    assert.ok(!info.decoration.includes('underline'), '切换年份仍带下划线 ' + info.text);
    const box = await item.evaluate(contrast);
    assert.ok(box.ratio >= 4.5, '切换年份对比度不足 ' + box.ratio + ' ' + info.text);
    if (info.pressed === 'true') {
      assert.ok(info.path.endsWith('/' + year), '当前年份路径不符 ' + info.path);
      assert.ok(info.bg !== 'rgb(255, 255, 255)', '当前年份未高亮');
    } else {
      assert.equal(info.pressed, 'false');
      assert.equal(info.bg, 'rgb(255, 255, 255)', '非当前年份非白底');
      assert.ok(!info.path.endsWith('/' + year), '非当前年份路径误判');
    }
    assert.equal(info.parentWrap, 'wrap');
    assert.ok(info.parentRowGap >= 8);
    boxes.push(info);
  }
  const active = boxes.filter(b => b.pressed === 'true');
  assert.equal(active.length, 1, '当前年份高亮不唯一');
  assert.ok(active[0].text.startsWith(String(year) + ' 年'), '当前年份文本不符 ' + active[0].text);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      const dx = Math.max(0, b.left - a.right, a.left - b.right);
      const dy = Math.max(0, b.top - a.bottom, a.top - b.bottom);
      assert.ok(Math.hypot(dx, dy) >= 7.9, '切换年份相邻间距不足 8px: ' + a.text + ' / ' + b.text);
    }
  }
}

// .science-paper 直属返回链接：实测 >=44×44 触控区、与相邻元素上下间距 >=8px、对比度 >=4.5。
async function checkPaperBacks(page, label) {
  const links = page.locator('.science-paper > a.back:visible');
  await links.first().waitFor();
  const count = await links.count();
  assert.ok(count >= 1, label + ' 缺少返回链接');
  for (let i = 0; i < count; i++) {
    const item = links.nth(i);
    await item.scrollIntoViewIfNeeded();
    const info = await item.evaluate(el => {
      const r = el.getBoundingClientRect();
      const prev = el.previousElementSibling?.getBoundingClientRect();
      const next = el.nextElementSibling?.getBoundingClientRect();
      return {
        text: el.textContent.trim(), w: r.width, h: r.height,
        prevGap: prev ? r.top - prev.bottom : null,
        nextGap: next ? next.top - r.bottom : null,
      };
    });
    assert.ok(info.w >= 43.9 && info.h >= 43.9, label + ' 触控区不足 ' + info.w + 'x' + info.h + ' ' + info.text);
    assert.ok(info.prevGap === null || info.prevGap >= 7.9, label + ' 上方间距不足 8px: ' + info.prevGap);
    assert.ok(info.nextGap === null || info.nextGap >= 7.9, label + ' 下方间距不足 8px: ' + info.nextGap);
    const box = await item.evaluate(contrast);
    assert.ok(box.ratio >= 4.5, label + ' 对比度不足 ' + box.ratio + ' ' + info.text);
  }
  return links;
}
async function checkChemistryNavigation(page) {
  const url = base + '/solve/chem/2026';
  const list = page.locator('.science-list');
  async function readPaper() {
    await page.waitForURL(url);
    await list.getByRole('heading', { name: '2026 年化学卷' }).waitFor();
    const links = list.locator('.science-slot a');
    assert.equal(await links.count(), 14);
    return { text: await list.innerText(), links: await links.evaluateAll(items => items.map(a => a.href)) };
  }
  await page.goto(url);
  const direct = await readPaper();
  await page.goto(base + '/subject/chem');
  await page.locator('.ck-papers a[href="/solve/chem/2026"]').tap();
  assert.deepEqual(await readPaper(), direct);
  await page.goto(base + '/solve');
  await page.getByRole('link', { name: /化学年卷/ }).tap();
  assert.deepEqual(await readPaper(), direct);
  await page.goBack();
  await page.getByRole('heading', { name: '分科题库' }).waitFor();
  await page.goForward();
  assert.deepEqual(await readPaper(), direct);
  await list.locator('a[href="/item/paper-chemistry-2026-13"]').tap();
  await page.locator('.science-part[data-part="p2"]').waitFor();
  await page.goto(base + '/item/paper-chemistry-2026-13?part=p2');
  await page.locator('.science-part[data-part="p2"][data-archive-focus="true"]').waitFor();
  await page.getByRole('link', { name: /返回2026 年卷面/ }).tap();
  await page.waitForURL(url + '#q=13');
  await list.locator('[id="q=13"]').waitFor();
}

await withChromium(async browser => {
  await forEachTabletPage(browser, async (page, { width, height }) => {
    page.setDefaultTimeout(9000);
    const errors = collectErrors(page, { response: res => res.url() + ' ' + res.status() });
    const snap = async name => {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(160);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        [...document.querySelectorAll('.science-slots,.science-paper,.science-part')].every(el =>
          el.scrollWidth <= el.clientWidth + 1)), '出现横向溢出 ' + name);
      await page.screenshot({ path: folder + '/' + width + '-' + name + '.png' });
    };
    const parts = page.locator('.science-part');
    async function mark(index, right) {
      const part = parts.nth(index);
      const btn = part.getByRole('button', { name: right ? '做对了' : '做错了' });
      if (await btn.isDisabled()) await part.locator('summary').tap();
      await btn.tap();
      await page.waitForFunction(([i, state]) => document.querySelectorAll('.science-part')[i]?.dataset.state === state,
        [index, right ? 'right' : 'wrong']);
    }
    try {
      await checkChemistryNavigation(page);
      for (const [subject, id, number, count] of [['physics', 'physics', 22, 24], ['chem', 'chemistry', 13, 14]]) {
        const path = '/solve/' + subject;
        const url = base + path + '/2026';
        await page.goto(base + path);
        await page.waitForURL(url);
        const slots = page.locator('.science-slot');
        await slots.nth(count - 1).waitFor();
        assert.equal(await slots.count(), count);
        const slot = slots.nth(number - 1);
        const status = async state => page.locator('.science-slot:nth-child(' + number + ')[data-status="' + state + '"]').waitFor();
        await status('none');
        await checkYearSwitch(page, 2026);
        const yearBack = await checkPaperBacks(page, subject + ' 年卷返回');
        assert.equal(await yearBack.filter({ hasText: '返回做题' }).count(), 1);
        await slot.getByRole('link').tap();
        await page.waitForURL(base + '/item/paper-' + id + '-2026-' + number + '*');
        await parts.nth(1).waitFor();
        await checkPaperBacks(page, subject + ' 单题返回');
        assert.equal(await parts.count(), 2);
        assert.equal(await page.locator('.science-explain').count(), 0);
        // 理化自评：未看参考答案前自评按钮禁用，成色后对比度 ≥4.5，且底色不与可用态深绿相同（禁用易辨）。
        const selfRight = parts.nth(0).getByRole('button', { name: '做对了' });
        assert.ok(await selfRight.isDisabled());
        const lockedSelf = await selfRight.evaluate(contrast);
        assert.ok(lockedSelf.ratio >= 4.5, '自评禁用对比度 ' + lockedSelf.ratio);
        assert.notEqual(await selfRight.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(23, 96, 82)');
        await mark(0, false);
        // 展开参考答案后自评解锁，成色后对比度 ≥4.5。
        const openSelf = await parts.nth(0).getByRole('button', { name: '做对了' }).evaluate(contrast);
        assert.ok(openSelf.ratio >= 4.5, '自评可用对比度 ' + openSelf.ratio);
        await snap(subject + '-part');
        await page.goBack();
        await status('partial');
        await page.reload();
        await status('partial');
        await slot.scrollIntoViewIfNeeded();
        await snap(subject + '-list');
        await slot.getByRole('link').tap();
        await parts.nth(1).waitFor();
        assert.equal(await parts.first().getAttribute('data-state'), 'wrong');
        await mark(1, true);
        await page.locator('.science-explain summary').tap();
        await snap(subject + '-fix');
        await page.goBack();
        await status('fix');
        await slot.getByRole('link').tap();
        await parts.nth(1).waitFor();
        await mark(0, true);
        await snap(subject + '-completed');
        await page.goBack();
        await status('done');
        const refresh = page.waitForResponse(r => r.url().includes('/api/me/solve/' + subject + '/2026'));
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
        await refresh;
        await status('done');
        await page.reload();
        await status('done');
      }
      await page.goto(base + '/solve/physics/2025');
      await checkYearSwitch(page, 2025);
      await page.locator('.science-slot').nth(3).getByRole('link').tap();
      const option = key => page.locator('.science-options button').filter({ hasText: new RegExp('^' + key) });
      // 判分题作答前：未选项时提交禁用，成色后对比度 ≥4.5 且不与可用态深绿相同。
      const judgeSubmit = page.getByRole('button', { name: '提交答案' });
      assert.ok(await judgeSubmit.isDisabled());
      const lockedSubmit = await judgeSubmit.evaluate(contrast);
      assert.ok(lockedSubmit.ratio >= 4.5, '判分提交禁用对比度 ' + lockedSubmit.ratio);
      assert.notEqual(await judgeSubmit.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(23, 96, 82)');
      await option('A').tap();
      await page.getByRole('button', { name: '提交答案' }).tap();
      await page.locator('.science-part[data-state="wrong"]').waitFor();
      await option('B').tap();
      await page.getByRole('button', { name: '提交订正' }).tap();
      await page.locator('.science-part[data-state="right"]').waitFor();
      await snap('physics-corrected');
      await page.reload();
      await page.locator('.science-part[data-state="right"]').waitFor();
      assert.equal(await option('B').getAttribute('aria-pressed'), 'true');
      // 已答对后：选项全部禁用，选中与非选中成色后对比度 ≥4.5；选中底色与非选中不同，禁用底不再纯白。
      const chosen = page.locator('.science-options button[aria-pressed=true]').first();
      const idle = page.locator('.science-options button[aria-pressed=false]').first();
      assert.ok(await chosen.isDisabled());
      assert.ok(await idle.isDisabled());
      const chosenBox = await chosen.evaluate(contrast);
      const idleBox = await idle.evaluate(contrast);
      assert.ok(chosenBox.ratio >= 4.5 && idleBox.ratio >= 4.5,
        '已答选项对比度 ' + chosenBox.ratio + '/' + idleBox.ratio);
      assert.notEqual(await idle.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)');
      assert.notEqual(await chosen.evaluate(el => getComputedStyle(el).backgroundColor),
        await idle.evaluate(el => getComputedStyle(el).backgroundColor));
      await page.goBack();
      await page.locator('.science-slot:nth-child(4)[data-status="done"]').waitFor();
      await page.locator('.science-slot:nth-child(9)').getByRole('link').tap();
      await option('C').tap();
      await option('A').tap();
      await page.getByRole('button', { name: '提交答案' }).tap();
      await page.locator('.science-part[data-state="right"]').waitFor();
      await snap('physics-multi');
      // 独立页实测两科年卷返回做题与单题返回年卷的可用性：真实点击回到目标页，不影响主页面状态与 errors。
      await withTouchPage(browser, { width, height }, async backPage => {
        backPage.setDefaultTimeout(9000);
        const backPageErrors = collectPageErrors(backPage);
        for (const yearPath of ['/solve/physics/2026', '/solve/chem/2025']) {
          await backPage.goto(base + yearPath);
          const back = await checkPaperBacks(backPage, yearPath + ' 返回做题');
          const toSolve = back.filter({ hasText: '返回做题' });
          assert.equal(await toSolve.count(), 1);
          await toSolve.tap();
          await backPage.waitForURL('**/solve');
          await backPage.locator('nav.science-years[aria-label="理化年卷"]').waitFor();
        }
        await backPage.goto(base + '/item/paper-physics-2026-1');
        const qBack = await checkPaperBacks(backPage, '物理单题返回年卷');
        const toYear = qBack.filter({ hasText: /返回2026.*年卷面/ });
        assert.equal(await toYear.count(), 1);
        await toYear.tap();
        await backPage.waitForURL('**/solve/physics/2026*');
        await backPage.locator('.science-paper .science-slots .science-slot').first().waitFor();
        assert.deepEqual(backPageErrors, [], '返回可用性独立页脚本错误');
      });
      assert.deepEqual(errors, []);
      console.log(width, '两科最新年、逐问自评、后退、刷新、pageshow、订正通过');
    } catch (e) {
      console.error(page.url(), errors, (await page.locator('body').innerText()).slice(0, 420));
      await page.screenshot({ path: folder + '/' + width + '-failure.png' });
      throw e;
    }
  });
});
