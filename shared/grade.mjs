// 判分规则唯一实现：播放器与服务端共用这一份。
//
// 期望值由模型自己算（value 用模型变量环境求值，extremum 扫区间），学生的输入交给
// 同一份表达式文法（./expr.mjs）去求值。判分规则只留这一处：
//   - 播放器：player/grade.mjs 仅转出本文件，Player.mjs / verify.mjs 照旧引用；
//   - 服务端：shared/grade-kernel.ts 仅做类型出口，worker 路由把完整模型（发布包
//     shard 的 model/shared + 私有 answer）传进 gradeItemAnswer，与播放器同规则。
// 表达式求值唯一实现在 ./expr.mjs；模型解释在 ./model.mjs。
import { fullEnv } from './model.mjs';
import { compile } from './expr.mjs';

const N = 4001;

// symbolic 判分的固定采样点集：全为正有理数，避开 0（分式零点高频）与负数
// （奇次根/绝对值歧义），无两点成反比。代数恒等的两式在这些点上求值必然逐点相等，
// 所以乘法交换序等价由数值采样天然覆盖，不写单独的归一化模块。
//
// 【残差声明 · 闸头注】固定 8 点采样在原理上无法排除「恰在这些点上同值的两个不同式」
// 被判等价（有限点插值边界）。初中段作答表达式次数低、系数小，实际风险可忽略；
// 本闸的适用边界是**多项式/分式的代数恒等**，不含绝对值、根式化简一类定义域或
// 分段敏感的等价题——那类题不应使用 symbolic 判分。
export const SAMPLES = [2, 3, 5, 7, 11, 0.5, 1 / 3, 13];

// 逐点相等的判定阈：等价式在双精度求值下的正常舍入差远小于此。
// 这不是容差判分——容差放行的是「差一点的答案」，这里放行的只是浮点舍入。
export const SYM_EPS = (v) => 1e-9 * Math.max(1, Math.abs(v));

/** 模型声明的答案 → 具体数值 + 容差（value 直接算，extremum 扫区间）。 */
export function expectedOf(model) {
  const a = model && model.answer;
  if (!a) throw new Error('缺 answer：没有可判的答案');
  const tol = a.tol ?? 1e-6;
  if (a.kind === 'choice') {
    // 选择题：答案是 1–3 个不重复的 A–D 字母，按集合判定（字母顺序无关）。
    // 单字母=单选（既有口径）；2–3 字母=多选。没有数值可算、没有容差。
    const key = String(a.key ?? '').toUpperCase().replace(/\s+/g, '');
    if (!/^[A-D]{1,3}$/.test(key) || new Set(key).size !== key.length) {
      throw new Error('choice 缺 key 或不是 1–3 个不重复的 A–D 字母');
    }
    const keys = [...key].sort();
    return { kind: 'choice', key: keys.join(''), keys };
  }
  if (a.kind === 'symbolic') {
    if (!a.var) throw new Error(`symbolic 缺 var：没有未知数可比`);
    // 多变量（#工匠-027 q11）：式子含两个未知数（如 x²−xy）时用 answer.vars 声明全体，
    // var 仍是主变量。采样环境按索引错位取点（步长 3 轮转 SAMPLES），避免落在 x=y 的
    // 退化线上把差值抹平；等价比对永远两边同环境，恒等式逐点仍相等、非等价式被错位点分开。
    const names = a.vars && a.vars.length ? a.vars : [a.var];
    if (!names.includes(a.var)) {
      throw new Error(`symbolic vars 必须包含主变量 var（${a.var}）`);
    }
    const envs = SAMPLES.map((_, i) =>
      Object.fromEntries(names.map((n, j) => [n, SAMPLES[(i + j * 3) % SAMPLES.length]])),
    );
    const f = compile(a.expr);
    for (const env of envs) f(env); // 自证：标准形在每个采样环境都取得到值
    // reject 拒答清单（#工匠-027）：作者枚举的「等价但未完成」形态（如没提出公因式的原式）。
    // 【边界】原式与分解形代数恒等，采样等价原理上分不开它们——比对只能走字面：
    // 学生式归一后与清单某项相同才拒（不吃交换序变体，作者把常见变体多列几条）。
    // 清单项与标准形是否采样等价由 verify 自证把关，这里只管格式。
    let rejects;
    if (a.reject != null) {
      if (
        !Array.isArray(a.reject) ||
        a.reject.length === 0 ||
        a.reject.some((s) => typeof s !== 'string' || !s.trim())
      ) {
        throw new Error('symbolic reject 是字面清单：必须是非空字符串数组');
      }
      rejects = a.reject;
    }
    return { kind: 'symbolic', f, var: a.var, samples: SAMPLES, envs, rejects };
  }
  if (a.kind === 'text') {
    // 填空纯文字：accept 收词清单，第一项=官方锚。词表精确匹配，没有数值可算、没有容差。
    if (
      !Array.isArray(a.accept) ||
      a.accept.length === 0 ||
      a.accept.some((s) => typeof s !== 'string' || !s.trim())
    ) {
      throw new Error('text 缺 accept 或不是非空字符串数组（第一项=官方锚）');
    }
    return { kind: 'text', accept: a.accept.map(normText), official: a.accept[0] };
  }
  if (a.kind === 'value') {
    const { env } = fullEnv(model, a.bind || {});
    return { value: compile(a.expr)(env), tol, kind: 'value' };
  }
  if (a.kind === 'extremum') {
    const v = (model.vars || []).find((x) => x.id === a.var);
    if (!v) throw new Error(`extremum 指定的变量 ${a.var} 不在 vars 里`);
    const f = compile(a.expr);
    let best = null;
    for (let i = 0; i < N; i++) {
      const t = v.min + ((v.max - v.min) * i) / (N - 1);
      const y = f(fullEnv(model, { ...(a.bind || {}), [a.var]: t }).env);
      if (best === null || (a.mode === 'min' ? y < best.y : y > best.y)) best = { t, y };
    }
    // 扫描是数值近似，容差不能比步长还小：一阶导数接近 0 时区域会很平
    return { value: best.y, tol: Math.max(tol, 1e-4), kind: 'extremum', at: { t: best.t } };
  }
  throw new Error(`未知 answer.kind：${a.kind}`);
}

