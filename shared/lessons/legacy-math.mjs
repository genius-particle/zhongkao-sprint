import { expectedOf } from '../grade.mjs';

// 严格有理数目标的精确系数界：与 exactValue 内 form() 的分量上界同源，
// 超界的分子或分母在判分时不可求值，装载与质检共用同一判据一致拒绝。
export const EXACT_RATIONAL_BOUND = 1n << 2048n;

// 严格有理数目标的唯一判据（装载与质检共用）：trim 后须为 [+-]?整数/整数、分母非零，
// 原文不超过 1024 字符，且分子分母绝对值均在精确系数界内；不符返回 null 按坏配置拒绝。
export function exactRationalTargetParts(expr) {
  if (typeof expr !== 'string' || expr.length > 1024) return null;
  const m = expr.trim().match(/^([+-]?\d+)\/(\d+)$/);
  if (!m || !BigInt(m[2])) return null;
  const numerator = BigInt(m[1]), denominator = BigInt(m[2]);
  if (numerator >= EXACT_RATIONAL_BOUND || numerator <= -EXACT_RATIONAL_BOUND
    || denominator >= EXACT_RATIONAL_BOUND) return null;
  return { numerator, denominator };
}

// 只识别本问明确要求的函数式，不从答案内容或变量个数推断题意。
function asksForFunction(question) {
  const text = String(question ?? '').replace(/\s/g, '');
  if (/(?:求出?|写出|确定)y关于x的(?:一次|二次|反比例|正比例)?函数(?:表达式|解析式|关系式)(?=$|[。，；：、！？,;:?!（(])/.test(text.replace(/\$/g, ''))) return true;

  // 一般式只认降幂排列的简单多项式，系数限整数或单个字母，公式可用成对的 $ 包裹。
  const form = text.match(/(?:求出?|写出|确定)(一|二)次函数(\$?)y[=＝]([^$=＝]+)\2的(?:表达式|解析式|关系式)[。！？.!?]?$/);
  if (!form) return false;
  const rhs = form[3].replace(/\^\{2\}|²/g, '^2');
  return form[1] === '一'
    ? /^[+-]?(?:\d+|[a-w])?x(?:[+-](?:\d+|[a-w]))?$/.test(rhs)
    : /^[+-]?(?:\d+|[a-w])?x\^2(?:[+-](?:\d+|[a-w])?x)?(?:[+-](?:\d+|[a-w]))?$/.test(rhs);
}

export function readingDigits(text, answer) {
  return answer.input?.fullwidthNumber === true
    ? text.replace(/[０-９．]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)) : text;
}

// 仅读数题使用。先检查整个字面量，再按位比较，避免解析器消去单位或浮点舍入尾数。
export function literalDecimal(text) {
  if (typeof text !== 'string' || !/^\d+(?:\.\d+)?$/.test(text)) return null;
  const [integer, fraction = ''] = text.split('.');
  return integer.replace(/^0+(?=\d)/, '') + '.' + fraction.replace(/0+$/, '');
}

// 科学记数法（仅显式 input.scientificNotation 的 value）：只认 a*10^n / a×10^n。
// 系数为普通十进制（去前导零后整数部分恰一位非零才算规范形），指数为带可选正负号的整数。
// 外围与算符旁空白兼容；数字内嵌空格无法成词，直接不可读，绝不拼接。
// 位数全程精确比对，不构造按指数放大的大对象、不经浮点，末位异值不放过。
export function parseScientificNotation(text) {
  if (typeof text !== 'string') return null;
  const m = text.trim().match(/^([+-]?)(\d+(?:\.\d+)?)(?:\s*[×*]\s*10\s*\^\s*([+-]?)\s*(\d+))?$/);
  if (!m) return null;
  const [, sign, coef, expSign, expDigits] = m;
  const [intPart, fracPart = ''] = coef.split('.');
  let digits = (intPart + fracPart).replace(/^0+(?=\d)/, '');
  let stripped = 0;
  while (digits.endsWith('0')) { digits = digits.slice(0, -1); stripped++; }
  const exponent = expDigits === undefined ? 0
    : (expSign === '-' ? -1 : 1) * Number(expDigits.replace(/^0+(?=\d)/, '') || '0');
  const power = digits === '' ? 0 : exponent - fracPart.length + stripped;
  const intNorm = intPart.replace(/^0+(?=\d)/, '');
  const proper = intNorm !== '0' && intNorm.length === 1;
  return { plain: expDigits === undefined, proper, sign: sign || '+', digits, power };
}

