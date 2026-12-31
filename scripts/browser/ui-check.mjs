import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { textContrast } from './contrast.mjs';
import { progress } from './progress.mjs';
import { isValidPort, localOrigin, tabletViewports, withChromium, withTouchPage } from './common.mjs';

// 同一角色在两种平板方向上使用相同的 CSS 像素值。
const roles = {
  brand: ['body > header a', 21],
  subjects: ['body > header .wrap > span', 14],
  back: ['main a.back', 16],
  meta: ['article > strong', 16],
  title: ['article .item-title', 16],
  source: ['article + footer', 14],
  note: ['article form small', 14],
  progress: ['article .parts small', 14],
  controls: ['article .parts button, article .help button, article summary, .review-answer > button', 16],
  key: ['.answer-input details[open] button:not(:last-child)', 19],
  erase: ['.answer-input details[open] button:last-child', 16],
  placeholder: ['.answer-input input[aria-label="数值答案"]:placeholder-shown', 18],
  entered: ['.answer-input input[aria-label="数值答案"]:not(:placeholder-shown)', 18],
  stem: ['article > h1', 24],
  illustrated: ['article .conditions h1', 18],
  ask: ['article > h2', 20],
  choice: ['article label', 18],
  letter: ['article label b', 18],
  submit: ['article button[type=submit]', 16],
  grade: ['.feedback h3', 18],
  feedback: ['.feedback > p:not([aria-live]), .feedback li', 16],
  explain: ['.feedback > button', 16],
  step: ['.feedback p[aria-live]', 16],
  counter: ['.step-nav span', 16],
  paging: ['.step-nav button', 16],
  disabled: ['.step-nav button:disabled', 16],
};

// 在页面内执行，逐个读取实际绘制的文本节点，避免父元素的颜色掩盖后代。
export function collect(spec) {
  const rows = [], targets = [], issues = [], formulas = {};
  const width = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > width) issues.push('页面横向溢出');
  const visible = el => el.checkVisibility({ visibilityProperty: true }) && el.getClientRects().length;
  const outside = (box, left, right) => box.left < left - 1 || box.right > right + 1;
  const layer = s => ({ backgroundColor: s.backgroundColor, opacity: Number(s.opacity),
    unsupported: s.backgroundImage !== 'none' || s.filter !== 'none' || s.mixBlendMode !== 'normal' });
  function record(el, role, text, pseudo = null) {
    const style = getComputedStyle(el, pseudo);
    const layers = pseudo ? [layer(style)] : [];
    for (let p = el; p; p = p.parentElement) layers.push(layer(getComputedStyle(p)));
    const math = el.closest('.katex');
    rows.push({ role, text, color: style.webkitTextFillColor || style.color, layers,
      size: parseFloat(math ? getComputedStyle(math).fontSize : style.fontSize), math: Boolean(math) });
  }
  for (const [role, [selector]] of Object.entries(spec)) {
    for (const root of document.querySelectorAll(selector)) {
      if (!visible(root)) continue;
      const box = root.getBoundingClientRect();
      if (outside(box, 0, width) || root.scrollWidth > root.clientWidth + 1) issues.push(role + ' 布局越界');
      if (role === 'placeholder' || role === 'entered') {
        if (role === 'placeholder' && root.placeholder.trim()) record(root, role, '数值占位', '::placeholder');
        if (role === 'entered' && root.value.trim()) record(root, role, '数值输入');
        continue;
      }
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = node.parentElement;
        if (!node.data.trim() || el.closest('.katex-mathml') || !visible(el)) continue;
        range.selectNodeContents(node);
        const rects = [...range.getClientRects()].filter(r => r.width && r.height);
        if (!rects.length) continue;
        if (rects.some(r => outside(r, box.left, box.right))) issues.push(role + ' 文字越界');
        record(el, role, node.data.trim().slice(0, 24));
      }
      for (const formula of root.querySelectorAll('.formula')) {
        const glyphs = formula.querySelector('.katex-html');
        if (!glyphs || !visible(glyphs) || getComputedStyle(formula).display !== 'inline' ||
            [...glyphs.getClientRects()].some(r => outside(r, box.left, box.right))) {
          issues.push(role + ' 行内公式缺失、脱离行文或越界');
        } else formulas[role] = (formulas[role] || 0) + 1;
      }
    }
  }
  const boxes = [];
  for (const el of document.querySelectorAll('body > header a, main a.back, article button, article label, article input[type=text], article summary')) {
    if (!visible(el)) continue;
    const rect = el.getBoundingClientRect();
    const name = el.getAttribute('aria-label') || el.outerText.trim().slice(0, 16);
    for (const other of boxes) {
      if (rect.left < other.rect.right && rect.right > other.rect.left &&
          rect.top < other.rect.bottom && rect.bottom > other.rect.top) issues.push(name + ' 与 ' + other.name + ' 触控区域重叠');
    }
    boxes.push({ name, rect });
    targets.push({ name, width: rect.width, height: rect.height });
    if (outside(rect, 0, width)) issues.push('操作区越界');
  }
  for (const el of document.querySelectorAll('main, article, .feedback, .step-nav, article form, .review-answer')) {
    if (visible(el) && el.scrollWidth > el.clientWidth + 1) issues.push(el.tagName + ' 内容横向溢出');
  }
  return { rows, targets, issues, formulas };
}

