// 品牌单源同步与校验：product.config.json 是产品名、年份、主题色和背景色的唯一来源，
// manifest 与离线页保持独立静态可用，这里只负责把它们同步成与配置一致。
// 默认只校验，不写任何文件；`node scripts/brand-sync.mjs --write` 才把改动写入
// public/manifest.webmanifest、public/offline.html、src/base.css 的品牌变量，
// 并按 generate-pwa-icons 的 computeCacheVersion 重算 public/sw.js 的 CACHE_VERSION，
// 保证离线缓存可更新。同步确定且幂等：输入相同时输出逐字节一致，内容一致时不产生写入。
// 图标图稿（含离线页内联 SVG）与题图、图例、公式等专色一律不改。
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { repoPath } from './paths.mjs'
import { buildIcons, computeCacheVersion, stampCacheVersion } from './generate-pwa-icons.mjs'
import { productTitle } from '../shared/product-title.mjs'
import { textContrast } from './browser/contrast.mjs'

const hexColor = /^#[0-9a-f]{6}$/

// 文件里可能存在 3、4、6、8 位十六进制色值（如 #164d4200），匹配与替换必须覆盖完整令牌，
// 防止只换前六位留下残尾，也防止旧值被注释或前缀遮住漂移。
const cssColor = '#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})'

// 名称会写入 HTML 文本：& 转义成 &amp; 后浏览器解码才与配置一致（< > 已在 loadBrand 拒绝）。
export function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function loadBrand(config) {
  const { name, examYear, themeColor, backgroundColor } = config
  assert.ok(typeof name === 'string' && name.trim() !== '' && Number.isInteger(examYear), '产品名称或考试年份缺失')
  // 名称会进入 HTML 标题与 JSON，控制字符和尖括号直接拒绝，不做转义兜底。
  assert.ok(!/[\u0000-\u001f\u007f<>]/.test(name), '产品名称含控制字符或尖括号，拒绝')
  assert.ok(typeof themeColor === 'string' && hexColor.test(themeColor), '主题色缺失或非法，应为字符串六位十六进制')
  assert.ok(typeof backgroundColor === 'string' && hexColor.test(backgroundColor), '背景色缺失或非法，应为字符串六位十六进制')
  return { name, examYear, title: productTitle(name, examYear), themeColor, backgroundColor }
}

// 锚点缺失或有歧义（命中多次）都抛错，不做静默或部分替换；
// 计数用全局匹配，替换走回调，名称里的 $& 等模式不会被展开。
function replaceAnchor(text, pattern, message, build) {
  const hits = text.match(new RegExp(pattern.source, pattern.flags + 'g'))?.length ?? 0
  assert.ok(hits === 1, message)
  return text.replace(pattern, (...args) => build(...args))
}

// 解析后只更新四个品牌字段，再按原文件换行风格以固定两空格缩进序列化；
// 键序不变，配置未变时输出与原文件逐字节相同。
export function renderManifest(manifestText, brand) {
  const manifest = JSON.parse(manifestText)
  manifest.name = brand.title
  manifest.short_name = brand.name
  manifest.theme_color = brand.themeColor
  manifest.background_color = brand.backgroundColor
  let text = JSON.stringify(manifest, null, 2) + '\n'
  if (/\r\n/.test(manifestText)) text = text.replace(/\n/g, '\r\n')
  return text
}

// 离线页保持静态：只替换标题、theme-color、body 背景和 h1 颜色四处品牌值，
// 背景与颜色经 locateStyleColor 定位（屏蔽注释、完整属性名、唯一命中），
// 内联 SVG 图稿与其余样式原样保留。
export function renderOffline(offlineText, brand) {
  const label = escapeHtml(brand.title)
  let text = offlineText
  text = replaceAnchor(text, /<title>当前离线 · [^<]*<\/title>/, '离线页标题锚点缺失或有歧义',
    () => '<title>当前离线 · ' + label + '</title>')
  text = replaceAnchor(text, new RegExp('(<meta name="theme-color" content=")(' + cssColor + ')(")'), '离线页 theme-color 锚点缺失或有歧义',
    (_match, head, _oldColor, tail) => head + brand.themeColor + tail)
  for (const [selector, property, color, labelName] of [
    ['body', 'background', brand.backgroundColor, '离线页 body 背景'],
    ['h1', 'color', brand.themeColor, '离线页 h1 颜色'],
  ]) {
    const loc = locateStyleColor(text, selector, property, labelName)
    text = text.slice(0, loc.start) + color + text.slice(loc.end)
  }
  return text
}

