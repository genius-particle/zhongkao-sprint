import test from 'node:test';
import assert from 'node:assert/strict';
import { notation } from '../../shared/notation.mjs';

test('行内与独立四种边界、特殊字符和转义不混淆', () => {
  const parts = notation('甲 $a<b$ 和 \\(c^2\\)，$$\\frac{1}{2}$$ 及 \\[\\sqrt{x}\\]。\\$3 <b>');
  assert.deepEqual(parts.filter(p => p.html).map(p => p.block), [false, false, true, true]);
  assert.ok(parts[1].html.includes('&lt;'));
  assert.equal(parts.at(-1).text, '。$3 <b>');
  assert.ok(parts.filter(p => p.html).every(p => p.html.includes('katex') && p.html.includes('<math')));
  assert.equal(notation('中文 & 3 > 2')[0].text, '中文 & 3 > 2');
});

test('坏公式阻断生成，不能引入 HTML、外链或未闭合的公式', () => {
  for (const bad of ['$x', '$$x$', '\\[a', '$\\frac{a}$', '$\\missing{x}$', '$\\href{/outside}{x}$']) {
    assert.throws(() => notation(bad));
  }
  assert.ok(!notation('$<img>$')[0].html.includes('<img>'));
});
