import { repoPath } from '../paths.mjs';
import { progress } from './progress.mjs';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { collectInteractionErrors, forEachTabletPage, localOrigin, withChromium } from './common.mjs';

const port = process.argv[2] ?? '4390';
const base = localOrigin(port);
const directory = process.env.PLAYER_EVIDENCE || repoPath('.local/player');
mkdirSync(directory, { recursive: true });

async function journey(page, { width, height }) {
  page.setDefaultTimeout(12000);
  const errors = collectInteractionErrors(page);
  const button = name => page.getByRole('button', { name, exact: true });
  const input = page.getByLabel('数值答案');
  const open = async id => {
    await page.goto(base + '/item/' + id);
    await page.locator('article').waitFor();
  };
  const shot = async name => {
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    await page.screenshot({ path: directory + '/' + [port, width, name].join('-') + '.png' });
  };
  const part = id => page.locator('[data-part="' + id + '"]');
  try {
    const motion = 'phys-motion-basic';
    await open(motion + '?view=bank&part=p2');
    await page.getByText(/可先作答/).waitFor();
    assert.ok(await button('看答案').isDisabled());
    await shot('physics');
    await button('单位说明').tap();
    await page.locator('.formula.block .formula-fraction').waitFor();
    assert.equal(await page.locator('form').count(), 0);
    await shot('units');
    await button('返回作答').tap();
    await input.fill('3');
    await input.press('Enter');
    await button('继续第2问').tap();
    await input.fill('1');
    await button('提交答案').tap();
    await button('查看讲解').tap();
    await button('下一步').tap();
    await page.getByText('第 2 / 3 步').waitFor();
    await shot('steps');
    await page.reload();
    await page.getByText('第 2 / 3 步').waitFor();
    await open('integrated-probability-basic');
    await button('填写说明').tap();
    await page.locator('.formula-root').waitFor();
    await button('返回作答').tap();
    await page.getByText('符号键盘').tap();
    for (const key of ['1', '/', '2', '删除', '4']) await button(key).tap();
    assert.equal(await input.inputValue(), '1/4');
    const submit = await button('提交答案').boundingBox();
    assert.ok(submit && submit.y + submit.height <= height, '键盘打开时应能直接提交');
    await shot('keys');
    await page.getByText('符号键盘').tap();
    await button('提交答案').tap();
    await button('继续第2问').waitFor();
    await open(motion + '?part=invalid');
    await page.getByText('第 2 / 3 步').waitFor();
    await open(motion);
    await page.getByText('第 2 / 3 步').waitFor();
    await input.fill('2.4');
    await button('提交订正').tap();
    await page.getByText('整题已完成').waitFor();
    await open(motion + '?part=p1&view=bank');
    assert.equal(await part('p1').getAttribute('aria-pressed'), 'true');
    await page.getByRole('link', { name: /返回题库/ }).tap();
    await page.getByRole('heading', { name: '分科题库' }).waitFor();

    await open('chem-classification-basic');
    assert.equal(await page.locator('.conditions .zoom').count(), 1);
    assert.equal(await page.locator('form .zoom').count(), 4);
    await shot('chemistry');
    const thumbnail = button('放大选项 A 的图');
    const small = await thumbnail.locator('svg').boundingBox();
    await thumbnail.tap();
    const enlarged = page.getByRole('dialog').locator('svg');
    await enlarged.waitFor();
    assert.ok((await enlarged.boundingBox()).height > small.height, '放大后的题图应高于缩略图');
    await shot('zoom');
    await button('关闭大图').tap();
    assert.equal(await page.locator('input:checked').count(), 0);
    await button('符号说明').tap();
    for (const [tag, mark] of [['msup', '2+'], ['msub', '2']]) {
      const formula = page.locator('h2 .katex').filter({ has: page.locator(tag) });
      await formula.locator('.katex-html .msupsub').waitFor();
      assert.equal(await formula.locator(tag + ' > :last-child').textContent(), mark);
    }
    await shot('chem-formula');
    await open('math-mt8b-ch23-002-slope-start');
    assert.equal(await button('看提示').count(), 0);
    await input.fill('8');
    await button('提交答案').tap();
    await button('看提示').tap();
    await page.getByText(/横坐标每增加/).waitFor();
    await shot('hint');
    await input.fill('9');
    await button('提交订正').tap();
    await page.getByText(/已订正/).waitFor();
    await page.setViewportSize({ width: 375, height: 814 });
    progress('页面', 375);
    await open('integrated-probability-basic?part=format');
    await page.locator('.formula-root').scrollIntoViewIfNeeded();
    await shot('narrow');
    await page.route('**/api/study', async route => {
      const response = await route.fetch();
      const json = await response.json();
      const q = json.tasks.flatMap(t => t.questions).find(q => q.id === 'chem-classification-basic');
      q.materials = q.materials.filter(m => m.id !== 'gas');
      await route.fulfill({ response, json });
    });
    await open('chem-classification-basic?part=p1');
    await page.getByText('选项 A 的图暂不可用').waitFor();
    await shot('missing');
    assert.deepEqual(errors, []);
    console.log(port, width, height, '三科题图、分问、帮助权限、断点、触控及窄屏通过');
  } catch (error) {
    await shot('failure');
    console.error(page.url(), errors);
    throw error;
  }
}

