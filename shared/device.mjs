import { resolveStep } from './model.mjs';
import { compile } from './expr.mjs';

const INK = '#111827';
const AUX = '#6b7280';
const RAY = '#b45309';
const FORCE = '#b91c1c';
const SOLID = '#f4f4f5';
const LIQUID = '#dbeafe';

const r3 = (v) => Number(v.toFixed(3));
const thin = (w = 2, extra = {}) => ({ stroke: INK, 'stroke-width': w, 'vector-effect': 'non-scaling-stroke', ...extra });

function assetUrl(src) {
  if (typeof src !== 'string' || !/^\/?assets\/[a-z0-9_/-]+\.(png|webp|jpg)$/i.test(src)) {
    throw new Error('场景照片仅支持站内图片资源');
  }
  return src.startsWith('/') ? src : '/' + src;
}
const SVG_ATTR = {
  'stroke-linecap': 'strokeLinecap',
  'stroke-width': 'strokeWidth',
  'stroke-linejoin': 'strokeLinejoin',
  'stroke-dasharray': 'strokeDasharray',
  'vector-effect': 'vectorEffect',
  'font-size': 'fontSize',
  'text-anchor': 'textAnchor',
  'dominant-baseline': 'dominantBaseline',
  'font-family': 'fontFamily',
};

export function svgAttrs(attrs = {}) {
  const out = {};
  for (const [k, v] of Object.entries(attrs)) out[SVG_ATTR[k] || k] = v;
  return out;
}

function isAtShape(s) {
  return (s.kind === 'symbol' && s.of === 'coil') || (s.kind === 'arrow' && s.of === 'needle');
}

function evalNum(v, env, label) {
  if (v === undefined || v === null || v === '') throw new Error(`场景图元缺少 ${label}`);
  const n = typeof v === 'number' ? v : Number(compile(String(v))(env));
  if (!Number.isFinite(n)) throw new Error(`场景图元 ${label} 不是有限数（实得 ${JSON.stringify(v)}）`);
  return n;
}

function atShapeGeom(s, env) {
  if (!Array.isArray(s.at) || s.at.length !== 2) {
    throw new Error(`场景图元 ${s.id} 缺 at 坐标 [x, y]——线圈/磁针的位置必须写出来`);
  }
  const at = { x: evalNum(s.at[0], env, `${s.id}.at[0]`), y: evalNum(s.at[1], env, `${s.id}.at[1]`) };
  if (s.kind === 'symbol') {
    return {
      at,
      w: evalNum(s.w, env, `${s.id}.w`),
      h: evalNum(s.h, env, `${s.id}.h`),
      n: evalNum(s.n, env, `${s.id}.n`),
      lean: s.lean === undefined ? 0 : evalNum(s.lean, env, `${s.id}.lean`),
    };
  }
  return {
    at,
    len: evalNum(s.len, env, `${s.id}.len`),
    deg: evalNum(s.deg, env, `${s.id}.deg`),
    half: s.half === 'right' ? 'right' : 'left',
  };
}

export function resolveScene(model, step, overrides) {
  const src = model.scene || [];
  const probeScene = src
    .filter((s) => !isAtShape(s))
    .map((s) => (s.kind === 'box' && s.of === 'trapezoid' ? { ...s, kind: 'polygon' } : s));
  const probe = { ...model, scene: probeScene };
  const res = resolveStep(probe, step, overrides);
  const at = (v, id, kind) => {
    if (typeof v !== 'string') return v;
    const p = res.points[v];
    if (!p) {
      throw new Error(
        `场景图元 ${id}（${kind}）引用了未定义的点 ${v}——` +
          '引线 to 与滑片锚点 c 必须指向模型里存在的点（坏引用会静默丢线丢滑片，错图无红）',
      );
    }
    return p;
  };
  const resolved = new Map(
    res.scene.map((s) => {
      const out = { ...s };
      if (s.kind === 'polygon' && s.of === 'trapezoid') out.kind = 'box';
      if (s.kind === 'label' && s.to) {
        out.geom = { ...s.geom, to: at(s.to, s.id, s.kind) };
      }
      if (s.kind === 'symbol' && s.c) {
        out.geom = { ...s.geom, c: at(s.c, s.id, s.kind) };
      }
      return [s.id, out];
    }),
  );
  return {
    ...res,
    scene: src
      .filter((s) => !step.show || step.show.includes(s.id))
      .map((s) => (isAtShape(s) ? { ...s, ...step.set?.[s.id], geom: atShapeGeom({ ...s, ...step.set?.[s.id] }, res.env) } : resolved.get(s.id))),
  };
}