// 学生端算式归一：MathLive 的 ascii-math 序列化 → 本仓唯一文法的写法。
// 只做字符层规整（空格、根号、乘号、隐式乘），不做求值——求值只有 compile 一处。
export function fromMathField(raw) {
  let s = String(raw ?? '').trim();
  if (!s) return '';
  s = s
    .replace(/\\left|\\right/g, '')
    // 物理作答大量用科学计数法与带单位写法：\times/\cdot 归一成乘号，
    // \text{N} / \mathrm{m^3} 这类单位壳直接摘掉（单位不参与判分）
    .replace(/\\times|\\cdot/g, '*')
    .replace(/\\text\s*\{[^{}]*\}|\\mathrm\s*\{[^{}]*\}/g, '')
    .replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, '(($1)/($2))')
    .replace(/\\sqrt\{([^{}]*)\}/g, 'sqrt($1)')
    .replace(/\\pi/g, 'pi')
    .replace(/[·×∗]/g, '*')
    .replace(/÷/g, '/')
    .replace(/√/g, 'sqrt')
    .replace(/\s+/g, '')
    .replace(/[{}]/g, (m) => (m === '{' ? '(' : ')'));
  // 隐式乘法：2(3)、2sqrt(3)、(1+2)(3)、)( 之间补 *
  s = s.replace(/(\d|\))(?=[a-zA-Z(])/g, '$1*');
  s = s.replace(/\)(?=\d)/g, ')*');
  return s;
}

// text 作答的输入归一：trim + 全角 ASCII/全角空格折半 + 连续空白折成单个空格 +
// 小写折半。只做字符层规整，**不剥词内空格、不剥标点**——「电磁 波」与「电磁波」
// 是不同的词，词表的职责边界在作者（收词清单里列变体），归一不越权猜。
export function normText(raw) {
  let s = String(raw ?? '')
    .replace(/　/g, ' ')
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .trim();
  if (!s) return '';
  return s.replace(/\s+/g, ' ').toLowerCase();
}

// 两个不同整数根。保留数字内部空格，不把 1 2 拼成 12，也不做浮点近似。
function integerRoot(token) {
  const text = normText(token);
  if (/\s/.test(text)) return null;
  const match = /^([+-]?)(\d+)(?:\.0+)?$/.exec(normalizeSolveFill(text));
  if (!match) return null;
  const digits = match[2].replace(/^0+(?=\d)/, '');
  return match[1] === '-' && digits !== '0' ? '-' + digits : digits;
}

export function compareIntegerRoots(answer, raw) {
  if (answer.kind !== 'text' || (!answer.integerRootPair && !answer.rootPair) || !Array.isArray(answer.accept)) return 'wrong';
  if (answer.rootPair) {
    const expected = answer.accept[0];
    if (matchesRootPair(raw, expected)) return 'ok';
    const given = normText(raw);
    return !given.includes(',') && expected.split(',').some(root => matchesRootPair(given, root + ',' + root))
      ? 'missing' : 'wrong';
  }
  const roots = normText(answer.accept[0]).split(',').map(integerRoot);
  if (roots.length !== 2 || roots.includes(null) || roots[0] === roots[1]) return 'wrong';
  const given = normText(raw).split(',').map(integerRoot);
  if (given.length === 1 && roots.includes(given[0])) return 'missing';
  return given.length === 2 && roots.every(root => given.includes(root)) ? 'ok' : 'wrong';
}