// base.css 的品牌变量与配置同源：只改 --color-brand 与 --color-background 两行，其余令牌不动。
export function renderBaseCss(baseCssText, brand) {
  let text = baseCssText
  for (const [name, color] of [['--color-brand', brand.themeColor], ['--color-background', brand.backgroundColor]]) {
    const matches = [...maskComments(text).matchAll(new RegExp('^  ' + name + ': (' + cssColor + ');$', 'gm'))]
    assert.equal(matches.length, 1, 'base.css ' + name + ' 锚点缺失或有歧义')
    const m = matches[0]
    text = text.slice(0, m.index) + '  ' + name + ': ' + color + ';' + text.slice(m.index + m[0].length)
  }
  return text
}

// 把定界符包住的注释内容替换为等长空白（保留换行与总长度），被注释包住的声明不再有效。
// 校验与同步都在屏蔽后的文本上定位，位置与原文一一对应，可回原文本同位替换。
function maskSpans(text, open, close) {
  let out = ''
  let inside = false
  for (let i = 0; i < text.length;) {
    if (!inside && text.startsWith(open, i)) {
      out += ' '.repeat(open.length)
      i += open.length
      inside = true
      continue
    }
    if (inside && text.startsWith(close, i)) {
      out += ' '.repeat(close.length)
      i += close.length
      inside = false
      continue
    }
    const ch = text[i]
    out += inside && ch !== '\n' && ch !== '\r' ? ' ' : ch
    i++
  }
  return out
}

export function maskComments(text) {
  return maskSpans(text, '/*', '*/')
}