function frame(a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (!(len > 0)) throw new Error('装置图元的两端重合：无法确定方向');
  return { len, ux: dx / len, uy: dy / len, nx: -dy / len, ny: dx / len };
}

function along(a, f, t, o = 0) {
  return [r3(a[0] + f.ux * t + f.nx * o), r3(a[1] + f.uy * t + f.ny * o)];
}

const line = (p, q, attrs) => ({
  tag: 'line',
  attrs: { x1: p[0], y1: p[1], x2: q[0], y2: q[1], ...thin(2), ...attrs },
});

const path = (d, attrs) => ({ tag: 'path', attrs: { d, 'vector-effect': 'non-scaling-stroke', ...attrs } });

const poly = (pts, attrs) => ({
  tag: 'polygon',
  attrs: { points: pts.map((p) => `${p[0]},${p[1]}`).join(' '), 'vector-effect': 'non-scaling-stroke', ...attrs },
});

const circle = (c, r, attrs) => ({ tag: 'circle', attrs: { cx: c[0], cy: c[1], r: r3(r), ...attrs } });

const text = (at, str, S, attrs = {}) => ({
  tag: 'text',
  attrs: {
    x: at[0],
    y: at[1],
    'font-size': r3(0.8 * S),
    'text-anchor': 'middle',
    'dominant-baseline': 'middle',
    fill: INK,
    'font-family': 'inherit',
    ...attrs,
  },
  text: String(str),
});

function filledHead(tip, f, size, color) {
  const back = [r3(tip[0] - f.ux * size), r3(tip[1] - f.uy * size)];
  const left = [r3(back[0] + f.nx * size * 0.42), r3(back[1] + f.ny * size * 0.42)];
  const right = [r3(back[0] - f.nx * size * 0.42), r3(back[1] - f.ny * size * 0.42)];
  return poly([tip, left, right], { fill: color, stroke: 'none' });
}

function openHead(tip, f, size, color) {
  const back = [r3(tip[0] - f.ux * size), r3(tip[1] - f.uy * size)];
  const left = [r3(back[0] + f.nx * size * 0.42), r3(back[1] + f.ny * size * 0.42)];
  const right = [r3(back[0] - f.nx * size * 0.42), r3(back[1] - f.ny * size * 0.42)];
  return path(`M ${left[0]} ${left[1]} L ${tip[0]} ${tip[1]} L ${right[0]} ${right[1]}`, {
    fill: 'none',
    stroke: color,
    'stroke-width': 1.6,
  });
}

function coilNodes(s, S) {
  const at = [r3(s.geom.at.x), r3(-s.geom.at.y)];
  const w = Number(s.geom.w);
  const h = Number(s.geom.h);
  const n = Math.max(1, Math.round(Number(s.geom.n)));
  const lean = Number(s.geom.lean) || 0;
  const left = at[0] - w / 2;
  const top = at[1] - h / 2;
  const bottom = at[1] + h / 2;
  const out = [
    {
      tag: 'rect',
      attrs: {
        x: r3(left), y: r3(top), width: r3(w), height: r3(h),
        rx: r3(Math.min(w, h) * 0.18), fill: 'none', ...thin(2),
      },
    },
  ];
  const step = w / n;
  const half = lean / 2;
  for (let i = 0; i < n; i++) {
    const x = left + step * (i + 0.5);
    out.push(line([r3(x - half), r3(top)], [r3(x + half), r3(bottom)], thin(2)));
  }
  if (s.label) out.push(text([at[0], r3(top - 0.5 * S)], s.label, S));
  return out;
}

