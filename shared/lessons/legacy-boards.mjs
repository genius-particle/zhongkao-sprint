import { drag as boardDrag, frame, handlesOf } from '../board.mjs';
import { needsBoard } from '../model.mjs';
import { isPlainObject, unitsOf, effectiveModel, stepsOf } from './legacy-units.mjs';

// 只在讲解帧和对应的互动预览补轴。沿用原图比例，轴端止于模型范围，不占标注留白。
function lessonNodes(model, { renderer, bounds, nodes }) {
  if (renderer !== 'geometry' || model.board?.axis !== true || !nodes.length) return nodes;
  const { x0, x1, y0, y1, w, h, unit } = bounds;
  if (![x0, x1, y0, y1, w, h, unit].every(Number.isFinite) || w <= 0 || h <= 0 || unit <= 0) return nodes;
  const axis = (x1, y1, x2, y2) => ({
    tag: 'line', attrs: { x1, y1, x2, y2, stroke: '#64748b', strokeWidth: 1.5 * unit },
  });
  const axes = [];
  if (y0 <= 0 && y1 >= 0) axes.push(axis(x0, 0, x1, 0));
  if (x0 <= 0 && x1 >= 0) axes.push(axis(0, -y0, 0, -y1));
  return axes.length ? [...axes, ...nodes] : nodes;
}

export function clientStepFrame(r, partKey, stepIndex, { unlocked = [], stepLimits = null } = {}) {
  if (!r || typeof partKey !== 'string' || !Array.isArray(unlocked) || !unlocked.includes(partKey)) return null;
  if (!Number.isInteger(stepIndex) || stepIndex < 0) return null;
  const unit = unitsOf(r.item).find(u => u.key === partKey);
  if (!unit) return null;
  const model = effectiveModel(r.item, unit);
  const steps = stepsOf(model);
  const limit = isPlainObject(stepLimits) ? stepLimits[partKey] : steps.length;
  if (!Number.isInteger(limit) || stepIndex >= limit || stepIndex >= steps.length) return null;
  if (typeof steps[stepIndex].say !== 'string') return null;
  try {
    const f = steps[stepIndex].interactive === true
      ? interactiveFrame(model, stepIndex, {}) : frame(model, stepIndex);
    if (!f) return null;
    const out = {
      index: stepIndex, renderer: f.renderer, bounds: f.bounds, nodes: lessonNodes(model, f),
      step: { id: steps[stepIndex].id, say: steps[stepIndex].say },
    };
    // 作者标记 interactive:true 且该步已被服务端解锁（stepIndex < stepLimits）时，
    // 才额外公开安全 vars/measures 读数；未标记或锁定的步没有该字段。
    if (steps[stepIndex].interactive === true) {
      out.interactive = stepControls(model, f);
    }
    return out;
  } catch { return null; }
}

function allFiniteValues(obj) {
  return Object.values(obj).every(v => typeof v === 'number' && Number.isFinite(v));
}

const displayName = (v, fallback) => {
  for (const key of ['label', 'name']) {
    if (typeof v[key] === 'string' && v[key].trim()) return v[key];
  }
  return fallback;
};

// 互动步安全公开读数：只给 id、显示名（label 或 name）与数值；变量另加 min/max/step。
// 排除 slider:false、范围非有限或非法、初值求不出有限数值的变量；量读数只取求值后的数值。
// 绝不透传原始对象、内部表达式（defs/expr/bind）、答案或另一问的内容。
function safeAdjustableVars(model, env) {
  const out = [];
  for (const v of model.vars ?? []) {
    if (!isPlainObject(v) || typeof v.id !== 'string' || !v.id || v.slider === false) continue;
    const min = Number(v.min), max = Number(v.max);
    if (!Number.isFinite(min) || !Number.isFinite(max) || !(min < max)) continue;
    const raw = Number(env ? env[v.id] : v.init);
    if (!Number.isFinite(raw)) continue;
    const stepSize = Number(v.step);
    out.push({
      id: v.id, label: displayName(v, v.id), unit: typeof v.unit === 'string' ? v.unit : '',
      min, max, step: Number.isFinite(stepSize) && stepSize > 0 ? stepSize : 0.1, value: raw,
    });
  }
  return out;
}