// 离线页唯一 style 块内按选择器与完整属性名定位唯一色值令牌：先屏蔽 HTML 注释与 CSS 块注释，
// 属性名必须完整（background-color 不会遮蔽 background），选择器整段恰好一条规则；
// style 块、规则或属性声明缺失、重复或被注释包住都抛错。返回令牌与其原文位置，校验与同步共用。
export function locateStyleColor(offlineText, selector, property, label) {
  const maskedDoc = maskSpans(offlineText, '<!--', '-->')
  const styles = [...maskedDoc.matchAll(/<style>([\s\S]*?)<\/style>/g)]
  assert.equal(styles.length, 1, label + ' 的 style 块缺失或有歧义')
  const styleStart = styles[0].index + '<style>'.length
  const maskedCss = maskComments(styles[0][1])
  const rules = [...maskedCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  const owned = rules.filter(rule => rule[1].trim() === selector)
  assert.equal(owned.length, 1, label + ' 的 ' + selector + ' 规则缺失或有歧义')
  const rule = owned[0]
  const bodyStart = styleStart + rule.index + rule[1].length + 1
  const body = rule[2]
  // 先按完整属性名独立计数有效声明（CSS 属性名不区分大小写，空白按 CSS 规则含 LF CR FF），
  // 头部不消费下一段分隔符；恰好一条才继续，background-color 等相近名不会计入 background，
  // 换行后的重复声明同样不会漏计。
  const decls = [...body.matchAll(new RegExp('(^|;)[ \\t\\r\\n\\f]*' + property + '[ \\t\\r\\n\\f]*:[ \\t\\r\\n\\f]*', 'gi'))]
  assert.equal(decls.length, 1, label + ' 的 ' + selector + ' ' + property + ' 声明缺失、歧义或值非法')
  const decl = decls[0]
  // 仅 background 简写需要检查后置 background-color 覆盖（它会改变简写的颜色分量），
  // !important 优先级覆盖同理，都按歧义拒绝；color 前景与独立背景互不影响，不误报；
  // 前置且无 !important 的 background-color 会被随后的 background 简写覆盖，不构成歧义。
  if (property === 'background') {
    const colorDecls = [...body.matchAll(new RegExp('(^|;)[ \\t\\r\\n\\f]*background-color[ \\t\\r\\n\\f]*:[ \\t\\r\\n\\f]*([^;]*)', 'gi'))]
    for (const item of colorDecls) {
      assert.ok(item.index < decl.index && !/!\s*important/i.test(item[2]),
        label + ' 的 ' + selector + ' 背景色被后置 background-color 或优先级覆盖，判定歧义')
    }
  }
  // 恢复严格整值十六进制锚点：只接受 3、4、6、8 位色值，空值、关键字、复合值拒绝以免误改其他样式。
  const valueStart = bodyStart + decl.index + decl[0].length
  const semi = body.indexOf(';', decl.index + decl[0].length)
  const value = body.slice(decl.index + decl[0].length, semi === -1 ? body.length : semi).trimEnd()
  const color = value.trim()
  assert.match(color, /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, label + ' 的 ' + selector + ' ' + property + ' 声明缺失、歧义或值非法')
  return { token: color, start: valueStart, end: valueStart + value.length }
}

function rgb(hex) {
  assert.match(hex, /^#(?:[\da-f]{3}|[\da-f]{6})$/i, '对比度检查需要不透明的十六进制颜色')
  const digits = hex.length === 4 ? hex.slice(1).replace(/./g, '$&$&') : hex.slice(1)
  return 'rgb(' + digits.match(/../g).map(pair => parseInt(pair, 16)).join(',') + ')'
}

export function checkContrast({ themeColor, backgroundColor }, baseCss, offline) {
  const css = maskComments(baseCss)
  // 严格锚点之外的覆盖也会参与层叠，先按属性名计数，不限缩进、值格式和末尾分号。
  for (const name of ['brand', 'background', 'brand-accent', 'text', 'muted', 'primary', 'danger']) {
    const declarations = css.match(new RegExp('(?:^|[{};])\\s*--color-' + name + '\\s*:', 'g'))
    assert.equal(declarations?.length, 1, '对比度检查找不到唯一的 --color-' + name)
  }
  function token(name) {
    const matches = [...css.matchAll(new RegExp('^  --color-' + name + ': (' + cssColor + ');$', 'gm'))]
    assert.equal(matches.length, 1, '对比度检查找不到唯一的 --color-' + name)
    return matches[0][1]
  }
  function check(ink, paper, label) {
    const ratio = textContrast(rgb(ink), [{ backgroundColor: rgb(paper), opacity: 1 }])
    assert.ok(ratio >= 4.5, label + ' 对比度不足 4.5（' + ink + ' / ' + paper + '）')
  }
  check(themeColor, locateStyleColor(offline, 'main', 'background', '离线页卡片').token, '离线页标题')
  // 登录卡、考点、试卷、放大按钮、报告链接与标签上的品牌字。
  for (const paper of ['#ffffff', '#e4ecdd', '#e2f3e5', '#f3f8f6', '#e8f3e8', '#ecf5e6']) {
    check(themeColor, paper, '品牌文字')
  }
  // hero、ck-head 和 study-banner 的标题、说明与强调文字。
  for (const ink of ['#ffffff', '#daeade', '#eff8ef', token('brand-accent')]) {
    check(ink, themeColor, '品牌横幅')
  }
  for (const name of ['text', 'muted', 'primary', 'danger']) {
    check(token(name), backgroundColor, '页面 --color-' + name)
  }
  check('#166251', backgroundColor, '返回按钮')
}

// 以写入后的清单与离线页重算缓存版本（图标字节不变），再盖章 sw.js。
export function planSync({ config, manifestText, offlineText, swText, baseCssText }) {
  const brand = loadBrand(config)
  const nextManifest = renderManifest(manifestText, brand)
  const nextOffline = renderOffline(offlineText, brand)
  const nextBaseCss = renderBaseCss(baseCssText, brand)
  checkContrast(brand, nextBaseCss, nextOffline)
  const version = computeCacheVersion(nextManifest, buildIcons(), nextOffline)
  const nextSw = stampCacheVersion(swText, version)
  return {
    brand,
    version,
    manifest: { text: nextManifest, changed: nextManifest !== manifestText },
    offline: { text: nextOffline, changed: nextOffline !== offlineText },
    baseCss: { text: nextBaseCss, changed: nextBaseCss !== baseCssText },
    sw: { text: nextSw, changed: nextSw !== swText },
  }
}

const TARGETS = [
  ['public/manifest.webmanifest', 'manifest'],
  ['public/offline.html', 'offline'],
  ['src/base.css', 'baseCss'],
  ['public/sw.js', 'sw'],
]

function readInputs() {
  return {
    config: JSON.parse(readFileSync(repoPath('product.config.json'), 'utf8')),
    manifestText: readFileSync(repoPath('public/manifest.webmanifest'), 'utf8'),
    offlineText: readFileSync(repoPath('public/offline.html'), 'utf8'),
    baseCssText: readFileSync(repoPath('src/base.css'), 'utf8'),
    swText: readFileSync(repoPath('public/sw.js'), 'utf8'),
  }
}

function main(argv) {
  const write = argv.includes('--write')
  const plan = planSync(readInputs())
  const pending = TARGETS.filter(([, key]) => plan[key].changed).map(([name]) => name)
  if (!pending.length) {
    console.log('品牌同步检查通过，与 product.config.json 一致，缓存版本 ' + plan.version)
    return
  }
  if (!write) {
    console.error('品牌与 product.config.json 不一致（未写入任何文件，需 node scripts/brand-sync.mjs --write）: ' + pending.join(', '))
    process.exitCode = 1
    return
  }
  for (const [name, key] of TARGETS.filter(([, key]) => plan[key].changed)) {
    writeFileSync(join(repoPath(name)), plan[key].text)
  }
  const after = planSync(readInputs())
  assert.ok(TARGETS.every(([, key]) => !after[key].changed), '同步后校验未通过')
  console.log('已同步 ' + pending.join(', ') + '，缓存版本 ' + after.version)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2))
}
