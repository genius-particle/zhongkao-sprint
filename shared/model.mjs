// 模型解释器（播放器渲染与判分共用）：一道题 = 可求值模型（变量 → 派生量 → 约束点 → 场景 → 步骤）
// 坐标永远由约束算出，作者不写像素；步骤只是「绑一组变量 + 显示哪些元素 + 一句话」。
import { compile } from './expr.mjs';

const cache = new Map();
const comp = (src) => {
  const k = String(src);
  if (!cache.has(k)) cache.set(k, compile(k));
  return cache.get(k);
};

// overrides：学生拖动造成的坐标覆盖（点的 id → 坐标）。只对作者在 scene 里声明过
// drag 的点生效，声明检查在 scene-to-jsxgraph 里做——这里不判断合法性，只认账。
function resolvePoint(def, points, env, overrides) {
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, def.id)) {
    const o = overrides[def.id];
    return { x: o.x, y: o.y };
  }
  if (def.coord) return { x: comp(def.coord[0])(env), y: comp(def.coord[1])(env) };
  if (def.mid) {
    const [a, b] = def.mid.map((id) => must(points, id, def.id));
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
  if (def.on) {
    const a = must(points, def.on.a, def.id);
    const b = must(points, def.on.b, def.id);
    const t = comp(def.on.t)(env);
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  }
  if (def.rotate) {
    const p = must(points, def.rotate.p, def.id);
    const c = must(points, def.rotate.center, def.id);
    const deg = comp(def.rotate.deg)(env);
    const dir = def.rotate.dir === 'cw' ? -1 : 1;
    const r = (dir * deg * Math.PI) / 180;
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    return {
      x: c.x + dx * Math.cos(r) - dy * Math.sin(r),
      y: c.y + dx * Math.sin(r) + dy * Math.cos(r),
    };
  }
  if (def.reflect) {
    const p = must(points, def.reflect.p, def.id);
    const [a, b] = def.reflect.over.map((id) => must(points, id, def.id));
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1e-12) throw new Error(`点 ${def.id}：反射轴退化`);
    const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
    const fx = a.x + t * dx;
    const fy = a.y + t * dy;
    return { x: 2 * fx - p.x, y: 2 * fy - p.y };
  }
  if (def.inter) {
    const [a1, a2] = def.inter.a.map((id) => must(points, id, def.id));
    const [b1, b2] = def.inter.b.map((id) => must(points, id, def.id));
    const d1x = a2.x - a1.x, d1y = a2.y - a1.y;
    const d2x = b2.x - b1.x, d2y = b2.y - b1.y;
    const den = d1x * d2y - d1y * d2x;
    if (Math.abs(den) < 1e-12) throw new Error(`点 ${def.id}：两线平行，无交点`);
    const t = ((b1.x - a1.x) * d2y - (b1.y - a1.y) * d2x) / den;
    return { x: a1.x + t * d1x, y: a1.y + t * d1y };
  }
  // 直线割圆（尺规作图里「以 B 为圆心、BA 为半径作弧交 CD 于 E」）：一般两个交点，
  // 取哪一个必须由作者点名，渲染层不猜——猜错就是另一道题。
  if (def.cut) {
    const [a, b] = def.cut.line.map((id) => must(points, id, def.id));
    const c = must(points, def.cut.center, def.id);
    const r = comp(def.cut.r)(env);
    if (!(r > 0)) throw new Error(`点 ${def.id}：割圆半径 ${r} 非正`);
    const dx = b.x - a.x, dy = b.y - a.y;
    const qa = dx * dx + dy * dy;
    if (qa < 1e-12) throw new Error(`点 ${def.id}：割线两端重合`);
    const fx = a.x - c.x, fy = a.y - c.y;
    const qb = 2 * (dx * fx + dy * fy);
    const qc = fx * fx + fy * fy - r * r;
    const disc = qb * qb - 4 * qa * qc;
    if (disc < -1e-12) throw new Error(`点 ${def.id}：直线与圆不相交（判别式 ${disc}）`);
    const sq = Math.sqrt(Math.max(0, disc));
    const roots = [(-qb - sq) / (2 * qa), (-qb + sq) / (2 * qa)].map((t) => ({
      x: a.x + t * dx,
      y: a.y + t * dy,
    }));
    if (roots[0].x === roots[1].x && roots[0].y === roots[1].y) return roots[0]; // 相切：只有一个点，点名与否都一样
    return pickOf(def.id, def.cut.pick, roots, points);
  }
  // 两圆相交（「分别以 C、E 为圆心、大于 ½CE 为半径作弧，两弧交于 M、N」）：两交点关于连心线对称，
  // 取哪一个由作者点名 left/right。left = 沿「第一圆圆心 → 第二圆圆心」方向看去的左侧（逆时针一侧）。
  if (def.meet) {
    const [c1, c2] = def.meet.circles.map((c) => must(points, c.center, def.id));
    const [r1, r2] = def.meet.circles.map((c) => comp(c.r)(env));
    const d = Math.hypot(c2.x - c1.x, c2.y - c1.y);
    if (d < 1e-12) throw new Error(`点 ${def.id}：两圆同心，无交点`);
    if (d > r1 + r2 + 1e-12) throw new Error(`点 ${def.id}：两圆相离（d=${d}，r1+r2=${r1 + r2}）`);
    if (d < Math.abs(r1 - r2) - 1e-12) throw new Error(`点 ${def.id}：一圆含于另一圆内，无交点`);
    const side = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, r1 * r1 - side * side));
    const ux = (c2.x - c1.x) / d, uy = (c2.y - c1.y) / d;
    const bx = c1.x + side * ux, by = c1.y + side * uy;
    // 取哪个交点：left / right（相对连心方向），或 side:P（与已算出的 P 在同一侧）。
    // 「同侧」不是新几何，只是同一个交点的作者写法——课本上说的是「在 CE 的这一侧」，
    // 逼作者把它心算成 left/right，迟早会画成另一道题还不自知。
    const which = def.meet.pick;
    let sign;
    if (which === 'left') sign = 1;
    else if (which === 'right') sign = -1;
    else if (typeof which === 'string' && which.startsWith('side:')) {
      const ref = must(points, which.slice(5), def.id);
      // 叉积 cross(连心方向, 参考点−第一圆心)：>0 = 连心线左侧，与 left 同一口径
      const cr = ux * (ref.y - c1.y) - uy * (ref.x - c1.x);
      if (Math.abs(cr) <= 1e-9 * Math.max(1, d)) {
        throw new Error(`点 ${def.id}：${which.slice(5)} 落在连心线上，同侧指不出是哪个交点`);
      }
      sign = cr > 0 ? 1 : -1;
    } else {
      throw new Error(
        `点 ${def.id}：meet 的 pick 必须是 left / right / side:P（实得 ${JSON.stringify(which)}）`,
      );
    }
    if (!(h > 0)) return { x: bx, y: by }; // 相切
    return { x: bx - sign * h * uy, y: by + sign * h * ux };
  }
  throw new Error(`点 ${def.id}：未定义约束（只支持 coord/mid/on/rotate/reflect/inter/cut/meet）`);
}

