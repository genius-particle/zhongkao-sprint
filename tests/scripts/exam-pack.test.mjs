import assert from 'node:assert/strict'
import { test } from 'node:test'
import { repoRoot } from '../../scripts/paths.mjs'
import { checkBudget, measure } from '../../scripts/bundle-budget.mjs'
import { validateExamPack } from '../../scripts/import-exams.mjs'
import { embedExamPack, examIndex, examText, readExamFile, splitExamBytes } from '../../scripts/lib/exam-pack.mjs'
import { paperHashes } from '../../shared/lessons/original-exam.mjs'

const placeholder = '__SPRINT_EXAM_PACK_2024_2026__'
const chunk = () => ({ type: 'chunk', code: 'load(' + placeholder + ')' })

test('公开附件逐件核对九卷、183 题、228 张原题片段与 103 张配图', () => {
  const index = examIndex(repoRoot)
  assert.equal(Object.keys(index).length, 10)
  for (const [slot, digest] of Object.entries(paperHashes)) {
    const file = slot.replace('/', '-') + '.pdf'
    assert.equal(index[file], digest)
    assert.ok(readExamFile(repoRoot, file, index).length)
  }
  assert.throws(() => readExamFile(repoRoot, '../other', index), /未登记/)
  assert.throws(() => readExamFile(repoRoot, 'math-2024.pdf', {}), /摘要不匹配/)
  const manifest = JSON.parse(examText(repoRoot))
  validateExamPack(manifest)
  assert.equal(manifest.entries.length, 183)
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
  const sizes = measure(read, [])
  assert.ok(sizes.examGzip > 0)
  checkBudget(sizes, true)
  assert.equal(splitExamBytes(data).code.toString(), 'load((/*SPRINT_EXAM_BEGIN*//*SPRINT_EXAM_END*/))')
  assert.throws(() => measure(key => key === 'bundle/other.js' ? data : read(key), ['other.js']), /重复/)
  data[100] ^= 1
  assert.throws(() => splitExamBytes(data), /不一致/)
  assert.throws(() => splitExamBytes(data.subarray(0, 200)), /范围不符/)
})
