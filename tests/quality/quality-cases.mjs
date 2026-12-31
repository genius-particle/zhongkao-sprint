import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { test } from 'node:test'
import { checkBrand } from '../../scripts/app-check.mjs'
import { planSync } from '../../scripts/brand-sync.mjs'
import { cacheDeclaration } from '../../scripts/generate-pwa-icons.mjs'
import { checkBudget, measure } from '../../scripts/bundle-budget.mjs'
import { checkSources, checkRouteImports, checkRoutes, readSource, sources } from '../../scripts/source-check.mjs'
import { verifyHosts } from '../../scripts/browser/dual-host.mjs'

test('双宿主只接受两个不同的十进制端口，子进程失败时不输出页面内容', () => {
  const args = ['--node-port', '4317', '--worker-port', '4328']
  const calls = []
  verifyHosts(args, (_, argv) => {
    calls.push(argv.at(-1))
    return { status: 0 }
  })
  assert.deepEqual(calls, ['4317', '4328'])
  for (const value of ['', '0', '65536', '01', '1.0', '2e3', ' 123', '4317', '123/path', '123\n']) {
    assert.throws(() => verifyHosts([...args.slice(0, 3), value], assert.fail), /端口/)
  }
  assert.throws(() => verifyHosts(args.slice(0, 2), assert.fail), /用法/)
  assert.throws(() => verifyHosts([...args, 'extra'], assert.fail), /用法/)
  for (const failed of calls) {
    assert.throws(() => verifyHosts(args, (_, argv) => ({
      status: argv.at(-1) === failed ? 1 : 0, stderr: 'private',
    })), err => err.message.includes(failed) && !err.message.includes('private'))
  }
})

test('预算覆盖 Worker 分块、静态依赖、异步包和离线资源，缺产物即失败', () => {
  const vite = {
    main: { file: 'main.js', isEntry: true, imports: ['shared'], dynamicImports: ['lazy'] },
    shared: { file: 'shared.js', css: ['main.css'] },
    lazy: { file: 'lazy.js', imports: ['shared'] },
  }
  const files = {
    'worker.config.json': JSON.stringify({ manifest: { mainModule: 'entry.js', modules: {} } }),
    'assets/.vite/manifest.json': JSON.stringify(vite),
    'bundle/entry.js': 'a', 'bundle/chunk.js': 'a',
    'assets/main.js': 'a', 'assets/shared.js': 'a', 'assets/main.css': 'a', 'assets/lazy.js': 'a',
    'assets/offline.html': 'a', 'assets/sw.js': 'a', 'assets/manifest.webmanifest': 'a',
  }
  function run(data) {
    return measure(path => {
      assert.ok(Object.hasOwn(data, path), path)
      return data[path]
    }, ['entry.js', 'chunk.js'])
  }
  const sizes = run(files)
  assert.deepEqual(sizes, { worker: 42, initial: 63, client: 84, offline: 63 })
  checkBudget(sizes)
  for (const name of Object.keys(sizes)) assert.throws(() => checkBudget({ ...sizes, [name]: 1e8 }), /预算/)
  for (const path of Object.keys(files)) {
    const copy = { ...files }
    delete copy[path]
    assert.throws(() => run(copy))
  }
  for (const manifest of [{}, { main: vite.main }, { main: { isEntry: true, file: '../escape.js' } }]) {
    assert.throws(() => run({ ...files, 'assets/.vite/manifest.json': JSON.stringify(manifest) }))
  }
})

