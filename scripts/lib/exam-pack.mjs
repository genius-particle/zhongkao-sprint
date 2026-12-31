import { createHash } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

export const examDir = 'papers/originals/'
export const examArchive = 'liaoning-2024-2026.json.gz'
export const examFiles = Object.freeze([
  ...['math', 'physics', 'chemistry'].flatMap(subject => [2024, 2025, 2026].map(year => subject + '-' + year + '.pdf')),
  examArchive,
])
const indexDigest = '2b8d9d16c01c611580cd2f72068ff2801d2d1a9de72493390ebc0760839eb407'
const contentDigest = 'eb2fc546a495e6b18911ff1a42d5ebd9a8b314b6cfbf73111676f8253a648ee4'
const contentBytes = 69770383
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

function read(root, name) {
  const dir = join(root, examDir)
  const path = join(dir, name)
  const stat = lstatSync(path)
  if (!lstatSync(dir).isDirectory() || !stat.isFile() || stat.nlink !== 1) throw Error('真题附件必须是普通单链接文件')
  return readFileSync(path)
}

export function examIndex(root) {
  const bytes = read(root, 'index.json')
  if (!isUtf8(bytes) || hash(bytes.toString().replaceAll('\r\n', '\n')) !== indexDigest) throw Error('真题附件索引摘要不匹配')
  const { files } = JSON.parse(bytes)
  if (Object.keys(files).length !== examFiles.length || !examFiles.every(name => Object.hasOwn(files, name))) {
    throw Error('真题附件索引不完整')
  }
  return files
}

export function readExamFile(root, name, index = examIndex(root)) {
  if (!examFiles.includes(name)) throw Error('未登记的真题附件')
  const bytes = read(root, name)
  if (hash(bytes) !== index[name]) throw Error(name + ' 附件摘要不匹配')
  return bytes
}

function verifyContent(bytes) {
  if (bytes.length !== contentBytes || hash(bytes) !== contentDigest) throw Error('真题数据与核准的清单字节不一致')
}

export function examText(root) {
  const bytes = gunzipSync(readExamFile(root, examArchive), { maxOutputLength: contentBytes })
  verifyContent(bytes)
  return bytes.toString('utf8')
}

// 在 Worker 分块生成后插入已核准的 JSON 表达式，避免构建工具改写其字节或将其复制进静态资源。
const symbol = '__SPRINT_EXAM_PACK_2024_2026__'
const start = '(/*SPRINT_EXAM_BEGIN*/'
const end = '/*SPRINT_EXAM_END*/)'
export function embedExamPack(chunks, load) {
  const matches = chunks.filter(chunk => chunk.type === 'chunk' && chunk.code.includes(symbol))
  if (matches.length !== 1 || matches[0].code.indexOf(symbol) !== matches[0].code.lastIndexOf(symbol)) {
    throw Error('Worker 真题装载点必须唯一')
  }
  const text = load()
  matches[0].code = matches[0].code.replace(symbol, () => text === null ? 'null' :
    typeof text === 'string' ? start + text + end : 'JSON.parse(' + JSON.stringify(text.local) + ')')
}

// 仅剥离实际字节与审定数据完全一致的一段。两侧标记和其他代码照常计费。
export function splitExamBytes(data) {
  const offset = data.indexOf(start)
  if (offset < 0) return null
  const from = offset + start.length
  const to = from + contentBytes
  if (data.indexOf(start, from) !== -1 || data.indexOf(end, from) !== to) throw Error('Worker 真题数据范围不符')
  const content = data.subarray(from, to)
  verifyContent(content)
  return { content, code: Buffer.concat([data.subarray(0, from), data.subarray(to)]) }
}