function symbolNodes(s, S) {
  if (s.of === 'coil') return coilNodes(s, S);
  const a = [s.geom.a.x, -s.geom.a.y];
  const b = [s.geom.b.x, -s.geom.b.y];
  const f = frame(a, b);
  const L = f.len;
  const body = Math.min(L * 0.94, 1.6 * S);
  const t0 = L / 2 - body / 2;
  const t1 = L / 2 + body / 2;
  const P = (t, o = 0) => along(a, f, t, o);
  const out = [];
  const stubs = (half = body / 2) => {
    out.push(line(a, P(L / 2 - half, 0), thin(2)));
    out.push(line(P(L / 2 + half, 0), b, thin(2)));
  };

  switch (s.of) {
    case 'battery': {
      stubs(0.2 * body);
      out.push(line(P(t0 + 0.3 * body, -0.58 * S), P(t0 + 0.3 * body, 0.58 * S), thin(2.6)));
      out.push(line(P(t0 + 0.7 * body, -0.3 * S), P(t0 + 0.7 * body, 0.3 * S), thin(5.5)));
      break;
    }
    case 'source': {
      const bw = L * 0.92;
      const bh = bw * 0.32;
      const st = L / 2 - bw / 2;
      const en = L / 2 + bw / 2;
      out.push(line(a, P(st, 0), thin(2)));
      out.push(line(P(en, 0), b, thin(2)));
      const c = P(L / 2, 0);
      const deg = (Math.atan2(f.uy, f.ux) * 180) / Math.PI;
      out.push({
        tag: 'rect',
        attrs: {
          x: r3(c[0] - bw / 2), y: r3(c[1] - bh / 2), width: r3(bw), height: r3(bh),
          fill: '#fff', ...thin(2),
          ...(Math.abs(deg) > 1e-9 ? { transform: `rotate(${r3(deg)} ${r3(c[0])} ${r3(c[1])})` } : {}),
        },
      });
      if (s.label) out.push(text(c, s.label, S));
      return out;
    }
    case 'switch': {
      const hinge = P(t0 + 0.08 * body, 0);
      const contact = P(t1 - 0.04 * body, 0);
      out.push(line(a, hinge, thin(2)));
      out.push(line(contact, b, thin(2)));
      const bl = t1 - 0.04 * body - (t0 + 0.08 * body);
      const ang = s.geom.open ? -0.62 : 0;
      const bx = f.ux * Math.cos(ang) - f.uy * Math.sin(ang);
      const by = f.ux * Math.sin(ang) + f.uy * Math.cos(ang);
      const tip = [r3(hinge[0] + bx * bl), r3(hinge[1] + by * bl)];
      out.push(line(hinge, tip, thin(2.6)));
      out.push(circle(hinge, 0.12 * S, { fill: INK, stroke: 'none' }));
      out.push(circle(contact, 0.12 * S, { fill: INK, stroke: 'none' }));
      break;
    }
    case 'lamp': {
      const c = P(L / 2, 0);
      const r = Math.min(body / 2, 0.55 * S);
      stubs(r);
      out.push(circle(c, r, { fill: 'none', ...thin(2) }));
      const d = r * 0.68;
      out.push(line([r3(c[0] - d), r3(c[1] - d)], [r3(c[0] + d), r3(c[1] + d)], thin(1.8)));
      out.push(line([r3(c[0] - d), r3(c[1] + d)], [r3(c[0] + d), r3(c[1] - d)], thin(1.8)));
      break;
    }
    case 'resistor':
    case 'rheostat': {
      stubs();
      const w = 0.19 * S;
      out.push(
        poly([P(t0, -w), P(t1, -w), P(t1, w), P(t0, w)], { fill: '#fff', stroke: INK, 'stroke-width': 2 }),
      );
      if (s.of === 'rheostat') {
        if (s.slider === 'press' && s.geom.c) {
          const c = [r3(s.geom.c.x), r3(-s.geom.c.y)];
          const t = (c[0] - a[0]) * f.ux + (c[1] - a[1]) * f.uy;
          const foot = along2(a, f, t);
          out.push(line(c, foot, thin(2)));
          out.push(filledHead(foot, frame(c, foot), 0.34 * S, INK));
        } else {
          const from = P(t0 + 0.1 * body, -0.62 * S);
          const to = P(t1 - 0.06 * body, -0.62 * S);
          out.push(line(from, to, thin(1.8)));
          const head = frame(from, to);
          out.push(filledHead([r3(to[0] + head.ux * 0.04 * S), r3(to[1] + head.uy * 0.04 * S)], head, 0.34 * S, INK));
        }
      }
      break;
    }
    case 'ammeter':
    case 'voltmeter': {
      const c = P(L / 2, 0);
      const r = Math.min(body / 2, 0.55 * S);
      stubs(r);
      out.push(circle(c, r, { fill: '#fff', ...thin(2) }));
      out.push(text(c, s.of === 'ammeter' ? 'A' : 'V', S, { 'font-size': r3(0.85 * S) }));
      break;
    }
    default:
      throw new Error(`播放器不认识的元件符号：${s.of}`);
  }

  if (s.label) out.push(text(P(L / 2, -1.15 * S), s.label, S));
  return out;
}