export function audit(snapshot, required, inline = []) {
  const { rows, targets, formulas } = snapshot;
  const issues = [...snapshot.issues];
  for (const [role, count] of Object.entries(required)) {
    if (rows.filter(row => row.role === role).length < count) issues.push(role + ' 可见文本不足');
  }
  for (const role of inline) {
    if (!formulas[role] || !rows.some(r => r.role === role && r.math)) issues.push(role + ' 未命中行内公式');
  }
  if (!targets.length) issues.push('未命中触控目标');
  for (const { name, width, height } of targets) {
    if (!(width >= 44 && height >= 44)) issues.push(name + ' 触控不足 ' + width + '×' + height);
  }
  for (const row of rows) {
    const label = row.role + '「' + row.text + '」';
    const expected = roles[row.role]?.[1] * (row.math ? 1.08 : 1);
    if (!(Math.abs(row.size - expected) < .01)) issues.push(label + ' 字号 ' + row.size + ' 应为 ' + expected);
    try {
      const ratio = textContrast(row.color, row.layers);
      if (!(ratio >= 4.5)) issues.push(label + ' 对比度 ' + ratio.toFixed(3));
    } catch (err) {
      issues.push(label + ' ' + err.message);
    }
  }
  return [...new Set(issues)];
}

async function journey(page, base, width, height, failures) {
  page.setDefaultTimeout(12000);
  page.on('pageerror', err => failures.push(width + ' ' + err.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const back = page.getByRole('link', { name: /返回今日/ });
  const common = { brand: 1, subjects: 1, back: 1, meta: 1, title: 1, source: 1 };
  async function inspect(stage, required, inline) {
    await page.evaluate(async () => { await document.fonts.ready; });
    const snapshot = await page.evaluate(collect, roles);
    const errors = audit(snapshot, { ...common, ...required }, inline);
    // 逐个滚入视口后做命中测试，避免浮层挡住可见但无法点击的控件。
    const blocked = await page.evaluate(() => {
      const y = window.scrollY;
      const issues = [];
      for (const el of document.querySelectorAll('body > header a, main a.back, article summary, article button:enabled, article label, article input[type=text]')) {
        if (!el.checkVisibility({ visibilityProperty: true })) continue;
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        const rect = el.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        if (!el.contains(hit)) issues.push('触控中心被遮挡 ' + (el.getAttribute('aria-label') || el.outerText.trim()));
      }
      window.scrollTo({ top: y, behavior: 'instant' });
      return issues;
    });
    errors.push(...blocked);
    console.log(width, height, stage, snapshot.rows.length, '处文字', snapshot.targets.length, '个触控目标');
    failures.push(...errors.map(message => width + ' ' + stage + ' ' + message));
  }
  async function open(id) {
    await page.locator('summary').filter({ hasText: '查看全部可学' }).tap();
    await page.locator('[data-ordinary="' + id + '"]').tap();
    await button('提交答案').waitFor();
  }
  await page.goto(base + '/today');
  await open('chem-classification-basic');
  const choices = { illustrated: 1, ask: 1, progress: 1, controls: 3, choice: 8, letter: 4 };
  await inspect('选择题', { ...choices, note: 1, submit: 1 });
  await page.locator('label:has(input[value="C"])').tap();
  await button('提交答案').tap();
  await page.locator('.feedback.ok h3').filter({ hasText: '答对了' }).waitFor();
  assert.equal(await page.locator('.review-answer input:disabled').count(), 4);
  await inspect('答对', { ...choices, grade: 1, explain: 1 });
  await back.tap();
  await page.getByTestId('plan').waitFor();
  await open('math-mt8b-ch23-004-domain-basic');
  await inspect('计算题', { stem: 1, note: 1, submit: 1, placeholder: 1 }, ['stem']);
  const input = page.getByLabel('数值答案');
  const keyboard = page.locator('.answer-input details');
  const toggle = keyboard.locator('summary');
  const visibleKeys = () => keyboard.locator('button').evaluateAll(keys =>
    keys.filter(key => key.checkVisibility({ visibilityProperty: true })).map(key => key.outerText.trim()));
  assert.deepEqual(await visibleKeys(), []);
  await toggle.tap();
  assert.ok(await keyboard.evaluate(el => el.open));
  assert.deepEqual(await visibleKeys(), [...'789+−456×÷123/√0.()²', '删除']);
  await inspect('展开键盘', { stem: 1, note: 1, submit: 1, key: 20, erase: 1 }, ['stem']);
  for (const key of ['1', '+', '删除', '2']) await button(key).tap();
  assert.equal(await input.inputValue(), '12');
  await toggle.tap();
  assert.equal(await keyboard.evaluate(el => el.open), false);
  assert.deepEqual(await visibleKeys(), []);
  assert.equal(await input.inputValue(), '12');
  await inspect('已输入', { stem: 1, note: 1, submit: 1, entered: 1 }, ['stem']);
  await button('提交答案').tap();
  await page.locator('.feedback h3').filter({ hasText: '再试一次' }).waitFor();
  await inspect('答错', { grade: 1, explain: 1, submit: 1 });
  await button('查看讲解').tap();
  await page.getByText('第 1 / 3 步', { exact: true }).waitFor();
  assert.ok(await button('上一步').isDisabled());
  const steps = { grade: 1, step: 1, counter: 1, paging: 2 };
  await inspect('首步', { ...steps, disabled: 1 }, ['step']);
  await button('下一步').tap();
  await page.getByText('第 2 / 3 步', { exact: true }).waitFor();
  await inspect('次步', steps, ['step']);
  await back.tap();
  await page.getByTestId('plan').waitFor();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = process.argv[2];
  assert.ok(isValidPort(port), '用法 node scripts/browser/ui-check.mjs <port>');
  const base = localOrigin(port);
  const failures = [];
  let failedWidth;
  await withChromium(async browser => {
    for (const { width, height } of tabletViewports()) {
      const before = failures.length;
      try {
        await withTouchPage(browser, { width, height }, page => journey(page, base, width, height, failures));
      } catch (err) {
        failures.push(width + ' 流程中断 ' + err.message);
      }
      if (failures.length > before) failedWidth ??= width;
    }
  });
  if (failedWidth) progress('页面', failedWidth);
  if (failures.length) throw Error([...new Set(failures)].join('\n'));
}