// 有理根按分子分母交叉相乘，避免小数舍入把近似值判成精确根。
function rationalRoot(token) {
  const value = token.trim().replace(/−/g, '-');
  if (value.length > 80) return null;
  const fraction = /^([+-]?\d+)\s*\/\s*([+-]?\d+)$/.exec(value);
  if (fraction) {
    const denominator = BigInt(fraction[2]);
    return denominator ? [BigInt(fraction[1]), denominator] : null;
  }
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return null;
  const decimals = value.split('.')[1] || '';
  return [BigInt(value.replace('.', '')), 10n ** BigInt(decimals.length)];
}

function matchesRootPair(raw, official) {
  const expected = official.split(',').map(rationalRoot);
  const parts = normText(raw).split(',');
  if (expected.length !== 2 || expected.includes(null) || parts.length > 2) return false;
  const given = parts.map(rationalRoot);
  if (given.includes(null)) return false;
  const [a, b = a] = given;
  const [x, y] = expected;
  const equal = (p, q) => p[0] * q[1] === q[0] * p[1];
  return (equal(a, x) && equal(b, y)) || (equal(a, y) && equal(b, x));
}

// ── draw 作图题（盒4 p1）：笔点终位置与官方几何比 ──────────────────────────
// 学生交来的不是算式，是画板序列化的 {笔点 id: [x, y]}（板坐标，y 向上）。
// 每一笔按作者声明的 mode 判：
//   dir  方向题：学生矢量与期望方向角之差 ≤ angleTol，且线长 ≥ minLen；
//   link 接线题：笔点终位置到目标 scene 线段的距离 ≤ snap。
// 锚点坐标一律取模型解出的点（不读任何渲染层覆盖值）——拖出来的只有笔点，
// 锚点是题设，不是作答。raw 只用于判分入口，官方 raw 与 strokes 的一致性由 verify 管。
const normDeg = (x) => ((x % 360) + 360) % 360;