function surfaceNodes(s, S) {
  const a = [s.geom.a.x, -s.geom.a.y];
  const b = [s.geom.b.x, -s.geom.b.y];
  const f = frame(a, b);
  const out = [line(a, b, thin(s.of === 'table' ? 2.8 : 2.4))];
  if (s.of === 'mirror') {
    const side = s.back === -1 ? -1 : 1;
    const gap = 0.5 * S;
    const tick = 0.34 * S;
    for (let t = tick * 0.6; t < f.len; t += gap) {
      const p = along(a, f, t, side * 0.02);
      out.push(
        line(p, along(a, f, t + tick, side * (tick * 1.1)), thin(1.2, { stroke: AUX })),
      );
    }
  }
  return out;
}

function centroidOf(pts) {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    const cross = x1 * y2 - x2 * y1;
    a += cross;
    cx += (x1 + x2) * cross;
    cy += (y1 + y2) * cross;
  }
  if (Math.abs(a) < 1e-12) {
    return [
      r3(pts.reduce((sum, p) => sum + p[0], 0) / pts.length),
      r3(pts.reduce((sum, p) => sum + p[1], 0) / pts.length),
    ];
  }
  return [r3(cx / (3 * a)), r3(cy / (3 * a))];
}

function boxNodes(s, S) {
  if (s.of === 'trapezoid') {
    const svgPts = (s.geom.pts || []).map((p) => [r3(p.x), r3(-p.y)]);
    const out = [poly(svgPts, { fill: SOLID, ...thin(2) })];
    if (s.label) {
      const c = centroidOf(svgPts);
      out.push(text([r3(c[0]), r3(c[1] - 0.45 * S)], s.label, S));
    }
    return out;
  }
  const x1 = Math.min(s.geom.p1.x, s.geom.p2.x);
  const x2 = Math.max(s.geom.p1.x, s.geom.p2.x);
  const y1 = -Math.max(s.geom.p1.y, s.geom.p2.y);
  const y2 = -Math.min(s.geom.p1.y, s.geom.p2.y);
  const w = r3(x2 - x1);
  const h = r3(y2 - y1);
  const out = [];
  if (s.of === 'container') {
    out.push({
      tag: 'polyline',
      attrs: {
        points: `${r3(x1)},${r3(y1)} ${r3(x1)},${r3(y2)} ${r3(x2)},${r3(y2)} ${r3(x2)},${r3(y1)}`,
        fill: 'none',
        ...thin(2.4),
      },
    });
  } else if (s.of === 'liquid') {
    out.push({ tag: 'rect', attrs: { x: r3(x1), y: r3(y1), width: w, height: h, fill: LIQUID, stroke: 'none' } });
    out.push(line([r3(x1), r3(y1)], [r3(x2), r3(y1)], thin(1.8)));
  } else if (s.of === 'image') {
    out.push({
      tag: 'rect',
      attrs: {
        x: r3(x1), y: r3(y1), width: w, height: h,
        fill: 'none', stroke: AUX, 'stroke-width': 1.6,
        'stroke-dasharray': '5 3', 'vector-effect': 'non-scaling-stroke',
      },
    });
  } else {
    out.push({
      tag: 'rect',
      attrs: { x: r3(x1), y: r3(y1), width: w, height: h, fill: SOLID, ...thin(2) },
    });
  }
  if (s.label) out.push(text([r3((x1 + x2) / 2), r3(y1 - 0.45 * S)], s.label, S));
  return out;
}