test('入口和异步 assets 中的 JS、CSS 必须存在并按路径去重，排除字体和图片', () => {
  const vite = {
    main: {
      file: 'main.js', isEntry: true, dynamicImports: ['lazy'], css: ['main.css'],
      assets: ['base.css', 'main.css', 'main.js', 'extra.mjs', 'font.woff2', 'logo.png'],
    },
    base: { file: 'base.css' },
    lazy: { file: 'lazy.js', assets: ['base.css', 'lazy.css', 'lazy.css', 'extra.js'] },
  }
  const files = {
    'worker.config.json': JSON.stringify({ manifest: { mainModule: 'entry.js', modules: {} } }),
    'assets/.vite/manifest.json': JSON.stringify(vite),
    'bundle/entry.js': 'a', 'assets/offline.html': 'a', 'assets/sw.js': 'a', 'assets/manifest.webmanifest': 'a',
    'assets/main.js': 'a', 'assets/main.css': 'a', 'assets/base.css': 'a', 'assets/extra.mjs': 'a',
    'assets/lazy.js': 'a', 'assets/lazy.css': 'a', 'assets/extra.js': 'a',
    'assets/font.woff2': 'a', 'assets/logo.png': 'a',
  }
  const run = missing => measure(path => {
    if (path === missing) throw new Error('缺失 ' + path)
    return files[path]
  }, ['entry.js'])
  assert.deepEqual(run(), { worker: 21, initial: 84, client: 147, offline: 63 })
  for (const file of ['base.css', 'extra.mjs', 'lazy.css', 'extra.js']) {
    assert.throws(() => run('assets/' + file), { message: '缺失 assets/' + file })
  }
})

function check(files) {
  checkSources(new Set(Object.keys(files)), name => files[name])
}

test('按语法读取导入、转出、动态导入、require，忽略示例和注释', () => {
  const app = { 'src/page.tsx': "import /* note */ '../shared/a.js'" }
  check({ ...app, 'shared/a.ts': "/* import 'node:fs' */ const sample = \"require('path')\"" })
  for (const edge of [
    "import /* comment */ 'node:fs'", "export * from 'fs/promises'", "import('node:net')",
    "require('path')", "import fs = require('fs')", "import(" + '\x60os\x60' + ")",
  ]) assert.throws(() => check({ ...app, 'shared/a.ts': edge }), /page.tsx → shared\/a.ts → /)
  assert.throws(() => check({ ...app, 'shared/a.ts': 'import(name)' }), /动态模块名/)
  assert.throws(() => check(app), /无法解析/)
})

test('循环依赖可终止，禁止跨到脚本、测试或服务端', () => {
  const app = { 'src/ui.ts': "import '../shared/a'", 'shared/a.ts': "import '../src/ui'" }
  check(app)
  for (const path of ['scripts/build.ts', 'tests/unit.ts', 'src/server.ts']) {
    assert.throws(() => check({ ...app, 'shared/a.ts': "import '../" + path + "'", [path]: '' }), /shared\/a.ts → /)
  }
})

test('同名模块必须写明路径，显式路径只检查指定的文件', () => {
  for (const base of ['shared/unit', 'shared/unit/index']) {
    const files = { [base + '.ts']: '', [base + '.js']: "import 'node:fs'" }
    const run = path => check({ ...files, 'src/page.tsx': "import '../" + path + "'" })
    assert.throws(() => run('shared/unit'), /歧义.*\.ts.*\.js/)
    run(base + '.ts')
    assert.throws(() => run(base + '.js'), /node:fs/)
  }
})

test('仅 Worker 可通过已有的课件适配器使用 node:crypto', () => {
  const adapter = 'shared/lessons/legacy-lessons.mjs'
  const load = "import '../" + adapter + "'"
  const worker = { 'src/server.ts': load, [adapter]: "import {createHash} from 'node:crypto'" }
  check(worker)
  assert.throws(() => check({ ...worker, 'src/browser.ts': load }), /node:crypto/)
  assert.throws(() => check({ ...worker, [adapter]: "import 'node:path'" }), /node:path/)
  assert.throws(() => check({ ...worker, [adapter]: "import { randomBytes } from 'node:crypto'" }), /createHash/)
  assert.throws(() => check({ 'src/server.ts': "import 'node:crypto'" }), /node:crypto/)
})