// 点到线段的距离：与 drag.mjs projectOnSegment 同式（端点夹紧的投影）。
// grade.mjs 不 import drag.mjs（#922：判分模块不依赖拖动模块），这里是同式的本地实现。
function distToSegment(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (!(len2 > 1e-12)) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function gradeDraw(model, raw) {
  const answer = model.answer || {};
  const strokes = Array.isArray(answer.strokes) ? answer.strokes : [];
  const text = String(raw ?? '');
  const unreadable = (expr = text) => ({ ok: false, phase: 'unreadable', expr });
  if (!strokes.length) return unreadable();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return unreadable();
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return unreadable();

  const steps = model.steps || [];
  const last = steps[steps.length - 1] || {};
  let env;
  let points;
  try {
    ({ env, points } = fullEnv(model, last.bind || {}));
  } catch {
    return unreadable();
  }

  let bad = false;      // 读得懂但画错
  let blind = false;    // 读不出/模型缺件：不记学档
  for (const st of strokes) {
    const pair = st.points || [];
    const anchor = points[pair[0]];
    const tip = pair[1] ? parsed[pair[1]] : undefined;
    if (!anchor) {
      blind = true;
      continue;
    }
    if (!Array.isArray(tip) || tip.length !== 2 || !tip.every(Number.isFinite)) {
      blind = true;
      continue;
    }
    if (st.mode === 'dir') {
      const minLen = Number(st.minLen);
      const tol = Number(st.angleTol);
      if (!Number.isFinite(minLen) || !Number.isFinite(tol)) {
        blind = true;
        continue;
      }
      const vx = tip[0] - anchor.x;
      const vy = tip[1] - anchor.y;
      if (Math.hypot(vx, vy) < minLen) {
        bad = true;
        continue;
      }
      let want;
      try {
        want = compile(st.angle)(env);
      } catch {
        blind = true;
        continue;
      }
      if (!Number.isFinite(want)) {
        blind = true;
        continue;
      }
      const got = normDeg((Math.atan2(vy, vx) * 180) / Math.PI);
      // 最短角差：((d + 180) % 360) − 180，先归正模再取绝对值
      const delta = Math.abs(((normDeg(got - want) + 180) % 360) - 180);
      if (delta > tol) bad = true;
    } else if (st.mode === 'link') {
      const snap = Number(st.snap);
      const seg = (model.scene || []).find((s) => s.id === st.on && s.kind === 'segment');
      const a = seg && points[seg.ab[0]];
      const b = seg && points[seg.ab[1]];
      if (!Number.isFinite(snap) || !a || !b) {
        blind = true;
        continue;
      }
      if (!(distToSegment({ x: tip[0], y: tip[1] }, a, b) <= snap)) bad = true;
    } else {
      blind = true;
    }
  }
  if (blind) return unreadable();
  if (bad) return { ok: false, phase: 'wrong', expr: text };
  return { ok: true, phase: 'ok', expr: text };
}

/** 学生输入 → 判定。解析不了就是「看不懂」，不算答错但也不给过。 */
// options.practice：练习口径（普通练习提交与原创质检显式传入；缺省为旧件容差口径，
// 且开关只由代码入口给出，学生提交的数据带不进来）。当前只影响 value+input.exact
// 的原创精确分数分问，见 gradeExactFraction。其余题型与旧件行为零变化。
export function grade(model, raw, options = {}) {
  // draw 作图题：拖出来的笔点位置本身就是作答（总仲裁 A 案批 2026-12-03，唯一例外）。
  // 入参是画板序列化的 JSON 串，不是算式；判定口径见 gradeDraw 头注。
  if (model && model.answer && model.answer.kind === 'draw') return gradeDraw(model, raw);
  const exp = expectedOf(model);
  // 选择题：学生输入归一后（trim + 大写 + 去序）与正确字母集合比对，无容差、无单位。
  // 空输入 = empty（读不出，不记学档）；非 1–3 个不重复 A–D 的输入落 mismatch，不单列 unparsed。
  // 三态（A 案裁定 2026-12-03）：全中 ok／无错有漏 partial／含错项 mismatch。
  // 单键题不存在 partial：非全中即 mismatch，与既有单选行为零变化。
  if (exp.kind === 'choice') {
    const expr = fromMathField(raw).toUpperCase();
    if (!expr) return { ok: false, reason: 'empty', expr };
    if (!/^[A-D]{1,3}$/.test(expr) || new Set(expr).size !== expr.length) {
      return { ok: false, reason: 'mismatch', expr };
    }
    const picked = new Set(expr);
    if ([...picked].some((k) => !exp.keys.includes(k))) {
      return { ok: false, reason: 'mismatch', expr };
    }
    if (picked.size === exp.keys.length) return { ok: true, reason: 'ok', expr };
    return { ok: false, reason: 'partial', expr };
  }
  // symbolic 分支：固定采样点逐点数值等价（语义见 SAMPLES 头注）。
  // M1 只保证 reason 五值（empty/unparsed/approx/structure/mismatch+ok）与失配点数据
  // 出口齐全；学生可见的反馈文案约束记在 M2 验收面，本函数不产文案。
  if (exp.kind === 'symbolic') {
    const input = (model.answer && model.answer.input) || {};
    const expr = fromMathField(raw);
    if (!expr) return { ok: false, reason: 'empty', expr };
    let f;
    try {
      f = compile(expr);
    } catch (e) {
      return { ok: false, reason: 'unparsed', expr, message: e.message };
    }
    const tryAt = (g, env) => {
      try {
        const v = g(env);
        return Number.isFinite(v) ? v : null;
      } catch {
        return null; // 该点取不到值（如分母为零）
      }
    };
    // compile 在首次求值时才解析。没有任何有效样本时，不把语法错误记成错题。
    const values = exp.envs.map(env => tryAt(f, env));
    if (values.every(v => v === null)) return { ok: false, reason: 'unparsed', expr };
    const exact = input.exact !== false;
    if (exact && DECIMAL_CONST.test(expr)) return { ok: false, reason: 'approx', expr };
    let checked = 0;
    for (const [index, env] of exp.envs.entries()) {
      const got = values[index];
      const want = tryAt(exp.f, env);
      if (got === null && want === null) continue; // 两边都炸 → 跳过该点
      // 只一边取得到值：学生式定义域与标准形不一致，是结构错误不是数值差。
      if (got === null || want === null) {
        return { ok: false, reason: 'structure', expr, at: env[exp.var] };
      }
      if (Math.abs(got - want) > SYM_EPS(want)) {
        return { ok: false, reason: 'mismatch', expr, at: env[exp.var], got, want };
      }
      checked++;
    }
    if (checked < 2) return { ok: false, reason: 'unparsed', expr };
    // 拒答清单（#工匠-027）：逐点等价已判对，但学生式归一后与清单某项字面相同
    // （如交回了没分解的原式）→ 红，reason 'rejected'。只做字面匹配，不比对采样值——
    // 原式与分解形恒等，数值上分不开（见 expectedOf 处的边界注）。
    // 归一去空白也去括号：MathLive 会给分式分子分母补冗余括号（((x^2-x))/((x^2-1))），
    // 不去掉就永远匹配不上作者写的裸形态。走到这里的学生式已采样等价（代数恒等），
    // 去括号比对不会把别的恒等形误配进清单——standard 去括号串与清单项不同。
    if (exp.rejects && exp.rejects.length) {
      const norm = (s) => s.replace(/\s+/g, '').replace(/[()]/g, '').toLowerCase();
      const ne = norm(expr);
      if (exp.rejects.some((rs) => norm(rs) === ne)) {
        return { ok: false, reason: 'rejected', expr };
      }
    }
    return { ok: true, reason: 'ok', expr, checked };
  }
  // text 分支：填空纯文字，按收词清单精确匹配。空输入 = empty（不记学档）；
  // 非空但不中词表 = mismatch（记答错）。学档里 expr 存学生原话（trim），
  // 归一只用于比对，不留痕——重放复核要看的是学生写了什么。
  if (exp.kind === 'text') {
    const expr = String(raw ?? '').trim();
    if (!expr) return { ok: false, reason: 'empty', expr };
    if (model.answer.integerRootPair === true) {
      const ok = compareIntegerRoots(model.answer, expr) === 'ok';
      return { ok, reason: ok ? 'ok' : 'mismatch', expr };
    }
    const matched = model.answer.rootPair
      ? matchesRootPair(expr, exp.accept[0])
      : exp.accept.includes(normText(expr));
    if (matched) return { ok: true, reason: 'ok', expr };
    return { ok: false, reason: 'mismatch', expr };
  }
  const input = (model.answer && model.answer.input) || {};
  // 练习口径下的精确分数分问：启用条件收窄在 gradeExactFraction 内（value +
  // input.exact 严格为 true + 目标是普通整数字面量分子分母的分数）；其余 exact
  // 非分数目标返回 undefined，落回下方容差口径保持原状。识别只看结构标记，
  // 不按题号、数值或提示文案。
  if (options.practice === true && exp.kind === 'value' && input.exact === true) {
    const strict = gradeExactFraction(model, raw, exp, input);
    if (strict) return strict;
  }
  // 作答容差优先用 input.tol：精确答案自证要 1e-9，学生手输只该比到能容忍的位数
  const tol = input.tol ?? exp.tol;
  const expr = fromMathField(raw);
  if (!expr) return { ok: false, reason: 'empty', expr, expected: exp.value, tol };
  let got;
  try {
    got = compile(expr)({});
  } catch (e) {
    return { ok: false, reason: 'unparsed', expr, message: e.message, expected: exp.value, tol };
  }
  const ok = Math.abs(got - exp.value) <= tol;
  // 精确值口径（input.exact）：答案是无理数时，任何有穷小数都只是近似。
  // 把容差放到能容忍手写误差，就同时把 23.196 这种三位近似放了进去——实测 23.196
  // 与 18+3√3 只差 1.5e-4，0.001 的容差照收。所以声明了 exact 的分问加一条：
  // 只要学生写下的表达式里**字面**出现十进制小数常量（*1.7320508、(1.732051) 这种也算），
  // 就按近似处理；扫的是归一后的源串，不是求值后的浮点——sqrt(3) 内部的展开不是常量，
  // 所以 18+3*sqrt(3) / 18+\sqrt{27} 照收。
  // 唯一的例外：这个小数与精确值在双精度里就是同一个数（23.1961524227066 与 18+3√3
  // 差 3e-14），那不是近似，是同一数，照收。近不近只影响这条例外，不影响「写了小数」本身：
  // 18+3*1.732 差 1.5e-4、18+3*1.7320508 差 2e-8，两者都算近似写法，不因容差宽窄改口径。
  if (input.exact && DECIMAL_CONST.test(expr) && Math.abs(got - exp.value) > exactEps(exp.value)) {
    return { ok: false, reason: 'approx', expr, got, expected: exp.value, tol };
  }
  return { ok, reason: ok ? 'ok' : 'mismatch', expr, got, expected: exp.value, tol };
}

// 十进制小数常量：判「这是不是一个近似值」只认学生写下的字面写法。
// 用源串扫描而不是逐项求值，是因为根号/分数/算式本身是精确式，能不能过仍由容差判。
const DECIMAL_CONST = /\d+\.\d+/;

// 双精度噪音的量级：1e-12 相对误差以内就当作同一个数。
const exactEps = (v) => 1e-12 * Math.max(1, Math.abs(v));

// ── 练习口径：原创精确分数分问（value + input.exact 严格为 true）──────────
// 语义（实测 8 题均为整数字面量 n/d 标答、提示精确分数不用小数）：作答必须是与
// 标答同一精确值的整数字面量分数算式，只按精确有理数比对，不设字面量上界——
// 2000000/3000000 这类等值大分数照收；实测 8 个标称值乘 10^12 取整后均与原目标
// 不等，截断/膨胀分数靠精确比对即可拒收——
//   · 收：等值的整数字面量分数算式，含合理括号、交换与约分、未约分等价分数、
//     LaTeX 简单分式（\frac）、消去为零/为一的整数算式、非负整数次幂（(3/4)^1）；
//   · 拒：合法但带小数常量的写法（approx，含 3.0/4 这类带小数等式）、精确值不等
//     的式子（mismatch）；
//   · 语法错、非数字算式（变量/函数/常量）、除以零、分数幂、0^0 等未定义式，
//     以及中间值位数超护栏的资源失控式，一律 unreadable 不记错——带小数但非法或
//     未定义的表达式同样不记错；
//   · \text/\mathrm 排版壳会把其中的运算整段吞掉：含先删 \left/\right 后才拼出
//     壳的写法在内，都在归一前拦下，不许剥壳后误收。
// 实现逐级约分；复用 fromMathField 归一与既有文法优先级。

// 中间值位数护栏（纯资源上限）：超界只说明值大到没法廉价比对，按读不出处理，
// 不当错值；正常作答先逐级约分，远达不到。
const EXACT_DIGITS_MAX = 400n;

// 数字字面量（含小数）分数算式的精确求值。成功返回最简 [分子, 分母]（分母>0）；
// 语法错、非数字算式、除以零、分数幂、0^0 或超资源护栏返回 null。
function evalExactFraction(src) {
  const digits = (n) => BigInt((n < 0n ? -n : n).toString().length);
  try {
    const s = String(src ?? '');
    let i = 0;
    const skip = () => { while (s[i] === ' ') i++; };
    const bad = () => { throw null; };
    const cap = (n, d) => { if (digits(n) > EXACT_DIGITS_MAX || digits(d) > EXACT_DIGITS_MAX) bad(); };
    const gcd = (a, b) => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a || 1n; };
    const cut = (n, d) => { const g = gcd(n, d); return [n / g, d / g]; };
    function expr() {
      let [n, d] = term();
      for (;;) {
        skip();
        const c = s[i];
        if (c !== '+' && c !== '-') return [n, d];
        i++;
        const [n2, d2] = term();
        [n, d] = cut(c === '+' ? n * d2 + n2 * d : n * d2 - n2 * d, d * d2);
        cap(n, d);
      }
    }
    function term() {
      let [n, d] = unary();
      for (;;) {
        skip();
        const c = s[i];
        if (c !== '*' && c !== '/') return [n, d];
        i++;
        const [n2, d2] = unary();
        if (c === '*') [n, d] = cut(n * n2, d * d2);
        else {
          if (n2 === 0n) bad(); // 除以零：未定义，按旧口径读不出
          [n, d] = n2 < 0n ? cut(-(n * d2), -(d * n2)) : cut(n * d2, d * n2);
        }
        cap(n, d);
      }
    }
    function power() {
      const [n, d] = atom();
      skip();
      if (s[i] !== '^') return [n, d];
      i++;
      const [en, ed] = unary();
      if (ed !== 1n || en < 0n) bad(); // 只收非负整数次幂
      if (n === 0n && en === 0n) bad(); // 0^0 未定义（Math.pow 会当 1 放行，不许）
      if (digits(n) * en > EXACT_DIGITS_MAX || digits(d) * en > EXACT_DIGITS_MAX) bad();
      const neg = n < 0n;
      const mag = (neg ? -n : n) ** en;
      return [neg && en % 2n === 1n ? -mag : mag, d ** en]; // 互素的幂仍互素，无需再约
    }
    function unary() {
      skip();
      if (s[i] === '-') { i++; const [n, d] = unary(); return [-n, d]; }
      if (s[i] === '+') { i++; return unary(); }
      return power();
    }
    function atom() {
      skip();
      if (s[i] === '(') {
        i++;
        const [n, d] = expr();
        skip();
        if (s[i] !== ')') bad();
        i++;
        return [n, d];
      }
      // 数字字面量含小数：先按精确有理数入算（0.5 → 5/10）才能正确判合法性；
      // 合法的小数写法由下方 DECIMAL_CONST 统一按 approx 拒收
      const m = /^\d+(?:\.\d+)?/.exec(s.slice(i));
      if (!m) bad(); // 变量/函数/常量：不是数字算式
      i += m[0].length;
      const [int, dec = ''] = m[0].split('.');
      const v = cut(BigInt(int + dec), 10n ** BigInt(dec.length));
      cap(v[0], v[1]);
      return v;
    }
    const [n, d] = expr();
    skip();
    if (i < s.length) bad(); // 尾部残留
    return [n, d];
  } catch {
    return null;
  }
}