function needleNodes(s, S) {
  const at = [s.geom.at.x, -s.geom.at.y];
  const len = Number(s.geom.len);
  const r = (-Number(s.geom.deg) * Math.PI) / 180;
  const ux = Math.cos(r);
  const uy = Math.sin(r);
  const half = len / 2;
  const side = len / 6;
  const tip = [at[0] + ux * half, at[1] + uy * half];
  const tail = [at[0] - ux * half, at[1] - uy * half];
  const left = [at[0] + uy * side, at[1] - ux * side];
  const right = [at[0] - uy * side, at[1] + ux * side];
  const out = [
    poly([tip, right, tail, left], { fill: '#fff', stroke: INK, 'stroke-width': 1.8 }),
    poly(s.geom.half === 'right' ? [tip, right, tail] : [tip, left, tail], {
      fill: INK,
      stroke: 'none',
    }),
  ];
  if (s.label) out.push(text([r3(at[0]), r3(at[1] - 0.75 * S)], s.label, S));
  return out;
}

function arrowNodes(s, S) {
  if (s.of === 'needle') return needleNodes(s, S);
  const a = [s.geom.a.x, -s.geom.a.y];
  const b = [s.geom.b.x, -s.geom.b.y];
  const f = frame(a, b);
  const out = [];
  let labelAt = [r3((a[0] + b[0]) / 2 + f.nx * 0.85 * S), r3((a[1] + b[1]) / 2 + f.ny * 0.85 * S)];

  switch (s.of) {
    case 'force': {
      const tip = [r3(b[0] - f.ux * 0.42 * S), r3(b[1] - f.uy * 0.42 * S)];
      out.push(line(a, tip, thin(2.6, { stroke: FORCE })));
      out.push(filledHead(b, f, 0.55 * S, FORCE));
      break;
    }
    case 'ray': {
      out.push(line(a, b, thin(1.8, { stroke: RAY })));
      const tip = along2(a, f, f.len * 0.62);
      out.push(filledHead(tip, f, 0.46 * S, RAY));
      labelAt = [r3(a[0] + f.ux * f.len * 0.35 + f.nx * 0.8 * S), r3(a[1] + f.uy * f.len * 0.35 + f.ny * 0.8 * S)];
      break;
    }
    case 'ray-virtual': {
      out.push(line(a, b, thin(1.4, { stroke: AUX, 'stroke-dasharray': '5 3' })));
      out.push(openHead(along2(a, f, f.len * 0.62), f, 0.46 * S, AUX));
      labelAt = [r3(a[0] + f.ux * f.len * 0.35 + f.nx * 0.8 * S), r3(a[1] + f.uy * f.len * 0.35 + f.ny * 0.8 * S)];
      break;
    }
    case 'normal': {
      out.push(line(a, b, thin(1.3, { stroke: AUX, 'stroke-dasharray': '4 3' })));
      labelAt = [r3(b[0] + f.nx * 0.7 * S), r3(b[1] + f.ny * 0.7 * S)];
      break;
    }
    case 'measure': {
      out.push(line(a, b, thin(2)));
      out.push(filledHead(b, f, 0.4 * S, INK));
      out.push(filledHead(a, frame(b, a), 0.4 * S, INK));
      break;
    }
    case 'level': {
      out.push(line(a, b, thin(2.2, { 'stroke-dasharray': '7 4' })));
      labelAt = [
        r3((a[0] + b[0]) / 2),
        r3((a[1] + b[1]) / 2 - 0.55 * S),
      ];
      break;
    }
    default:
      throw new Error(`播放器不认识的箭头：${s.of}`);
  }

  if (s.label) out.push(text(labelAt, s.label, S, { fill: s.of === 'force' ? FORCE : INK }));
  return out;
}

