import { repoPath } from '../paths.mjs';
import { collectInteractionErrors, forEachTabletPage, localOrigin, withChromium } from './common.mjs';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const port = process.argv[2] ?? 4317;
const base = localOrigin(port);
const directory = process.env.ACTIVITY_EVIDENCE || repoPath('.local/activities');
mkdirSync(directory, { recursive: true });

async function check(page, { width }) {
  page.setDefaultTimeout(7000);
  const cdp = await page.context().newCDPSession(page);
  const errors = collectInteractionErrors(page);
  const button = name => page.getByRole('button', { name, exact: true });
  const shot = async name => {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: directory + '/' + [port, width, name].join('-') + '.png' });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    console.log(width, name);
  };
  const svg = page.locator('.lab-board svg');
  const grip = id => page.locator('.lab-grip').filter({ hasText: id });
  async function drag(id, x, y) {
    await svg.scrollIntoViewIfNeeded();
    const from = await grip(id).evaluate(g => {
      const p = new DOMPoint().matrixTransform(g.getScreenCTM());
      return { x: p.x, y: p.y };
    });
    const to = await svg.evaluate((s, [x, y]) => {
      const p = new DOMPoint(x, -y).matrixTransform(s.getScreenCTM());
      return { x: p.x, y: p.y };
    }, [x, y]);
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    await touch('touchStart', [from]);
    for (let i = 1; i <= 8; i++) {
      const t = 1 - ((8 - i) / 8) ** 2;
      await touch('touchMove', [{ x: from.x + t * (to.x - from.x), y: from.y + t * (to.y - from.y) }]);
    }
    await page.waitForTimeout(100);
    await touch('touchEnd', []);
  }
  const select = async (id, title) => {
    await page.locator('.workshop select').selectOption('lab-' + id);
    await page.locator('.lab-question h1').filter({ hasText: title }).waitFor();
  };
  const submit = async (expected = '回答正确') => {
    await button('提交答案').tap();
    await page.locator('.lab-feedback strong').filter({ hasText: expected }).waitFor();
  };
  const answer = page.getByLabel('填写答案');
  try {
    await page.goto(base + '/solve');
    await button('动手实验 ›').tap();
    await svg.waitFor();
    await shot('area');
    await button('下一步').tap();
    await page.getByText(/面积 16 m/).waitFor();
    const slider = page.locator('.lab-board input');
    await slider.press('ArrowRight');
    assert.equal(await slider.inputValue(), '4.1');
    await answer.fill('16');
    await submit();
    await select('value', '半径与分点');
    await drag('D', 4, -1);
    await page.getByText('DB 0 cm').waitFor();
    await drag('R', -4, 2);
    await page.getByText('AD 6 cm').waitFor();
    await button('放大').tap();
    await button('缩小').waitFor();
    await drag('D', -4, 1);
    await page.getByText('AD 0 cm').waitFor();
    await drag('R', 0, 0);
    await page.getByText('DB 3 cm').waitFor();
    await shot('zoom');
    await button('缩小').tap();
    await button('放大').waitFor();
    await drag('D', -0.5, 1);
    await answer.fill('1/3');
    await submit();
    for (const name of ['重置图形', '下一步']) {
      assert.ok(await button(name).evaluate(el => {
        const rect = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
      }), name);
    }
    await shot('radius');
    await select('force', '画出重力');
    await drag('A', -4, -3);
    assert.ok(await button('提交答案').isDisabled());
    await drag('P', 0, 2);
    await submit('再试一次');
    await drag('P', 0, -3);
    await page.getByText('箭头长度 3 格').waitFor();
    await button('下一步').tap();
    await button('回到第一步').waitFor();
    assert.equal(await grip('A').count(), 0);
    await submit();
    await shot('force');
    await page.goto(base + '/item/lab-force');
    await page.getByText('回答正确').waitFor();
    await select('wire', '接通小灯泡');
    await drag('P', 2, -2);
    await submit();
    await shot('wire');
    await select('curve', '抛物线上的对称点');
    await button('下一步').tap();
    await shot('curve');
    await answer.fill('4');
    await submit();
    await select('table', '静止木块受力');
    await button('下一步').tap();
    await shot('table');
    await answer.fill('8');
    await submit();
    await select('symbol', '长方形周长');
    assert.equal(await svg.count(), 0);
    await answer.fill('2x+6');
    await submit();
    await shot('symbol');
    await select('roots', '一元二次方程的两根');
    await answer.fill('3,-2');
    await submit();
    await select('choice', '观察物质变化');
    const choices = page.getByRole('checkbox');
    for (const i of [0, 1, 2]) await choices.nth(i).tap();
    assert.ok(await choices.nth(3).isDisabled());
    await page.getByText(/最多选 3 项/).waitFor();
    await choices.nth(1).tap();
    assert.ok(await choices.nth(3).isEnabled());
    await submit();
    await shot('choice');
    await select('text', '石灰水变浑浊');
    await answer.fill('二氧化碳');
    await submit();
    await button('‹ 返回题库').tap();
    await button('动手实验 ›').waitFor();
    const subjects = page.getByRole('group', { name: '选择科目' });
    const physics = subjects.getByRole('button', { name: '物理', pressed: true });
    await page.goto(base + '/item/lab-wire');
    await page.locator('.lab-question h1').filter({ hasText: '接通小灯泡' }).waitFor();
    await button('‹ 返回题库').tap();
    await physics.waitFor();
    const lastSkill = page.locator('.bank-groups button').last();
    const skill = await lastSkill.innerText();
    await lastSkill.tap();
    const selected = page.locator('.bank-groups button[aria-pressed="true"]');
    await page.locator('.bank-groups button:last-child[aria-pressed="true"]').waitFor();
    await button('动手实验 ›').tap();
    await button('‹ 返回题库').tap();
    await physics.waitFor();
    assert.equal(await selected.innerText(), skill);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error(errors);
    await shot('failed');
    throw error;
  }
}

await withChromium(browser => forEachTabletPage(browser, check));