// 两个交点里挑一个：pick 写 "near:P" / "far:P"，P 是已算出的点。
// 不用「第一个根/第二个根」——根的顺序是解方程的副产品，作者看不出来哪个是哪个。
function pickOf(id, pick, cands, points) {
  const m = /^(near|far):(.+)$/.exec(String(pick || ''));
  if (!m) {
    throw new Error(`点 ${id}：两个交点必须点名取哪个（near:P / far:P，实得 ${JSON.stringify(pick)}）`);
  }
  const ref = must(points, m[2], id);
  const dist = cands.map((p) => Math.hypot(p.x - ref.x, p.y - ref.y));
  if (Math.abs(dist[0] - dist[1]) <= 1e-9) {
    throw new Error(`点 ${id}：两个交点到 ${m[2]} 一样远，near/far 指不出来是谁`);
  }
  const wantNear = m[1] === 'near';
  const i = (dist[0] < dist[1]) === wantNear ? 0 : 1;
  return cands[i];
}

function must(points, id, from) {
  if (!points[id]) throw new Error(`点 ${from} 引用了尚未算出的点 ${id}`);
  return points[id];
}

export function solvePoints(model, env, overrides = {}) {
  const points = {};
  const pending = [...(model.points || [])];
  let guard = pending.length + 2;
  while (pending.length && guard-- > 0) {
    let moved = false;
    for (let i = 0; i < pending.length; i++) {
      try {
        points[pending[i].id] = resolvePoint(pending[i], points, env, overrides);
        pending.splice(i, 1);
        moved = true;
        break;
      } catch (e) {
        if (/尚未算出/.test(e.message)) continue;
        throw e;
      }
    }
    if (!moved) throw new Error(`点依赖成环或缺失：${pending.map((p) => p.id).join('、')}`);
  }
  return points;
}