function along2(a, f, t) {
  return [r3(a[0] + f.ux * t), r3(a[1] + f.uy * t)];
}

function wireNodes(s) {
  return [
    {
      tag: 'polyline',
      attrs: {
        points: s.geom.pts.map((p) => `${r3(p.x)},${r3(-p.y)}`).join(' '),
        fill: 'none',
        stroke: s.pen ? '#ba4509' : INK,
        'stroke-linecap': 'round',
        'stroke-width': s.terminal ? 14 : s.highlight ? 6 : 3,
        'stroke-linejoin': 'round',
        'vector-effect': 'non-scaling-stroke',
      },
    },
  ];
}

function scenePhotoNodes(s) {
  const rect = s.rect;
  if (!rect || typeof rect !== 'object') throw new Error(`scenePhoto ${s.id} 缺 rect`);
  const num = (k) => {
    const n = Number(rect[k]);
    if (!Number.isFinite(n)) throw new Error(`scenePhoto ${s.id} 的 rect.${k} 不是有限数：${rect[k]}`);
    return n;
  };
  const x = num('x');
  const y = num('y');
  const w = num('w');
  const h = num('h');
  if (!(w > 0 && h > 0)) throw new Error(`scenePhoto ${s.id} 的 rect 宽高必须为正（实得 ${w}×${h}）`);

  const assets = s.assets;
  if (!assets || typeof assets !== 'object' || !Object.keys(assets).length) {
    throw new Error(`scenePhoto ${s.id} 缺 assets 映射（名 → 图源）`);
  }
  let key = s.asset;
  if (key === undefined) {
    const keys = Object.keys(assets);
    if (keys.length !== 1) {
      throw new Error(`scenePhoto ${s.id} 有 ${keys.length} 个 assets 键，必须用 asset 指定用哪张`);
    }
    key = keys[0];
  }
  if (!Object.prototype.hasOwnProperty.call(assets, key)) {
    throw new Error(`scenePhoto ${s.id} 引用了未知 assets 键 ${JSON.stringify(key)}（不静默出空图）`);
  }
  return [
    {
      tag: 'image',
      attrs: {
        x: r3(x),
        y: r3(-(y + h)),
        width: r3(w),
        height: r3(h),
        href: assetUrl(assets[key]),
        preserveAspectRatio: 'xMidYMid meet',
      },
    },
  ];
}

export function deviceNodes(scene, W, H) {
  const S = Math.min(W / 22, H / 13);

  const nodes = [];
  for (const s of scene) {
    switch (s.kind) {
      case 'wire':
        nodes.push(...wireNodes(s));
        break;
      case 'symbol':
        nodes.push(...symbolNodes(s, S));
        break;
      case 'surface':
        nodes.push(...surfaceNodes(s, S));
        break;
      case 'box':
        nodes.push(...boxNodes(s, S));
        break;
      case 'arrow':
        nodes.push(...arrowNodes(s, S));
        break;
      case 'scenePhoto':
        nodes.push(...scenePhotoNodes(s));
        break;
      case 'label': {
        const at = [r3(s.geom.at.x), r3(-s.geom.at.y)];
        if (s.geom.to) {
          nodes.push(line(at, [r3(s.geom.to.x), r3(-s.geom.to.y)], thin(1.2)));
        }
        nodes.push(text(at, s.text, S));
        break;
      }
      default:
        throw new Error(`SVG 渲染器不认识的图元：${s.kind}`);
    }
  }

  return nodes;
}
