import { keyed } from './keyed'
import { useRef } from 'react'
import { notation } from '../shared/notation.mjs'
import 'katex/dist/katex.min.css'
import './formula.css'

export function Formula({ text }: { text: string }) {
  let parts: ReturnType<typeof notation>
  try {
    parts = notation(text)
  } catch {
    return <span role="alert">公式暂时无法显示</span>
  }
  return keyed(parts, part => part.text).map(({ item: { text: part, html, block }, key }) => {
    if (!html) return part
    const table = part.match(/^\\begin\{array\}\{[^}]+\}(.+)\\end\{array\}$/)
    if (table) return <table key={key} aria-label="函数值表"><tbody>
      {keyed(table[1].split('\\\\')).map(({ item: row, key }) => <tr key={key}>
        {keyed(row.replace('\\hline', '').split('&')).map(({ item: cell, key }, c) => {
          const value = <Formula key={key} text={'$' + cell.trim() + '$'}/>
          return c === 0 ? <th scope="row" key={key}>{value}</th> : <td key={key}>{value}</td>
        })}
      </tr>)}
    </tbody></table>
    const kind = (part.includes('\\sqrt') ? 'formula-root ' : '') + (/\\d?frac/.test(part) ? 'formula-fraction' : '')
    // Only local KaTeX output enters the HTML sink. Plain text stays in React text nodes.
    return <span className={block ? 'formula block' : 'formula'} key={key}>
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: notation uses local KaTeX with trust disabled. */}
      <span className={kind} dangerouslySetInnerHTML={{ __html: html }}/>
    </span>
  })
}

export function AnswerInput({ text, given, placeholder }: { text?: boolean, given?: string, placeholder?: string }) {
  const ref = useRef<HTMLInputElement>(null)
  const keys = ['7', '8', '9', '+', '−', '4', '5', '6', '×', '÷', '1', '2', '3', '/', '√', '0', '.', '(', ')', '²',
    ...(text ? ['x', 'y', '=', ',', '±', '≤', '≥', 'π', '^', '_'] : [])]
  function insert(key: string) {
    const input = ref.current!
    const start = input.selectionStart ?? input.value.length
    const end = input.selectionEnd ?? start
    const value = key === '删除' ? '' : key === '√' ? '√()' : key === '²' ? '^2' : key === '−' ? '-' : key
    if (input.value.length - (end - start) + value.length > input.maxLength) return
    const from = !value && start === end ? Math.max(0, start - 1) : start
    input.setRangeText(value, from, end, 'end')
    if (key === '√') input.setSelectionRange(from + 2, from + 2)
    input.focus({ preventScroll: true })
  }
  return <div className="answer-input">
    <input ref={ref} type="text" maxLength={32} name="answer" aria-label={text ? '文本答案' : '数值答案'}
      defaultValue={given} placeholder={placeholder || '填入数值'} required autoComplete="off"/>
    <details>
      <summary>符号键盘</summary>
      <div>{[...keys, '删除'].map(key => <button key={key} type="button"
        onPointerDown={event => event.preventDefault()} onClick={() => insert(key)}>{key}</button>)}</div>
    </details>
  </div>
}