function safeReadouts(model, env) {
  const out = [];
  for (const m of model.measures ?? []) {
    if (!isPlainObject(m) || typeof m.id !== 'string' || !m.id) continue;
    const raw = Number(env?.[m.id]);
    if (!Number.isFinite(raw)) continue;
    out.push({ id: m.id, label: displayName(m, m.id), value: raw });
  }
  return out;
}

// 交互板书预览（拖动/滑杆/作图）：只用第 0 步初始几何（绝不引用未解锁末步的辅助线或目标笔位），
// 笔点拖动经 boardDrag 解算后交 frame 重算相连线段/几何，只给 SVG 节点、笔点与变量，不给步骤文案或答案。
// 带步互动预览：与 clientStepFrame 相同的互动标记校验（解锁由调用方 stepFrame 同一校验把关），
// 与 range 一致：先限制档位编号，max 不在网格上时不能作为最后一档。
function snapRange({ min, max, step }, value, tolerance = 0) {
  const span = (max - min) / step;
  const last = Math.floor(span + Math.max(tolerance, Number.EPSILON * Math.max(1, span) * 2));
  const pos = (Math.min(max, Math.max(min, value)) - min) / step;
  const index = Math.min(last, Math.round(pos + Math.max(tolerance, Number.EPSILON * Math.max(1, pos) * 2)));
  const decimals = n => {
    const [base, exponent = '0'] = String(n).split('e');
    return (base.split('.')[1]?.length ?? 0) - Number(exponent);
  };
  const digits = Math.min(100, Math.max(0, decimals(min), decimals(step)));
  return Math.min(max, Number((min + index * step).toFixed(digits)));
}

// 非零起点相减会损失低位精度。只为半径补偿这部分以档数计的误差。
function radiusTolerance({ min, max, step }) {
  return Math.min(1e-7, Number.EPSILON * Math.max(Math.abs(min), Math.abs(max)) * 2 / step);
}

// scene 经过 show 和 set，handles 还按点名过滤 hide。两者都必须与原声明一致。
function stepRadii(model, f) {
  const out = new Map();
  if (f.renderer !== 'geometry' || f.step.interactive !== true) return out;
  for (const s of f.scene) {
    if (s.kind !== 'point' || s.drag !== 'radius' || s.pen || f.step.hide?.includes(s.id)) continue;
    const raw = model.scene.find(a => a.id === s.id && a.point === s.point);
    if (raw?.kind !== 'point' || raw.drag !== 'radius' || raw.pen ||
        raw.var !== s.var || raw.center !== s.center) continue;
    const h = f.handles.find(a => a.id === s.id && a.point === s.point && a.mode === 'radius' &&
      !a.pen && a.var === s.var && a.center === s.center);
    if (!h || ![h.var, h.point, h.center].every(key => typeof key === 'string' && key.trim()) ||
        h.center === h.point) continue;
    const v = model.vars.find(a => a.id === h.var);
    if (!v || model.vars.filter(a => a.id === h.var).length !== 1) continue;
    const { id, min, max, step } = v;
    const value = f.env[id];
    const p = f.points[h.point], c = f.points[h.center];
    if (![min, max, step, value, p?.x, p?.y, c?.x, c?.y].every(Number.isFinite) ||
        min < 0 || !(max > min && step > 0 && (max - min) / step + radiusTolerance(v) >= 1) ||
        (max - min) / step > Number.MAX_SAFE_INTEGER ||
        [raw, s, h].some(a => ['min', 'max', 'step'].some(k => Object.hasOwn(a, k) && a[k] !== v[k]))) continue;
    const { x0, x1, y0, y1 } = f.bounds;
    if (!(x0 <= p.x && p.x <= x1 && y0 <= p.y && p.y <= y1)) continue;
    const distance = Math.hypot(p.x - c.x, p.y - c.y);
    if (Math.abs(distance - value) > Math.min(step / 100, 1e-8 * Math.max(1, Math.abs(value)))) continue;
    out.set(raw, { id, label: typeof s.label === 'string' ? s.label : '',
      x: p.x, y: p.y, cx: c.x, cy: c.y, min, max, step, value });
  }
  return out;
}