test('只放行根配置，发现新增目录的错位测试', () => {
  check({ 'vite.config.ts': '', 'cloudflare.config.ts': '', 'tests/unit.spec.ts': '' })
  for (const path of ['job.ts', 'job.mts', 'job.cts', 'job.js', 'job.mjs']) {
    assert.throws(() => check({ [path]: '' }), /根目录/)
  }
  for (const path of ['new/a.test.js', 'other/a.spec.mjs', 'src/test.ts', 'x/__tests__/a.tsx']) {
    assert.throws(() => check({ [path]: '' }), /测试位置/)
  }
})

test('生成树必须和路由文件双向对应', () => {
  const names = new Set(['src/routes/item.$id.tsx'])
  const tree = "import {Route} from './routes/item.$id'"
  checkRouteImports(names, tree)
  assert.throws(() => checkRouteImports(names, '// ' + tree), /缺少/)
  assert.throws(() => checkRouteImports(new Set(), tree), /多余/)
})

test('只读重生成能识别保留全部导入却丢失根挂载或类型声明的真实路由树', async () => {
  const names = new Set(sources('src/routes/'))
  const path = new URL('../../src/routeTree.gen.ts', import.meta.url)
  const before = statSync(path, { bigint: true }).mtimeNs
  const tree = readSource('src/routeTree.gen.ts')
  const script = JSON.parse(readSource('package.json')).scripts['routes:check']
  assert.equal(script, 'node scripts/source-check.mjs')
  assert.match(execFileSync(process.execPath, ['scripts/source-check.mjs'], { encoding: 'utf8' }), /生成结果一致/)
  await checkRoutes(names, tree)
  for (const changed of [
    tree.replace('._addFileChildren(rootRouteChildren)', '._addFileChildren({})'),
    tree.replace('ssr: true', 'ssr: false'),
  ]) {
    assert.notEqual(changed, tree)
    await assert.rejects(checkRoutes(names, changed), /生成结果不一致/)
  }
  assert.equal(readSource('src/routeTree.gen.ts'), tree)
  assert.equal(statSync(path, { bigint: true }).mtimeNs, before)
})

