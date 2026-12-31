// 禁用控件成色对比度：contrast 直接接收 DOM 按钮节点（配合 locator.evaluate 使用）。
// 按整体透明度把按钮字色与底色合成进实际背景后计算 WCAG 对比度；按钮自身字色与内部所有 b
// 选项字母分别对同一实际底色取比值，返回最低值。按钮底色透明时回退最近的不透明祖先；
// 祖先整体透明度或背景图属于不可判定的禁用画法，直接抛错，旧的整体 opacity 淡化会跌破 4.5。
export function contrast(el) {
  const rgb = s => {
    if (s === 'rgba(0, 0, 0, 0)') return null;
    if (!s.startsWith('rgb(')) throw Error(s);
    return s.match(/[\d.]+/g).map(Number);
  };
  const calc = (a, b, alpha) => a.map((v, i) => Math.round(v * alpha + b[i] * (1 - alpha)));
  const luma = v => v.map(n => n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
    .reduce((s, n, i) => s + n * [.2126, .7152, .0722][i], 0);
  const ink = getComputedStyle(el);
  if (ink.backgroundImage !== 'none') throw Error('禁用控件带背景图，成色不可判定');
  let p = el.parentElement;
  let back = null;
  while (p) {
    const parent = getComputedStyle(p);
    if (parent.opacity !== '1' || (!back && parent.backgroundImage !== 'none')) {
      throw Error('祖先整体透明度或背景图，成色不可判定');
    }
    if (!back) back = rgb(parent.backgroundColor);
    p = p.parentElement;
  }
  if (!back) throw Error('找不到不透明背景');
  const color = rgb(ink.backgroundColor) || back;
  const bg = calc(color, back, +ink.opacity);
  const values = [el, ...el.querySelectorAll('b')].map(node => {
    const fg = calc(rgb(getComputedStyle(node).color), back, +ink.opacity);
    const pair = [luma(fg), luma(bg)];
    return +((Math.max(...pair) + .05) / (Math.min(...pair) + .05)).toFixed(3);
  });
  return { ratio: Math.min(...values), values, bg, opacity: +ink.opacity };
}

// 从文字所在节点向外合成。先在每层画底色，再将整组按 opacity 叠入下一层。
export function textContrast(color, layers) {
  function rgba(css) {
    const parts = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/.exec(css);
    if (!parts) throw Error('无法解析颜色 ' + css);
    const [r, g, b, a] = parts.slice(1).map(n => n === undefined ? 1 : Number(n));
    if (![r, g, b].every(n => n >= 0 && n <= 255) || !(a >= 0 && a <= 1)) throw Error('颜色越界 ' + css);
    return [r * a, g * a, b * a, a];
  }
  const composite = (front, back, opacity) =>
    front.map((n, i) => (n + back[i] * (1 - front[3])) * opacity);
  let ink = rgba(color);
  let paper = [0, 0, 0, 0];
  for (const { backgroundColor, opacity, unsupported } of layers) {
    if (unsupported || !(opacity >= 0 && opacity <= 1)) throw Error('无法判定背景或透明度');
    const back = rgba(backgroundColor);
    ink = composite(ink, back, opacity);
    paper = composite(paper, back, opacity);
  }
  if (paper[3] < 1 - 1e-9) throw Error('缺少不透明背景');
  const luminance = rgb => rgb.slice(0, 3).map(n => n / 255)
    .map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
    .reduce((sum, n, i) => sum + n * [.2126, .7152, .0722][i], 0);
  const a = luminance(ink), b = luminance(paper);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}