// 度量：三种形态都由点算，作者不写坐标也不写 atan2。
// - expr：任意表达式（可引用 <点>_x/_y）
// - length：两点距离
// - angle：三点夹角，vertex 为顶点，返回度（unit=rad 时返回弧度）
function measure(m, e2, points) {
  if (m.expr) return comp(m.expr)(e2);
  if (m.kind === 'length') {
    const a = points[m.a], b = points[m.b];
    if (!a || !b) throw new Error(`度量 ${m.id} 引用了未定义的点`);
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
  if (m.kind === 'angle') {
    const v = points[m.vertex], a = points[m.a], b = points[m.b];
    if (!v || !a || !b) throw new Error(`度量 ${m.id} 引用了未定义的点`);
    const ux = a.x - v.x, uy = a.y - v.y, wx = b.x - v.x, wy = b.y - v.y;
    const deg = (Math.atan2(ux * wy - uy * wx, ux * wx + uy * wy) * 180) / Math.PI;
    return m.unit === 'rad' ? (deg * Math.PI) / 180 : Math.abs(deg);
  }
  throw new Error(`度量 ${m.id}：缺 expr，也不是 length/angle`);
}

export function envAt(model, bind = {}) {
  const env = {};
  for (const v of model.vars || []) env[v.id] = v.init;
  Object.assign(env, bind);
  for (const d of model.defs || []) env[d.id] = comp(d.expr)(env);
  return env;
}

// 完整求值：变量 → 派生 → 约束点 → 度量（点坐标以 <id>_x / <id>_y 注入表达式）
export function fullEnv(model, bind = {}, overrides = {}) {
  const env = envAt(model, bind);
  const points = solvePoints(model, env, overrides);
  const e2 = { ...env };
  for (const [id, p] of Object.entries(points)) {
    e2[`${id}_x`] = p.x;
    e2[`${id}_y`] = p.y;
  }
  // 度量可以互相引用（先声明的先用），按声明顺序求值
  for (const m of model.measures || []) e2[m.id] = measure(m, e2, points);
  return { env: e2, points };
}

// 步骤 = 「显示哪些元素 + 这些元素此刻的状态 + 一句话」。
// set 只覆盖声明式状态（开关开合这类），不许塞样式：样式永远是播放器版本的事。
export function resolveStep(model, step, overrides = {}) {
  const { env, points } = fullEnv(model, step.bind, overrides);
  const show = step.show ? new Set(step.show) : null;
  const set = step.set || {};
  const scene = (model.scene || [])
    .filter((s) => (show ? show.has(s.id) : true))
    .map((s) => {
      const mergedState = { ...s, ...(set[s.id] || {}) };
      return { ...mergedState, geom: geomOf(mergedState, points, env) };
    });
  return { env, points, scene };
}

// 渲染器分派：一道题一块板，装置图元与几何图元不混用（混用 = 作者没想清楚画什么板）。
export const GEOMETRY_KINDS = new Set(['point', 'segment', 'polygon', 'circle', 'curve', 'label', 'arc', 'tick']);
export const DEVICE_KINDS = new Set(['wire', 'symbol', 'surface', 'box', 'arrow', 'scenePhoto']);

/**
 * 这一问要不要一块板：`scene` 非空才建（Item v2 无图题，CNB #949）。
 *
 * 原卷题面本身没有图、讲解也不需要板书时，`scene` 写 `[]`（或整键省略）——
 * schema 本来就允许（`definitions.scene` 没有 minItems），但播放器此前仍会
 * `initBoard`，学生看到的是一块**空白画板**。空白板比没有板更糟：它暗示
 * 「这里本该有图」，学生盯着空网格找信息。
 *
 * 板是「图形/装置」的容器，不是页面骨架：没有图元就没有板，题干与作答照旧。
 * 判定放在这里而不是 Player 里，是为了让 node 测试能直接问「这道题要不要板」。
 */
export function needsBoard(model) {
  return Array.isArray(model && model.scene) && model.scene.length > 0;
}

export function rendererOf(model) {
  const kinds = new Set((model.scene || []).map((s) => s.kind));
  const dev = [...kinds].filter((k) => DEVICE_KINDS.has(k));
  const geo = [...kinds].filter((k) => GEOMETRY_KINDS.has(k) && k !== 'label');
  if (dev.length && geo.length) {
    throw new Error(`同一模型混了装置图元（${dev.join('/')}）与几何图元（${geo.join('/')}）`);
  }
  return dev.length ? 'device' : 'geometry';
}

export function geomOf(s, points, env) {
  const point = (id) => {
    if (!points[id]) throw new Error(`场景项 ${s.id} 引用了不存在的点 ${id}`);
    return points[id];
  };
  switch (s.kind) {
    case 'segment': return { a: point(s.ab[0]), b: point(s.ab[1]) };
    case 'polygon': return { pts: s.pts.map(point) };
    case 'circle': return { c: point(s.center), r: comp(s.r)(env) };
    case 'curve': {
      const f = comp(s.fn);
      const [x0, x1] = s.domain;
      const n = 160;
      const pts = [];
      for (let i = 0; i <= n; i++) {
        const x = x0 + ((x1 - x0) * i) / n;
        pts.push({ x, y: f({ ...env, x }) });
      }
      return { pts };
    }
    case 'label': return { at: { x: comp(s.at[0])(env), y: comp(s.at[1])(env) } };
    // 尺规作图的弧：不是整圆，是「过 from、to 两个点的那一段」。半径单独给，供自证核对
    // ——两个端点必须真落在同一圆上，写错了立刻红，不靠画出来才发现。
    case 'arc': return {
      c: point(s.center),
      r: comp(s.r)(env),
      from: point(s.from),
      to: point(s.to),
      long: Boolean(s.long),
    };
    // 等长刻线：记号，不是图形。几何只给两端，画几种刻、多长由渲染层按版式定。
    case 'tick': return { a: point(s.ab[0]), b: point(s.ab[1]), count: s.count === 2 ? 2 : 1 };
    // ── 装置图元：本质是有语义的装置零件（导线、元件、光线、力、液体），不是像素 ──
    case 'wire': return { pts: s.via.map(point) };
    case 'symbol': return { a: point(s.ab[0]), b: point(s.ab[1]), open: Boolean(s.open) };
    case 'surface': return { a: point(s.ab[0]), b: point(s.ab[1]) };
    case 'box': return { p1: point(s.rect[0]), p2: point(s.rect[1]) };
    // 照片图元：矩形是模型坐标里的数值框（x,y 左下角 + 宽高），不引用点。
    case 'scenePhoto': {
      const rect = s.rect || {};
      const n = (k) => {
        const v = Number(rect[k]);
        if (!Number.isFinite(v)) throw new Error(`场景项 ${s.id} 的 rect.${k} 不是有限数`);
        return v;
      };
      return { x: n('x'), y: n('y'), w: n('w'), h: n('h') };
    }
    case 'arrow': return { a: point(s.ab[0]), b: point(s.ab[1]) };
    default: return {};
  }
}
