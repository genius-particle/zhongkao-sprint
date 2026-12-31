import { createElement, useId, useRef, useState, type PointerEvent } from 'react'
import { drag, frame } from '../shared/board.mjs'
import { svgAttrs } from '../shared/device.mjs'
import './workshop.css'

type Point = { x: number, y: number }
export type Movement = Record<string, Point | number>
type Step = { say: string }
type Variable = { id: string, name?: string, label?: string, unit?: string, min: number, max: number, step?: number }
type Handle = { point: string, mode: 'xy' | 'along' | 'radius', pen?: boolean }
export type Board = {
  steps: Step[]
  handles?: Handle[]
  measures?: { id: string, name?: string, label?: string, unit?: string }[]
}
type Frame = {
  renderer: string
  env: Record<string, number>
  handles: Handle[]
  points: Record<string, Point>
  vars: Variable[]
  step: Step
  bounds: { x0: number, y1: number, w: number, h: number, unit: number }
  nodes: { tag: string, attrs: Record<string, unknown>, text?: string }[]
}

const rounded = (n: number) => Number(n.toFixed(2))

export function SceneBoard({ board, changes, onEdit, disabled }: {
  board: Board, changes: Movement, onEdit: (movement: Movement) => void, disabled: boolean
}) {
  const arrow = useId()
  const [step, setStep] = useState(0)
  const [zoom, setZoom] = useState(false)
  const active = useRef<{ id: string, pointer: number } | null>(null)
  const rendered = frame(board, step, changes) as Frame | null
  if (!rendered) return null
  const { nodes, points, handles, env, vars, bounds } = rendered
  const { x0, y1, w, h, unit } = bounds
  const geometry = rendered.renderer === 'geometry'
  function move(event: PointerEvent<SVGSVGElement>) {
    if (disabled || active.current?.pointer !== event.pointerId) return
    const matrix = event.currentTarget.getScreenCTM()
    if (!matrix) return
    const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    onEdit({ ...changes, ...drag(rendered, active.current.id, { x: local.x, y: -local.y }) })
  }
  function end(event: PointerEvent<SVGSVGElement>) {
    if (event.pointerId === active.current?.pointer) active.current = null
  }
  // biome-ignore lint/a11y/noStaticElementInteractions: 画板只接收子控件冒泡的 Escape，以退出放大模式。
  return <div className={'lab-board' + (zoom ? ' lab-zoom' : '')}
    onKeyDown={e => { if (e.key === 'Escape') setZoom(false) }}>
    <div className="lab-bar">
      <div>{board.measures?.map(m => <span key={m.id}>{m.name ?? m.label ?? m.id} {rounded(env[m.id])} {m.unit}</span>)}</div>
      <button type="button" onClick={() => setZoom(!zoom)}>{zoom ? '缩小' : '放大'}</button>
    </div>
    <svg viewBox={[x0, -y1, w, h].join(' ')} aria-label="交互画板" onPointerMove={move}
      onPointerUp={e => { move(e); end(e) }} onPointerCancel={end} onLostPointerCapture={end}>
      <defs>
        <pattern id={arrow + '-grid'} width="1" height="1" patternUnits="userSpaceOnUse">
          <path d="M1 0H0V1" fill="none" stroke="#d2e0d8" strokeWidth={unit}/>
        </pattern>
        <marker id={arrow + 'end'} markerWidth="6" markerHeight="6" refX="6" refY="3" orient="auto">
          <path d="M0 0L6 3L0 6Z" fill="#ba4509"/>
        </marker>
        <marker id={arrow + 'pen'} markerWidth="10" markerHeight="6" refX="10" refY="3" orient="auto">
          <path d="M0 0L6 3L0 6Z" fill="#ba4509"/>
        </marker>
      </defs>
      {geometry && <rect x={x0} y={-y1} width={w} height={h} fill={'url(#' + arrow + '-grid)'}/>}
      <g fill="none" stroke={geometry ? '#1c554d' : undefined} strokeWidth={3 * unit}
        strokeLinejoin="round" textAnchor="middle" fontSize={18 * unit}>
        {nodes.map(({ tag, attrs: { arrow: head, ...attrs }, text }, key) =>
          createElement(tag, { key, ...svgAttrs(attrs), markerEnd: head ? 'url(#' + arrow + head + ')' : undefined }, text))}
      </g>
      {handles.map(({ point, pen, mode }) => {
        const p = points[point]
        // biome-ignore lint/a11y/useSemanticElements: SVG 内的拖动点需保留图内坐标和方向键移动。
        return <g key={point} role="button" tabIndex={0} aria-label={(pen ? '笔点 ' : '拖动点 ') + point}
          transform={'translate(' + p.x + ' ' + -p.y + ') scale(' + unit + ')'} className="lab-grip"
          onPointerDown={e => {
            if (!disabled && !active.current) {
              const svg = e.currentTarget.ownerSVGElement!
              svg.setPointerCapture(e.pointerId)
              active.current = { id: point, pointer: e.pointerId }
            }
          }}
          onKeyDown={e => {
            const [dx, dy] = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, number[]>)[e.key] ?? []
            if (disabled || dx === undefined) return
            e.preventDefault()
            onEdit({ ...changes, ...drag(rendered, point, { x: p.x + dx * 0.1, y: p.y + dy * 0.1 }) })
          }}>
          <circle r="24" fill="transparent"/>
          <circle r="11" fill={pen ? '#ba4509' : '#126b9a'} stroke="white" strokeWidth="3"/>
          <text x={mode === 'along' ? (p.x < 0 ? 3 : -15) : 12}
            y={mode === 'along' ? 32 : mode === 'radius' || p.y > y1 - 30 * unit ? 23 : -11} fontSize="18">{point}</text>
        </g>
      })}
    </svg>
    {vars.map(v => <label key={v.id}>{v.name ?? v.label ?? v.id}
      <input type="range" min={v.min} max={v.max} step={v.step ?? 0.01} value={env[v.id]} disabled={disabled}
        onChange={e => onEdit({ ...changes, [v.id]: e.target.valueAsNumber })}/>
      <output>{rounded(env[v.id])} {v.unit}</output>
    </label>)}
    <div className="lab-bar">
      <button type="button" disabled={disabled} onClick={() => { setStep(0); onEdit({}) }}>重置图形</button>
      {board.steps.length > 1 && <button type="button" disabled={disabled}
        onClick={() => { setStep((step + 1) % board.steps.length); if (vars.length) onEdit({}) }}>
        {step + 1 === board.steps.length ? '回到第一步' : '下一步'}
      </button>}
    </div>
    <p>第 {step + 1} 步 · {rendered.step.say}</p>
  </div>
}
