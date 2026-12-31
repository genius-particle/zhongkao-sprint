import { repoPath } from '../paths.mjs';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { collectErrors, collectPageErrors, localOrigin, tabletViewports, withChromium, withTouchPage } from './common.mjs';

const base = localOrigin(process.argv[2] ?? 4317);
const output = process.env.NAV_EVIDENCE || repoPath('.local/navigation');
mkdirSync(output, { recursive: true });

for (const [query, id] of [
  ['math', 'math'], ['physics', 'physics'], ['chem', 'chemistry'], ['chemistry', 'chemistry'],
  ['', 'math'], ['unknown', 'math'], [null, 'math'],
]) {
  const result = await fetch(base + '/map' + (query === null ? '' : '?subject=' + query), { redirect: 'manual' });
  assert.ok([302, 307].includes(result.status), '旧地图应重定向 ' + query + ' ' + result.status);
  const target = new URL(result.headers.get('location'), base);
  assert.equal(target.href, base + '/subject/' + id);
  assert.equal((await fetch(target, { redirect: 'manual' })).status, 200);
}

async function checkFirstPart(page, path) {
  page.setDefaultTimeout(10000);
  await page.route('**/api/grade', async route => {
    await new Promise(resolve => setTimeout(resolve, 450));
    await route.continue();
  });
  const url = new URL(path, base);
  url.searchParams.set('q', 'phys-circuit-basic');
  await page.goto(url.href);
  await page.getByLabel('数值答案').fill('0.1');
  const graded = page.waitForResponse('**/api/grade');
  await page.getByRole('button', { name: '提交答案' }).tap();
  assert.equal((await graded).status(), 200);
  const feedback = page.getByText(/再试一次 · 你的答案是 0\.1/);
  await feedback.waitFor();
  assert.equal(new URL(page.url()).pathname, url.pathname);
  assert.equal(new URL(page.url()).searchParams.get('part'), 'p1');
  await page.reload();
  await feedback.waitFor();
}

async function checkKnowledgeReturn(page) {
  const errors = collectPageErrors(page);
  const point = 'mt_7b_ch9_003';
  const direct = base + '/knowledge/' + point;
  const directory = page.getByRole('link', { name: '科目目录', exact: true });
  await page.route('**/api/me/knowledge/' + point, route => route.fulfill({ status: 503 }), { times: 1 });
  const other = new URL('/subjects', base);
  other.port = other.port === '4321' ? '4322' : '4321';
  await page.goto(direct + '?back=' + encodeURIComponent(other.href));
  assert.equal(await page.getByRole('link', { name: '返回科目', exact: true }).getAttribute('href'), '/subjects');
  await page.getByRole('button', { name: '重试' }).tap();
  assert.equal(await directory.getAttribute('href'), '/subject/math');

  await page.goto(base + '/?view=knowledge&topic=' + point + '&back=//example.invalid&via=12&origin=42');
  assert.equal(await directory.getAttribute('href'), '/subject/math');
  await page.getByRole('button', { name: /^有序数对与平面直角坐标系/ }).tap();
  await page.getByRole('button', { name: '返回上个考点' }).tap();
  await page.getByRole('heading', { name: '用坐标表示地理位置' }).waitFor();
  assert.equal(await directory.getAttribute('href'), '/subject/math');

  const back = '/subject/math?topic=' + point + '#focus';
  await page.goto(direct + '?back=' + encodeURIComponent(back));
  const link = page.getByRole('link', { name: '返回目录', exact: true });
  assert.equal(await link.getAttribute('href'), back);
  await link.tap();
  await page.waitForURL(base + back);
  assert.deepEqual(errors, []);
}