// 目标基准只取 expectedOf 的实际求值：必须为有限正安全整数，否则本模式不支持该题件，
// 一律不可读（不计次），不按表达式字面或题号猜测。
export function scientificTarget(model) {
  try {
    const value = expectedOf(model).value;
    return Number.isSafeInteger(value) && value > 0 ? String(value) : null;
  } catch {
    return null;
  }
}

export function normalizePlainMath(given, answer, question) {
  if (typeof given !== 'string' || !given) return given;
  if (answer.kind === 'value') given = readingDigits(given, answer);
  let s = given;
  // 根号右边必须明确结束，不能把小数、隐式乘法或上标拆成另一道算式。
  if (/[.．·]\s*√/.test(s)) return given;
  s = s.replace(/√([1-9]\d*)(?=\s*(?:$|[+\-*/)]))/g, 'sqrt($1)');
  if (s.includes('√')) return given;
  // 混用显式幂或其它上标时不猜测结合顺序。
  if (!/[\^¹³⁰-ⁿ]|\*\*/.test(s)) {
    s = s.replace(/(?<=[a-zA-Z0-9)])²(?=\s*(?:$|[+\-*/)]))/g, '^2');
  }
  if (answer.kind === 'symbolic' && answer.var === 'x'
      && (answer.vars == null || (Array.isArray(answer.vars) && answer.vars.length === 1 && answer.vars[0] === 'x'))
      && asksForFunction(question)) {
    const stripped = s.replace(/^y[=＝]/, '');
    if (stripped !== s && !/[=＝]/.test(stripped)) s = stripped; // 多等号不拆，保持拒绝
  }
  return s;
}

// 共享层先删 \left、\right，再整段删除排版命令，可能拼出命令或吞掉算式。
// 精确题只允许一个明确的末尾单位，不能在数字或表达式中间插入单位。
export function hasUnsafeLayout(given) {
  const expression = String(given ?? '').replace(
    /\\(?:text|mathrm)\s*\{\s*(?:(?:mm|cm|dm|m|km)(?:\^[23]|[²³])?|mg|g|kg|mL|L|s|min|h|N|Pa|J|W|A|V|Ω|℃)\s*\}\s*$/,
    '',
  );
  return /\\(?:text|mathrm)/.test(expression.replace(/\\left|\\right/g, ''));
}

// 只剥真正成对的 \left( … \right)：普通圆括号与命令圆括号共用一个有类型的栈，
// 每个右括号必须与栈顶同型闭合，交叉抵消、单向、错配、夹在数字中的命令返回 null，
// 由调用方按不可读拒绝，不会剥出两侧数字或小数点的拼合。
export function stripPairedDelimiters(given) {
  if (!/\\left|\\right/.test(given)) return given;
  const re = /\\left\(|\\right\)|\(|\)/g;
  const stack = [];
  for (const m of given.matchAll(re)) {
    if (m[0] === ')' || m[0] === '\\right)') {
      const open = m[0] === ')' ? '(' : '\\left(';
      if (!stack.length || stack[stack.length - 1] !== open) return null;
      stack.pop();
    } else stack.push(m[0]);
  }
  if (stack.length) return null;
  const stripped = given.replace(/\\left\(/g, '(').replace(/\\right\)/g, ')');
  return /\\left|\\right/.test(stripped) ? null : stripped;
}

// 严格有理数的入口安全等价形式：只做保内容的符号替换与定界，不删吞含运算的排版片段，
// 不拼合数字内部空白（0. 5、1 2/24 保持不可读），隐式乘法只补在紧邻因子之间不跨空白。
export function rationalEntryForm(given) {
  const paired = stripPairedDelimiters(given);
  if (paired === null) return null;
  return paired
    .replace(/\\times|\\cdot/g, '*')
    .replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, '(($1)/($2))')
    .replace(/[·×∗]/g, '*')
    .replace(/÷/g, '/')
    .replace(/(\d|\))(?=[a-zA-Z(])/g, '$1*')
    .replace(/\)(?=\d)/g, ')*');
}

