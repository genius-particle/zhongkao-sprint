import assert from 'node:assert/strict'
import { test } from 'node:test'
import { files as exportFiles } from '../../scripts/check.mjs'
import { repoRoot } from '../../scripts/paths.mjs'
import { gzipSync } from 'node:zlib'
import { checkBudget, checkUpload, measure, uploadLimit } from '../../scripts/bundle-budget.mjs'
import { validateExamPack } from '../../scripts/import-exams.mjs'
import { embedExamPack, examArchive, examDir, examIndex, examText, readExamFile, splitExamBytes } from '../../scripts/lib/exam-pack.mjs'
import { paperHashes } from '../../shared/lessons/original-exam.mjs'

const placeholder = '__SPRINT_EXAM_PACK_2024_2026__'
const chunk = () => ({ type: 'chunk', code: 'load(' + placeholder + ')' })

test('真题附件只登记题包，九卷 PDF 不可读取或导出', () => {
  const index = examIndex(repoRoot)
  assert.deepEqual(Object.keys(index), [examArchive])
  assert.deepEqual([...exportFiles].filter(path => path.startsWith(examDir)).sort(),
    [examDir + 'index.json', examDir + examArchive])
  for (const [slot, digest] of Object.entries(paperHashes)) {
    const file = slot.replace('/', '-') + '.pdf'
    assert.throws(() => readExamFile(repoRoot, file, { ...index, [file]: digest }), /未登记/)
  }
  assert.throws(() => readExamFile(repoRoot, '../other', index), /未登记/)
  assert.throws(() => readExamFile(repoRoot, examArchive, {}), /摘要不匹配/)
})

test('逐题核对九卷来源摘要、183 份原解析、228 张原题片段与 103 张配图', () => {
  const manifest = JSON.parse(examText(repoRoot))
  validateExamPack(manifest)
  assert.equal(manifest.entries.length, 183)
  const papers = new Set()
  for (const { slot, originalExam } of manifest.entries) {
    const [subject, year] = slot.split('/')
    const source = subject + '/' + year
    assert.ok(Object.hasOwn(paperHashes, source))
    assert.equal(originalExam.paperSha256, paperHashes[source], slot)
    papers.add(source)
  }
  assert.equal(papers.size, 9)
  assert.deepEqual(papers, new Set(Object.keys(paperHashes)))
  const images = new Set(manifest.entries.flatMap(e => e.originalExam.images.map(i => i.src)))
  assert.equal(images.size, 228)
  assert.equal(Object.keys(manifest.assets).filter(key => !images.has(key)).length, 103)
})

test('Worker 预算只扣除唯一核准清单，缺包、改字节、重复或伪造标记均拒绝', () => {
  const main = chunk()
  assert.throws(() => embedExamPack([], () => null), /唯一/)
  assert.throws(() => embedExamPack([main, chunk()], () => null), /唯一/)
  const empty = chunk()
  embedExamPack([empty], () => null)
  assert.equal(empty.code, 'load(null)')
  const local = chunk()
  embedExamPack([local], () => ({ local: '{"entries":[]}' }))
  assert.equal(splitExamBytes(Buffer.from(local.code)), null)
  const files = {
    'worker.config.json': '{"manifest":{"mainModule":"entry.js","modules":{}}}',
    'assets/.vite/manifest.json': '{"a":{"isEntry":true,"file":"client.js"}}',
    'bundle/entry.js': Buffer.from(empty.code),
  }
  const read = key => files[key] ?? Buffer.from('asset')
  assert.throws(() => checkBudget(measure(read, []), true), /缺少核准/)
  embedExamPack([main], () => examText(repoRoot))
  const data = Buffer.from(main.code)
  files['bundle/entry.js'] = data
  assert.throws(() => checkUpload(measure(read, [])), /缺少完整 Worker/)
  const extra = Buffer.from('export default 1')
  files['bundle/more.js'] = extra
  const sizes = measure(read, ['entry.js', 'more.js'], true)
  assert.ok(sizes.examGzip > 0)
  checkBudget(sizes, true)
  const { upload } = sizes
  assert.equal(upload.bytes, data.length + extra.length)
  assert.equal(upload.bytes, upload.codeBytes + upload.images.bytes + upload.lessons.bytes)
  assert.equal(upload.gzipBytes, gzipSync(data).length + gzipSync(extra).length)
  assert.equal(upload.images.bytes, 68009627)
  assert.equal(upload.lessons.bytes, 1760756)
  assert.throws(() => checkUpload(sizes), /超出本站上限/)
  assert.doesNotThrow(() => checkUpload({ ...sizes, upload: { ...upload, gzipBytes: uploadLimit } }))
  assert.equal(splitExamBytes(data).code.toString(), 'load((/*SPRINT_EXAM_BEGIN*//*SPRINT_EXAM_END*/))')
  assert.throws(() => measure(key => key === 'bundle/other.js' ? data : read(key), ['other.js']), /重复/)
  data[100] ^= 1
  assert.throws(() => splitExamBytes(data), /不一致/)
  assert.throws(() => splitExamBytes(data.subarray(0, 200)), /范围不符/)
})
