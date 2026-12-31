import { keyed } from './keyed'
import { useRef, useState, type ReactNode } from 'react'
import { Formula } from './Formula'
import './player.css'

type Picture = { id: string, alt: string, art: 'track' | 'wheels' | 'rack' | 'bottle' }
export type Material = Picture | { id: string, rows: string[][] }

function Bottle({ x, y, liquid = false }: { x: number, y: number, liquid?: boolean }) {
  return <g transform={'translate(' + x + ',' + y + ')'} stroke="#217565" strokeWidth="2">
    <path d="M-5 0v6l-6 4v22q0 3 3 3H8q3 0 3-3V10l-6-4V0Z" fill="#fff" />
    <path d="M-8 0H8" strokeWidth="4" />
    {liquid && <path d="M-8 20h16v12h-16Z" fill="#99cdd7" stroke="none" />}
  </g>
}

function Drawing({ art, alt }: Picture) {
  const small = art === 'bottle'
  return <svg role="img" aria-label={alt} viewBox={small ? '0 0 36 44' : '0 0 300 115'}>
    {small && <Bottle x={18} y={4}/>}
    {art === 'rack' && <>
      <path d="M45 4v100h200V4M45 54h200" stroke="#73513a" strokeWidth="5" fill="none"/>
      {[70, 120, 170, 220].map(x => <Bottle key={x} x={x} y={12}/>)}
      <Bottle x={145} y={63} liquid/>
    </>}
    {art === 'track' && <>
      <path d="M20 26H235a32 32 0 0 1 0 64h-26" stroke="#c2ded7" strokeWidth="20" fill="none"/>
      <path d="M20 26H235a32 32 0 0 1 0 64h-26" stroke="#176052" strokeDasharray="6 4" strokeWidth="2" fill="none"/>
      <path d="M100 16l18 10-18 10ZM220 80l-18 10 18 10Z" fill="#b35025"/>
      <text x="75" y="65">直道 60 m</text><text x="115" y="97">弯道 12 m</text>
    </>}
    {art === 'wheels' && [3, 4].map(count => <g key={count} transform={count === 3 ? 'translate(75 48)' : 'translate(225 48)'}>
      <circle r="45" fill="#e4f4ee" stroke="#176052" strokeWidth="2" />
      {Array.from({ length: count }, (_, i) => {
        const angle = 360 / count
        const rad = angle * (i + .5) * Math.PI / 180
        return <g key={rad}>
          <path d="M0 0V-45" transform={'rotate(' + angle * i + ')'} stroke="#176052" strokeWidth="2"/>
          <text x={26 * Math.sin(rad)} y={6 - 26 * Math.cos(rad)} textAnchor="middle">{i + 1}</text>
        </g>
      })}
      <text y="66" textAnchor="middle">{count === 3 ? '甲' : '乙'}</text>
    </g>)}
  </svg>
}

export function Zoom({ label, children }: { label: string, children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  return <div className="zoom">
    <button type="button" aria-label={'放大' + label} onClick={() => {
      setOpen(true)
      ref.current?.showModal()
    }}>{children}</button>
    <dialog ref={ref} aria-label={label} onClose={() => setOpen(false)}>
      <button type="button" onClick={() => ref.current?.close()}>关闭大图</button>
      {open && children}
      <p>{label}</p>
    </dialog>
  </div>
}

export function Figure({ material, label }: { material?: Material, label?: string }) {
  if (!material || 'rows' in material || !['track', 'wheels', 'rack', 'bottle'].includes(material.art)) {
    return <small role="status">{label || '题图'}暂不可用</small>
  }
  return <Zoom label={label ?? material.alt}><Drawing {...material}/></Zoom>
}

function Track({ picture }: { picture: Picture }) {
  const [state, setState] = useState<'original' | 'fallback' | 'retrying'>('original')
  const retrying = state === 'retrying'
  return <div>
    {state !== 'original' && <>
      <small role="status">{retrying ? '正在加载原图…' : '原图暂不可用，已显示路线示意图。'}</small>
      <button type="button" disabled={retrying} onClick={() => setState('retrying')}>重试原图</button>
      <Figure material={picture}/>
    </>}
    {state !== 'fallback' && <div hidden={retrying}>
      <Zoom label={picture.alt}>
        <svg role="img" aria-label={picture.alt} viewBox="0 0 300 115">
          <image href="/api/me/assets/phys-motion-basic/v2/track.png" width="300" height="115"
            onLoad={() => setState('original')} onError={() => setState('fallback')}/>
          <text x="72" y="64">直道 60 m</text>
          <text x="109" y="98">弯道 12 m</text>
        </svg>
      </Zoom>
    </div>}
  </div>
}

export function Materials({ items, options, memberItem }: {
  items: Material[], options: Set<string | undefined>, memberItem?: string
}) {
  const unique = new Map(items.map(item => [item.id, item]))
  return Array.from(unique.values()).filter(item => !options.has(item.id)).map(item => 'rows' in item
    ? <div className="material-table" key={item.id}><table><tbody>
      {keyed(item.rows).map(({ item: row, key }, i) => <tr key={key}>{keyed(row).map(({ item: cell, key }) => i === 0
        ? <th scope="col" key={key}><Formula text={cell}/></th> : <td key={key}><Formula text={cell}/></td>)}</tr>)}
    </tbody></table></div>
    : memberItem === 'phys-motion-basic' && item.art === 'track'
      ? <Track key={item.id} picture={item}/> : <Figure key={item.id} material={item}/>)
}
