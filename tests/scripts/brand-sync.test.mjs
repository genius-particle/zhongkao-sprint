import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs, { readFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { checkContrast, loadBrand, renderManifest, renderOffline, renderBaseCss, planSync, escapeHtml, locateStyleColor } from '../../scripts/brand-sync.mjs'
import { buildIcons, cacheDeclaration, computeCacheVersion, stampCacheVersion, writeIcons } from '../../scripts/generate-pwa-icons.mjs'
import { repoPath } from '../../scripts/paths.mjs'

function readRepo(path) {
  return readFileSync(repoPath(path), 'utf8')
}

function realInputs() {
  return {
    config: JSON.parse(readRepo('product.config.json')),
    manifestText: readRepo('public/manifest.webmanifest'),
    offlineText: readRepo('public/offline.html'),
    baseCssText: readRepo('src/base.css'),
    swText: readRepo('public/sw.js'),
  }
}

// 单独的令牌替换测试只要求构造不同的色值。
const nextColor = color => {
  const digits = color.slice(1).split('')
  digits[5] = ((parseInt(digits[5], 16) + 1) % 16).toString(16)
  return '#' + digits.join('')
}
// 同步正例选有对比度余量的必异颜色，避免合法配置恰好贴近阈值。
const driftBrand = (config = JSON.parse(readRepo('product.config.json'))) => {
  return loadBrand({
    ...config,
    name: config.name + '$&旧',
    examYear: config.examYear + 1,
    themeColor: config.themeColor === '#12345f' ? '#164d42' : '#12345f',
    backgroundColor: config.backgroundColor === '#ffffff' ? '#f5f6f0' : '#ffffff',
  })
}

test('品牌配置读取拒绝非法名称与色值，接受含 $& 的安全名称', () => {
  const config = JSON.parse(readRepo('product.config.json'))
  const brand = loadBrand(config)
  assert.equal(brand.title, config.name + ' ' + config.examYear)
  const dollar = loadBrand({ ...config, name: '旧$&新' })
  assert.equal(dollar.name, '旧$&新')
  assert.equal(dollar.title, '旧$&新 ' + config.examYear)
  for (const name of ['a<b', 'b>c', '坏\u0007名', 'tab\t名', 42, null, '   ']) {
    assert.throws(() => loadBrand({ ...config, name }), /产品名称/)
  }
  for (const [key, value] of [
    ['themeColor', 0x164d42], ['themeColor', '#164d42 '], ['themeColor', 'green'], ['themeColor', null],
    ['backgroundColor', ['#f5f6f0']], ['backgroundColor', 'f5f6f0'], ['backgroundColor', 0],
  ]) {
    assert.throws(() => loadBrand({ ...config, [key]: value }), /(主题色|背景色)/)
  }
  assert.throws(() => loadBrand({ ...config, examYear: '2027' }), /考试年份/)
})

test('清单渲染幂等且只更新四个品牌字段', () => {
  const config = JSON.parse(readRepo('product.config.json'))
  const manifestText = readRepo('public/manifest.webmanifest')
  assert.equal(renderManifest(manifestText, loadBrand(config)), manifestText)
  const next = driftBrand()
  const drifted = renderManifest(manifestText, next)
  assert.notEqual(drifted, manifestText)
  const parsed = JSON.parse(drifted)
  const original = JSON.parse(manifestText)
  assert.equal(parsed.name, next.title)
  assert.equal(parsed.short_name, next.name)
  assert.equal(parsed.theme_color, next.themeColor)
  assert.equal(parsed.background_color, next.backgroundColor)
  assert.deepEqual(Object.keys(parsed), Object.keys(original))
  for (const key of Object.keys(original).filter(key => !['name', 'short_name', 'theme_color', 'background_color'].includes(key))) {
    assert.deepEqual(parsed[key], original[key])
  }
  assert.equal(renderManifest(drifted, next), drifted)
})

test('离线页渲染免疫 $&、保留图稿专色、锚点缺失即报错', () => {
  const config = JSON.parse(readRepo('product.config.json'))
  const offlineText = readRepo('public/offline.html')
  assert.equal(renderOffline(offlineText, loadBrand(config)), offlineText)
  const dollar = loadBrand({ ...config, name: config.name + '$&新' })
  const renamed = renderOffline(offlineText, dollar)
  assert.ok(renamed.includes('<title>当前离线 · ' + escapeHtml(dollar.title) + '</title>'))
  assert.equal(renderOffline(renamed, dollar), renamed)
  const next = loadBrand({ ...config, themeColor: nextColor(config.themeColor), backgroundColor: nextColor(config.backgroundColor) })
  const drifted = renderOffline(offlineText, next)
  assert.ok(drifted.includes('<meta name="theme-color" content="' + next.themeColor + '">'))
  assert.equal(locateStyleColor(drifted, 'body', 'background', 'x').token, next.backgroundColor)
  assert.equal(locateStyleColor(drifted, 'h1', 'color', 'x').token, next.themeColor)
  assert.equal(renderOffline(drifted, next), drifted)
  // 含 & 的名称转义后写入标题，浏览器解码才与配置一致，且转义后仍幂等。
  const amp = loadBrand({ ...config, name: config.name + 'A&B' })
  const ampOffline = renderOffline(offlineText, amp)
  assert.ok(ampOffline.includes('<title>当前离线 · ' + escapeHtml(amp.title) + '</title>'))
  assert.equal(renderOffline(ampOffline, amp), ampOffline)
  // 图稿专色：内联 SVG 里的品牌色不随配置变化
  assert.equal(drifted.match(/%23164d42/g).length, offlineText.match(/%23164d42/g).length)
  // 8 位十六进制的旧值必须整令牌替换，残尾限定在 h1 声明内检查，避免误查名称等文本。
  const eightDigit = renderOffline(offlineText.replace(/(h1 \{[^}]*?color: )#[0-9a-fA-F]{3,8}/, '$1' + config.themeColor + '00'), next)
  assert.match(eightDigit, new RegExp('h1 \\{[^}]*?color: ' + next.themeColor))
  assert.doesNotMatch(eightDigit, new RegExp('h1 \\{[^}]*?color: ' + next.themeColor + '00'))
  assert.equal(locateStyleColor(eightDigit, 'h1', 'color', 'x').token, next.themeColor)
  // CSS 注释里的旧值不能顶替真实声明：真实值用第三色（必异于目标色），定位核第三色，
  // 同步只改真实声明写入目标色、注释原样保留。
  const thirdColor = nextColor(next.backgroundColor)
  const commentedBg = offlineText.replace(/(body \{[^}]*?)background: #[0-9a-fA-F]{3,8}/,
    '$1/* background: ' + config.backgroundColor + '; */ background: ' + thirdColor + ';')
  assert.equal(locateStyleColor(commentedBg, 'body', 'background', 'x').token, thirdColor)
  const commentedSynced = renderOffline(commentedBg, next)
  // 目标色按 body 作用域核定位，避免 a.primary 等其他声明的同色全页否定误报。
  assert.equal(locateStyleColor(commentedSynced, 'body', 'background', 'x').token, next.backgroundColor)
  assert.notEqual(locateStyleColor(commentedSynced, 'body', 'background', 'x').token, thirdColor)
  assert.ok(commentedSynced.includes('/* background: ' + config.backgroundColor + '; */'))
  // 尾位 f 的 6 位色值不再被空白剥离转义吞掉：#ffffff 与 #12345f 可定位、可同步、二次幂等。
  const white = offlineText.replace(/(body \{[^}]*?)background: #[0-9a-fA-F]{3,8};?/, '$1background: #ffffff;')
  assert.equal(locateStyleColor(white, 'body', 'background', 'x').token, '#ffffff')
  const whiteSynced = renderOffline(white, next)
  assert.equal(locateStyleColor(whiteSynced, 'body', 'background', 'x').token, next.backgroundColor)
  assert.equal(renderOffline(whiteSynced, next), whiteSynced)
  const fTail = offlineText.replace(/(body \{[^}]*?)background: #[0-9a-fA-F]{3,8};?/, '$1background: #12345f;')
  assert.equal(locateStyleColor(fTail, 'body', 'background', 'x').token, '#12345f')
  const fTailSynced = renderOffline(fTail, next)
  assert.equal(locateStyleColor(fTailSynced, 'body', 'background', 'x').token, next.backgroundColor)
  // 后置 background-color 与 !important 优先级覆盖都会改变实际背景，按歧义拒绝。
  const afterColor = offlineText.replace(/(body \{[^}]*?background: #[0-9a-fA-F]{3,8};)/, '$1 background-color: red;')
  assert.throws(() => locateStyleColor(afterColor, 'body', 'background', '离线页 body 背景'), /body 背景/)
  assert.throws(() => renderOffline(afterColor, next), /body 背景/)
  const importantBefore = offlineText.replace(/(body \{[^}]*?)background:/, '$1background-color: red !important; background:')
  assert.throws(() => locateStyleColor(importantBefore, 'body', 'background', '离线页 body 背景'), /body 背景/)
  const importantValue = offlineText.replace(/(body \{[^}]*?background: )#[0-9a-fA-F]{3,8};?/, '$1#ffffff !important;')
  assert.throws(() => locateStyleColor(importantValue, 'body', 'background', '离线页 body 背景'), /body 背景/)
  // background-color 不遮蔽 background：定位仍取 background，同步不动 background-color。
  const shaded = offlineText.replace(/(body \{[^}]*?)background:/, '$1background-color: #123456; background:')
  assert.equal(locateStyleColor(shaded, 'body', 'background', 'x').token, config.backgroundColor)
  assert.ok(renderOffline(shaded, next).includes('background-color: #123456; background: ' + next.backgroundColor))
  // h1 前景色与独立背景互不影响：color 后置 background-color 不构成歧义，
  // 取值替换正确且 background-color 原样保留。
  const h1AfterBg = offlineText.replace(/(h1 \{[^}]*?color: #[0-9a-fA-F]{3,8})/, '$1; background-color: ' + config.backgroundColor)
  assert.equal(locateStyleColor(h1AfterBg, 'h1', 'color', 'x').token, config.themeColor)
  const h1Synced = renderOffline(h1AfterBg, next)
  assert.ok(h1Synced.includes('color: ' + next.themeColor + '; background-color: ' + config.backgroundColor))
  // 真实重复、属性缺失、整段 style 被注释都拒绝；同规则重复属性（含关键字值）也拒绝。
  assert.throws(() => locateStyleColor(offlineText.replace('</style>', 'body { background: #123456 }\n  </style>'), 'body', 'background', '离线页 body 背景'), /body 背景/)
  assert.throws(() => locateStyleColor(offlineText.replace(/(body \{[^}]*?)background: #[0-9a-fA-F]{3,8};?/, '$1'), 'body', 'background', '离线页 body 背景'), /body 背景/)
  assert.throws(() => locateStyleColor(offlineText.replace('<style>', '<!--<style>').replace('</style>', '</style>-->'), 'body', 'background', '离线页 body 背景'), /body 背景/)
  const dupHex = offlineText.replace(/(body \{[^}]*?)background: #[0-9a-fA-F]{3,8};?/,
    '$1background: ' + config.backgroundColor + '; background: #000000;')
  assert.throws(() => locateStyleColor(dupHex, 'body', 'background', '离线页 body 背景'), /body 背景/)
  const dupKeyword = offlineText.replace(/(body \{[^}]*?)background: #[0-9a-fA-F]{3,8};?/,
    '$1background: ' + config.backgroundColor + '; background: red;')
  assert.throws(() => locateStyleColor(dupKeyword, 'body', 'background', '离线页 body 背景'), /body 背景/)
  const dupH1 = offlineText.replace(/(h1 \{[^}]*?color: )#[0-9a-fA-F]{3,8}/, '$1' + config.themeColor + '; color: red')
  assert.throws(() => locateStyleColor(dupH1, 'h1', 'color', '离线页 h1 颜色'), /h1 颜色/)
  // 关键字、空值、复合值不是可同步色值：独立计数后仍拒绝，以免误改其他样式。
  const keyword = offlineText.replace(/(body \{[^}]*?)background: #[0-9a-fA-F]{3,8};?/, '$1background: red;')
  assert.throws(() => locateStyleColor(keyword, 'body', 'background', '离线页 body 背景'), /body 背景/)
  assert.throws(() => renderOffline(keyword, next), /body 背景/)
  const emptyValue = offlineText.replace(/(body \{[^}]*?)background: #[0-9a-fA-F]{3,8};?/, '$1background:;')
  assert.throws(() => locateStyleColor(emptyValue, 'body', 'background', '离线页 body 背景'), /body 背景/)
  const compound = offlineText.replace(/(body \{[^}]*?)background: #[0-9a-fA-F]{3,8};?/, '$1background: #ffffff url(bg.png) no-repeat;')
  assert.throws(() => locateStyleColor(compound, 'body', 'background', '离线页 body 背景'), /body 背景/)
  // 属性名不区分大小写；合法相邻属性不误伤。
  const upper = offlineText.replace(/(body \{[^}]*?)background: (#[0-9a-fA-F]{3,8})/, (_m, head, value) => head + 'BACKGROUND: ' + value)
  assert.equal(locateStyleColor(upper, 'body', 'background', 'x').token, config.backgroundColor)
  const adjacent = offlineText.replace(/(body \{[^}]*?)background:/, '$1border: 0; background:')
  assert.equal(locateStyleColor(adjacent, 'body', 'background', 'x').token, config.backgroundColor)
  assert.ok(renderOffline(adjacent, next).includes('border: 0; background: ' + next.backgroundColor))
  // LF/CRLF 换行后的重复属性拒收，正常多行规则可同步。
  const lfDup = offlineText.replace(/(body \{[^}]*?)background: #[0-9a-fA-F]{3,8};?/, '$1background: ' + config.backgroundColor + ';\n background: red;')
  assert.throws(() => locateStyleColor(lfDup, 'body', 'background', '离线页 body 背景'), /body 背景/)
  const crlfDup = offlineText.replace(/(body \{[^}]*?)background: #[0-9a-fA-F]{3,8};?/, '$1background: ' + config.backgroundColor + ';\r\n background: red;')
  assert.throws(() => locateStyleColor(crlfDup, 'body', 'background', '离线页 body 背景'), /body 背景/)
  const multiline = offlineText.replace(/(body \{[^}]*?)background: (#[0-9a-fA-F]{3,8});/, (_m, head, value) => head + '\n  background: ' + value + ';')
  assert.equal(locateStyleColor(multiline, 'body', 'background', 'x').token, config.backgroundColor)
  assert.ok(renderOffline(multiline, next).includes('\n  background: ' + next.backgroundColor + ';'))
  // 锚点从当前文件动态取旧值，真实换色后不会退化为空操作；歧义锚点同样拒绝。
  assert.match(ampOffline, /<title>当前离线 · [^<]*<\/title>/)
  for (const [text, message] of [
    [offlineText.replace(/<title>当前离线 · [^<]*<\/title>/, '<title>别的页</title>'), /标题锚点/],
    [offlineText.replace('</style>', '</style><title>当前离线 · 重复</title>'), /标题锚点/],
    [offlineText.replace(/<meta name="theme-color" content="#[0-9a-fA-F]{3,8}">/, '<meta name="theme-color" content="green">'), /theme-color 锚点/],
    [offlineText.replace(/(body \{[^}]*?background: )#[0-9a-fA-F]{3,8}/, '$1背景色'), /body 背景/],
    [offlineText.replace(/(h1 \{[^}]*?color: )#[0-9a-fA-F]{3,8}/, '$1文字色'), /h1 颜色/],
    [offlineText.replace('</style>', 'h1 { color: #183c37 }\n  </style>'), /h1 颜色/],
  ]) {
    assert.throws(() => renderOffline(text, next), message)
  }
})

test('base.css 品牌变量同步只改两行，锚点缺失或歧义即报错', () => {
  const config = JSON.parse(readRepo('product.config.json'))
  const baseCss = readRepo('src/base.css')
  assert.equal(renderBaseCss(baseCss, loadBrand(config)), baseCss)
  const next = loadBrand({ ...config, themeColor: nextColor(config.themeColor), backgroundColor: nextColor(config.backgroundColor) })
  const drifted = renderBaseCss(baseCss, next)
  assert.ok(drifted.includes('  --color-brand: ' + next.themeColor + ';'))
  assert.ok(drifted.includes('  --color-background: ' + next.backgroundColor + ';'))
  assert.equal(drifted.split('\n').length, baseCss.split('\n').length)
  assert.equal(renderBaseCss(drifted, next), drifted)
  // 8 位色值整令牌替换：
  const eightDigit = renderBaseCss(baseCss.replace('  --color-brand: ' + config.themeColor + ';', '  --color-brand: ' + config.themeColor + '00;'), next)
  assert.ok(eightDigit.includes('  --color-brand: ' + next.themeColor + ';'))
  assert.doesNotMatch(eightDigit, new RegExp(next.themeColor + '00'))
  // 锚点缺失与歧义都从当前文件动态构造；行尾备注与块注释包住的声明同样无效。
  assert.throws(() => renderBaseCss(baseCss.replace('  --color-brand: ' + config.themeColor + ';', ''), next), /--color-brand 锚点/)
  assert.throws(() => renderBaseCss(baseCss.replace('  --color-background: ' + config.backgroundColor + ';', ''), next), /--color-background 锚点/)
  assert.throws(() => renderBaseCss(baseCss + '\n  --color-brand: ' + config.themeColor + ';', next), /--color-brand 锚点/)
  assert.throws(() => renderBaseCss(baseCss.replace('  --color-brand: ' + config.themeColor + ';',
    '  --color-brand: ' + config.themeColor + '; /* --color-brand: ' + config.themeColor + '; */'), next), /--color-brand 锚点/)
  assert.throws(() => renderBaseCss(baseCss.replace('  --color-brand: ' + config.themeColor + ';',
    '/*\n  --color-brand: ' + config.themeColor + ';\n*/'), next), /--color-brand 锚点/)
})

test('默认输入零改动，缓存版本沿用首版，图标字节与算法一致', () => {
  const inputs = realInputs()
  const plan = planSync(inputs)
  for (const key of ['manifest', 'offline', 'baseCss', 'sw']) assert.equal(plan[key].changed, false)
  assert.equal(plan.version, cacheDeclaration(inputs.swText).version)
  assert.match(plan.version, /^[a-z0-9]{16}$/)
  for (const [name, bytes] of Object.entries(buildIcons())) {
    assert.ok(readFileSync(repoPath('public/icons/' + name)).equals(bytes), name)
  }
})

test('sw 缓存版本声明被注释包住或尾注破坏时同步拒绝', () => {
  const inputs = realInputs()
  const { start, end } = cacheDeclaration(inputs.swText)
  const line = inputs.swText.slice(start, end)
  const prefix = '/*\n' + line + '\n*/\n'
  const edit = replacement => prefix + inputs.swText.slice(0, start) + replacement + inputs.swText.slice(end)
  const source = prefix + inputs.swText
  assert.equal(planSync({ ...inputs, swText: source }).sw.changed, false)
  const repaired = planSync({ ...inputs, swText: edit("const CACHE_VERSION = 'outdated';") })
  assert.equal(repaired.sw.changed, true)
  assert.equal(repaired.sw.text, source)
  const wrap = edit('/*\n' + line + '\n*/')
  assert.throws(() => planSync({ ...inputs, swText: wrap }), /缓存版本声明/)
  const trailing = edit(line + ' /* 旧版 */')
  assert.throws(() => planSync({ ...inputs, swText: trailing }), /缓存版本声明/)
})

test('同步按实际文字与底色检查对比度，底层仍可解析白色与尾 f', () => {
  const inputs = realInputs()
  const config = { ...inputs.config, themeColor: '#12345f', backgroundColor: '#ffffff' }
  const plan = planSync({ ...inputs, config })
  assert.equal(locateStyleColor(plan.offline.text, 'body', 'background', '背景').token, '#ffffff')
  assert.equal(locateStyleColor(plan.offline.text, 'h1', 'color', '标题').token, '#12345f')
  assert.equal(loadBrand({ ...config, themeColor: '#ffffff' }).themeColor, '#ffffff')
  for (const [patch, reason] of [
    [{ themeColor: '#ffffff' }, /离线页标题 对比度/],
    [{ themeColor: '#ffffff', backgroundColor: '#000000' }, /离线页标题 对比度/],
    [{ themeColor: '#707070' }, /品牌文字 对比度/],
    [{ backgroundColor: '#000000' }, /页面 --color-text 对比度/],
    [{ backgroundColor: '#cccccc' }, /页面 --color-muted 对比度/],
  ]) {
    assert.throws(() => planSync({ ...inputs, config: { ...config, ...patch } }), reason)
  }
  const baseCssText = inputs.baseCssText.replace(/--color-brand-accent: #\w+;/, '--color-brand-accent: #12345f;')
  assert.throws(() => planSync({ ...inputs, config, baseCssText }), /品牌横幅 对比度/)
})

test('改名正例在对比度临界色和候选色下仍能换成不同的可读配色', () => {
  const { config, baseCssText, offlineText } = realInputs()
  for (const themeColor of ['#64648a', '#12345f']) {
    const base = { ...config, themeColor, backgroundColor: '#ffffff' }
    checkContrast(base, baseCssText, offlineText)
    const next = driftBrand(base)
    assert.notEqual(next.themeColor, base.themeColor)
    assert.notEqual(next.backgroundColor, base.backgroundColor)
    checkContrast(next, baseCssText, offlineText)
  }
})

test('对比度校验拒绝额外的变量覆盖，忽略注释中的示例', () => {
  const inputs = realInputs()
  const append = rule => planSync({ ...inputs, baseCssText: inputs.baseCssText + '\n' + rule })
  const rule = ':root { --color-muted: ' + inputs.config.backgroundColor + ' }'
  assert.throws(() => append(rule), /唯一的 --color-muted/)
  assert.throws(() => append(':root{color:red;--color-text/**/ :var(--color-background)}'), /唯一的 --color-text/)
  assert.throws(() => append(':root{\r\n\t--color-brand : white !important;}'), /唯一的 --color-brand/)
  assert.equal(append('/* ' + rule + ' */').baseCss.changed, false)
})

test('SW 只改顶层有效声明，忽略注释和模板，保持 CRLF 并可重复盖章', () => {
  const line = "const CACHE_VERSION = 'previous';"
  const sample = ['/*', line, '*/', '// ' + line, 'const example = `', line, '`;'].join('\r\n')
  const source = sample + '\r\n' + line + '\r\n'
  const expected = sample + "\r\nconst CACHE_VERSION = 'updated';\r\n"
  assert.equal(cacheDeclaration(source).version, 'previous')
  assert.equal(stampCacheVersion(source, 'updated'), expected)
  assert.equal(stampCacheVersion(expected, 'updated'), expected)
  const plan = planSync({ ...realInputs(), swText: source })
  assert.equal(plan.sw.text, expected.replace('updated', plan.version))
  for (const invalid of [sample, line + '\n' + line, line + ' // comment', 'function f(){\n' + line + '\n}',
    line.replace('previous', ''), line.replace('previous', 'bad value'), line.replace('previous', 'a'.repeat(65))]) {
    assert.throws(() => cacheDeclaration(invalid), /缓存版本声明/)
    assert.throws(() => stampCacheVersion(invalid, 'updated'), /缓存版本声明/)
  }
  assert.throws(() => stampCacheVersion(source, 'bad value'), /标识非法/)
})

test('图标生成遇到重复声明时连输出目录也不创建', t => {
  const originalRead = readFileSync
  const swFile = 'duplicate-sw.js'
  const invalid = "const CACHE_VERSION = 'previous';\r\n".repeat(2)
  // 不在源码目录创建夹具，避免并行清单测试看到临时文件。
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })
  t.mock.method(fs, 'readFileSync', (file, ...args) => file === swFile ? invalid : originalRead(file, ...args))
  const mkdir = t.mock.method(fs, 'mkdirSync', () => {})
  const write = t.mock.method(fs, 'writeFileSync', () => {})
  syncBuiltinESMExports()
  assert.throws(() => writeIcons('icons', { swFile }), /缓存版本声明/)
  assert.equal(mkdir.mock.callCount(), 0)
  assert.equal(write.mock.callCount(), 0)
})

test('改名与非默认色后计划完整自洽且二次计划幂等', () => {
  const inputs = realInputs()
  const next = driftBrand(inputs.config)
  assert.notEqual(next.themeColor, inputs.config.themeColor)
  assert.notEqual(next.backgroundColor, inputs.config.backgroundColor)
  const driftedConfig = { ...inputs.config, name: next.name, examYear: next.examYear, themeColor: next.themeColor, backgroundColor: next.backgroundColor }
  const first = planSync({ ...inputs, config: driftedConfig })
  // 目标必异于真实配置，四个目标必须全部产生变化。
  for (const key of ['manifest', 'offline', 'baseCss', 'sw']) assert.equal(first[key].changed, true)
  assert.equal(first.manifest.text.includes('"name": ' + JSON.stringify(next.title)), true)
  assert.ok(first.offline.text.includes('<title>当前离线 · ' + escapeHtml(next.title) + '</title>'))
  assert.ok(first.baseCss.text.includes('  --color-brand: ' + next.themeColor + ';'))
  assert.ok(first.baseCss.text.includes('  --color-background: ' + next.backgroundColor + ';'))
  assert.equal(first.version, computeCacheVersion(first.manifest.text, buildIcons(), first.offline.text))
  assert.equal(first.sw.text.includes("const CACHE_VERSION = '" + first.version + "';"), true)
  assert.equal(cacheDeclaration(first.sw.text).version, first.version)
  const written = {
    config: driftedConfig,
    manifestText: first.manifest.text,
    offlineText: first.offline.text,
    baseCssText: first.baseCss.text,
    swText: first.sw.text,
  }
  const second = planSync(written)
  for (const key of ['manifest', 'offline', 'baseCss', 'sw']) {
    assert.equal(second[key].changed, false)
    assert.equal(second[key].text, first[key].text)
  }
})
