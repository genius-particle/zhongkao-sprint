import { SceneBoard } from './SceneBoard'

export type Graph = {
  lines: { x1: number, y1: number, x2: number, y2: number }[]
}

const xs = Array.from({ length: 11 }, (_, i) => i - 5)
const ys = Array.from({ length: 9 }, (_, i) => i - 4)
const unit = 21

export function BankGraph(props: { graph: Graph } | React.ComponentProps<typeof SceneBoard>) {
  if ('board' in props) return <SceneBoard {...props}/>
  const { graph } = props
  const description = graph.lines.map(({ x1, y1, x2, y2 }) =>
    `直线经过 (${x1}, ${y1}) 和 (${x2}, ${y2})。`).join('')
  return <svg className="knowledge-graph" viewBox="-150 -105 300 210" role="img"
    style={{ maxWidth: 'min(100%, 300px)', height: 'auto' }}
    aria-label={`直角坐标系，每格一个单位，向右、向上为正方向。${description}`}>
    <g stroke="#cbdad8">
      {xs.map(x => <path key={x} d={`M${unit * x} -84v168`} />)}
      {ys.map(y => <path key={y} d={`M-105 ${-unit * y}h210`} />)}
    </g>
    <path d="M-112 0H122m-6 -4 6 4 -6 4M0 88V-98m-4 6 4 -6 4 6"
      stroke="currentColor" strokeWidth="1.6" fill="none" />
    {/* Keep tick labels outside the plot so crossings stay visible. */}
    <g fill="currentColor" fontSize="13" textAnchor="middle">
      {xs.map(x => <text key={x} x={unit * x} y="101">{x}</text>)}
      {ys.map(y => <text key={y} x="-116" y={4 - unit * y} textAnchor="end">{y}</text>)}
      <text x="133" y="4" fontStyle="italic">x</text>
      <text x="13" y="-92" fontStyle="italic">y</text>
    </g>
    {graph.lines.map(({ x1, y1, x2, y2 }, i) =>
      <line key={[x1, y1, x2, y2].join(':')} x1={unit * x1} y1={-unit * y1} x2={unit * x2} y2={-unit * y2}
        stroke={i === 0 ? '#006aaa' : '#b64710'} strokeWidth="2.6" />)}
  </svg>
}
