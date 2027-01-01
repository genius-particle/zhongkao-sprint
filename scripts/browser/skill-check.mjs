import { repoPath } from '../paths.mjs';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { collectErrors, forEachTabletPage, localOrigin, withChromium } from './common.mjs';

const base = localOrigin(process.argv[2] ?? 4317);
const folder = process.env.SKILL_EVIDENCE ?? repoPath('.local/skills');
mkdirSync(folder, { recursive: true });
const prefix = 'math-mt8b-ch23-002-slope-';
const topic = base + '/knowledge/mt_8b_ch23_002';
await withChromium(async browser => {
  await forEachTabletPage(browser, async (page, { width }) => {
    const student = crypto.randomUUID();
    const headers = { 'X-Study': student, 'Content-Type': 'application/json' };
    page.setDefaultTimeout(8500);
    await page.addInitScript(id => localStorage.setItem('zhongkao.demo.v2', id), student);
    const errors = collectErrors(page);
    const group = page.locator('.knowledge-skill[aria-label="判断增减性"]');
    const boost = group.locator('.knowledge-reinforce');
    const grade = async (suffix, given, expected) => {
      const result = await fetch(base + '/api/grade', {
        method: 'POST', headers, body: JSON.stringify({ id: prefix + suffix, given, requestId: crypto.randomUUID() }),
      });
      assert.equal(result.status, 200, suffix);
      assert.equal((await result.json()).result, expected, suffix);
    };
    const status = async (id, code) => {
      const res = await fetch(base + '/api/me/items/' + prefix + id, { headers });
      assert.equal(res.status, code, id);
      await res.arrayBuffer();
    };
    const snap = async name => {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(150);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        [...document.querySelectorAll('.knowledge-skill,.knowledge-reinforce')].every(el =>
          el.scrollWidth <= el.clientWidth + 1)), name);
      await page.screenshot({ path: folder + '/' + width + '-' + name + '.png' });
    };
    try {
      await status('retest', 404);
      await grade('start', '1', 'wrong');
      await grade('start', '2', 'wrong');
      await page.goto(topic);
      await group.waitFor();
      assert.equal(await boost.count(), 0);
      await grade('basic', 'A', 'wrong');
      await page.reload();
      const target = boost.locator('button[data-drill$="slope-standard"]');
      await target.waitFor();
      assert.match(await group.locator('h3').innerText(), /答错 2/);
      await page.locator('.knowledge-paper').filter({ hasText: '未就绪' }).waitFor();
      await group.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await snap('recommend');
      await target.tap();
      await page.getByLabel('数值答案').fill('-2');
      await page.getByRole('button', { name: '提交答案' }).tap();
      await page.getByText(/答对了/).first().waitFor();
      await page.getByRole('link', { name: /返回考点/ }).tap();
      await boost.locator('button[data-drill$="slope-variant"]').waitFor();
      // 在送达服务端前扣住 start。题面一出现就返回，直到考点页接手等待才放行。
      const eventUrl = base + '/api/me/items/' + prefix + 'variant/events';
      const hold = Promise.withResolvers();
      await page.route(eventUrl, async route => {
        await hold.promise;
        await route.continue();
      }, { times: 1 });
      try {
        const [request] = await Promise.all([
          page.waitForRequest(eventUrl),
          (async () => {
            await group.locator('.knowledge-drills [data-drill$="slope-variant"]').tap();
            await page.getByLabel('数值答案').waitFor();
            await page.getByRole('link', { name: /返回考点/ }).tap();
          })(),
        ]);
        assert.equal(request.postDataJSON().kind, 'start');
        await page.getByRole('status').filter({ hasText: '正在保存学习位置' }).waitFor();
        const returned = new URL(page.url());
        assert.equal(returned.origin + returned.pathname, topic);
        assert.equal(returned.searchParams.get('skill'), '判断增减性');
        assert.equal(returned.hash, '#practice');
      } finally {
        hold.resolve();
      }
      await group.locator('.knowledge-shortfall').waitFor();
      await group.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await snap('shortfall');
      await grade('basic', 'C', 'ok');
      await page.reload();
      await group.waitFor();
      assert.equal(await boost.count(), 0);
      await grade('start', '9', 'ok');
      await status('retest', 404);
      await grade('variant', '3', 'ok');
      await status('retest', 200);
      await status('next', 404);
      await status('transfer', 404);
      await page.reload();
      await group.waitFor();
      assert.match(await group.locator('h3').innerText(), /答对 4/);
      await group.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await snap('corrected');
      assert.deepEqual(errors, []);
      console.log(width, '同技能补强、返回、无未见题、订正、保留题解锁与跨日锁定通过');
    } catch (e) {
      console.error(page.url(), errors, (await page.locator('body').innerText()).slice(0, 420));
      await page.screenshot({ path: folder + '/' + width + '-failure.png' });
      throw e;
    }
  });
});
