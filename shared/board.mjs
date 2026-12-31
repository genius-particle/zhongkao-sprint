import { needsBoard, rendererOf, resolveStep } from './model.mjs';
import { resolveScene, deviceNodes } from './device.mjs';

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

export function handlesOf(model) {
  if (!model) return [];
  const controls = [...(model.handles ?? [])];
  for (const s of model.scene ?? []) {
    if (s.kind !== 'point' || !s.drag) continue;
    const def = model.points.find(p => p.id === s.point);
    const handle = { mode: s.drag, point: s.point, pen: !!s.pen, id: s.id };
    if (s.drag === 'xy' && def?.coord) controls.push(handle);
    else if (s.drag === 'along' && def?.on) controls.push({ ...handle, a: def.on.a, b: def.on.b });
    else if (s.drag === 'radius' && def?.coord && s.center) {
      controls.push({ ...handle, center: s.center, var: s.var, min: s.min, max: s.max });
    } else throw new Error('拖动声明与点约束不符');
  }
  return controls.map(handle => {
    if (handle.mode !== 'radius') return handle;
    const v = model.vars?.find(v => v.id === handle.var);
    const min = handle.min ?? v?.min, max = handle.max ?? v?.max;
    if (!v || !(min < max)) throw new Error('半径手柄缺少有效的变量范围');
    return { ...handle, min, max };
  });
}

export function drag(state, id, pos) {
  const handle = state.handles.find(h => h.point === id);
  if (!handle) return {};
  if (handle.mode === 'radius') {
    const center = state.points[handle.center];
    return { [handle.var]: clamp(Math.hypot(pos.x - center.x, pos.y - center.y), handle.min, handle.max) };
  }
  if (handle.mode === 'along') {
    const a = state.points[handle.a], b = state.points[handle.b];
    const x = b.x - a.x, y = b.y - a.y;
    const d = x * x + y * y;
    if (d < 1e-12) return {};
    return { [id]: clamp(((pos.x - a.x) * x + (pos.y - a.y) * y) / d, 0, 1) };
  }
  const { x0, y0, x1, y1, unit } = state.bounds;
  const pad = 24 * unit;
  return { [id]: { x: clamp(pos.x, x0 + pad, x1 - pad), y: clamp(pos.y, y0 + pad, y1 - pad) } };
}

export function frame(board, index = 0, changes = {}) {
  if (!needsBoard(board)) return null;
  const renderer = rendererOf(board);
  const step = board.steps?.[index] ?? {};
  const [[x0, x1], [y0, y1]] = board.board?.range ?? (renderer === 'device' ? [[-1, 11], [-1, 9]] : [[-1, 7], [-1, 5]]);
  const w = x1 - x0, h = y1 - y0;
  if (!(w > 0 && h > 0)) throw new Error('画板范围无效');
  const unit = Math.max(w / 480, h / 360);
  const bounds = { x0, x1, y0, y1, w, h, unit };
  const bind = { ...step.bind };
  const vars = board.vars ?? [];
  for (const v of vars) {
    if (Object.hasOwn(changes, v.id)) bind[v.id] = clamp(changes[v.id], v.min, v.max);
  }
  const overrides = {};
  const controls = handlesOf(board);
  for (const h of controls) {
    if (h.mode === 'xy' && Object.hasOwn(changes, h.point)) overrides[h.point] = changes[h.point];
  }
  const points = (board.points ?? []).map(p => p.on && Object.hasOwn(changes, p.id)
    ? { ...p, on: { ...p.on, t: changes[p.id] } } : p);
  const handles = controls.filter(h => !(h.id && step.show && !step.show.includes(h.id)) && !step.hide?.includes(h.point));
  const resolve = renderer === 'device' ? resolveScene : resolveStep;
  const resolved = resolve({ ...board, points }, { ...step, bind }, overrides);
  const nodes = renderer === 'device' ? deviceNodes(resolved.scene, w, h) : geometryNodes(resolved, bounds);
  return { ...resolved, renderer, vars: vars.filter(v => v.slider !== false), handles, step, nodes, bounds };
}

export function drawing(board, changes) {
  const input = {};
  for (const { point, pen } of handlesOf(board)) {
    if (!pen) continue;
    const p = changes[point];
    if (!p) return '';
    input[point] = [p.x, p.y];
  }
  return Object.keys(input).length ? JSON.stringify(input) : '';
}

// SVG 纵轴朝下。先在模型空间解约束，再统一翻转纵坐标。
function geometryNodes({ scene, points }, { unit }) {
  const nodes = [];
  const emit = (tag, attrs, text) => nodes.push({ tag, attrs, text });
  const xy = p => p.x + ',' + -p.y;
  const line = (a, b, extra) => emit('line', { x1: a.x, y1: -a.y, x2: b.x, y2: -b.y, ...extra });
  const ink = '#165548';
  for (const s of scene) {
    const g = s.geom;
    switch (s.kind) {
      case 'point': {
        if (s.drag) break;
        const p = points[s.point];
        emit('circle', { cx: p.x, cy: -p.y, r: 4 * unit, fill: ink });
        if (s.label) emit('text', { x: p.x - 15 * unit, y: -p.y - 17 * unit }, s.label);
        break;
      }
      case 'label':
        emit('text', { x: g.at.x, y: -g.at.y }, s.text);
        break;
      case 'segment':
        line(g.a, g.b, {
          stroke: s.arrow ? '#ba4509' : s.origin ? '#4184a7' : ink,
          strokeDasharray: s.dash || s.origin ? [6 * unit, 5 * unit].join(' ') : undefined,
          arrow: s.arrow && scene.some(shape => shape.kind === 'point' && shape.point === s.ab[1] && shape.pen)
            ? 'pen' : s.arrow ? 'end' : undefined,
        });
        break;
      case 'circle':
        emit('circle', { cx: g.c.x, cy: -g.c.y, r: g.r, fill: s.solid ? '#e0eee5' : 'none' });
        break;
      case 'polygon':
        emit('polygon', { points: g.pts.map(xy).join(' '), fill: '#d2eed6', fillOpacity: 0.7,
          stroke: s.edge === false ? 'none' : ink });
        break;
      case 'curve': {
        let pen = false;
        const path = [];
        for (const p of g.pts) {
          if (!Number.isFinite(p.y)) { pen = false; continue; }
          path.push((pen ? 'L' : 'M') + xy(p));
          pen = true;
        }
        emit('path', { d: path.join(' ') });
        break;
      }
      case 'arc': {
        const { c, r, from, to, long } = g;
        const start = Math.atan2(from.y - c.y, from.x - c.x);
        const angle = Math.atan2(to.y - c.y, to.x - c.x) - start;
        const clockwise = (Math.sin(angle) < -1e-12) !== long;
        emit('path', { d: 'M' + xy(from) + ' A' + [r, r, 0, +long, +clockwise, xy(to)].join(' ') });
        break;
      }
      case 'tick': {
        const { a, b, count } = g;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (!len) break;
        const dx = (b.x - a.x) * unit * 6 / len, dy = (b.y - a.y) * unit * 6 / len;
        for (const offset of count === 2 ? [-0.5, 0.5] : [0]) {
          const x = (a.x + b.x) / 2 + dx * offset, y = (a.y + b.y) / 2 + dy * offset;
          line({ x: x - dy, y: y + dx }, { x: x + dy, y: y - dx });
        }
        break;
      }
      default: throw new Error('未知几何图元 ' + s.kind);
    }
  }
  return nodes;
}