// 练习口径判定入口。仅在标答是普通整数字面量分子分母的分数时启用；返回 undefined
// 表示不启用（其余 exact 非分数目标保持旧口径），落回容差分支。
function gradeExactFraction(model, raw, exp, input) {
  const target = String(model.answer.expr ?? '').replace(/\s+/g, '');
  if (!/^[+-]?\d+\/[+-]?\d+$/.test(target)) return undefined;
  const want = evalExactFraction(target);
  if (!want) return undefined;
  const tol = input.tol ?? exp.tol;
  const expr = fromMathField(raw);
  if (!expr) return { ok: false, reason: 'empty', expr, expected: exp.value, tol };
  // 排版壳守卫在归一之前：\text{+1}、\mathrm{/0} 会被剥壳吞掉，剥完恰是标答串。
  // 先删 \left/\right 再查：拆删残段可能才拼出壳（如 \tex\leftt{+1} → \text{+1}）。
  const stripped = String(raw ?? '').replace(/\\left|\\right/g, '');
  if (/\\(?:text|mathrm)\s*\{/.test(stripped) || expr.includes('\\')) {
    return { ok: false, reason: 'unparsed', expr, expected: exp.value, tol };
  }
  // 先验合法性再拒小数：带小数但非法或未定义的表达式按读不出处理，不记错。
  const got = evalExactFraction(expr);
  if (!got) return { ok: false, reason: 'unparsed', expr, expected: exp.value, tol };
  if (DECIMAL_CONST.test(expr)) return { ok: false, reason: 'approx', expr, expected: exp.value, tol };
  const [gn, gd] = got;
  return gn * want[1] === want[0] * gd
    ? { ok: true, reason: 'ok', expr, got: Number(gn) / Number(gd), expected: exp.value, tol }
    : { ok: false, reason: 'mismatch', expr, expected: exp.value, tol };
}

/** 判定结果 → 界面相位。读不出来（空白/解析失败）不是答错，单列一相。 */
export function phaseOf(r) {
  // draw 分支自带相位（ok/wrong/unreadable 三态与 value 口径一致），不再按 reason 反推。
  if (r && r.phase) return r.phase;
  if (r.ok) return 'ok';
  return r.reason === 'empty' || r.reason === 'unparsed' ? 'unreadable' : 'wrong';
}

/** 这次提交该不该记学档。读不出来/空白不是一次作答：记成答错会污染掌握度。 */
export function shouldRecord(phase) {
  return phase === 'ok' || phase === 'wrong';
}

/** 答案数值的显示串：整数不带小数点，其余保留 6 位后去尾零。 */
export function fmt(v) {
  if (!Number.isFinite(v)) return String(v);
  if (Math.abs(v - Math.round(v)) < 1e-9) return String(Math.round(v));
  return String(Number(v.toFixed(6)));
}

/**
 * 答对回显里「你的答案」那一串（#867）。exact 分问返回空串：算出来的小数交回输入框
 * 会被自己的精确式口径判 approx，界面就不能把它当成学生的答案再念一遍。
 * 精确式本身由末步的 answer.text 显示，回显只说「对了」。
 */
export function echoOf(model, r) {
  const input = (model.answer && model.answer.input) || {};
  // symbolic：答对不回显「算出的数」——没有单一数值可回显，精确式由末步 answer.text 显示。
  if ((model.answer && model.answer.kind) === 'symbolic') return '';
  // choice：答案是字母不是数，回显交给选项区，这里不念数。
  if ((model.answer && model.answer.kind) === 'choice') return '';
  // draw：作答是画板上的笔点位置，回显交给画板本体，不给文字。
  if ((model.answer && model.answer.kind) === 'draw') return '';
  // text：回显官方锚（accept[0]）。学生写了变体也念官方词——教的是规范术语。
  if ((model.answer && model.answer.kind) === 'text') {
    return (model.answer.accept || [])[0] || '';
  }
  return input.exact ? '' : fmt(r.got);
}

/**
 * 回显值是不是精确数（#工匠-028）：判绿措辞按它分叉——精确数说「答案是」，
 * 真近似（估计/近似解算出来的 6 位截断）才保留「约等于」。
 * 判据在归一后的短表示上：fmt 先收掉浮点尾巴（−5.000000001 → "−5"），
 * 不含小数点（整数）或读回与真值一致（0.5 这类有限小数）都算精确；
 * 1/3 → "0.333333" 读回不等于真值，是真近似。
 */
export function echoIsExact(model, r) {
  const s = echoOf(model, r);
  if (!s) return true; // exact/symbolic 不回显，前缀用不到
  return !s.includes('.') || Number(s) === r.got;
}

// ── 旧做卷（/solve）判分口径：与 app/routers/solve.py 对齐 ───────────────────
// 这些函数只服务旧真题做卷路由的答案形态（selected 数组 / ans_text/ans 字段），
// 与讲解页判分共存于同一模块，但规则只有这一份，由 grade-kernel.ts 转出给 Worker。

/** 判分来源，与 attempt.grading 的 CHECK 约束对齐。 */
export const GRADE_KERNEL_IMPLEMENTED = true;

/** 内核说明，便于日志/自检读取，不参与判分。 */
export const GRADE_KERNEL_PLACEHOLDER_NOTE =
  'shared grade kernel: single grading implementation shared by player and worker';

export class GradeKernelError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'GradeKernelError';
    this.code = code;
  }
}

