import { keyed } from '../keyed'
import { useState } from 'react'
import { AuthAssetImg } from './LessonMedia'
import { hasSuggestion } from './suggestion'
import type { XY, Wiring, WiringDraft } from './types'

export function wiringGiven(board: Wiring, draft: WiringDraft) {
  const { wires, cut, text } = draft
  if (draft.start || wires.length !== board.count || (board.mark && !cut) ||
      (board.textLabel && !hasSuggestion(text ?? ''))) return ''
  const given = JSON.stringify({ wires, cut, text })
  return given.length <= 1024 ? given : ''
}

export function WiringBoard({ board, draft, update, frozen, userId }: {
  board: Wiring, draft: WiringDraft, update: (d: WiringDraft) => void, frozen: boolean, userId?: string
}) {
  const { width, height, terminals, fixed, count, mark } = board
  const { start, bends = [], wires, cut } = draft
  const [cursor, setCursor] = useState([String(Math.floor(width / 2)), String(Math.floor(height / 2))])
  const [error, setError] = useState('')
  const terminal = (id: string) => terminals.find(t => t.id === id)!
  const xy = (id: string): XY => [terminal(id).x, terminal(id).y]
  const name = (id: string) => terminal(id).label
  const change = (d: WiringDraft) => { setError(''); update(d) }
  const choose = (id: string) => {
    if (!start) return change({ ...draft, start: id })
    if (id === start) return setError('请选择另一根接线柱。')
    const at = (p: XY, key: string) => p[0] === terminal(key).x && p[1] === terminal(key).y
    if (bends.length && at(bends[bends.length - 1], id)) {
      return setError('末折点与终点重合。请撤销末折点，再点终点接线。')
    }
    if (wires.some(([a,b]) => (a === start && b === id) || (a === id && b === start)) ||
        fixed.some(({ path }) => (at(path[0], start) && at(path.at(-1)!, id)) ||
          (at(path[0], id) && at(path.at(-1)!, start)))) return setError('这两柱已经连接。')
    change({ ...draft, start: undefined, bends: [], wires: [...wires, [start, id, ...bends]] })
  }
  const bend = (p: XY) => {
    if (!start || frozen) return
    if (bends.length >= 12) return setError('每根线最多设置 12 个折点。')
    const prev = bends.at(-1) ?? xy(start)
    if (p[0] === prev[0] && p[1] === prev[1]) return setError('折点与上一点重合，请换一个位置。')
    change({ ...draft, bends: [...bends, p] })
  }
  const undo = () => {
    if (bends.length) change({ ...draft, bends: bends.slice(0, -1) })
    else if (start) change({ ...draft, start: undefined })
    else if (wires.length) change({ ...draft, wires: wires.slice(0, -1) })
    else change({ ...draft, cut: undefined })
  }
  const canCut = mark && !frozen && !start && !wires.length
  const cross = (id: string) => change({ ...draft, cut: cut === id ? undefined : id })
  return <div className="ll-wiring" data-testid="wiring-board">
    {board.textLabel && <label className="ll-input-label">{board.textLabel}
      <input className="ll-input" maxLength={128} disabled={frozen} value={draft.text ?? ''}
        onChange={e => change({ ...draft, text: e.target.value })}/>
    </label>}
    {!frozen && <p>{mark && '先点原线或下方线名划叉。'}依次点起点和终点接线，中途可点空白设折点。避开元件和其他导线，可滑动查看全图。</p>}
    {mark && <div className="ll-row">{fixed.map(f => <button key={f.id} type="button" className="ll-btn"
      disabled={!canCut} aria-pressed={cut === f.id} onClick={() => cross(f.id)}>{cut === f.id ? '✕ ' : '划叉 '}{f.label}</button>)}</div>}
    {/* biome-ignore lint/a11y/noNoninteractiveTabindex: 允许键盘用户独立滚动超出视口的接线图。 */}
    <section className="ll-wire-viewport" tabIndex={0} aria-label="接线图，可滚动">
      <div style={{ width: width + 48, height: height + 48, position: 'relative' }}>
        {board.assetRef && <AuthAssetImg assetRef={board.assetRef} alt="接线底图" userId={userId} backdrop/>}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: 图上点选的键盘等价操作是线名按钮和下方按坐标设折点。 */}
        <svg width={width} height={height} className="ll-wire-layer" viewBox={`0 0 ${width} ${height}`}
          onClick={e => {
            const id = (e.target as Element).closest('g[data-wire]')?.getAttribute('data-wire')
            if (canCut && id) { cross(id); return }
            const box = e.currentTarget.getBoundingClientRect()
            bend([Math.round((e.clientX - box.left) * width / box.width), Math.round((e.clientY - box.top) * height / box.height)])
          }}>
          <title>接线图，使用线名按钮划叉，选择接线柱后可按坐标设折点</title>
          {keyed(board.blocks).map(({ item: [x,y,u,v], key }) => <rect key={key} x={x} y={y} width={u-x} height={v-y}
            fill="#64748b" fillOpacity=".12" stroke="#64748b" strokeDasharray="4 3"/>)}
          {fixed.map(f => {
            const { path, id } = f
            const length = (i: number) => Math.hypot(path[i][0]-path[i-1][0], path[i][1]-path[i-1][1])
            const k = path.reduce((best, _, i) => i && length(i) > length(best) ? i : best, 1)
            const x = (path[k-1][0]+path[k][0])/2, y = (path[k-1][1]+path[k][1])/2
            return <g key={id} data-wire={id}>
              <polyline points={path.join(' ')} fill="none" stroke="#334155" strokeWidth="4" strokeDasharray={id === cut ? '6 6' : undefined}/>
              <text x={x} y={y < 24 ? y+20 : y-9} textAnchor="middle" stroke="white" strokeWidth="4" paintOrder="stroke">{f.label}</text>
              {cut === id && <path d={`M${x-11},${y-11}l22,22m0,-22l-22,22`} stroke="#be123c" strokeWidth="6"/>}
              {canCut && <polyline points={path.join(' ')} fill="none" stroke="transparent" strokeWidth="44" cursor="pointer"/>}
            </g>
          })}
          {keyed(wires).map(({ item: [a,b,...via], key }) => <polyline key={key} points={[xy(a), ...via, xy(b)].join(' ')}
            stroke="#075cd4" strokeWidth="4" fill="none" strokeLinejoin="round"/>)}
          {start && <polyline points={[xy(start), ...bends].join(' ')} stroke="#b45309" strokeWidth="4" fill="none"/>}
          {keyed(bends).map(({ item: [x,y], key }) => <circle key={key} cx={x} cy={y} r="5" fill="#b45309"/>)}
        </svg>
        {terminals.map(t => <button type="button" key={t.id} className="ll-terminal" aria-label={'接线柱 ' + t.label}
          style={{ left: t.x + 2, top: t.y + 2 }} data-terminal={t.id} aria-pressed={start === t.id}
          disabled={frozen || (mark && !cut) || wires.length >= count} onClick={() => choose(t.id)}>{t.label}</button>)}
      </div>
    </section>
    <div role="status">已接 {wires.length}/{count}　{wires.map(([a,b]) => name(a)+'—'+name(b)).join('、')}
      {start && '　起点 ' + name(start) + '，折点 ' + bends.length}{error && '　' + error}
      {board.textLabel && draft.text && !hasSuggestion(draft.text) && '　请填写实际短答。'}
      {wires.length === count && JSON.stringify({ wires, cut, text: draft.text }).length > 1024 && '　提交内容过长，请减少折点或精简短答。'}</div>
    {!frozen && <div className="ll-row">
      <button type="button" className="ll-btn" disabled={!cut && !start && !wires.length} onClick={undo}>撤销</button>
      <button type="button" className="ll-btn" onClick={() => change({ text: draft.text, wires: [] })}>重置本次作图</button>
      {start && <details><summary>按坐标设折点</summary>
        <p>左上角为原点，向右至 {width}，向下至 {height}。当前起点坐标为 {xy(start).join('，')}。</p>
        {(['X','Y'] as const).map((label,i) => <label key={label}>{label}
          <input type="number" min={0} max={i ? height : width} value={cursor[i]}
            onChange={e => { const p = [...cursor]; p[i] = e.target.value; setCursor(p) }}/>
        </label>)}
        <button type="button" className="ll-btn" disabled={!cursor.every((v,i) => /^\d+$/.test(v) && Number(v) <= (i ? height : width))}
          onClick={() => bend([Number(cursor[0]), Number(cursor[1])])}>添加折点</button>
      </details>}
    </div>}
  </div>
}