async function checkTrack(page, { width }) {
  page.setDefaultTimeout(12000);
  const [invite] = JSON.parse(process.env.STUDY_TEST_INVITES);
  await page.goto(base + '/login');
  await page.getByLabel('昵称').fill(invite.nickname);
  await page.getByLabel('邀请码').fill(invite.invite_code);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.waitForURL('**/today');

  const asset = '**/api/me/assets/phys-motion-basic/v2/track.png';
  let requests = 0;
  let offline = true;
  await page.route(asset, route => {
    requests++;
    return offline ? route.abort() : route.continue();
  });
  await page.goto(base + '/item/phys-motion-basic?part=p1');
  const fallback = page.getByText(/已显示路线示意图/);
  await fallback.waitFor();
  offline = false;
  const zoom = page.locator('.conditions .zoom > button');
  await zoom.tap();
  await page.getByRole('dialog').getByText('直道 60 m').waitFor();
  await page.keyboard.press('Escape');
  const second = page.locator('[data-part="p2"]');
  const saved = page.waitForResponse(r => r.url().endsWith('/phys-motion-basic/events') &&
    r.request().postDataJSON().part_id === 'p2' && r.ok());
  await second.tap();
  await saved;
  const input = page.getByLabel('数值答案');
  await input.fill('2.4');
  assert.equal(requests, 1);
  assert.ok(await fallback.isVisible());
  const retry = page.getByRole('button', { name: '重试原图' });
  assert.ok(await retry.isVisible(), '切问后示意图应提供重试原图按钮');

  const completed = page.locator('.parts small');
  const before = await completed.innerText();
  const writes = [];
  page.on('request', req => {
    if (/\/(grade|events|position)$/.test(req.url())) writes.push(req.url());
  });
  const unchanged = async () => {
    assert.equal(await input.inputValue(), '2.4');
    assert.equal(await second.getAttribute('aria-pressed'), 'true');
    assert.equal(await completed.innerText(), before);
    assert.deepEqual(writes, []);
  };
  offline = true;
  const failed = page.waitForEvent('requestfailed', req => req.url().endsWith('/track.png'));
  await retry.press('Enter');
  await failed;
  await fallback.waitFor();
  await retry.waitFor();
  await unchanged();
  assert.equal(requests, 2);

  offline = false;
  const restored = page.waitForResponse(asset);
  await retry.press('Space');
  assert.ok((await restored).ok());
  await fallback.waitFor({ state: 'hidden' });
  await zoom.locator('image').waitFor();
  assert.equal(requests, 3);
  await unchanged();
  console.log(port, width, '巡线车切问、键盘重试、输入与进度保持通过');
}

await withChromium(async browser => {
  if (process.env.STUDY_TEST_INVITES) await forEachTabletPage(browser, checkTrack);
  await forEachTabletPage(browser, journey);
});
