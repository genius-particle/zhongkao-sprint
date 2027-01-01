import { repoPath } from '../paths.mjs';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { collectErrors, collectPageErrors, forEachTabletPage, localOrigin, withChromium, withTouchPage } from './common.mjs';
import { contrast } from './contrast.mjs';

const base = localOrigin(process.argv[2] ?? 4317);
const folder = process.env.MATH_EVIDENCE ?? repoPath('.local/math-paper');
mkdirSync(folder, { recursive: true });

// 链接按钮实测：44px 最小触控、非当前项白底、深绿边框、无下划线、文字对比度 >=4.5，父级 flex 容器相邻间距 >=8px 且可换行。
async function checkLinkButtons(links, label) {
  await links.first().waitFor();
  const count = await links.count();
  assert.ok(count >= 1, label + ' 未找到链接');
  const boxes = [];
  for (let i = 0; i < count; i++) {
    const item = links.nth(i);
    await item.scrollIntoViewIfNeeded();
    const info = await item.evaluate(el => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const p = getComputedStyle(el.parentElement);
      return {
        text: el.textContent.trim(), left: r.left, top: r.top, right: r.right, bottom: r.bottom,
        w: r.width, h: r.height, bg: s.backgroundColor, borderWidth: parseFloat(s.borderTopWidth),
        borderColor: s.borderTopColor, decoration: s.textDecorationLine, fontSize: parseFloat(s.fontSize),
        parentDisplay: p.display, parentWrap: p.flexWrap, parentRowGap: parseFloat(p.rowGap),
      };
    });
    assert.ok(info.w >= 43.9 && info.h >= 43.9, label + ' 触控尺寸不足 ' + info.w + 'x' + info.h + ' ' + info.text);
    assert.ok(info.borderWidth >= 1 && (() => {
      const [r, g, b] = info.borderColor.match(/[\d.]+/g).map(Number);
      return r < 100 && g > r && g > b;
    })(), label + ' 边框非深绿 ' + info.borderColor);
    assert.ok(!info.decoration.includes('underline'), label + ' 仍带下划线 ' + info.text);
    assert.ok(info.fontSize >= 14, label + ' 字号过小 ' + info.fontSize);
    if (info.bg !== 'rgb(255, 255, 255)') assert.equal(await item.getAttribute('aria-pressed'), 'true', label + ' 非当前项非白底');
    const box = await item.evaluate(contrast);
    assert.ok(box.ratio >= 4.5, label + ' 对比度不足 ' + box.ratio + ' ' + info.text);
    boxes.push(info);
  }
  const container = boxes[0];
  if (container.parentDisplay === 'flex') {
    assert.equal(container.parentWrap, 'wrap', label + ' 不可换行');
    assert.ok(container.parentRowGap >= 8, label + ' 行间距不足 8px');
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      const dx = Math.max(0, b.left - a.right, a.left - b.right);
      const dy = Math.max(0, b.top - a.bottom, a.top - b.bottom);
      assert.ok(Math.hypot(dx, dy) >= 7.9, label + ' 相邻间距不足 8px: ' + a.text + ' / ' + b.text);
    }
  }
}
await withChromium(async browser => {
  await forEachTabletPage(browser, async (page, { width, height }) => {
    page.setDefaultTimeout(8000);
    const btn = name => page.getByRole('button', { name });
    const link = name => page.getByRole('link', { name });
    const snap = async name => {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(150);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        [...document.querySelectorAll('.mp-paper, .mp-slots, .mp-part, .mp-form')].every(el =>
          el.scrollWidth <= el.clientWidth + 1)), name + ' 横向溢出');
      await page.screenshot({ path: folder + '/' + width + '-' + name + '.png' });
    };
    const errors = collectErrors(page);
    try {
      await page.goto(base + '/solve');
      // R11 题库理化两入口与数学年卷入口：白底深绿边框、44px 触控、间距 >=8px、可换行。
      const bankScienceLinks = page.locator('nav.science-years[aria-label="理化年卷"] > a.ck-light');
      await bankScienceLinks.first().waitFor();
      assert.equal(await bankScienceLinks.count(), 2);
      await checkLinkButtons(bankScienceLinks, '题库理化两入口');
      await checkLinkButtons(page.locator('.bank-years a'), '题库数学年卷入口');
      await page.locator('a[href="/solve/2024"]').first().tap();
      await page.locator('.mp-slots #q23').waitFor();
      // R12 数学年卷「返回做题」：不再是裸链接，白底深绿边框且 44px 触控。
      await checkLinkButtons(page.locator('.mp-year > a[href="/solve"]').filter({ hasText: '返回做题' }), '数学年卷返回做题');
      await page.locator('.main-nav [aria-current="page"]').filter({ hasText: '做题' }).waitFor();
      assert.equal(await page.locator('.mp-slots li').count(), 23);
      await snap('year');
      await page.locator('#q8 a').tap();
      const submit = page.locator('.mp-submit');
      await submit.waitFor();
      // 真实作答前：未选项时提交禁用，成色后对比度 ≥4.5，且底色不与可用态深绿相同（禁用易辨）。
      assert.ok(await submit.isDisabled());
      const lockedSubmit = await submit.evaluate(contrast);
      assert.ok(lockedSubmit.ratio >= 4.5, '未作答禁用提交对比度 ' + lockedSubmit.ratio);
      assert.notEqual(await submit.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(19, 100, 82)');
      await btn(/^A\s/).tap();
      // 选中后解锁：提交可用，成色后对比度 ≥4.5 且保持可用态深绿底。
      const readySubmit = await submit.evaluate(contrast);
      assert.ok(readySubmit.ratio >= 4.5, '选中后提交对比度 ' + readySubmit.ratio);
      assert.equal(await submit.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(19, 100, 82)');
      await btn('提交答案').tap();
      await page.locator('.mp-message').filter({ hasText: '漏选' }).waitFor();
      assert.equal(await btn('查看示范答案').count(), 0);
      assert.equal(await btn(/^A\s/).getAttribute('aria-pressed'), 'true');
      await snap('missing');
      await btn(/^D\s/).tap();
      await btn(/^C\s/).tap();
      await btn('再次提交').tap();
      await btn('查看示范答案').tap();
      await page.locator('.mp-solution summary').tap();
      await page.locator('.mp-history li').nth(1).waitFor();
      await snap('graded');
      await link(/回.*2024.*年卷/).tap();
      await page.locator('#q8 .mp-last').filter({ hasText: '答对' }).waitFor();
      await page.waitForFunction(() => {
        const box = document.querySelector('#q8')?.getBoundingClientRect();
        return box && box.top >= 0 && box.bottom <= innerHeight;
      });
      await page.locator('#q11 a').tap();
      const fill = page.locator('.mp-fill input');
      await fill.fill('2');
      await btn('提交答案').tap();
      await btn('再次提交').waitFor();
      await fill.fill('6/2');
      await btn('再次提交').tap();
      await page.locator('.mp-message.mp-ok').waitFor();
      await page.reload();
      await page.locator('.mp-history li').nth(1).waitFor();
      assert.equal(await fill.inputValue(), '6/2');
      await snap('fill');
      await link(/返回本卷/).tap();
      await page.waitForURL('**/solve/2024#q=11');
      await page.locator('#q11 .mp-last').filter({ hasText: '答对' }).waitFor();
      await page.goto(base + '/solve/2024/7');
      const options = page.getByRole('radio');
      await options.nth(3).waitFor();
      assert.equal(await options.count(), 4);
      await page.locator('.mp-option label').filter({ hasText: /^D\s/ }).tap();
      assert.ok(await page.getByRole('radio', { name: /^D\s/ }).isChecked());
      assert.equal(await page.locator('.mp-options input:checked').count(), 1);
      await options.nth(3).press('ArrowRight');
      assert.ok(await options.first().isChecked());
      assert.ok(await options.first().evaluate(el => el === document.activeElement));
      await page.keyboard.press('ArrowLeft');
      assert.ok(await options.nth(3).isChecked());
      await btn('放大选项D图').tap();
      await page.locator('dialog[open]').waitFor();
      await snap('option-zoom');
      await btn('关闭大图').tap();
      assert.ok(await options.nth(3).isChecked());
      // 重新放大后按 Esc：弹层关闭且焦点回到原缩略图按钮，选中状态保持。
      await btn('放大选项D图').click();
      await page.locator('dialog[open]').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('dialog[open]').waitFor({ state: 'hidden' });
      assert.equal(await page.locator('dialog[open]').count(), 0);
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '放大选项D图');
      assert.ok(await btn('放大选项D图').evaluate(el => el === document.activeElement), 'Esc 后焦点未回原缩略图');
      assert.ok(await options.nth(3).isChecked());
      await btn('提交答案').tap();
      await page.locator('.mp-message.mp-ok').waitFor();
      // 已答锁定后：选中与非选中选项均禁用，文字与选项字母成色后对比度 ≥4.5；
      // 禁用底不再是白底（易辨），选中项底色仍与非选中项不同（选中可辨）。
      const picked = page.locator('.mp-options label:has(input:checked)').first();
      const idle = page.locator('.mp-options label:has(input:not(:checked))').first();
      assert.ok(await picked.locator('input').isDisabled());
      assert.ok(await idle.locator('input').isDisabled());
      const pickedBox = await picked.evaluate(contrast);
      const idleBox = await idle.evaluate(contrast);
      // contrast 已含按钮内全部 b 字母的最低比值，选中项字母一并被覆盖。
      assert.ok(pickedBox.ratio >= 4.5 && idleBox.ratio >= 4.5,
        '已答选项对比度 ' + pickedBox.ratio + '/' + idleBox.ratio);
      assert.notEqual(await idle.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)');
      assert.notEqual(await picked.evaluate(el => getComputedStyle(el).backgroundColor),
        await idle.evaluate(el => getComputedStyle(el).backgroundColor));
      await page.goto(base + '/solve/2024/16');
      const parts = page.locator('.mp-part');
      await parts.nth(1).waitFor();
      assert.equal(await parts.locator('.mp-solution').count(), 0);
      await parts.first().locator('.mp-reveal').tap();
      await parts.first().getByRole('button', { name: '没答出来', exact: true }).tap();
      await parts.first().locator('details p').waitFor();
      assert.equal(await parts.nth(1).locator('details').count(), 0);
      await snap('part');
      await page.reload();
      await parts.first().locator('details p').waitFor();
      const reassess = parts.first().getByRole('group', { name: '第 1 问重新自评', exact: true });
      assert.ok(await reassess.getByRole('button', { name: '订正后重新自评：我答对了', exact: true }).isVisible());
      assert.ok(await reassess.getByRole('button', { name: '订正后重新自评：没答出来', exact: true }).isVisible());
      await parts.nth(1).locator('.mp-reveal').tap();
      await parts.nth(1).getByRole('button', { name: '我答对了', exact: true }).tap();
      await parts.nth(1).locator('details p').waitFor();
      assert.ok(await parts.nth(1).getByText(/^我的自评\s+答对了$/).isVisible());
      assert.ok(await parts.first().getByText(/^我的自评\s+没答出来$/).isVisible(), '第二问首评不应改变第一问的自评');
      await page.goto(base + '/solve/2024/1');
      await page.getByText('已是第一题').waitFor();
      await link(/下一题/).tap();
      await page.waitForURL('**/solve/2024/2');
      await page.getByRole('heading', { name: '2024 年数学 · 第 2 题', exact: true }).waitFor();
      await page.locator('.mp-meta').filter({ hasText: '单选题' }).waitFor();
      await link(/上一题/).tap();
      await page.getByText('已是第一题').waitFor();
      await page.goto(base + '/solve/2024/23');
      await page.getByText('已是最后一题').waitFor();
      await page.goto(base + '/solve/2024/999?part=2');
      await page.getByRole('alert').filter({ hasText: '找不到这份卷面或题号' }).waitFor();
      await link(/返回2024 年卷面/).tap();
      await page.waitForURL(base + '/solve/2024');
      await page.locator('.mp-slots a[href="/solve/2024/23"]').waitFor();
      // 独立页验证 /solve/abc 与年卷请求失败态：失败提示明确、回退做题链接 44px 可用，不污染主页面 errors。
      await withTouchPage(browser, { width, height }, async alertPage => {
        alertPage.setDefaultTimeout(8000);
        const alertPageErrors = collectPageErrors(alertPage);
        await alertPage.goto(base + '/solve/abc');
        const invalidAlert = alertPage.locator('.mp-paper[role="alert"]').filter({ hasText: '没有这个年份的数学卷' });
        await invalidAlert.waitFor();
        const invalidBack = invalidAlert.locator('> a[href="/solve"]');
        await checkLinkButtons(invalidBack, '非法年份返回做题');
        await invalidBack.tap();
        await alertPage.waitForURL('**/solve');
        await alertPage.locator('nav.science-years[aria-label="理化年卷"]').waitFor();

        await alertPage.route(/\/api\/me\/solve\/2024(\?|$)/, route =>
          route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"mock year failure"}' }));
        await alertPage.goto(base + '/solve/2024');
        const failedAlert = alertPage.locator('.mp-paper[role="alert"]').filter({ hasText: '这份年卷未能加载' });
        await failedAlert.waitFor();
        const failedBack = failedAlert.locator('> a[href="/solve"]');
        await checkLinkButtons(failedBack, '年卷失败返回做题');
        assert.ok(await failedAlert.getByRole('button', { name: '重试', exact: true }).isVisible(), '年卷失败重试按钮不可见');
        await failedBack.tap();
        await alertPage.waitForURL('**/solve');
        await alertPage.locator('nav.science-years[aria-label="理化年卷"]').waitFor();

        await alertPage.route(/\/api\/me\/solve\/2026\/1(\?|$)/, route =>
          route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"mock question failure"}' }));
        await alertPage.goto(base + '/solve/2026/1');
        const failedQuestion = alertPage.locator('.mp-paper[role="alert"]').filter({ hasText: '题面未能加载' });
        await failedQuestion.waitFor();
        const questionBack = failedQuestion.locator('> a[href="/solve/2026#q=1"]');
        await checkLinkButtons(questionBack, '单题失败返回年卷');
        await questionBack.tap();
        await alertPage.waitForURL('**/solve/2026#q=1');
        await alertPage.locator('.mp-slots #q1').waitFor();
        assert.deepEqual(alertPageErrors, [], '失败态独立页脚本错误');
      });
      assert.deepEqual(errors, []);
      console.log(width, '年卷、漏选补交、回卷定位、填空历史、分问解析、前后题及首末题通过');
    } catch (error) {
      console.error(page.url(), errors, (await page.locator('body').innerText()).slice(0, 360));
      await page.screenshot({ path: folder + '/' + width + '-failure.png' });
      throw error;
    }
  });
});
