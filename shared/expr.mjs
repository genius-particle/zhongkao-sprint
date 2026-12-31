// 表达式编译器：全仓唯一一份文法实现（播放器与 Worker 服务端共用同一语法）
// 支持：数字、变量、+ - * / ^、一元正负、括号、函数 sqrt abs sin cos asin tan min max ln exp、常量 pi e
//
// 优先级（2026-11-25 引擎文法修复，feat/expr-unary-power）：
//   括号 > 函数 > 幂(^，右结合) > 一元正负 > 乘除 > 加减
//   关键语义：-x^2 = -(x^2)，幂的结合力高于一元负号——此前 power() 以 unary() 作底，
//   -x^2 被读成 (-x)^2，负系数首项的 symbolic 答案会误判对（实证：q19 p1，
//   答案 -x^2/8+2 收 x^2/8+2 判 ok）。显式括号 (-x)^2 不受影响；
//   指数侧仍容一元负号（2^-x = 2^(-x)）。
const FUNCS = {
  sqrt: Math.sqrt, abs: Math.abs, sin: Math.sin, cos: Math.cos, asin: Math.asin, tan: Math.tan,
  min: Math.min, max: Math.max, ln: Math.log, exp: Math.exp,
};
const CONST = { pi: Math.PI, e: Math.E };

export function compile(src) {
  const s = String(src);

  return function evaluate(env = {}) {
    let i = 0;
    const bad = (msg) => {
      throw new Error(`表达式 ${JSON.stringify(s)} 第 ${i} 处：${msg}`);
    };
    const ws = () => { while (i < s.length && s[i] === ' ') i++; };

    function expr() {
      let v = term();
      for (;;) {
        ws();
        const c = s[i];
        if (c !== '+' && c !== '-') return v;
        i++;
        const r = term();
        v = c === '+' ? v + r : v - r;
      }
    }

    function term() {
      // 乘除的运算对象取 unary()（含一元正负）：x*-3、8/-x 这类写法继续成立
      let v = unary();
      for (;;) {
        ws();
        const c = s[i];
        if (c !== '*' && c !== '/') return v;
        i++;
        const r = unary();
        if (c === '/' && r === 0) bad('除以零');
        v = c === '*' ? v * r : v / r;
      }
    }

    // 幂：底取 atom()（字面量/变量/括号/函数，不含一元负号），-x^2 因此读成 -(x^2)。
    // 指数取 unary()：2^-x 仍是 2^(-x)。右结合靠指数侧递归经 unary→power 实现，
    // 2^-x^2 = 2^(-(x^2))。
    function power() {
      const base = atom();
      ws();
      if (s[i] !== '^') return base;
      i++;
      return Math.pow(base, unary());
    }

    function unary() {
      ws();
      if (s[i] === '-') { i++; return -unary(); }
      if (s[i] === '+') { i++; return unary(); }
      return power();
    }

    function atom() {
      ws();
      if (s[i] === '(') {
        i++;
        const v = expr();
        ws();
        if (s[i] !== ')') bad('缺右括号');
        i++;
        return v;
      }
      const num = /^\d+(\.\d+)?/.exec(s.slice(i));
      if (num) { i += num[0].length; return parseFloat(num[0]); }
      const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
      if (!id) bad('无法解析');
      i += id[0].length;
      const name = id[0];
      ws();
      if (s[i] === '(') {
        i++;
        const args = [];
        ws();
        if (s[i] !== ')') {
          args.push(expr());
          ws();
          while (s[i] === ',') { i++; args.push(expr()); ws(); }
        }
        if (s[i] !== ')') bad('函数缺右括号');
        i++;
        if (!FUNCS[name]) bad('未知函数 ' + name);
        return FUNCS[name](...args);
      }
      if (name in CONST) return CONST[name];
      if (name in env) return env[name];
      bad('未定义变量 ' + name);
    }

    const v = expr();
    ws();
    if (i < s.length) bad('尾部残留 ' + JSON.stringify(s.slice(i)));
    if (!Number.isFinite(v)) bad('结果不是有限数');
    return v;
  };
}
