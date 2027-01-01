import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { boardView, ModelNodes, SvgDefs } from './FrameSvg'
import type { SvgNode, PreviewData, PreviewInput } from './types'

// 展示层狭义适配：旧图内作图操作指令仍写“深蓝”笔点，实际笔点为橙色（#ba4509）。
// 仅当互动画板 text 同时含“拖动”与“深蓝”（作图操作指令特征）才替换颜色词；
// 题干图与讲解板书（FrameSvg）不经过此适配，学科文本与其他图形不受影响。
function adaptPenInstruction(text: string): string {
  if (!(text.includes('拖动') && text.includes('深蓝'))) return text
  return text.replaceAll('深蓝点', '橙色笔点').replaceAll('深蓝色', '橙色').replaceAll('深蓝', '橙色')
}

function adaptBoardInstructionNodes(nodes: SvgNode[]): SvgNode[] {
  let hit = false
  const next = nodes.map(n => {
    if (n.tag !== 'text' || typeof n.text !== 'string') return n
    const adapted = adaptPenInstruction(n.text)
    if (adapted === n.text) return n
    hit = true
    return { ...n, text: adapted }
  })
  return hit ? next : nodes
}

// 交互画板只依赖注入的 onPreview 与受控进度：支持笔点拖动（鼠标/触控/方向键）、滑杆联动和复位。
// 触控作用域限制在作图板 SVG 内（CSS touch-action，见 legacy-lesson.css），不影响周围页面滚动缩放。
// 滑杆改变与画板重试同样复位为新约束的初始笔位并禁交：带步约束（along/radius）随滑杆变化，
// 旧笔位不再属于当前帧，必须重画；每笔预览携带当前非空 changes，保证新约束作用于解算。
export function InteractiveBoard({ partKey, onPreview, frozen, onDrawGiven, initialDraft }: {
  initialDraft?: PreviewInput,
  partKey: string, onPreview: (partKey: string, input: PreviewInput) => Promise<PreviewData>,
  frozen: boolean, onDrawGiven: (given: string, ready: boolean) => void,
}) {
  const mid = useId().replace(/:/g, '')
  const [preview, setPreview] = useState<PreviewData>()
  const [penPos, setPenPos] = useState<Record<string, { x: number, y: number }>>({})
  const [varsBind, setVarsBind] = useState<Record<string, number>>({})
  const [failedPreview, setFailedPreview] = useState<PreviewInput>()
  const active = useRef<{ id: string, pointer: number } | null>(null)
  const seqRef = useRef(0)
  const posRef = useRef(penPos)
  posRef.current = penPos
  const dirtyRef = useRef(false)   // 用户实际动过笔（初始/复位/滑杆改变后为 false）
  const inflightRef = useRef(0)    // 在途笔点预览数
  const failedRef = useRef(false)  // 最近一次笔点预览失败
  const aliveRef = useRef(true)    // 分问已卸载后禁止旧回调再触碰其他分问的作答状态
  const resetPendingRef = useRef(false) // 复位预览在途：丢弃期间的新拖动，防旧笔位混入复位结果
  const svgRef = useRef<SVGSVGElement>(null)
  const [hitR, setHitR] = useState(0)
  const [focusR, setFocusR] = useState(0)
  const [focusPoint, setFocusPoint] = useState<string | null>(null)

  function emit() {
    const ready = dirtyRef.current && !failedRef.current && inflightRef.current === 0
    const given = ready ? JSON.stringify(Object.fromEntries(Object.entries(posRef.current).map(([k, v]) =>
      [k, [Number(v.x.toFixed(4)), Number(v.y.toFixed(4))]]))) : ''
    onDrawGiven(given, ready)
  }

  function applyPen(next: Record<string, { x: number, y: number }>) {
    posRef.current = next
    setPenPos(next)
    emit()
  }

  async function loadPreview(changes: Record<string, number> = {}, resetPen = false, key = partKey, pens?: PreviewInput['pens']) {
    const seq = ++seqRef.current
    if (resetPen) {
      // 复位：立即归零可提交口径并乐观清空笔位与按压指针，复位在途期间的新拖动被丢弃，
      // 已按下的指针不得跨复位继续移动。
      dirtyRef.current = false
      failedRef.current = false
      resetPendingRef.current = true
      active.current = null
      posRef.current = {}
      setPenPos({})
      emit()
    }
    try {
      const p = await onPreview(key, { changes, pens })
      // 过期回包（无论成功失败）都不得清理当前复位状态：仅最新有效的复位能解锁
      if (seq !== seqRef.current || !aliveRef.current) return
      resetPendingRef.current = false
      setPreview(p)
      setFailedPreview(undefined)
      if (resetPen) {
        const init: Record<string, { x: number, y: number }> = {}
        for (const h of p.penHandles ?? []) init[h.point] = { x: h.x, y: h.y }
        // 同题切回时重新预览草稿，服务端确认笔位后才允许提交。
        dirtyRef.current = !!pens && Object.keys(init).length > 0
        applyPen(init)
      }
    } catch {
      if (seq !== seqRef.current || !aliveRef.current) return
      resetPendingRef.current = false
      setFailedPreview({ changes, pens })
      // 预览失败（滑杆/重试等非复位请求同样适用）：不得保留可交状态，提交口径立即归零
      onDrawGiven('', false)
    }
  }

  const initialize = useEffectEvent((key: string) => {
    const changes = initialDraft?.changes ?? {}
    setVarsBind(changes)
    return loadPreview(changes, true, key, initialDraft?.pens)
  })
  useEffect(() => {
    dirtyRef.current = false
    failedRef.current = false
    resetPendingRef.current = false
    aliveRef.current = true
    void initialize(partKey)
    return () => { seqRef.current++; aliveRef.current = false }
    // 仅在分问切换时恢复笔位与滑杆，并取消在途预览
  }, [partKey])

  async function moveHandle(id: string, pos: { x: number, y: number }) {
    if (resetPendingRef.current) return
    // xy 笔点先按服务端同一约束（边界内缩 24*unit）夹紧，预览失败时客户端笔位仍与判分口径一致。
    const handle = preview?.penHandles?.find(h => h.point === id)
    const bd = preview?.bounds
    const target = handle && handle.mode === 'xy' && bd && bd.unit > 0
      ? { x: Math.min(bd.x1 - 24 * bd.unit, Math.max(bd.x0 + 24 * bd.unit, pos.x)),
          y: Math.min(bd.y1 - 24 * bd.unit, Math.max(bd.y0 + 24 * bd.unit, pos.y)) }
      : pos
    // 先乐观更新圆点保证手感，再让服务端按约束重算相连线段/几何并同步；请求携带全部笔点
    // 当前状态，第一笔不因第二笔的预览回初始。在途与失败期间不可提交。
    dirtyRef.current = true
    failedRef.current = false
    inflightRef.current++
    applyPen({ ...posRef.current, [id]: target })
    const seq = ++seqRef.current
    let next: PreviewData | undefined
    let failed = false
    try {
      // 每笔预览携带当前非空滑杆约束：滑杆改变后新约束必须作用于本笔及后续解算
      const input: PreviewInput = { pens: { ...posRef.current } }
      if (Object.keys(varsBind).length) input.changes = varsBind
      next = await onPreview(partKey, input)
    } catch {
      failed = true
      if (seq === seqRef.current) failedRef.current = true
    }
    inflightRef.current--
    if (!aliveRef.current) return
    // 乱序响应不落屏（迟到的旧帧不覆盖最新意图）；但每次收尾都要重算可提交口径：
    // 最后一笔清零 inflight 后必须 emit，否则逆序收尾会永久禁提交。
    if (next && seq === seqRef.current && !failed) {
      setPreview(next)
      setFailedPreview(undefined)
      if (next.penHandles?.length) {
        const synced = { ...posRef.current }
        for (const h of next.penHandles) synced[h.point] = { x: h.x, y: h.y }
        applyPen(synced)
      } else emit()
    } else emit()
  }

  function resetBoard() {
    setVarsBind({})
    void loadPreview({}, true)
  }

  // 透明触控区按 CSS 像素计不小于 44×44：以渲染宽度与 viewBox 宽度之比动态求半径，
  // 缩放与旋转后跟随；笔尖图形（6*unit 圆点）不放大。键盘焦点圈半径另按 getScreenCTM
  // 的实际变换校准为 10 CSS 像素，与命中圆互不影响，随现有 ResizeObserver 跟随旋转与布局变化。
  const bd = preview?.bounds
  useLayoutEffect(() => {
    const svg = svgRef.current
    if (!svg || !bd || !(bd.w > 0 && bd.h > 0 && bd.unit > 0)) return
    const vbw = boardView(bd).rect.width
    const update = () => {
      const rect = svg.getBoundingClientRect()
      if (rect.width > 0) setHitR(Math.max(18 * bd.unit, 22.5 * vbw / rect.width))
      const m = svg.getScreenCTM()
      if (!m) return
      const scale = Math.hypot(m.a, m.b)
      if (scale > 0) setFocusR(10 / scale)
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(svg)
    return () => ro.disconnect()
  }, [bd])

  function onMove(event: PointerEvent<SVGSVGElement>) {
    if (frozen || !active.current || active.current.pointer !== event.pointerId || !preview?.bounds) return
    const matrix = event.currentTarget.getScreenCTM()
    if (!matrix) return
    const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    void moveHandle(active.current.id, { x: local.x, y: -local.y })
  }

  if (failedPreview) return <p role="alert" className="ll-missing">互动画板暂时无法读取。<button type="button" className="ll-btn" onClick={() => void loadPreview(failedPreview.changes, true, partKey, failedPreview.pens)}>重试画板</button></p>
  if (!preview?.hasBoard || !preview.bounds) return null
  const b = preview.bounds
  if (!(b.w > 0 && b.h > 0 && b.unit > 0)) return null
  const vb = boardView(b)
  // 唯一焦点圈的位置：随当前聚焦笔同步（onFocus 记录笔 ID，blur 清除），坐标取当前笔位，
  // 尚无拖动记录时回落到预览初始坐标。
  const focusPos = focusPoint
    ? penPos[focusPoint] ?? (preview.penHandles ?? []).find(h => h.point === focusPoint)
    : null
  return <div className="ll-interactive">
    <svg ref={svgRef} className="ll-svg" viewBox={vb.viewBox} role="img" aria-label="互动作图板书" data-board-unit={vb.u}
      onPointerMove={onMove} onPointerUp={e => { if (active.current?.pointer === e.pointerId) active.current = null }}
      onPointerCancel={() => { active.current = null }}>
      <SvgDefs markerPrefix={mid}/>
      <rect x={vb.rect.x} y={vb.rect.y} width={vb.rect.width} height={vb.rect.height} fill="#ffffff"/>
      <ModelNodes nodes={adaptBoardInstructionNodes(preview.nodes ?? [])} markerPrefix={mid} unit={vb.u} geometry={preview.renderer !== 'device'}/>
      {!frozen && (preview.penHandles ?? []).map(h => {
        const p = penPos[h.point] ?? { x: h.x, y: h.y }
        // biome-ignore lint/a11y/useSemanticElements: SVG 拖动点需保留图内坐标，方向键可移动。
        return <g key={h.point} role="button" tabIndex={0} aria-label={'作图笔点 ' + h.point}
          transform={`translate(${p.x} ${-p.y})`} className="ll-pen"
          onFocus={() => setFocusPoint(h.point)} onBlur={() => setFocusPoint(null)}
          onPointerDown={e => { e.currentTarget.ownerSVGElement?.setPointerCapture(e.pointerId); active.current = { id: h.point, pointer: e.pointerId } }}
          onKeyDown={e => {
            const step = e.shiftKey ? 0.5 : 0.1
            const d: Record<string, number[]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }
            if (d[e.key]) { e.preventDefault(); void moveHandle(h.point, { x: p.x + d[e.key][0], y: p.y + d[e.key][1] }) }
          }}>
          {/* 命中圆保持首位、笔尖第二（机检依赖 .ll-pen circle:nth-child(2)）；焦点圈不
              画在笔内，统一由其后顶层唯一圈承担（重合时才不被任一笔尖盖住）。 */}
          <circle r={hitR || 18 * b.unit} fill="transparent"/>
          <circle r={6 * b.unit} fill="#ba4509" stroke="#ffffff" strokeWidth={2 * b.unit}/>
        </g>
      })}
      {/* 唯一焦点圈：所有笔之后的顶层兄弟节点，绘制在一切笔尖之上，无论重合深浅只绘一次；
          位置随聚焦笔同步（focusPos），显色只由 .ll-pen:focus-visible ~ .ll-pen-focus
          驱动——鼠标焦点或 blur 后不显色、无残影；未聚焦不挂载，冻结随笔点一起不挂载。 */}
      {!frozen && focusPos &&
        <circle className="ll-pen-focus" cx={focusPos.x} cy={-focusPos.y} r={focusR || 10 * b.unit}
          fill="none" stroke="none" pointerEvents="none" focusable="false"/>}
    </svg>
    {(preview.vars ?? []).length > 0 && !frozen && <div className="ll-vars">
      {(preview.vars ?? []).map(v => <label key={v.id}>{v.label}
        <input type="range" min={v.min} max={v.max} step={v.step} value={varsBind[v.id] ?? v.value}
          onChange={e => { const next = { ...varsBind, [v.id]: e.target.valueAsNumber }; setVarsBind(next); void loadPreview(next, true) }}/>
      </label>)}
    </div>}
    <div className="ll-row">
      <button type="button" className="ll-btn" disabled={frozen} onClick={resetBoard}>复位画板</button>
      <small>{frozen ? '已答对，作图板已冻结（可点重做）' : '拖动橙色笔点后提交作图，方向键也可微调'}</small>
    </div>
  </div>
}
