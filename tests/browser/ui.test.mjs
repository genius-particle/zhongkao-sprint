import test from 'node:test';
import assert from 'node:assert/strict';
import { audit, collect } from '../../scripts/browser/ui-check.mjs';
import { textContrast } from '../../scripts/browser/contrast.mjs';

const black = 'rgb(0, 0, 0)';
const white = 'rgb(255, 255, 255)';
const layer = (backgroundColor, opacity = 1) => ({ backgroundColor, opacity });
const target = { name: '返回今日', width: 72, height: 44 };
const row = { role: 'note', text: '求助后仅计跟练', size: 14, color: black, layers: [layer(white)] };
const snapshot = { rows: [row], targets: [target], issues: [], formulas: {} };
const check = patch => audit({ ...snapshot, ...patch }, { note: 1 }).join('\n');

test('黑白、透明字色、半透明底色与祖先整体透明度按绘制顺序合成', () => {
  assert.equal(textContrast(black, [layer(white)]), 21);
  assert.equal(textContrast(white, [layer(white)]), 1);
  const half = 'rgba(0, 0, 0, 0.5)';
  const ratio = textContrast(half, [layer(white)]);
  assert.ok(Math.abs(ratio - 3.97665) < .001);
  assert.equal(textContrast(white, [layer(half), layer(white)]), ratio);
  assert.equal(textContrast(black, [layer('rgba(0, 0, 0, 0)'), layer(white, .5), layer(white)]), ratio);
  assert.match(check({ rows: [{ ...row, layers: [layer(white, .5), layer(white)] }] }), /对比度/);
});

test('不可计算的颜色、底图和缺失底色必须报告', () => {
  assert.match(check({ rows: [{ ...row, color: 'invalid' }] }), /无法解析/);
  assert.match(check({ rows: [{ ...row, layers: [{ ...layer(white), unsupported: true }] }] }), /无法判定/);
  assert.match(check({ rows: [{ ...row, layers: [] }] }), /缺少不透明背景/);
});

test('小字和禁用按钮都以 4.5 为界，字号按角色精确匹配', () => {
  assert.equal(check({}), '');
  for (const [role, size] of [['note', 14], ['disabled', 16], ['choice', 18], ['ask', 20], ['stem', 24]]) {
    const run = (color, px) => audit({ ...snapshot, rows: [{ ...row, role, color, size: px }] }, { [role]: 1 });
    assert.deepEqual(run('rgb(118, 118, 118)', size), []);
    assert.match(run('rgb(119, 119, 119)', size).join(), /对比度/);
    assert.match(run(black, size + 1).join(), /字号/);
    assert.match(run(black, size - 1).join(), /字号/);
  }
});

test('触控双边至少 44px，缺目标、缺步骤公式和越界均失败', () => {
  for (const side of ['width', 'height']) {
    assert.match(check({ targets: [{ ...target, [side]: 43 }] }), /触控不足/);
  }
  assert.match(check({ targets: [] }), /未命中触控/);
  assert.match(check({ rows: [] }), /可见文本不足/);
  assert.match(check({ issues: ['页面横向溢出'] }), /溢出/);
  const math = { ...snapshot, rows: [{ ...row, role: 'step', size: 17.28, math: true }], formulas: { step: 1 } };
  assert.deepEqual(audit(math, { step: 1 }, ['step']), []);
  assert.match(audit({ ...math, formulas: {} }, { step: 1 }, ['step']).join(), /未命中行内公式/);
});