/** 答案归一化：全角转半角、统一数学符号、去空白（对齐 solve.py _normalize）。 */
export function normalizeSolveFill(text) {
  let s = String(text ?? '').trim().toLowerCase();
  const table = [
    ['−', '-'],
    ['–', '-'],
    ['—', '-'],
    ['×', '*'],
    ['·', '*'],
    ['÷', '/'],
    ['（', '('],
    ['）', ')'],
    ['，', ','],
    ['：', ':'],
    ['＝', '='],
    ['＋', '+'],
  ];
  for (const [a, b] of table) {
    s = s.split(a).join(b);
  }
  return s.replace(/\s+/g, '');
}

/** 选择题判分：字符集合全等；漏选非空真子集标 partial 但结果仍为 wrong。 */
export function gradeChoice(answerKey, selected) {
  const answer = String(answerKey ?? '').trim().toUpperCase();
  if (!answer) {
    throw new GradeKernelError('MISSING_ANSWER', '该题没有标准答案，无法判分');
  }
  const expected = new Set(Array.from(answer));
  const picked = new Set();
  for (const k of selected ?? []) {
    const v = String(k ?? '').trim().toUpperCase();
    if (v) picked.add(v);
  }
  let allInExpected = true;
  for (const k of picked) {
    if (!expected.has(k)) {
      allInExpected = false;
      break;
    }
  }
  const correct = picked.size === expected.size && allInExpected;
  const partial = picked.size > 0 && picked.size < expected.size && allInExpected;
  return { result: correct ? 'ok' : 'wrong', partial };
}

