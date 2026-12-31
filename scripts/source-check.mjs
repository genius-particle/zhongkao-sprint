import { readdirSync, readFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { join, posix } from 'node:path'
import ts from 'typescript'
import { repoRoot } from './paths.mjs'

const code = /\.[cm]?[jt]sx?$/i
const configs = new Set(['cloudflare.config.ts', 'vite.config.ts'])

export function sources(dir = '') {
  const paths = []
  for (const entry of readdirSync(join(repoRoot, dir), { withFileTypes: true })) {
    if (['.git', '.local', '.cloudflare', '.tanstack', 'node_modules'].includes(entry.name)) continue
    const name = dir + entry.name
    if (entry.isDirectory()) paths.push(...sources(name + '/'))
    else if (code.test(name)) paths.push(name)
  }
  return paths
}

function parse(path, text) {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest)
  if (file.parseDiagnostics.length) throw new Error(path + ' 无法解析')
  return file
}

function dependencies(file) {
  const edges = []
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) {
        const spec = node.moduleSpecifier.text
        if (file.fileName === 'shared/lessons/legacy-lessons.mjs' && spec === 'node:crypto') {
          const clause = node.importClause
          const bindings = clause?.namedBindings
          if (clause?.name || !bindings || !ts.isNamedImports(bindings) || bindings.elements.length !== 1 ||
              (bindings.elements[0].propertyName ?? bindings.elements[0].name).text !== 'createHash') {
            throw new Error('仅允许导入 node:crypto 的 createHash')
          }
          edges.push({ spec, legacyHash: true })
        } else edges.push({ spec })
      }
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      edges.push({ spec: node.argument.literal.text })
    } else if (ts.isExternalModuleReference(node)) {
      edges.push({ spec: node.expression.text })
    } else if (ts.isCallExpression(node) && (
      node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === 'require')
    )) {
      const arg = node.arguments[0]
      if (!arg || !ts.isStringLiteralLike(arg)) throw new Error(file.fileName + ' 动态模块名不可检查')
      edges.push({ spec: arg.text })
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return edges
}

function resolveLocal(from, spec, names) {
  const path = posix.join(spec.startsWith('/') ? '.' : posix.dirname(from), spec.split(/[?#]/)[0])
  if (names.has(path)) return path
  const base = path.replace(/\.[cm]?jsx?$/, '')
  const matches = []
  for (const ext of ['.ts', '.tsx', '.mts', '.cts', '.mjs', '.js', '.jsx', '.cjs']) {
    for (const candidate of [base + ext, base + '/index' + ext]) {
      if (names.has(candidate)) matches.push(candidate)
    }
  }
  if (matches.length > 1) throw new Error(from + ' 导入 ' + spec + ' 有歧义，请写明完整路径：' + matches.join('、'))
  if (matches.length) return matches[0]
  if (/\.(css|json|svg|png)$/.test(path)) return
  throw new Error(from + ' 无法解析 ' + spec)
}

export function checkSources(names, read) {
  for (const name of names) {
    if (!name.includes('/') && !configs.has(name)) throw new Error('根目录脚本 ' + name)
    if (!name.startsWith('tests/') && /(?:^|[/.])(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)(?:__tests__|tests?)\/|(?:^|\/)test-/i.test(name)) {
      throw new Error('测试位置 ' + name)
    }
  }
  const graph = new Map()
  for (const worker of [false, true]) {
    const seen = new Set()
    function walk(path, chain) {
      if (seen.has(path)) return
      seen.add(path)
      const trace = [...chain, path]
      if (/^(scripts|tests)\//.test(path) || (!worker && path === 'src/server.ts')) {
        throw new Error(trace.join(' → '))
      }
      if (!graph.has(path)) graph.set(path, dependencies(parse(path, read(path))))
      for (const { spec, legacyHash } of graph.get(path)) {
        if (isBuiltin(spec) || spec.startsWith('node:')) {
          if (worker && legacyHash) continue
          throw new Error([...trace, spec].join(' → '))
        }
        if (spec.startsWith('.') || spec.startsWith('/')) {
          const target = resolveLocal(path, spec, names)
          if (target) walk(target, trace)
        }
      }
    }
    for (const name of names) {
      if (name.startsWith('src/') && worker === (name === 'src/server.ts')) walk(name, [])
    }
  }
}

export function checkRouteImports(names, text) {
  const routes = new Set([...names].filter(n => n.startsWith('src/routes/')).map(n => n.replace(code, '')))
  const tree = parse('src/routeTree.gen.ts', text)
  for (const node of tree.statements) {
    if (!ts.isImportDeclaration(node)) continue
    const path = node.moduleSpecifier.text
    if (path.startsWith('./routes/') && !routes.delete('src/' + path.slice(2))) throw new Error('多余路由 ' + path)
  }
  if (routes.size) throw new Error('路由树缺少 ' + [...routes].join(', '))
}

export const readSource = path => readFileSync(join(repoRoot, path), 'utf8')

export async function checkRoutes(names, text) {
  checkRouteImports(names, text)
  const { checkGeneratedTree } = await import('./lib/route-tree.mjs')
  await checkGeneratedTree(text)
}

if (import.meta.main) {
  await checkRoutes(new Set(sources('src/routes/')), readSource('src/routeTree.gen.ts'))
  console.log('路由树与 TanStack 生成结果一致')
}
