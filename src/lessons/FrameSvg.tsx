import { createElement, useId } from 'react'
import { svgAttrs } from '../../shared/device.mjs'
import type { Bounds, SvgNode } from './types'

// 统一作图/讲解画板几何尺度：模型单位按 bounds.unit 缩放线宽；四周留足白边避免标注出界；
// 文本实色深字、不描边，装置 text 自带按 S 比例计算的 font-size 予以保留，未给的按 18*unit 给。
export function boardView(b: Bounds) {
  const u = Number.isFinite(b.unit) && b.unit > 0 ? b.unit : Math.max(b.w / 480, b.h / 360)
  const padX = Math.max(b.w * 0.06, u * 14)
  const padY = Math.max(b.h * 0.08, u * 14)
  const x = b.x0 - padX, y = -b.y1 - padY
  const w = b.w + padX * 2, h = b.h + padY * 2
  return { viewBox: `${x} ${y} ${w} ${h}`, rect: { x, y, width: w, height: h }, u }
}

export function ModelNodes({ nodes, markerPrefix, unit, geometry }: {
  nodes: SvgNode[], markerPrefix: string, unit: number, geometry: boolean,
}) {
  return <g fill="none" stroke={geometry ? '#165548' : undefined} strokeWidth={3 * unit} strokeLinejoin="round"
    textAnchor="middle" fontSize={18 * unit}>
    {nodes.map(({ tag, attrs: { arrow: head, ...attrs }, text }, key) => {
      const clean = svgAttrs(attrs) as Record<string, unknown>
      const finalAttrs = tag === 'text'
        ? { ...clean, fontSize: clean.fontSize ?? 18 * unit, fill: '#132b2a', stroke: 'none' }
        : clean
      // 笔线（arrow 为 pen 的 line）两端有限坐标逐一相等即零长线：初始/复位或讲解空笔线
      // 的 marker 仍会画出盖住笔点的箭头，仅此时跳过 markerEnd；线节点、非零短线、
      // 固定箭头（arrow 为 end）与其它图形原样保留。
      const ends = [clean.x1, clean.y1, clean.x2, clean.y2].map(v =>
        typeof v === 'number' && Number.isFinite(v) ? v : NaN)
      const zeroPenLine = head === 'pen' && tag === 'line' && ends.every(Number.isFinite) &&
        ends[0] === ends[2] && ends[1] === ends[3]
      return createElement(tag, { key, ...finalAttrs,
        markerEnd: head && !zeroPenLine ? `url(#${markerPrefix}${head})` : undefined }, text)
    })}
  </g>
}

export function SvgDefs({ markerPrefix }: { markerPrefix: string }) {
  return <defs>
    <marker id={markerPrefix + 'end'} markerWidth="6" markerHeight="6" refX="6" refY="3" orient="auto">
      <path d="M0 0L6 3L0 6Z" fill="#ba4509"/>
    </marker>
    <marker id={markerPrefix + 'pen'} markerWidth="10" markerHeight="6" refX="10" refY="3" orient="auto">
      <path d="M0 0L6 3L0 6Z" fill="#ba4509"/>
    </marker>
  </defs>
}

export function FrameSvg({ frame, label, children }: {
  frame: { renderer?: string, bounds: Bounds, nodes: SvgNode[] }, label: string, children?: React.ReactNode,
}) {
  const mid = useId().replace(/:/g, '')
  const b = frame.bounds
  if (!(b && b.w > 0 && b.h > 0 && b.unit > 0)) return null
  const vb = boardView(b)
  return <svg className="ll-svg" viewBox={vb.viewBox} role={children ? 'group' : 'img'} aria-label={label}
    data-board-unit={vb.u}>
    <SvgDefs markerPrefix={mid}/>
    <rect x={vb.rect.x} y={vb.rect.y} width={vb.rect.width} height={vb.rect.height} fill="#ffffff"/>
    <ModelNodes nodes={frame.nodes} markerPrefix={mid} unit={vb.u} geometry={frame.renderer !== 'device'}/>
    {children}
  </svg>
}