/** 填空题判分：ans_text 优先；KaTeX HTML 且无 ans_text 时要求人工校对。 */
export function gradeFill(item, value) {
  const ansText = String(item.ans_text ?? '').trim();
  const raw = String(item.ans ?? '').trim();
  let expected;
  if (ansText) {
    expected = ansText;
  } else if (raw.includes('<')) {
    throw new GradeKernelError('FILL_ANSWER_NEEDS_REVIEW', '本题答案需要人工校对后才能自动判分');
  } else {
    expected = raw;
  }
  if (!expected) {
    throw new GradeKernelError('MISSING_ANSWER', '该题没有标准答案，无法判分');
  }
  const variants = new Set();
  if (Array.isArray(item.ans_variants)) {
    for (const v of item.ans_variants) {
      variants.add(normalizeSolveFill(String(v ?? '')));
    }
  }
  variants.add(normalizeSolveFill(expected));
  const got = normalizeSolveFill(value);
  const correct = variants.has(got);
  return {
    result: correct ? 'ok' : 'wrong',
    expected,
    answer: expected,
    answer_html: raw.includes('<') ? raw : '',
  };
}

/** 解答题自评：学生自己标做对/没做对。 */
export function gradeSolveSelf(ok) {
  return ok ? 'ok' : 'wrong';
}