function stepControls(model, f) {
  return { vars: safeAdjustableVars(model, f.env), measures: safeReadouts(model, f.env),
    ...(f.radiusHandles.length ? { radiusHandles: f.radiusHandles } : {}) };
}

// 从本步实际初值出发，未调整的控件也归整，图、读数和复位共用同一帧。
function interactiveFrame(model, stepIndex, changes) {
  const base = frame(model, stepIndex);
  if (!base) return null;
  const radii = stepRadii(model, base);
  const sliders = safeAdjustableVars(model, base.env);
  const controls = [...sliders, ...radii.values()];
  function resolve(input) {
    const merged = {};
    for (const v of controls) {
      const value = snapRange(v, Object.hasOwn(input, v.id) ? input[v.id] : v.value,
        sliders.includes(v) ? 0 : radiusTolerance(v));
      if (value !== v.value) merged[v.id] = value;
    }
    const result = Object.keys(merged).length ? frame(model, stepIndex, merged) : base;
    const current = result === base ? radii : stepRadii(model, result);
    const visible = new Map();
    for (const [source, v] of radii) {
      const handle = current.get(source);
      if (handle && handle.value === (merged[v.id] ?? v.value)) visible.set(source, handle);
    }
    return { result, visible };
  }
  // 同一变量可以挂在不同点上。只认初始帧中已授权的原声明，绝不将声明传给客户端。
  const keys = Object.keys(changes);
  const start = radii.size ? resolve({}) : null;
  const initial = start?.visible ?? radii;
  const allowed = new Set([...sliders, ...initial.values()].map(v => v.id));
  if (keys.some(key => !allowed.has(key))) return null;
  const { result, visible } = start && !keys.length ? start : resolve(changes);
  const radiusHandles = [];
  for (const [source, v] of initial) {
    if (visible.has(source)) radiusHandles.push(visible.get(source));
    else if (Object.hasOwn(changes, v.id) && !sliders.some(s => s.id === v.id)) return null;
  }
  return { ...result, radiusHandles, canRestoreRadius: initial.size > 0 && sliders.length > 0 };
}

// 只接受当前步安全可调变量，按滑杆网格重算；
// 返回与读数同源的节点与量值，不给步骤文案、笔点句柄或答案，无分数与进度副作用。
export function clientStepBoardPreview(r, partKey, stepIndex, { changes = {} } = {}) {
  if (!r || typeof partKey !== 'string' || !Number.isInteger(stepIndex) || stepIndex < 0) return null;
  if (!isPlainObject(changes) || !allFiniteValues(changes)) return null;
  const unit = unitsOf(r.item).find(u => u.key === partKey);
  if (!unit) return null;
  const model = effectiveModel(r.item, unit);
  const steps = stepsOf(model);
  if (stepIndex >= steps.length || steps[stepIndex]?.interactive !== true) return null;
  if (typeof steps[stepIndex].say !== 'string') return null;
  let f;
  try { f = interactiveFrame(model, stepIndex, changes); } catch { return null; }
  if (!f || !Array.isArray(f.nodes) || (!f.nodes.length && !f.radiusHandles.length && !f.canRestoreRadius)) return null;
  return {
    hasBoard: true, renderer: f.renderer, bounds: f.bounds, nodes: lessonNodes(model, f),
    ...stepControls(model, f),
  };
}

