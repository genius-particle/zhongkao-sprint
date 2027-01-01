import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { splitExamBytes } from './lib/exam-pack.mjs'
import { repoPath } from './paths.mjs'
import { DeploymentError, ensure } from './deployment.mjs'

const limits = { worker: 800000, initial: 330000, client: 350000, offline: 5000 }

// 项目为家庭免费站点设置的本地上限。按完整模块逐个压缩，不能把分项 gzip 相加。
export const uploadLimit = 3 * 1024 * 1024

function compressed(bytes) {
  return { bytes: bytes.length, gzipBytes: gzipSync(bytes).length }
}

export function measure(read, bundleFiles, includeUpload = false) {
  const sizes = new Map()
  const upload = { bytes: 0, gzipBytes: 0, codeBytes: 0 }
  let examGzip = 0
  function size(path) {
    if (!sizes.has(path)) {
      const data = read(path)
      if (!data.length) throw new Error('空产物 ' + path)
      const split = path.startsWith('bundle/') ? splitExamBytes(data) : null
      if (split) {
        if (examGzip) throw new Error('Worker 重复嵌入真题')
        examGzip = gzipSync(split.content).length
        if (includeUpload) {
          // 已验摘要的清单以 assets 对象结尾。保留原始 base64、路径与 JSON 标点。
          const key = Buffer.from(',"assets":')
          const offset = split.content.lastIndexOf(key) + key.length
          if (offset < key.length || split.content[offset] !== '{'.charCodeAt(0) || split.content.at(-1) !== '}'.charCodeAt(0)) {
            throw new Error('真题图片范围不符')
          }
          upload.images = compressed(split.content.subarray(offset, -1))
          upload.lessons = compressed(Buffer.concat([split.content.subarray(0, offset), split.content.subarray(-1)]))
        }
      }
      const code = compressed(split?.code ?? data)
      if (includeUpload && path.startsWith('bundle/')) {
        upload.bytes += data.length
        upload.gzipBytes += split ? gzipSync(data).length : code.gzipBytes
        upload.codeBytes += code.bytes
      }
      sizes.set(path, code.gzipBytes)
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
  return { worker, initial, client, offline, ...(examGzip ? { examGzip } : {}), ...(includeUpload ? { upload } : {}) }
}

export function checkBudget(sizes, requireExam = false) {
  if (requireExam && !sizes.examGzip) throw new Error('Worker 缺少核准的真题包')
  for (const [name, limit] of Object.entries(limits)) {
    if (!(sizes[name] > 0 && sizes[name] <= limit)) throw new Error(name + ' gzip 超出预算或缺失 ' + sizes[name] + '/' + limit)
  }
}

export function checkUpload(sizes) {
  const { upload } = sizes
  ensure(sizes.examGzip && upload?.images && upload.lessons && Number.isSafeInteger(upload.gzipBytes)
    && upload.gzipBytes > 0, '缺少完整 Worker 或核准真题包的体积数据，停止发布')
  ensure(upload.gzipBytes <= uploadLimit,
    `完整 Worker gzip ${upload.gzipBytes} 字节超出本站上限 ${uploadLimit}，停止发布，请使用本机预览`)
}

export function measureBuild(includeUpload = false) {
  const root = '.cloudflare/output/v1/workers/default'
  const files = readdirSync(repoPath(root, 'bundle'), { recursive: true }).map(path => path.replaceAll('\\', '/'))
  return measure(path => readFileSync(repoPath(root, path)), files, includeUpload)
}

function reportUpload() {
  try {
    const sizes = measureBuild(true)
    const { bytes, gzipBytes, codeBytes, images, lessons } = sizes.upload
    console.table({ code: { bytes: codeBytes, gzipBytes: sizes.worker }, images, lessons, fullWorker: { bytes, gzipBytes } })
    checkUpload(sizes)
    checkBudget(sizes, true)
  } catch (error) {
    console.error(error instanceof DeploymentError ? error.message : '无法核验完整构建及预算，请在无覆盖的工作树执行 pnpm build 后重试')
    process.exitCode = 1
  }
}

function reportBudget() {
  const sizes = measureBuild()
  console.table(Object.keys(limits).map(name => ({ name, gzipBytes: sizes[name], limit: limits[name] })))
  if (sizes.examGzip) console.log('已核验的真题清单 gzip 字节', sizes.examGzip)
  checkBudget(sizes, process.env.SPRINT_EMPTY_EXAMS !== '1' && !existsSync(repoPath('.local/lessons/manifest.json')))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--upload')) reportUpload()
  else reportBudget()
}
