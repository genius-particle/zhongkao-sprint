import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { boardView, FrameSvg } from './FrameSvg'
import type { StepRadius, BoardFrame, StepItem, PreviewData, LessonPlayerActions } from './types'

const fmtNum = (n: number) => String(Number(n.toFixed(3)))

// 讲解步互动板书：只在已解锁且作者标记 interactive 的当前步挂载。滑杆、联动读数与动图
// 全部来自同一受控预览响应（POST /preview 带 step）；快速拖动的乱序响应按序号丢弃，
// 切步/切分问后重置，迟到响应不落屏；失败保留上一版图与读数并可重试，不改作答与求助记录。
// 外层 PlayerSession 按身份、题目、进度与重置版本重挂。此层按分问和步号重挂，
// 让新文案从首帧起就与旧板书及旧滑杆状态隔离，定位回包不触发重新取帧。
export function StepBoard({ partKey, step, actions }: {
  partKey: string, step: StepItem, actions: LessonPlayerActions,
}) {
  const [frame, setFrame] = useState<BoardFrame | null>(null)
  const { onStepBoard, onStepPreview } = actions
  useEffect(() => {
    let alive = true
    onStepBoard(partKey, step.index).then(next => {
      if (alive && next?.index === step.index && next.step?.id === step.id && next.step?.say === step.say) {
        setFrame(next)
      }
    }).catch(() => { if (alive) setFrame(null) })
    return () => { alive = false }
  }, [partKey, step.index, step.id, step.say, onStepBoard])
  if (!frame?.nodes.length && !frame?.interactive?.radiusHandles?.length) return null
  return frame.interactive
    ? <StepBoardLive partKey={partKey} stepIndex={step.index} base={frame} onStepPreview={onStepPreview}/>
    : <div className="ll-step-board">
      <FrameSvg frame={frame} label="当前步板书"/>
      <small>当前步板书（与第 {step.index + 1} 步讲解同步）</small>
    </div>
}