// ── 服务端入口：与播放器同一份 grade() ───────────────────────────────────────

function normalizedGiven(kind, raw) {
  if (kind === 'choice') return fromMathField(raw).toUpperCase();
  if (kind === 'text') return String(raw ?? '').trim();
  if (kind === 'value' || kind === 'symbolic' || kind === 'extremum') return fromMathField(raw);
  return raw;
}

/**
 * 讲解页答案判分（Worker 路由入口）。
 *
 * 入参可以是完整模型（发布包 shard 的 model/shared + 私有 answer，推荐），
 * 也可以只传 answer 对象（无模型上下文的简单题型）；两种都走同一个 grade()，
 * 因此选择、填空、数值、符号式、极值与作图的判定结果与播放器一致。
 *
 * 返回 result（ok / wrong / unreadable）、reason 与归一后的 given。
 */
export function gradeItemAnswer(answerOrModel, given, options = {}) {
  const raw = String(given ?? '');
  const isModel =
    answerOrModel &&
    typeof answerOrModel === 'object' &&
    !Array.isArray(answerOrModel) &&
    answerOrModel.answer &&
    typeof answerOrModel.answer === 'object' &&
    !Array.isArray(answerOrModel.answer);
  const model = isModel ? answerOrModel : { answer: answerOrModel };
  const answer = model.answer;
  const kind = answer && typeof answer === 'object' ? answer.kind : undefined;
  if (!['choice', 'text', 'value', 'symbolic', 'extremum', 'draw'].includes(kind)) {
    return { result: 'unreadable', reason: 'unsupported', given: raw };
  }
  // 空作答先于答案自证（保留旧服务端口径）：空白不是答案错误。
  if (kind !== 'draw') {
    const normalized = normalizedGiven(kind, raw);
    if (!normalized) return { result: 'unreadable', reason: 'empty', given: '' };
    if (kind === 'text' && (model.answer.rootPair || model.answer.integerRootPair)) {
      const roots = normText(raw).split(',');
      if (roots.length > 2 || roots.some(root => !rationalRoot(root))) {
        return { result: 'unreadable', reason: 'unparsed', given: normalized };
      }
    }
  }

  let r;
  try {
    r = grade(model, given, options);
  } catch {
    return { result: 'unreadable', reason: 'invalid-answer', given: normalizedGiven(kind, raw) };
  }

  const phase = phaseOf(r);
  const result = phase === 'unreadable' ? 'unreadable' : r.ok ? 'ok' : 'wrong';
  const reason = r.reason || (r.phase ? (r.ok ? 'ok' : r.phase === 'unreadable' ? 'unreadable' : 'mismatch') : r.ok ? 'ok' : 'mismatch');
  const normalized = typeof r.expr === 'string' ? r.expr : raw;
  return { result, reason, given: normalized };
}