// 共享求值器只返回浮点数。对已通过的精确题，用 (a+b√k)/d 或 (a/d)π 复核。
// d 恒正，非零根项的 k 不是完全平方数。每步约分，限制每个系数的位数。
const exactLimit = EXACT_RATIONAL_BOUND;
function gcd(x, y) {
  while (y) [x, y] = [y, x % y];
  return x < 0n ? -x : x;
}

function form(a, b = 0n, k = 0n, d = 1n) {
  if (!d) return null;
  if (!b) k = 0n;
  const divisor = gcd(gcd(a, b), d) * (d < 0n ? -1n : 1n);
  a /= divisor;
  b /= divisor;
  d /= divisor;
  if ([a, b, k, d].some(x => x <= -exactLimit || x >= exactLimit)) return null;
  return { a, b, k, d };
}

// 从上界开始做整数牛顿迭代，只在完全平方时返回根。
function squareRoot(n) {
  if (!n) return 0n;
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
  for (;;) {
    const next = (x + n / x) / 2n;
    if (next >= x) return x * x === n ? x : null;
    x = next;
  }
}

function radical(x) {
  if (!x || x.pi || x.b || x.a < 0n) return null;
  const k = x.a * x.d;
  const root = squareRoot(k);
  return root === null ? form(0n, 1n, k, x.d) : form(root, 0n, 0n, x.d);
}

export function combine(x, op, y) {
  if (!x || !y) return null;
  // π 项只允许有理数缩放与同类加减。相消为零仍保留标记，避免扩展普通题的范围。
  if (x.pi || y.pi) {
    if (x.b || y.b || op === '^') return null;
    if ((op === '+' || op === '-') && !(x.pi && y.pi)) return null;
    if ((op === '*' && x.pi && y.pi) || (op === '/' && y.pi)) return null;
    const coefficient = combine({ ...x, pi: false }, op, { ...y, pi: false });
    if (coefficient) coefficient.pi = true;
    return coefficient;
  }
  if (op === '^') {
    if (y.b) return null;
    // 零次幂只对非零底数取 1。不可约根式为零须有理项和根项都为零。
    if (!y.a && !x.a && !x.b) return null;
    if (y.a === 1n && y.d === 2n) return radical(x);
    if (y.d !== 1n || y.a < -308n || y.a > 308n) return null;
    let value = form(1n);
    for (let n = Math.abs(Number(y.a)); n; n >>= 1) {
      if (n & 1) value = combine(value, '*', x);
      if (n > 1) x = combine(x, '*', x);
      if (!value || !x) return null;
    }
    return y.a < 0n ? combine(form(1n), '/', value) : value;
  }
  const { a, b, d } = x;
  let { a: c, b: f, d: h } = y;
  const k = x.k || y.k;
  if (b && f && x.k !== y.k) {
    // √r 与 √s 同属一个二次域时，√s = √(rs)·√r/r，无需因数分解。
    const root = squareRoot(k * y.k);
    if (root === null) return null;
    c *= k;
    f *= root;
    h *= k;
  }
  if (op === '+') return form(a * h + c * d, b * h + f * d, k, d * h);
  if (op === '-') return form(a * h - c * d, b * h - f * d, k, d * h);
  if (op === '*') return form(a * c + b * f * k, a * f + b * c, k, d * h);
  // 分子分母同乘分母的共轭。
  return form((a * c - b * f * k) * h, (b * c - a * f) * h, k, d * (c * c - f * f * k));
}

function negative({ a, b, k }) {
  // 分母恒正。两项异号时比较绝对值的平方，避免浮点相消。
  if (!b) return a < 0n;
  if (!a || (a < 0n) === (b < 0n)) return b < 0n;
  return a * a > b * b * k ? a < 0n : b < 0n;
}