export function clientBoardPreview(r, partKey, { changes = {}, dragMove = null, pens = null } = {}) {
  if (!r || !isPlainObject(changes) || !allFiniteValues(changes)) return null;
  const unit = unitsOf(r.item).find(u => u.key === partKey);
  if (!unit) return null;
  const model = effectiveModel(r.item, unit);
  if (!needsBoard(model)) return { hasBoard: false, nodes: [] };
  // 互动讲解模型的板书与读数属于解锁后的互动步：第 0 步纯预览一律空板，不得提前透出。
  if (stepsOf(model).some(s => s?.interactive === true)) return { hasBoard: false, nodes: [] };
  let handles = [];
  try { handles = handlesOf(model); } catch { return null; }
  // 受控笔点状态：只认本问声明的 pen 手柄，键、结构与数值逐一校验；不开放其他点、
  // 任意变量或未来帧，一律按原约束（boardDrag 的 xy/along/radius 解算）计算。
  let penMoves = null;
  if (pens !== null) {
    if (dragMove !== null || !isPlainObject(pens)) return null;
    const penByPoint = new Map(handles.filter(h => h.pen).map(h => [h.point, h]));
    const keys = Object.keys(pens);
    if (keys.length > penByPoint.size) return null;
    for (const k of keys) {
      const v = pens[k];
      if (!penByPoint.has(k) || !isPlainObject(v) || !('x' in v) || !('y' in v) ||
          Object.keys(v).some(x => x !== 'x' && x !== 'y') ||
          typeof v.x !== 'number' || typeof v.y !== 'number' ||
          !Number.isFinite(v.x) || !Number.isFinite(v.y)) return null;
    }
    penMoves = [...penByPoint.keys()].filter(k => Object.hasOwn(pens, k))
      .map(k => [penByPoint.get(k), pens[k]]);
  }
  let merged = { ...changes };
  if (penMoves !== null) {
    // 逐笔按模型顺序解算：每笔都在含前序笔点结果的最新帧上投影/夹紧，连续拖、两笔交替
    // 与迟包都不丢笔；已移动的笔与相连线段在同一预览结果里一致。
    for (const [h, pos] of penMoves) {
      let state;
      try { state = frame(model, 0, merged); } catch { return null; }
      if (!state) return null;
      try {
        merged = { ...merged, ...boardDrag({ ...state, handles }, h.point, { x: pos.x, y: pos.y }) };
      } catch { return null; }
    }
  } else if (dragMove !== null) {
    if (!isPlainObject(dragMove) || typeof dragMove.id !== 'string' || !isPlainObject(dragMove.pos) ||
        !allFiniteValues(dragMove.pos)) return null;
    try {
      const base0 = frame(model, 0);
      if (!base0) return null;
      const delta = boardDrag({ ...base0, handles }, dragMove.id, { x: dragMove.pos.x, y: dragMove.pos.y });
      merged = { ...merged, ...delta };
    } catch { return null; }
  }
  let f;
  try { f = frame(model, 0, merged); }
  catch {
    try { f = frame(model, 0, {}); } catch { return null; }
  }
  if (!f) return { hasBoard: false, nodes: [] };
  return {
    hasBoard: true, renderer: f.renderer, bounds: f.bounds, nodes: f.nodes,
    penHandles: handles.filter(h => h.pen).map(h => ({
      point: h.point, x: f.points[h.point]?.x ?? 0, y: f.points[h.point]?.y ?? 0, mode: h.mode,
    })),
    handles: handles.filter(h => !h.pen).map(h => ({ point: h.point, mode: h.mode })),
    vars: (model.vars || []).filter(v => v.slider !== false).map(v => ({
      id: v.id, label: v.label ?? v.name ?? v.id, unit: v.unit ?? '', min: v.min, max: v.max,
      step: v.step ?? 0.1, value: Number(f.env?.[v.id] ?? v.init),
    })),
  };
}
