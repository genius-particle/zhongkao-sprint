import { repoPath } from '../paths.mjs';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { collectErrors, forEachTabletPage, localOrigin, withChromium } from './common.mjs';

const base = localOrigin(process.argv[2] ?? 4317);
const output = process.env.EXAM_EVIDENCE || repoPath('.local/exams');
mkdirSync(output, { recursive: true });
await withChromium(async browser => {
  await forEachTabletPage(browser, async (page, { width, height }) => {
    page.setDefaultTimeout(9000);
    const errors = collectErrors(page);
    const dialog = page.getByRole('dialog');
    const btn = name => page.getByRole('button', { name });
    const link = name => page.getByRole('link', { name });
    const rows = page.locator('.mp-slots > li, .science-slot');
    async function checkPaper(subject, year, count) {
      // 数学年份按钮先于异步卷面更新，须等目标卷标题和末题链接同时就绪。
      const title = year + ' 年' + ({ math: '数学', physics: '物理', chemistry: '化学' })[subject] + '卷';
      await page.getByRole('heading', { name: title, exact: true }).waitFor();
      await rows.last().getByRole('link').getByText('第 ' + count + ' 题', { exact: true }).waitFor();
      assert.equal(await rows.count(), count, title + '题数');
      assert.deepEqual(await rows.locator('a > b').allTextContents(),
        Array.from({ length: count }, (_, i) => '第 ' + (i + 1) + ' 题'), title + '逐题题号');
    }
    async function inspect(name) {
      await page.waitForTimeout(130);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        [...document.querySelectorAll('dialog[open], .ck-scroll, .paper-practice')].every(d =>
          d.scrollWidth <= d.clientWidth + 1 && (d.tagName !== 'DIALOG' || d.offsetHeight <= innerHeight))));
      await page.screenshot({ path: output + '/' + width + '-' + name + '.png' });
    }
    async function point(subject, word) {
      await page.goto(base + '/subject/' + subject);
      await page.getByRole('searchbox', { name: '搜索考点或章节' }).fill(word);
      await btn(/^查找$/).tap();
      await dialog.getByRole('button', { name: new RegExp('^' + word + ' ') }).first().tap();
      await dialog.getByText('相关真题', { exact: true }).waitFor();
      await dialog.getByText('相关真题', { exact: true }).scrollIntoViewIfNeeded();
    }
    async function reveal() {
      await btn('查看示范答案').tap();
      await page.getByText('查看讲解', { exact: true }).tap();
      await page.locator('.paper-solution details[open] p').waitFor();
    }
    async function revealScience() {
      const parts = page.locator('.science-part');
      await parts.first().waitFor();
      for (const part of await parts.all()) {
        await part.locator('summary').tap();
        assert.ok((await part.locator('details[open] p').innerText()).trim());
        await part.getByRole('button', { name: '做对了' }).tap();
        await part.locator('.science-verdict.ok').waitFor();
      }
      await page.locator('.science-explain summary').tap();
      assert.ok((await page.locator('.science-explain[open] p').innerText()).trim());
    }
    try {
      const missing = [];
      for (const [subject, key, names] of [
        ['physics', '电学', ['欧姆定律']],
        ['math', '数与式', ['算术平方根与平方根', '完全平方公式']],
        ['chemistry', '变化与方程式', ['质量守恒定律']],
        ['math', '整式的乘法', ['完全平方公式']],
        ['physics', 'all', ['欧姆定律']],
      ]) {
        await page.goto(base + '/subject/' + subject + '#doc=list-' + key);
        await dialog.getByRole('heading', { name: '题型清单' }).waitFor();
        for (const name of names) {
          if (!await dialog.getByRole('button', { name: new RegExp('^' + name + ' ') }).count()) {
            missing.push(key + ' 缺 ' + name);
          }
        }
        if (key === '数与式') await inspect('legacy-group');
      }
      const name = '一次函数的图象和性质';
      await page.goto(base + '/subject/math#point=mt_8b_ch23_002');
      for (const [year, number] of [[2024, 1], [2025, 20]]) {
        await dialog.getByRole('heading', { name }).waitFor();
        const years = link(/^2024 年 ›$/);
        await years.scrollIntoViewIfNeeded();
        const top = await dialog.locator('.ck-scroll').evaluate(el => el.scrollTop);
        await years.tap();
        await checkPaper('math', 2024, 23);
        if (year === 2025) {
          await link(/^2025 年 ›$/).tap();
          await checkPaper('math', year, 23);
        }
        await page.waitForURL(url => url.pathname === '/solve/' + year);
        await link(new RegExp('^第 ' + number + ' 题 ')).tap();
        await page.getByRole('heading', { name: year + ' 年数学 · 第 ' + number + ' 题' }).waitFor();
        if (year === 2025) {
          await link(/下一题/).tap();
          await page.getByRole('heading', { name: '2025 年数学 · 第 21 题' }).waitFor();
          await link(/上一题/).tap();
          await page.getByRole('heading', { name: '2025 年数学 · 第 20 题' }).waitFor();
          await page.reload();
        }
        await link(/返回本卷/).tap();
        await page.getByRole('heading', { name: year + ' 年数学卷' }).waitFor();
        const selected = page.locator('.mp-focus').filter({ hasText: '第 ' + number + ' 题' });
        await selected.waitFor();
        assert.equal(new URL(page.url()).hash, '#q=' + number);
        await inspect('paper-return-' + year);
        const visible = await selected.evaluate(el => {
          const row = el.getBoundingClientRect();
          return row.top >= -1 && row.bottom <= innerHeight + 1;
        });
        assert.ok(visible, '返回本卷应直接看到第 ' + number + ' 题');
        const back = link('返回' + name);
        if (!await back.count()) {
          missing.push('从单题返回本卷后缺少原考点');
          break;
        }
        await back.tap();
        await dialog.getByRole('heading', { name }).waitFor();
        const restored = await dialog.locator('.ck-scroll').evaluate(el => el.scrollTop);
        assert.ok(Math.abs(top - restored) <= 2, '考点滚动恢复 ' + top + ' → ' + restored);
      }
      assert.deepEqual(missing, []);
      const unrelated = encodeURIComponent(JSON.stringify({ s: 'math', point: 'mt_8b_ch23_002' }));
      await page.goto(base + '/solve/2024/1?fromCockpit=' + unrelated);
      await link(/返回本卷/).tap();
      await page.getByRole('heading', { name: '2024 年数学卷' }).waitFor();
      assert.equal(await link('返回' + name).count(), 0);
      console.log(width, height, '旧版题型清单与跨年卷面返回原考点通过');
      await point('math', '有序数对与平面直角坐标系');
      assert.equal(await link(/去做题/).count(), 3);
      await page.getByText(/其余 \d+ 道真题/).tap();
      assert.ok(await link(/去做题/).count() > 3);
      await inspect('math-hits');
      await link(/2024 年 · 第 10 题/).tap();
      await page.waitForURL(/\/solve\/2024\/10/);
      await page.getByLabel('我的草稿').fill('C');
      assert.deepEqual(await page.locator('.main-nav [aria-current=page]').allTextContents(), ['做题']);
      await btn('放大题图').tap();
      await inspect('zoom');
      await btn('关闭大图').tap();
      assert.equal(await page.getByLabel('我的草稿').inputValue(), 'C');
      await page.locator('.mp-options label').filter({ hasText: /^C\s/ }).tap();
      assert.ok(await page.getByRole('radio', { name: /^C\s/ }).isChecked());
      await btn('提交答案').tap();
      await reveal();
      await inspect('math-solution');
      await link(/下一题/).tap();
      await page.waitForURL(url => url.pathname === '/solve/2024/11');
      await link(/返回有序数对/).waitFor();
      await link(/上一题/).tap();
      await page.waitForURL(url => url.pathname === '/solve/2024/10');
      await page.reload();
      await link(/返回有序数对/).tap();
      await dialog.getByText('相关真题', { exact: true }).waitFor();
      assert.ok(await link(/去做题/).count() > 3, '从数学单题返回保留真题展开状态');
      await btn('查看课后题与题型').tap();
      await dialog.getByRole('heading', { name: '课后题', exact: true }).waitFor();
      await dialog.getByRole('heading', { name: '题型', exact: true }).waitFor();
      await inspect('references');
      await dialog.getByText('一次函数', { exact: true }).tap();
      await dialog.locator('details[open]').getByRole('button', { name: /一次函数和正比例函数的概念/ }).tap();
      await dialog.getByRole('heading', { name: '一次函数和正比例函数的概念' }).waitFor();
      await point('math', '用频率估计概率');
      await dialog.getByText('近三年暂无对应真题。').waitFor();
      assert.equal(await dialog.locator('.ck-test').count(), 0);
      // E03 选项图：2024 第 7 题原创轴对称选项图；从年卷页进题，放大关闭不丢已选。
      await page.goto(base + '/solve/2024');
      await page.getByRole('heading', { name: '2024 年数学卷' }).waitFor();
      await link(/^第 7 题/).tap();
      await page.waitForURL(/\/solve\/2024\/7/);
      await page.getByRole('heading', { name: '2024 年数学 · 第 7 题' }).waitFor();
      await page.locator('.mp-option').first().waitFor();
      assert.equal(await page.locator('.mp-option').count(), 4);
      await page.locator('.mp-option label').filter({ hasText: /^B\s/ }).tap();
      assert.ok(await page.getByRole('radio', { name: /^B\s/ }).isChecked());
      await btn('放大选项B图').tap();
      await inspect('math-option-zoom');
      await btn('关闭大图').tap();
      const picked = page.locator('.mp-options label:has(input:checked)');
      assert.equal(await picked.count(), 1);
      assert.ok(await picked.filter({ hasText: 'B' }).count(), '放大关闭应保留已选');
      for (const [subject, name, slot] of [
        ['math', '等边三角形的性质与判定', 'math/2024/4'],
        ['physics', '液体的压强', 'physics/2026/8'],
        ['chemistry', '溶质的质量分数', 'chemistry/2025/11'],
      ]) {
        await point(subject, name);
        const sample = dialog.locator('.ck-test');
        assert.equal(await sample.locator('.paper-practice').count(), 0);
        const request = page.waitForResponse(r => r.url().endsWith('/api/me/papers/' + slot));
        if (subject === 'math') await dialog.getByText(/^暂无专项练习/).waitFor();
        await sample.getByText(/^考点自测 .*（自编）$/).tap();
        assert.ok((await request).ok());
        assert.equal(await btn('我答对了').count(), 0);
        await reveal();
        await btn('我答对了').tap();
        await dialog.getByRole('status').filter({ hasText: '自测标记「拿下」' }).waitFor();
        await inspect(subject + '-test');
        await btn('还没懂').tap();
        await dialog.locator('.ck-mark b').filter({ hasText: '薄弱' }).waitFor();
        await btn('我答对了').tap();
        await dialog.getByRole('status').filter({ hasText: '保留手动标记「薄弱」' }).waitFor();
      }
      await point('physics', '欧姆定律');
      assert.equal(await dialog.getByText(/参考资料/).count(), 0);
      await link(/2024 年 · 第 19 题/).tap();
      await page.waitForURL(url => url.pathname === '/item/paper-physics-2024-19');
      await btn('放大题图').tap();
      await inspect('physics-zoom');
      await btn('关闭大图').tap();
      await revealScience();
      await link(/返回考点/).tap();
      await dialog.getByRole('heading', { name: '欧姆定律' }).waitFor();
      await dialog.getByText('相关真题', { exact: true }).waitFor();
      await point('chem', '质量守恒定律');
      await link(/2024 年 · 第 11 题/).tap();
      await page.waitForURL(url => url.pathname === '/item/paper-chemistry-2024-11');
      await revealScience();
      await link(/返回考点/).tap();
      await dialog.getByRole('heading', { name: '质量守恒定律' }).waitFor();
      await dialog.getByText('相关真题', { exact: true }).waitFor();
      await link(/^2024 年 ›$/).tap();
      await checkPaper('chemistry', 2024, 14);
      await link(/^2025 年 ·/).tap();
      await checkPaper('chemistry', 2025, 14);
      await link(/返回考点/).tap();
      await dialog.getByText('相关真题', { exact: true }).waitFor();
      await page.goto(base + '/subjects');
      await link(/2024 年.*查看卷面/).tap();
      await page.locator('.mp-year').waitFor();
      await checkPaper('math', 2024, 23);
      for (const [subject, n, q] of [['math', 23, 1], ['physics', 24, 9], ['chemistry', 14, 11]]) {
        const list = '/solve/' + ({ math: '', physics: 'physics/', chemistry: 'chem/' })[subject] + '2024';
        const item = subject === 'math' ? list + '/' + q : '/item/paper-' + subject + '-2024-' + q;
        await page.goto(base + '/subject/' + subject);
        await link(/^2024 年 · /).tap();
        await page.waitForURL(url => url.pathname === list);
        await checkPaper(subject, 2024, n);
        await link(new RegExp('^第 ' + q + ' 题 ')).tap();
        await page.waitForURL(url => url.pathname === item);
        assert.equal(await dialog.count(), 0);
        if (subject === 'math') {
          await page.locator('.mp-options label').filter({ hasText: /^B\s/ }).tap();
          await btn('提交答案').tap();
          await reveal();
        } else if (subject === 'physics') {
          for (const key of ['A', 'C']) await btn(new RegExp('^' + key + ' ')).tap();
          await btn('提交答案').tap();
          await page.locator('.science-verdict.ok').waitFor();
          await page.locator('.science-explain summary').tap();
          await page.locator('.science-explain[open] p').waitFor();
        } else await revealScience();
        await inspect(subject + '-paper');
        await link(/返回本卷|返回2024 年卷面/).tap();
        await page.waitForURL(url => url.pathname === list && url.hash === '#q=' + q);
        await checkPaper(subject, 2024, n);
        assert.equal(await page.getByText('查看讲解', { exact: true }).count(), 0);
        for (const y of [2025, 2026]) {
          await link(new RegExp('^' + y + ' 年')).tap();
          await page.locator('.science-years [aria-pressed=true]').filter({ hasText: String(y) }).waitFor();
          await checkPaper(subject, y, n);
        }
        if (subject === 'chemistry') {
          await link(/^第 1 题 /).tap();
          await page.locator('.science-meta').filter({ hasText: '原卷题面未收录' }).waitFor();
          await page.locator('.science-stem').waitFor();
        }
        for (const old of ['?panel=year-2024', '#doc=past-2024']) {
          await page.goto(base + '/subject/' + subject + old);
          await page.waitForURL(url => url.pathname === list && !url.hash && !url.search);
          await checkPaper(subject, 2024, n);
          assert.equal(await dialog.count(), 0);
          // 首屏跳转必须稳定结束，点题再后退只能回到独立卷面。
          await rows.nth(q - 1).getByRole('link').tap();
          await page.waitForURL(url => url.pathname === item);
          await link(/返回本卷|返回2024 年卷面/).waitFor();
          await page.goBack();
          await page.waitForURL(url => url.pathname === list && !url.hash && !url.search);
          await checkPaper(subject, 2024, n);
        }
        await page.goto(base + '/subject/' + subject + '?panel=year-2024&q=' + q);
        await page.waitForURL(url => url.pathname === item && !url.search && !url.hash);
        await link(/返回本卷|返回2024 年卷面/).tap();
        await page.waitForURL(url => url.pathname === list && url.hash === '#q=' + q);
        await checkPaper(subject, 2024, n);
        await page.goto(base + '/subject/' + subject + '#doc=past-2024&q=' + q);
        await page.waitForURL(url => url.pathname === item);
        await link(/返回本卷|返回2024 年卷面/).waitFor();
        await page.reload();
        await link(/返回本卷|返回2024 年卷面/).tap();
        await page.waitForURL(url => url.pathname === list && url.hash === '#q=' + q);
        await checkPaper(subject, 2024, n);
        await page.goBack();
        await page.waitForURL(url => url.pathname === item);
        await link(/返回本卷|返回2024 年卷面/).waitFor();
        await page.goForward();
        await page.waitForURL(url => url.pathname === list && url.hash === '#q=' + q);
        await checkPaper(subject, 2024, n);
      }
      await page.goto(base + '/solve/2025/99');
      await page.getByRole('alert').filter({ hasText: '找不到这份卷面' }).waitFor();
      assert.deepEqual(errors, []);
      console.log(width, height, '三科下钻、单题返回、换年、图形、示范答案与讲解通过');
    } catch (error) {
      await page.screenshot({ path: output + '/failure.png' });
      console.error(page.url(), (await page.locator('body').innerText()).slice(-380), errors);
      throw error;
    }
  });
});