test('收集器使用后代文本自己的字色，父节点达标不能掩盖浅色小字', t => {
  const box = { left: 0, right: 72, top: 0, bottom: 44, width: 72, height: 44 };
  const root = {
    style: { color: black, ...layer(white), fontSize: '14px', visibility: 'visible',
      filter: 'none', mixBlendMode: 'normal', backgroundImage: 'none' },
    checkVisibility: () => true, getClientRects: () => [box], getBoundingClientRect: () => box, closest: () => null,
    querySelectorAll: () => [], getAttribute: () => '返回今日', clientWidth: 72, scrollWidth: 72,
  };
  const child = { ...root, parentElement: root, style: { ...root.style,
    backgroundColor: 'rgba(0, 0, 0, 0)', color: 'rgb(210, 210, 210)' } };
  const nodes = [{ data: '提示', parentElement: root }, { data: '小字', parentElement: child }];
  const document = {
    documentElement: root, querySelectorAll: () => [root],
    createTreeWalker: () => ({ nextNode: () => nodes.shift() }),
    createRange: () => ({ selectNodeContents() {}, getClientRects: () => [box] }),
  };
  const globals = { document, NodeFilter: { SHOW_TEXT: 4 }, getComputedStyle: el => el.style };
  for (const [name, value] of Object.entries(globals)) {
    assert.ok(!(name in globalThis));
    globalThis[name] = value;
    t.after(() => { delete globalThis[name]; });
  }
  const result = collect({ note: ['small', 14] });
  assert.deepEqual(result.rows.map(r => r.color), [black, child.style.color]);
  const errors = audit(result, { note: 2 });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /小字.*对比度/);
});

test('数值框区分占位和录入，优先采用 WebKit 填充色并合成透明度', t => {
  const style = { ...layer(white), color: black, fontSize: '18px',
    backgroundImage: 'none', filter: 'none', mixBlendMode: 'normal' };
  const placeholder = { ...style, backgroundColor: 'rgba(0, 0, 0, 0)', webkitTextFillColor: 'rgb(117, 117, 117)' };
  const input = {
    ...target, placeholder: '只填数值', value: '', checkVisibility: () => true,
    getClientRects: () => [target], getBoundingClientRect: () => ({ ...target, left: 0, right: 72 }),
    closest: () => null, getAttribute: () => '数值答案', clientWidth: 72, scrollWidth: 72,
  };
  const document = { documentElement: input, querySelectorAll: () => [input] };
  const getComputedStyle = (_, pseudo) => pseudo === '::placeholder' ? placeholder : style;
  for (const [name, value] of Object.entries({ document, getComputedStyle })) {
    assert.ok(!(name in globalThis));
    globalThis[name] = value;
    t.after(() => { delete globalThis[name]; });
  }
  const run = role => audit(collect({ [role]: ['input', 18] }), { [role]: 1 }).join();
  assert.equal(run('placeholder'), '');
  placeholder.opacity = .8;
  assert.match(run('placeholder'), /对比度/);
  placeholder.opacity = 1;
  placeholder.fontSize = '17px';
  assert.match(run('placeholder'), /字号/);
  assert.match(run('entered'), /可见文本不足/);
  input.value = '12';
  assert.equal(run('entered'), '');
  style.webkitTextFillColor = 'rgb(119, 119, 119)';
  assert.match(run('entered'), /对比度/);
  style.webkitTextFillColor = black;
  style.fontSize = '19px';
  assert.match(run('entered'), /字号/);
});

test('折叠键盘的残留矩形不计入触控，展开后窄键和重叠都会失败', t => {
  let open = false;
  const button = (name, width) => ({
    checkVisibility: () => open, getClientRects: () => [{}], getAttribute: () => name,
    getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 46, right: width, width, height: 46 }),
  });
  const keys = [button('1', 12), button('2', 46)];
  assert.ok(!('document' in globalThis));
  globalThis.document = {
    documentElement: { clientWidth: 814, scrollWidth: 814 },
    querySelectorAll: selector => selector.includes('article button') ? keys : [],
  };
  t.after(() => { delete globalThis.document; });
  assert.deepEqual(collect({}).targets, []);
  open = true;
  const expanded = collect({});
  assert.equal(expanded.targets.length, 2);
  const errors = audit(expanded, {}).join();
  assert.match(errors, /触控不足/);
  assert.match(errors, /触控区域重叠/);
});