function StepBoardLive({ partKey, stepIndex, base, onStepPreview }: {
  partKey: string, stepIndex: number, base: BoardFrame,
  onStepPreview: LessonPlayerActions['onStepPreview'],
}) {
  const [live, setLive] = useState<PreviewData | null>(null)
  const [bind, setBind] = useState<Record<string, number>>({})
  type Intent = { changes: Record<string, number>, slider: boolean }
  const [retry, setRetry] = useState<Intent | null>(null)
  const seqRef = useRef(0)
  // 已完成输入但尚未回包的意图。手指未松开时，候选值只属于本次拖动。
  const pending = useRef<Intent | null>(null)
  const confirmed = useRef<Record<string, number>>({})
  type RadiusDrag = {
    id: number, moveSeq?: number, target: SVGCircleElement, resume?: Intent | null, candidate?: Intent,
    failure?: Intent, previousRetry?: Intent | null,
  }
  const pointer = useRef<RadiusDrag | null>(null)
  const interactive = base.interactive!

  useLayoutEffect(() => () => { seqRef.current++ }, [])

  function inputs() {
    return pending.current?.changes ?? confirmed.current
  }

  function sliderValues(changes: Record<string, number>) {
    return Object.fromEntries(Object.entries(changes).filter(([id]) => interactive.vars.some(v => v.id === id)))
  }

  async function adjust(next: Record<string, number>, slider = false, drag?: RadiusDrag, replay = false) {
    const intent = { changes: next, slider }
    if (drag) {
      if (drag.moveSeq !== seqRef.current) drag.resume = pending.current
      drag.candidate = replay ? undefined : intent
    } else if (replay) {
      // 重试本身保留原请求，失败过的半径须等确认后才供下一次操作使用。
      pending.current = slider ? { changes: { ...confirmed.current, ...sliderValues(next) }, slider } : null
    } else pending.current = intent
    const seq = ++seqRef.current
    if (drag) drag.moveSeq = seq
    try {
      let p: PreviewData
      try {
        p = await onStepPreview(partKey, stepIndex, next)
      } catch (error) {
        // 滑杆可能令先前拖过的半径点出界。仅此类混合请求被拒时，单独重算滑杆。
        if (seq !== seqRef.current || !slider || !(error instanceof Response) || error.status !== 404) throw error
        const sliders = sliderValues(next)
        if (Object.keys(sliders).length === Object.keys(next).length) throw error
        next = sliders
        pending.current = { changes: sliders, slider: true }
        p = await onStepPreview(partKey, stepIndex, next)
      }
      if (seq !== seqRef.current) return
      const accepted = { ...next }
      for (const h of [...(p.vars ?? []), ...(p.radiusHandles ?? [])]) {
        if (Object.hasOwn(next, h.id)) accepted[h.id] = h.value
      }
      setLive(p)
      if (pointer.current) pointer.current.resume = undefined
      confirmed.current = accepted
      pending.current = null
      setBind(accepted)
      setRetry(null)
    } catch {
      // 单次预览失败保留上一版图与读数，可重试恢复
      if (seq !== seqRef.current) return
      if (interactive.radiusHandles?.length) {
        pending.current = null
        setBind(confirmed.current)
      }
      const failure = { changes: next, slider }
      if (drag) {
        if (retry !== drag.failure) drag.previousRetry = retry
        drag.failure = failure
      }
      setRetry(failure)
    } finally {
      if (drag?.moveSeq === seq) drag.candidate = undefined
    }
  }

  const readouts = live?.measures ?? interactive.measures
  const bounds = live?.bounds ?? base.bounds
  const nodes = live?.nodes ?? base.nodes
  const handles = (live ?? interactive).radiusHandles ?? []
  const dragHint = handles.length ? (interactive.vars.length ? '拖动图中橙色点或滑杆' : '拖动图中橙色点') : '拖动滑杆'
  const layer = useRef<SVGGElement>(null)
  const handleIds = JSON.stringify(handles.map(h => h.id))
  // 屏幕 CSS 像素换算到本图坐标，只扩大透明触控区。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 边界或手柄集合改变时才需重新绑定触控区，拖动过程保持原监听器。
  useLayoutEffect(() => {
    if (pointer.current && !pointer.current.target.isConnected) pointer.current = null
    const group = layer.current
    const svg = group?.ownerSVGElement
    if (!svg || !group) return
    const targets = group.querySelectorAll<SVGCircleElement>('[data-step-radius]')
    const rings = group.querySelectorAll<SVGCircleElement>('.ll-radius-focus')
    // 部分浏览器仍会接管 SVG 上的单指拖动，只在触控圈内阻止默认手势。
    function onTouchStart(e: TouchEvent) {
      if (e.touches.length === 1 && e.cancelable) e.preventDefault()
    }
    targets.forEach(el => { el.addEventListener('touchstart', onTouchStart, { passive: false }) })
    function resize() {
      const m = svg?.getScreenCTM()
      if (!m) return
      const scale = Math.hypot(m.a, m.b)
      if (!(scale > 0)) return
      targets.forEach(el => { el.setAttribute('r', String(23 / scale)) })
      rings.forEach(el => { el.setAttribute('r', String(10 / scale)) })
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(svg)
    return () => {
      observer.disconnect()
      targets.forEach(el => { el.removeEventListener('touchstart', onTouchStart) })
    }
  }, [base.bounds, handleIds])

  // 优先沿用原点名位置。如果附近已有文字，在点的其他方向留出字宽。
  function labelPosition(h: StepRadius, unit: number) {
    const w = Math.max(10, h.label.length * 9) * unit
    const positions = [[-15, -17], [15, -17], [-15, 28], [15, 28], [-30, 6], [30, 6]]
      .map(([dx, dy]) => ({ x: h.x + dx * unit, y: -h.y + dy * unit }))
    return positions.find(({ x, y }) => x - w >= vb.rect.x && x + w <= vb.rect.x + vb.rect.width &&
      y - 18 * unit >= vb.rect.y && y + 5 * unit <= vb.rect.y + vb.rect.height &&
      !nodes.some(n => n.tag === 'text' && Math.abs(Number(n.attrs.y) - y) < 22 * unit &&
        Math.abs(Number(n.attrs.x) - x) < w + ((n.text?.length ?? 1) * 9 + 4) * unit)) ?? positions[0]
  }

  // 下一次输入可能早于预览回包，按服务端 snapRange 的同一网格传递半径。
  function snapRadius({ min, max, step }: StepRadius, value: number) {
    const tolerance = Math.min(1e-7, Number.EPSILON * Math.max(Math.abs(min), Math.abs(max)) * 2 / step)
    const position = (n: number) => {
      const pos = (n - min) / step
      return pos + Math.max(tolerance, Number.EPSILON * Math.max(1, pos) * 2)
    }
    const index = Math.min(Math.floor(position(max)), Math.round(position(Math.min(max, Math.max(min, value)))))
    const decimals = (n: number) => {
      const [base, exponent = '0'] = String(n).split('e')
      return (base.split('.')[1]?.length ?? 0) - Number(exponent)
    }
    const digits = Math.min(100, Math.max(0, decimals(min), decimals(step)))
    return Math.min(max, Number((min + index * step).toFixed(digits)))
  }

  function move(e: PointerEvent<SVGCircleElement>, h: StepRadius) {
    const active = pointer.current
    if (!e.isPrimary || active?.id !== e.pointerId) return
    const matrix = e.currentTarget.ownerSVGElement?.getScreenCTM()
    if (!matrix) return
    const pos = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse())
    const r = Math.hypot(pos.x - h.cx, -pos.y - h.cy)
    if (!Number.isFinite(r)) return
    const resume = active.moveSeq === seqRef.current ? active.resume : undefined
    void adjust({ ...(resume?.changes ?? inputs()), [h.id]: snapRadius(h, r) }, false, active)
  }

  function release(e: PointerEvent<SVGCircleElement>) {
    const active = pointer.current
    if (active?.id !== e.pointerId) return
    pointer.current = null
    if (active.moveSeq === seqRef.current && active.candidate) pending.current = active.candidate
  }

  function cancel(e: PointerEvent<SVGCircleElement>) {
    const active = pointer.current
    if (active?.id !== e.pointerId) return
    pointer.current = null
    if (active.failure) setRetry(current => current === active.failure ? active.previousRetry ?? null : current)
    // 按住但未拖动，或更新的请求来自滑杆时，保留其响应和重试。
    if (active.moveSeq !== seqRef.current) return
    seqRef.current++
    pending.current = null
    setBind(confirmed.current)
    if (active.resume) void adjust(active.resume.changes, active.resume.slider)
  }
  // 唯一的拖点移出画面时仍保留滑杆，允许调回。
  if (!(bounds.w > 0 && bounds.h > 0) || (!nodes.length && !handles.length && !interactive.radiusHandles?.length)) return null
  const vb = boardView(bounds)
  return <div className="ll-step-board" data-step-interactive="1">
    <FrameSvg frame={{ renderer: live?.renderer ?? base.renderer, bounds, nodes }} label="当前步互动板书">
      {handles.length > 0 && <g ref={layer}>{handles.map(h => {
        const label = h.label && !nodes.some(n => n.tag === 'text' && n.text === h.label)
        return <g key={h.id}>
          <circle cx={h.x} cy={-h.y} r={4 * vb.u} fill="#ba4509"/>
          {label && <text {...labelPosition(h, vb.u)} textAnchor="middle"
            fontSize={18 * vb.u} fill="#132b2a">{h.label}</text>}
          <circle data-step-radius={h.id} cx={h.x} cy={-h.y} fill="transparent"
            role="slider" tabIndex={0} aria-label={'半径 ' + (h.label || h.id)}
            aria-valuemin={h.min} aria-valuemax={h.max} aria-valuenow={h.value}
            onPointerDown={e => {
              if (!e.isPrimary || pointer.current !== null || e.button !== 0) return
              e.currentTarget.setPointerCapture(e.pointerId)
              pointer.current = { id: e.pointerId, target: e.currentTarget }
            }}
            onPointerMove={e => move(e, h)}
            onPointerUp={release}
            onPointerCancel={cancel} onLostPointerCapture={cancel}
            onKeyDown={e => {
              const delta = ['ArrowUp', 'ArrowRight'].includes(e.key) ? 1 : ['ArrowDown', 'ArrowLeft'].includes(e.key) ? -1 : 0
              if (!delta) return
              e.preventDefault()
              const from = inputs()[h.id] ?? h.value
              void adjust({ ...inputs(), [h.id]: snapRadius(h, from + delta * h.step) })
            }}/>
          <circle className="ll-radius-focus" cx={h.x} cy={-h.y} fill="none" stroke="none"
            pointerEvents="none" focusable="false"/>
        </g>
      })}</g>}
    </FrameSvg>
    <div className="ll-vars" data-step-vars="1">
      {interactive.vars.map(v => {
        const cur = (live?.vars ?? []).find(x => x.id === v.id) ?? v
        return <label key={v.id}>{cur.label}{cur.unit && <small>（{cur.unit}）</small>}
          <input type="range" data-var-slider={v.id} min={cur.min} max={cur.max} step={cur.step}
            value={bind[v.id] ?? cur.value} aria-label={cur.label + (cur.unit ? `（${cur.unit}）` : '')}
            onChange={e => { const next = { ...inputs(), [v.id]: e.target.valueAsNumber }; setBind(next); void adjust(next, true) }}/>
          <output>{fmtNum(cur.value)}{cur.unit && ` ${cur.unit}`}</output>
        </label>
      })}
    </div>
    {readouts.length > 0 && <p className="ll-readouts" data-step-readouts="1">
      {readouts.map(m => <span key={m.id}>{m.label} ≈ {fmtNum(m.value)}</span>)}
    </p>}
    {retry && <p className="ll-missing" role="alert">互动读数暂时未能更新。
      <button type="button" className="ll-btn" onClick={() => void adjust(retry.changes, retry.slider,
        pointer.current?.failure === retry ? pointer.current : undefined, true)}>重试读数</button></p>}
    <div className="ll-row">
      <button type="button" className="ll-btn" onClick={() => {
        pointer.current = null
        if (interactive.radiusHandles?.length) setLive(null)
        confirmed.current = {}
        pending.current = null
        setRetry(null)
        setBind({})
        void adjust({})
      }}>复位本步读数</button>
      {(handles.length > 0 || interactive.vars.length > 0) && <small>{dragHint}或用方向键微调，图与读数同步更新</small>}
    </div>
  </div>
}
