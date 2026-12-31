import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { splitExamBytes } from './lib/exam-pack.mjs'
import { repoPath } from './paths.mjs'

const limits = { worker: 800000, initial: 330000, client: 350000, offline: 5000 }

export function measure(read, bundleFiles) {
  const sizes = new Map()
  let examGzip = 0
  function size(path) {
    if (!sizes.has(path)) {
      const data = read(path)
      if (!data.length) throw new Error('空产物 ' + path)
      const split = path.startsWith('bundle/') ? splitExamBytes(data) : null
      if (split) {
        if (examGzip) throw new Error('Worker 重复嵌入真题')
        examGzip = gzipSync(split.content).length
      }
      sizes.set(path, gzipSync(split?.code ?? data).length)
    }
    return sizes.get(path)
  }
  function asset(dir, file) {
    if (typeof file !== 'string' || !file || file.includes('\\') || file.includes(':') ||
        file.startsWith('/') || file.split('/').includes('..')) throw new Error('产物路径无效')
    return dir + '/' + file
  }
  function total(paths) {
    let bytes = 0
    for (const path of paths) bytes += size(path)
    return bytes
  }

  const { manifest } = JSON.parse(read('worker.config.json'))
  if (!manifest?.mainModule || !manifest.modules) throw new Error('缺少 Worker 清单')
  // Cloudflare's partial manifest only names the entry and additional modules.
  const modules = new Set(bundleFiles.filter(name => /\.(m?js|cjs|wasm)$/.test(name)))
  for (const file of Object.keys(manifest.modules)) modules.add(file)
  modules.add(manifest.mainModule)
  const worker = total([...modules].map(file => asset('bundle', file)))

  const vite = JSON.parse(read('assets/.vite/manifest.json'))
  const entries = Object.keys(vite).filter(key => vite[key].isEntry && /\.m?js$/.test(vite[key].file))
  if (!entries.length) throw new Error('缺少客户端入口')
  const seen = new Set()
  const files = new Set()
  const isCode = file => /\.(m?js|css)$/.test(file)
  function include(key) {
    if (seen.has(key)) return
    seen.add(key)
    if (!Object.hasOwn(vite, key)) throw new Error('清单缺少模块 ' + key)
    const chunk = vite[key]
    // Vite lists styles imported with ?url under assets, alongside fonts and images.
    const codeAssets = (chunk.assets ?? []).filter(isCode)
    for (const file of [chunk.file, ...(chunk.css ?? []), ...codeAssets]) {
      const path = asset('assets', file)
      if (isCode(file)) files.add(path)
      else size(path)
    }
    for (const ref of chunk.imports ?? []) include(ref)
    for (const ref of chunk.dynamicImports ?? []) {
      if (!Object.hasOwn(vite, ref)) throw new Error('清单缺少异步模块 ' + ref)
    }
  }
  entries.forEach(include)
  const initial = total(files)
  Object.keys(vite).forEach(include)
  const client = total(files)
  const offline = total(['assets/offline.html', 'assets/sw.js', 'assets/manifest.webmanifest'])
  return { worker, initial, client, offline, ...(examGzip ? { examGzip } : {}) }
}

export function checkBudget(sizes, requireExam = false) {
  if (requireExam && !sizes.examGzip) throw new Error('Worker 缺少核准的真题包')
  for (const [name, limit] of Object.entries(limits)) {
    if (!(sizes[name] > 0 && sizes[name] <= limit)) throw new Error(name + ' gzip 超出预算或缺失 ' + sizes[name] + '/' + limit)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = '.cloudflare/output/v1/workers/default'
  const files = readdirSync(repoPath(root, 'bundle'), { recursive: true }).map(path => path.replaceAll('\\', '/'))
  const sizes = measure(path => readFileSync(repoPath(root, path)), files)
  console.table(Object.keys(limits).map(name => ({ name, gzipBytes: sizes[name], limit: limits[name] })))
  if (sizes.examGzip) console.log('已核验的真题清单 gzip 字节', sizes.examGzip)
  checkBudget(sizes, process.env.SPRINT_EMPTY_EXAMS !== '1' && !existsSync(repoPath('.local/lessons/manifest.json')))
}
