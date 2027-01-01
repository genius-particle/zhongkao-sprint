import { repoPath } from '../paths.mjs';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import concepts from '../../catalog/concepts.json' with { type: 'json' };
import lessons from '../../catalog/lessons.json' with { type: 'json' };
import { collectErrors, forEachTabletPage, localOrigin, withChromium } from './common.mjs';

const base = localOrigin(process.argv[2] ?? 4317);
const output = process.env.COCKPIT_EVIDENCE || repoPath('.local/cockpit');
mkdirSync(output, { recursive: true });
await withChromium(async browser => {
  await forEachTabletPage(browser, async (page, { width, height }) => {
    page.setDefaultTimeout(12000);
    const errors = collectErrors(page);
    const dialog = page.getByRole('dialog');
    const btn = name => page.getByRole('button', { name });
    const link = name => page.getByRole('link', { name });
    const close = () => btn('关闭抽屉').tap();
    async function checkConcept(id, hasPractice) {
      const card = dialog.locator('.ck-concept');
      const text = await card.innerText();
      assert.ok(text.includes(concepts[id].concept) && text.includes(concepts[id].goal), id);
      if (lessons[id]) {
        assert.ok(text.includes(lessons[id].steps[0]), id);
        assert.ok(!text.includes(lessons[id].hint), id);
      } else if (!hasPractice) {
        assert.deepEqual(await card.locator('small').allTextContents(), ['暂无专项练习和分步例子，可先对照目标自查。']);
      } else {
        assert.match(text, /暂无分步例子/);
      }
      assert.equal(text.includes('暂无专项练习'), !hasPractice);
      assert.equal(await dialog.locator('.ck-skill').count() > 0, hasPractice);
      assert.ok(await card.evaluate(el => {
        const scroll = el.closest('.ck-scroll');
        const box = el.getBoundingClientRect();
        return box.top >= scroll.getBoundingClientRect().top && box.bottom <= scroll.getBoundingClientRect().bottom &&
          box.bottom <= scroll.querySelector('.ck-mark').getBoundingClientRect().top &&
          scroll.scrollWidth <= scroll.clientWidth;
      }), id);
    }
    async function inspect(name) {
      await page.waitForTimeout(180);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        [...document.querySelectorAll('dialog[open]')].every(d => d.scrollWidth <= d.clientWidth && d.offsetHeight <= innerHeight)));
      await page.screenshot({ path: output + '/' + width + '-' + name + '.png' });
    }
    const skillTopic = 'pt_9_ch17_002';
    const skillName = '运用欧姆定律';
    const compact = { s: 'physics', sec: 'skills', tp: skillTopic, sk: skillName, wy: 190 };
    const full = { subject: 'physics', point: '', section: 'skills', topic: skillTopic, skill: skillName, pageY: 190 };
    const item = '/item/phys-circuit-basic';
    const openFrom = (path, source) => page.goto(base + path + '?fromCockpit=' + encodeURIComponent(JSON.stringify(source)));
    for (const source of [compact, full]) {
      await openFrom(item, source);
      await page.locator('article').waitFor();
      assert.equal(await link('返回学习证据').count(), 1, '旧版技能来源应回学习证据');
      await link('返回学习证据').tap();
      const evidence = page.locator('details.ck-skills[open] [data-skill-name="' + skillName + '"]');
      await evidence.waitFor();
      await page.waitForURL(url => url.pathname === '/subject/physics' && !url.searchParams.has('fromCockpit'));
      await page.reload();
      await evidence.waitFor();
      assert.equal(await dialog.count(), 0);
      assert.equal(await evidence.getAttribute('data-skill'), skillTopic);
      assert.ok(await evidence.evaluate(el => el.getBoundingClientRect().top >= 0 &&
        el.getBoundingClientRect().bottom <= innerHeight));
    }
    await inspect('skill');
    const card = page.locator('details.ck-skills[open] [data-skill-name="' + skillName + '"]');
    await card.getByRole('button').tap();
    await page.waitForURL(url => url.pathname === item);
    await link('返回学习证据').tap();
    await card.waitFor();
    assert.equal(await dialog.count(), 0);
    console.log(width, height, '旧版简写、完整技能来源和从学习证据往返题页均通过');
    for (const source of [{ ...compact, s: 'math' }, { ...full, topic: 'pt_9_ch16_001' },
      { ...compact, sk: '不存在的技能' }, { ...compact, sec: 'unknown' }]) {
      await openFrom(item, source);
      await link('返回今日').waitFor();
      assert.equal(await link('返回学习证据').count(), 0);
    }
    await openFrom('/knowledge/' + skillTopic, full);
    await link('返回学习证据').tap();
    await page.locator('details.ck-skills[open]').waitFor();
    assert.equal(await dialog.count(), 0);
    await page.goto(base + '/subjects');
    await link(/^数学/).waitFor();
    for (const [name, n] of [['数学', 171], ['物理', 138], ['化学', 78]]) {
      assert.match(await link(new RegExp('^' + name)).innerText(), new RegExp(n + ' 个考点'));
    }
    await inspect('subjects');
    await link(/^2026/).tap();
    await page.getByRole('heading', { name: '2026 年数学卷', exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, '/solve/2026');
    const lastQuestion = page.locator('.mp-slots').getByRole('link', { name: /^第 23 题 / });
    await lastQuestion.waitFor();
    assert.equal(await lastQuestion.getAttribute('href'), '/solve/2026/23');
    assert.equal(await dialog.count(), 0);
    await inspect('paper');
    await page.goBack();
    await page.getByRole('heading', { name: '科目', exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, '/subjects');
    for (const [name, count] of [['数学', 6], ['化学', 6], ['物理', 7]]) {
      await link(new RegExp('^' + name)).tap();
      const cards = page.getByRole('region', { name: '领域考点' }).getByRole('button');
      await cards.first().waitFor();
      assert.equal(await cards.count(), count);
      await page.getByText(/2027-06-21.*估算/).waitFor();
      assert.equal(await page.getByRole('heading', { name: /下一站/ }).count(), name === '物理' ? 0 : 1);
      await inspect(name);
      if (name === '物理') break;
      if (name === '化学') {
        await btn('查看先修').tap();
        await dialog.getByText(/先修/).first().waitFor();
        await inspect('gap');
        await close();
        await dialog.waitFor({ state: 'hidden' });
      }
      await page.goBack();
    }
    await btn(/^电学 /).first().tap();
    await dialog.getByText(/可以先学/).waitFor();
    await dialog.getByText(/建议先复习/).waitFor();
    const rows = dialog.locator('[data-point]');
    assert.equal(await rows.count(), 28);
    await inspect('electricity');
    const input = dialog.getByRole('searchbox');
    await input.fill('并联电路');
    await dialog.getByText('并联电路', { exact: true }).waitFor();
    await dialog.getByRole('button', { name: /只看薄弱/ }).tap();
    await dialog.getByText(/没有符合/).waitFor();
    await inspect('empty');
    await page.reload();
    await dialog.getByText(/没有符合/).waitFor();
    assert.equal(await input.inputValue(), '并联电路');
    await btn('清空筛选').tap();
    await dialog.getByText(/建议先复习/).waitFor();
    assert.equal(await rows.count(), 28);
    await dialog.getByText('并联电路', { exact: true }).tap();
    await dialog.getByRole('heading', { name: '并联电路' }).waitFor();
    await checkConcept('pt_9_ch15_006', false);
    await inspect('point');
    await page.goBack();
    await dialog.getByText(/可以先学/).waitFor();
    await close();
    await dialog.waitFor({ state: 'hidden' });
    await btn(/^电学 /).first().tap();
    await dialog.waitFor();
    await close();
    await dialog.waitFor({ state: 'hidden' });
    assert.ok(await btn(/^电学 /).first().evaluate(b => document.activeElement === b));
    await page.goto(base + '/subject/chem');
    await page.getByRole('heading', { name: '化学', exact: true }).waitFor();
    await btn('按教材').tap();
    await btn(/^九上/).first().tap();
    await dialog.getByText(/考点/).first().waitFor();
    await inspect('chapter');
    await close();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('searchbox').fill('质量守恒定律');
    await btn('查找').tap();
    await dialog.locator('[data-point="ct_9a_ch5_001"]').tap();
    await checkConcept('ct_9a_ch5_001', true);
    await close();
    await dialog.waitFor({ state: 'hidden' });
    await link('返回科目').tap();
    await page.getByRole('heading', { name: '科目' }).waitFor();
    await link(/^数学/).tap();
    await link('直接看课').tap();
    await btn('开始讲解').tap();
    await page.getByText('分步讲解 · 已接触').waitFor();
    assert.equal(new URL(page.url()).hash, '#lesson');
    await inspect('lesson');
    await link('返回目录').tap();
    await page.getByText(/已接触 1 个考点/).waitFor();
    await page.getByText(/跨日独立掌握 0\/27/).waitFor();
    await page.getByRole('searchbox').fill('正数和负数的概念');
    await btn('查找').tap();
    await dialog.locator('[data-point="mt_7a_ch1_001"]').tap();
    await dialog.getByRole('heading', { name: '正数和负数的概念' }).waitFor();
    await checkConcept('mt_7a_ch1_001', false);
    assert.ok(await dialog.locator('.ck-concept p').evaluateAll(paragraphs => paragraphs.every(p => {
      // 末尾两个汉字和句号应在同一行。
      const text = p.lastChild;
      const end = document.createRange();
      end.setStart(text, text.length - 3);
      end.setEnd(text, text.length);
      return end.getBoundingClientRect().height <= parseFloat(getComputedStyle(p).lineHeight);
    })));
    await inspect('signed-numbers');
    await page.context().setOffline(true);
    try {
      await dialog.locator('[data-point="mt_7a_ch1_002"]').tap();
      await dialog.getByRole('heading', { name: '用正负数表示相反意义的量' }).waitFor();
      await checkConcept('mt_7a_ch1_002', false);
      assert.ok(!(await dialog.locator('.ck-concept').innerText()).includes(concepts.mt_7a_ch1_001.concept));
    } finally {
      await page.context().setOffline(false);
    }
    await close();
    await dialog.waitFor({ state: 'hidden' });
    for (const [query, id] of [['用一次函数解决实际问题', 'mt_8b_ch23_004'], ['用列举法', 'mt_9a_ch25_002']]) {
      await page.getByRole('searchbox').fill(query);
      await btn('查找').tap();
      await dialog.locator('[data-point="' + id + '"]').tap();
      await checkConcept(id, true);
      await close();
      await dialog.waitFor({ state: 'hidden' });
    }
    await page.getByRole('searchbox').fill('有序数对与平面直角坐标系');
    await btn('查找').tap();
    await dialog.locator('[data-point="mt_7b_ch9_001"]').tap();
    await dialog.getByRole('link', { name: '查看知识页' }).tap();
    await page.getByText(/暂无分步讲解/).waitFor();
    await page.getByRole('heading', { name: /关联题/ }).waitFor();
    await inspect('related');
    await link('返回目录').tap();
    await dialog.getByRole('heading', { name: '有序数对与平面直角坐标系' }).waitFor();
    await page.goto(base + '/subject/physics');
    await btn(/^电学 /).first().tap();
    assert.equal(await rows.first().getAttribute('data-point'), 'pt_9_ch17_002');
    await dialog.getByText(/可以先学 · 22 个考点/).waitFor();
    await dialog.getByText(/建议先复习相关知识 · 5 个考点/).waitFor();
    await input.fill('并联电路');
    await dialog.getByText('并联电路', { exact: true }).tap();
    await dialog.getByRole('link', { name: '查看知识页' }).tap();
    await page.getByText(/暂无分步讲解/).waitFor();
    await link('返回目录').tap();
    await dialog.getByRole('heading', { name: '并联电路' }).waitFor();
    await checkConcept('pt_9_ch15_006', false);
    await btn('返回清单').tap();
    await input.waitFor();
    assert.equal(await input.inputValue(), '并联电路');
    await inspect('returned');
    await close();
    const pid = 'pt_9_ch17_002';
    const point = dialog.locator('[data-point="' + pid + '"]');
    const state = () => page.evaluate(async () => {
      const headers = { 'X-Study': localStorage.getItem('zhongkao.demo.v2') };
      return (await fetch('/api/state', { headers })).json();
    });
    async function mark(name, title) {
      const response = page.waitForResponse(r => r.url().endsWith('/api/me/subjects/physics/cockpit'));
      await btn(name).tap();
      assert.ok((await response).ok());
      await dialog.locator('.ck-mark b').filter({ hasText: title }).waitFor();
    }
    await btn(/^电学 /).first().tap();
    await point.tap();
    await checkConcept(pid, true);
    for (const [name, title] of [['还要练', '在学'], ['我会了', '拿下'], ['还没懂', '薄弱'], ['还没懂', '未标记']]) {
      await mark(name, title);
      await page.reload();
      await dialog.locator('.ck-mark b').filter({ hasText: title }).waitFor();
      assert.equal((await state()).states[pid], ({ 在学: 'learning', 拿下: 'lit', 薄弱: 'weak', 未标记: 'none' })[title]);
    }
    const sample = dialog.locator('.ck-test');
    assert.equal(await sample.locator('summary').innerText(), '原创同类题自测 · 欧姆定律');
    assert.equal(await sample.evaluate(el => el.open), false);
    await sample.locator('summary').tap();
    await btn('看答案').tap();
    assert.equal((await state()).states[pid], 'none');
    await mark('我答对了', '拿下');
    assert.equal((await state()).manual[pid], undefined);
    await mark('我会了', '拿下');
    assert.equal((await state()).manual[pid], 'lit');
    assert.equal((await state()).events.length, 5);
    await mark('还没懂', '薄弱');
    await mark('我答对了', '薄弱');
    await dialog.getByText(/保留手动标记/).waitFor();
    assert.equal((await state()).events.length, 6);
    await inspect('self');
    await btn('返回清单').tap();
    await point.locator('[data-mark="weak"]').waitFor();
    await close();
    await btn(/^电学 .*薄弱 1/).first().waitFor();
    await page.getByRole('searchbox').fill('欧姆');
    await btn('只看薄弱').tap();
    await point.waitFor();
    assert.equal(await input.inputValue(), '欧姆');
    await point.tap();
    await dialog.locator('.ck-skill summary').first().tap();
    const practice = dialog.getByRole('link', { name: /调节电源/ });
    await practice.tap();
    await page.waitForURL(url => url.pathname === '/item/phys-circuit-basic');
    await page.getByRole('textbox', { name: '数值答案' }).fill('0.3');
    await btn('提交答案').tap();
    await btn('继续第2问').tap();
    await page.getByRole('textbox', { name: '数值答案' }).fill('0.2');
    await btn('提交答案').tap();
    await btn('返回驾驶舱').tap();
    await dialog.locator('.ck-skill[open]').getByText(/调节电源.*已答对/).waitFor();
    await page.waitForURL(url => !url.searchParams.has('fromCockpit'));
    await inspect('return-practice');
    await btn('返回清单').tap();
    await point.waitFor();
    assert.equal(await input.inputValue(), '欧姆');
    assert.equal(await dialog.getByRole('button', { name: '只看薄弱' }).getAttribute('aria-pressed'), 'true');
    await close();
    await page.goto(base + '/subject/physics#point=' + pid + '&stack=pt_9_ch15_003&drawer=card:电学');
    await btn('返回电流').tap();
    await dialog.getByRole('heading', { name: '电流', exact: true }).waitFor();
    assert.equal(await sample.count(), 0);
    await point.tap();
    await dialog.getByRole('link', { name: '2025 年 ›' }).tap();
    await page.reload();
    await page.getByRole('heading', { name: /2025 年物理卷/ }).waitFor();
    assert.equal(new URL(page.url()).pathname, '/solve/physics/2025');
    assert.equal(await dialog.count(), 0);
    await page.goBack();
    await btn('返回电流').tap();
    await btn('返回清单').tap();
    await dialog.getByRole('heading', { name: /电学 · 28/ }).waitFor();
    await page.goto(base + '/subject/physics#doc=list-all');
    await dialog.getByRole('heading', { name: '题型清单' }).waitFor();
    await btn('返回目录').tap();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(new URL(page.url()).pathname, '/subject/physics');
    await page.goto(base + '/subject/physics#doc=list-unknown');
    await btn('返回目录').tap();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(new URL(page.url()).hash, '');
    await page.goto(base + '/subject/physics#course=' + pid + '/phys-circuit-basic');
    await link('返回驾驶舱').waitFor();
    const invalid = new URL(page.url());
    assert.equal(invalid.pathname, '/item/phys-circuit-basic');
    invalid.searchParams.set('fromCockpit', JSON.stringify({ s: 'math', p: 'mt_8b_ch23_002' }));
    await page.goto(invalid.href);
    await link('返回今日').waitFor();
    assert.equal(await link('返回驾驶舱').count(), 0);
    invalid.searchParams.set('fromCockpit', '//example.invalid');
    await page.goto(invalid.href);
    await link('返回今日').waitFor();
    assert.equal(await link('返回驾驶舱').count(), 0);
    await page.goto(base + '/subject/physics#course=' + pid + '/unavailable');
    await dialog.getByText(/这份课程暂未收录/).waitFor();
    await btn('返回目录').tap();
    await dialog.waitFor({ state: 'hidden' });
    await page.goto(base + '/subject/math');
    const functions = btn(/^函数 /).first();
    await functions.waitFor();
    await page.evaluate(() => window.scrollTo(0, 190));
    await functions.tap();
    const linear = dialog.locator('[data-point="mt_8b_ch23_002"]');
    const scroller = dialog.locator('.ck-scroll');
    const center = el => el.scrollIntoView({ block: 'center' });
    await linear.evaluate(el => el.scrollIntoView({ block: 'start' }));
    const wy = await page.evaluate(() => window.scrollY);
    const ly = await scroller.evaluate(el => el.scrollTop);
    await linear.tap();
    await checkConcept('mt_8b_ch23_002', true);
    await dialog.locator('.ck-skill summary').last().tap();
    const problem = dialog.locator('.ck-skill[open] a').last();
    await problem.evaluate(center);
    const y = await scroller.evaluate(el => el.scrollTop);
    assert.ok(wy > 0 && ly > 0 && y > 0);
    await page.waitForFunction(y => {
      const anchor = document.querySelector('.ck-skill[open] a');
      return anchor && JSON.parse(new URL(anchor.href).searchParams.get('fromCockpit'))?.y === y;
    }, y);
    await problem.tap();
    await link('返回驾驶舱').waitFor();
    await page.reload();
    await link('返回驾驶舱').tap();
    await page.waitForURL(url => !url.searchParams.has('fromCockpit'));
    await problem.waitFor();
    await inspect('resume');
    assert.equal(await scroller.evaluate(el => el.scrollTop), y);
    await btn('返回清单').tap();
    await linear.waitFor();
    assert.equal(await scroller.evaluate(el => el.scrollTop), ly);
    await close();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.scrollY), wy);
    console.log(width, height, '已核对标记、自测、原题回链与主页面、清单、详情滚动位置', wy, ly, y);
    assert.deepEqual(errors, []);
    console.log(width, height, '三科、年份、领域、下一站、筛选、详情与后退通过');
  });
});