async function checkNavigation(browser, viewport) {
  const { width, height } = viewport;
  await withTouchPage(browser, viewport, async page => {
    page.setDefaultTimeout(7000);
    const errors = collectErrors(page, {
      response: res => res.url(),
      ignoreFailure: () => false,
    });
    const nav = page.getByRole('navigation', { name: '主导航' });
    const link = name => nav.getByRole('link', { name, exact: true });
    const button = name => page.getByRole('button', { name, exact: true });

    async function inspect(name, active) {
      if (active) {
        await nav.locator('[aria-current=page]').filter({ hasText: active }).waitFor();
        assert.equal(await link(active).getAttribute('aria-current'), 'page');
        assert.equal(await nav.locator('[aria-current=page]').count(), 1);
        const box = await nav.boundingBox();
        assert.ok(width > height ? box.width < box.height && box.x < 40 : box.width > box.height && box.y > height - 100);
      } else assert.equal(await nav.count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
      await page.screenshot({ path: output + '/' + width + '-' + name + '.png' });
    }

    await page.goto(base);
    await page.getByTestId('plan').waitFor();
    await inspect('today', '今日');
    await link('科目').tap();
    await inspect('subjects', '科目');
    for (const label of ['数学', '化学', '物理']) {
      await page.getByRole('link', { name: new RegExp('^' + label) }).tap();
      await page.getByRole('heading', { name: label, exact: true }).waitFor();
      await inspect(label, '科目');
      await page.goBack();
      await page.getByRole('heading', { name: '科目', exact: true }).waitFor();
    }
    await page.goto(base + '/map?subject=physics');
    await page.getByRole('link', { name: /^欧姆定律/ }).tap();
    await page.getByRole('heading', { name: '欧姆定律', exact: true }).waitFor();
    await inspect('topic', '科目');
    await page.goBack();
    await page.getByRole('heading', { name: '物理', exact: true }).waitFor();
    await page.goBack();
    await page.waitForURL(base + '/subjects');
    await link('做题').tap();
    await button('物理').tap();
    await page.locator('[data-item="phys-circuit-basic"]').waitFor();
    await inspect('bank', '做题');
    await page.locator('[data-item="phys-circuit-basic"]').tap();
    const answer = page.getByLabel('数值答案');
    await answer.fill('0.1');
    await button('提交答案').tap();
    await button('查看讲解').tap();
    await button('下一步').waitFor();
    await inspect('explanation');
    await page.reload();
    await button('下一步').waitFor();
    await page.getByRole('link', { name: /返回题库/ }).tap();
    await link('存档').tap();
    await page.getByTestId('archive').waitFor();
    await inspect('archive', '存档');
    const review = button('回看原题').first();
    await review.focus();
    await review.tap();
    await page.getByRole('link', { name: /返回学档/ }).waitFor();
    await page.goBack();
    await page.getByTestId('archive').waitFor();
    await inspect('return', '存档');
    await link('今日').tap();
    await button('继续上次学习').tap();
    await page.getByRole('link', { name: /返回今日/ }).waitFor();
    await page.goBack();
    await page.getByTestId('plan').waitFor();
    await inspect('resume', '今日');
    await page.goto(base + '/?view=bank&q=math-mt8b-ch23-003-inequality-variant');
    await page.locator('article svg').first().waitFor();
    await page.locator('input[type=radio]').first().check();
    await button('提交答案').tap();
    await button('查看讲解').tap();
    await button('下一步').waitFor();
    await inspect('graph');
    await button('下一步').focus();
    await button('下一步').tap();
    await page.getByText(/第 2 \/ /).waitFor();
    await page.goto(base + '/?q=invalid');
    await page.getByText('这道题暂不可用').waitFor();
    await page.getByRole('link', { name: '返回今日' }).tap();
    await page.getByTestId('plan').waitFor();
    assert.deepEqual(errors, []);

    await page.route('**/api/study', route => route.fulfill({ status: 403 }), { times: 1 });
    await page.goto(base + '/archive');
    await page.getByText('没有权限访问这份学档。').waitFor();
    await button('重新加载').tap();
    await page.getByTestId('archive').waitFor();
    for (const path of ['/missing', '/subject/unknown']) {
      assert.equal((await page.goto(base + path)).status(), 404);
      await page.getByRole('link', { name: '返回今日' }).tap();
      await page.getByTestId('plan').waitFor();
    }
    await page.route('**/api/study', route => route.fulfill({ status: 401 }), { times: 1 });
    await page.goto(base + '/archive');
    await page.waitForURL(base + '/login');
    await button('学习者 2').tap();
    await page.getByTestId('plan').waitFor();
    assert.equal(await page.getByLabel('本机学档').inputValue(), '2');
  });
  console.log(width, height, '导航、深链、讲解、回看和异常恢复通过');
}

await withChromium(async browser => {
  for (const viewport of tabletViewports()) {
    await withTouchPage(browser, viewport, checkKnowledgeReturn);
    for (const path of ['/solve', '/today', '/archive', '/?view=bank']) {
      await withTouchPage(browser, viewport, page => checkFirstPart(page, path));
    }
    await checkNavigation(browser, viewport);
  }
});
