import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { buildIcons, cacheDeclaration, computeCacheVersion } from './generate-pwa-icons.mjs'
import { checkContrast, escapeHtml, loadBrand, locateStyleColor, maskComments } from './brand-sync.mjs'
import { checkRoutes, checkSources, readSource, sources } from './source-check.mjs'

// 文件里的色值可能是 3-8 位十六进制，只认完整令牌才算配置色，避免前六位前缀误判。
const cssColor = '#[0-9a-fA-F]{3,8}'

export function checkBrand(read) {
  const brand = loadBrand(JSON.parse(read('product.config.json')))
  const { name, themeColor, backgroundColor, title } = brand
  const manifestText = read('public/manifest.webmanifest')
  const manifest = JSON.parse(manifestText)
  assert.equal(manifest.name, title, '清单名称与产品配置不一致')
  assert.equal(manifest.short_name, name, '清单短名与产品配置不一致')
  assert.equal(manifest.start_url, '/today')
  assert.equal(manifest.scope, '/')
  assert.equal(manifest.theme_color, themeColor, '清单主题色与产品配置不一致')
  assert.equal(manifest.background_color, backgroundColor, '清单背景色与产品配置不一致')

  const offline = read('public/offline.html')
  // 名称里的 & 写入 HTML 必须转义；[^<]* 与同步一致，标题含 U+2028 行分隔符也能定位。
  assert.equal(offline.match(/<title>([^<]*)<\/title>/)?.[1], '当前离线 · ' + escapeHtml(title), '离线页标题与产品配置不一致')
  assert.equal(offline.match(new RegExp('<meta name="theme-color" content="(' + cssColor + ')">'))?.[1], themeColor, '离线页主题色与产品配置不一致')
  // body 背景与 h1 颜色按唯一 style 块、选择器与完整属性名定位：注释里的旧值、background-color 遮蔽、重复或缺失都判漂移。
  assert.equal(locateStyleColor(offline, 'body', 'background', '离线页 body 背景').token, backgroundColor, '离线页背景色与产品配置不一致')
  assert.equal(locateStyleColor(offline, 'h1', 'color', '离线页 h1 颜色').token, themeColor, '离线页 h1 品牌色与产品配置不一致')

  const baseCss = read('src/base.css')
  const maskedCss = maskComments(baseCss)
  // 必须是完整独立声明行：块注释包住、行尾备注或 8 位色值都算漂移，判定与 brand-sync 共用 maskComments。
  for (const [token, color] of [['--color-brand', themeColor], ['--color-background', backgroundColor]]) {
    const lines = maskedCss.match(new RegExp('^  ' + token + ': (' + cssColor + ');$', 'gm')) ?? []
    assert.equal(lines.length, 1, 'base.css ' + token + ' 声明缺失或有歧义')
    assert.equal(lines[0], '  ' + token + ': ' + color + ';', 'base.css ' + token + ' 声明与产品配置不一致')
  }

  checkContrast(brand, baseCss, offline)
  // 对照 PWA 版本机制：清单、离线页或任一图标变化都必须重算并写入 sw.js 的 CACHE_VERSION。
  const swText = read('public/sw.js')
  const version = computeCacheVersion(manifestText, buildIcons(), offline)
  assert.equal(cacheDeclaration(swText).version, version, 'sw.js 缓存版本与清单、离线页或图标不一致')

  const file = ts.createSourceFile('__root.tsx', read('src/routes/__root.tsx'), ts.ScriptTarget.Latest, true)
  const checks = new Set(['配置', '标题', '标题函数', '页面标题', '清单链接', '主题色'])
  function visit(node) {
    if (ts.isImportDeclaration(node) && node.moduleSpecifier.text === '../../product.config.json' &&
        node.importClause?.name?.text === 'product') checks.delete('配置')
    if (ts.isImportDeclaration(node) && node.moduleSpecifier.text === '../../shared/product-title.mjs') {
      const bindings = node.importClause?.namedBindings
      if (bindings && ts.isNamedImports(bindings) && bindings.elements.some(p =>
        !p.propertyName && p.name.text === 'productTitle' && !p.isTypeOnly && !node.importClause.isTypeOnly)) checks.delete('标题函数')
    }
    if (ts.isVariableDeclaration(node) && node.name.getText() === 'title' &&
        /^productTitle\(product\.name,\s*product\.examYear\)$/.test(node.initializer?.getText())) checks.delete('标题')
    if (ts.isPropertyAssignment(node) && ts.isArrayLiteralExpression(node.initializer)) {
      for (const entry of node.initializer.elements) {
        if (!ts.isObjectLiteralExpression(entry)) continue
        // 字符串字面量去引号，其余（如 product.themeColor）取原文，保证页面标题和主题色必须读自配置。
        const values = Object.fromEntries(entry.properties.map(p => {
          const init = p.initializer
          return [p.name?.getText(), init && ts.isStringLiteral(init) ? init.text : init?.getText()]
        }))
        if (node.name.getText() === 'meta') {
          if (entry.properties.some(p => ts.isShorthandPropertyAssignment(p) && p.name.text === 'title')) checks.delete('页面标题')
          // 主题色必须是真正的属性访问 product.themeColor；字符串字面量 'product.themeColor' 不算读配置。
          const content = entry.properties.find(p => p.name?.getText() === 'content')?.initializer
          if (values.name === 'theme-color' && content && ts.isPropertyAccessExpression(content) &&
              content.expression.getText() === 'product' && content.name.text === 'themeColor') checks.delete('主题色')
        }
        if (node.name.getText() === 'links' && values.rel === 'manifest' && values.href === '/manifest.webmanifest'
          && values.crossOrigin === 'use-credentials') checks.delete('清单链接')
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  assert.equal(checks.size, 0, '根路由与产品配置不一致 ' + [...checks].join(', '))
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const names = new Set(sources())
  checkSources(names, readSource)
  await checkRoutes(names, readSource('src/routeTree.gen.ts'))
  checkBrand(readSource)
  console.log('源码边界、目录、路由树和产品标题检查通过')
}