test('配置、标题、离线页及 PWA 必须一致', () => {
  checkBrand(readSource)
  const config = JSON.parse(readSource('product.config.json'))
  const manifest = JSON.parse(readSource('public/manifest.webmanifest'))
  const sw = readSource('public/sw.js')
  const { start, end, version } = cacheDeclaration(sw)
  const line = sw.slice(start, end)
  const example = '/*\n' + line + '\n*/\n'
  const editSw = replacement => text => example + text.slice(0, start) + replacement + text.slice(end)
  checkBrand(path => path === 'public/sw.js' ? example + sw : readSource(path))
  // 必异值：色值末位十六进制加一（toString(16) 保证单字符）、版本末位取反、名称追加「旧」，
  // 保证注入值必然不同于当前真实值，真实配置换成任何色（含示例色）后负例都不会退化为空操作。
  const otherColor = color => {
    const digits = color.slice(1).split('')
    digits[5] = ((parseInt(digits[5], 16) + 1) % 16).toString(16)
    return '#' + digits.join('')
  }
  const themeDrift = otherColor(config.themeColor)
  const bgDrift = otherColor(config.backgroundColor)
  const versionDrift = version.slice(0, -1) + (version.at(-1) === '0' ? '1' : '0')
  // 注入后的 JSON 必须仍可解析（负例测漂移而非解析错误），异常原因必须落在预期断言上。
  const drift = (file, build, message) => {
    const text = build(readSource(file))
    if (/\.(json|webmanifest)$/.test(file)) assert.doesNotThrow(() => JSON.parse(text), file + ' 负例产生非法 JSON')
    assert.throws(() => checkBrand(path => path === file ? text : readSource(path)), message, file)
  }
  drift('src/routes/__root.tsx', text => text.replace('{ title }', "{ title: 'old' }"), /页面标题/)
  drift('src/routes/__root.tsx', text => text.replace('shared/product-title.mjs', 'shared/other.mjs'), /标题函数/)
  drift('src/routes/__root.tsx', text => text.replace('productTitle(product.name, product.examYear)', 'product.name'), /不一致 标题/)
  drift('src/base.css', text => text.replace(/--color-muted: #\w+;/, '--color-muted: ' + config.backgroundColor + ';'), /对比度/)
  drift('src/routes/__root.tsx', text => text.replace('product.examYear', String(config.examYear - 1)), /不一致 标题/)
  drift('src/routes/__root.tsx', text => text.replace('content: product.themeColor', "content: '" + themeDrift + "'"), /主题色/)
  // 字符串字面量 'product.themeColor' 不是读配置，AST 校验必须拒绝。
  drift('src/routes/__root.tsx', text => text.replace('content: product.themeColor', "content: 'product.themeColor'"), /主题色/)
  drift('src/routes/__root.tsx', text => text.replace('/manifest.webmanifest', '/old'), /清单链接/)
  drift('public/offline.html', text => text.replace(/<title>当前离线 · [^<]*<\/title>/, '<title>旧标题</title>'), /离线页标题/)
  drift('public/offline.html', text => text.replace(/<title>([^<]*)<\/title>/, '<title>$1&amp;</title>'), /离线页标题/)
  drift('public/offline.html', text => text.replace(/(<meta name="theme-color" content=")#[0-9a-fA-F]{3,8}(")/, '$1' + themeDrift + '$2'), /离线页主题色/)
  drift('public/offline.html', text => text.replace(/(h1 \{[^}]*?color: )#[0-9a-fA-F]{3,8}/, '$1' + themeDrift), /h1 品牌色/)
  // 8 位十六进制只换前六位留下的残尾必须被完整令牌校验拒绝。
  drift('public/offline.html', text => text.replace(/(h1 \{[^}]*?color: )#[0-9a-fA-F]{3,8}/, '$1' + config.themeColor + '00'), /h1 品牌色/)
  drift('public/offline.html', text => text.replace(/(body \{[^}]*?background: )#[0-9a-fA-F]{3,8}/, '$1' + bgDrift), /离线页背景色/)
  drift('public/offline.html', text => text.replace(/(body \{[^}]*?background: )#[0-9a-fA-F]{3,8}/, '$1' + config.backgroundColor + '00'), /离线页背景色/)
  // 注释里的旧值不能遮住真实声明的漂移；注释在前、真实值在后也必须取真实值；
  // 真实值用必异 bgDrift 而非写死黑色，避免与黑背景、白色、尾 f 色值断言相撞。
  drift('public/offline.html', text => text.replace(/(body \{[^}]*?background: )#[0-9a-fA-F]{3,8}/,
    '$1' + bgDrift + '; /* background: ' + config.backgroundColor + ' */'), /离线页背景色/)
  drift('public/offline.html', text => text.replace(/(body \{[^}]*?)background: #[0-9a-fA-F]{3,8}/,
    '$1/* background: ' + config.backgroundColor + '; */ background: ' + bgDrift + ';'), /离线页背景色/)
  // 后置 background-color 会覆盖 background 简写的颜色分量，按歧义拒绝。
  drift('public/offline.html', text => text.replace(/(body \{[^}]*?background: #[0-9a-fA-F]{3,8};)/,
    '$1 background-color: ' + bgDrift + ';'), /判定歧义/)
  const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // 按键名定位 JSON 字段键值对，容忍冒号前空白差异；回回调替换，值含 $& 不会被展开。
  const driftField = (key, current, next) => text => text.replace(
    new RegExp('("' + key + '"\\s*:\\s*)' + escapeRegex(JSON.stringify(current))),
    (_match, head) => head + JSON.stringify(next))
  drift('public/manifest.webmanifest', driftField('name', manifest.name, manifest.name + '旧'), /清单名称/)
  drift('public/manifest.webmanifest', driftField('short_name', manifest.short_name, manifest.short_name + '旧'), /清单短名/)
  drift('public/manifest.webmanifest', driftField('theme_color', manifest.theme_color, themeDrift), /清单主题色/)
  drift('public/manifest.webmanifest', driftField('background_color', manifest.background_color, bgDrift), /清单背景色/)
  drift('src/base.css', text => text.replace('  --color-brand: ' + config.themeColor + ';', '  --color-brand: ' + themeDrift + ';'), /base\.css --color-brand/)
  drift('src/base.css', text => text.replace('  --color-background: ' + config.backgroundColor + ';', '  --color-background: ' + bgDrift + ';'), /base\.css --color-background/)
  // 行尾备注与块注释包住的声明都无效，注释里的旧值不能顶替声明。
  drift('src/base.css', text => text.replace('  --color-brand: ' + config.themeColor + ';',
    '  --color-brand: ' + themeDrift + '; /* --color-brand: ' + config.themeColor + '; */'), /base\.css --color-brand/)
  drift('src/base.css', text => text.replace('  --color-brand: ' + config.themeColor + ';',
    '/*\n  --color-brand: ' + config.themeColor + ';\n*/'), /base\.css --color-brand/)
  drift('product.config.json', driftField('themeColor', config.themeColor, 'green'), /主题色/)
  drift('product.config.json', driftField('themeColor', config.themeColor, themeDrift), /清单主题色/)
  drift('product.config.json', driftField('backgroundColor', config.backgroundColor, bgDrift), /清单背景色/)
  drift('src/base.css', text => text + '\n:root { --color-muted: ' + config.backgroundColor + ' }', /唯一的 --color-muted/)
  drift('public/sw.js', editSw(line.replace(version, versionDrift)), /缓存版本与清单/)
  drift('public/manifest.webmanifest', text => text + '\n', /缓存版本/)
  // 声明行缺失、尾注破坏或块注释包住都必须报缺失，不接受残缺声明。
  drift('public/sw.js', editSw(''), /缓存版本声明/)
  drift('public/sw.js', editSw(line + ' /* ' + line + ' */'), /缓存版本声明/)
  drift('public/sw.js', editSw('/*\n' + line + '\n*/'), /缓存版本声明/)
})

test('改名与非默认色按同步计划写入后跨文件自洽', () => {
  const base = JSON.parse(readSource('product.config.json'))
  // 覆盖 &、$& 与 U+2028，颜色从对比度有余量的候选中分别选取必异值。
  const config = {
    ...base,
    name: base.name + 'A&B\u2028$&派', examYear: base.examYear + 1,
    themeColor: base.themeColor === '#12345f' ? '#164d42' : '#12345f',
    backgroundColor: base.backgroundColor === '#ffffff' ? '#f5f6f0' : '#ffffff',
  }
  assert.notEqual(config.themeColor, base.themeColor)
  assert.notEqual(config.backgroundColor, base.backgroundColor)
  const plan = planSync({
    config,
    manifestText: readSource('public/manifest.webmanifest'),
    offlineText: readSource('public/offline.html'),
    baseCssText: readSource('src/base.css'),
    swText: readSource('public/sw.js'),
  })
  const files = {
    'product.config.json': JSON.stringify(config),
    'public/manifest.webmanifest': plan.manifest.text,
    'public/offline.html': plan.offline.text,
    'src/base.css': plan.baseCss.text,
    'public/sw.js': plan.sw.text,
  }
  checkBrand(path => path in files ? files[path] : readSource(path))
  // 含 & 的名称未转义直接写进标题时必须被拒绝（浏览器解码后与配置不一致）。
  const rawOffline = plan.offline.text.replace(/<title>当前离线 · ([^<]*)<\/title>/,
    (_match, inner) => '<title>当前离线 · ' + inner.replace('&amp;', '&') + '</title>')
  assert.notEqual(rawOffline, plan.offline.text)
  assert.throws(() => checkBrand(path => path === 'public/offline.html' ? rawOffline : path in files ? files[path] : readSource(path)), /离线页标题/)
})