function exactZero(value) {
  return value && !value.a && !value.b;
}

// 检查未定义的幂时也遍历无法求值的分支。未知值保持 null，不能据此推断零。
export function exactValue(expr, definitions, audit, rational) {
  if (typeof expr !== 'string') return null;
  if (expr.length > 1024) {
    if (audit) audit.limitExceeded = true;
    return null;
  }
  const tokens = expr.match(/[A-Za-z_]\w*|\d+(?:\.\d+)?|\S/g) || [];
  let i = 0;
  const precedence = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 4 };
  function read(min, depth) {
    if (depth > 64) {
      if (audit) audit.limitExceeded = true;
      i = tokens.length;
      return null;
    }
    const atom = tokens[i++];
    let left;
    const knownGroup = atom === '(' || atom === 'sqrt' || atom === 'abs';
    if (knownGroup || (audit && /^[A-Za-z_]/.test(atom) && tokens[i] === '(')) {
      if (atom !== '(' && tokens[i++] !== '(') return null;
      left = read(1, depth + 1);
      while (audit && tokens[i] === ',') {
        i++;
        read(1, depth + 1);
        left = null;
      }
      if (tokens[i++] !== ')') return null;
      if (!knownGroup) left = null;
      if (atom === 'sqrt') left = radical(left);
      if (atom === 'abs' && left && negative(left)) {
        left.a = -left.a;
        left.b = -left.b;
      }
    } else if (atom === '-' || atom === '+') {
      left = read(3, depth + 1);
      if (left && atom === '-') {
        left.a = -left.a;
        left.b = -left.b;
      }
    } else if (atom === 'pi') {
      left = { ...form(1n), pi: true };
    } else if (/^\d+$/.test(atom)) {
      left = form(BigInt(atom));
      if (left) left.literal = true;
    } else if ((audit || rational) && /^\d+\.\d+$/.test(atom)) {
      // 仅为查找零的零次幂或严格有理数模式按十进制原文精确还原，其余模式小数不能作为精确答案。
      const [whole, fraction] = atom.split('.');
      left = form(BigInt(whole + fraction), 0n, 0n, 10n ** BigInt(fraction.length));
    } else if (definitions?.get(atom)) {
      left = { ...definitions.get(atom) };
    } else left = null;
    while ((left || audit) && precedence[tokens[i]] >= min) {
      const op = tokens[i++];
      const right = read(precedence[op] + (op === '^' ? 0 : 1), depth + 1);
      if (audit && op === '^' && exactZero(left) && exactZero(right)) audit.zeroPower = true;
      // 仅查未定义幂时将相消的 π 项作普通零，允许继续开方或与其他项相加。
      if (audit && (op === '+' || op === '-') && right?.pi && exactZero(left)) left.pi = true;
      if (audit && (op === '+' || op === '-') && left?.pi && exactZero(right)) right.pi = true;
      const value = combine(left, op, right);
      if (!value) {
        left = null;
        continue;
      }
      if (op === '^' && left.literal && left.a === 10n && right.literal) value.power = true;
      if (op === '*' && ((left.literal && right.power) || (right.literal && left.power))) value.scaled = true;
      left = audit && value.pi && exactZero(value) ? form(0n) : value;
    }
    return left;
  }
  const value = read(1, 0);
  return i === tokens.length ? value : null;
}

// 按共享模型的声明顺序处理分式等派生值，不用浮点绑定反推分数。
export function exactTarget(model) {
  const expr = model.answer.expr;
  const direct = exactValue(expr);
  if (direct) return direct;
  const definitions = new Map();
  const defs = model.defs ?? [], measures = model.measures ?? [];
  if (defs.length + measures.length > 64) return null;
  function define({ id, expr }) {
    if (id !== 'pi' && id !== 'e') definitions.set(id, exactValue(expr, definitions));
  }
  defs.forEach(define);
  // 点坐标和度量在派生值之后写入，不能误用同名定义。
  for (const p of model.points ?? []) {
    definitions.delete(p.id + '_x');
    definitions.delete(p.id + '_y');
  }
  measures.forEach(define);
  return exactValue(expr, definitions);
}
