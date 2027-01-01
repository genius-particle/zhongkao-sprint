import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test, { after } from 'node:test'
import { createElement } from 'react'
import { renderToReadableStream } from 'react-dom/server'
import ts from 'typescript'

// 只为本文件的源码导入补齐 Vite 的扩展名、JSX 和样式处理，记录实际求值的模块。
const src = new URL('../../src/', import.meta.url).href
const loaded = new Set()
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(src) && specifier.startsWith('.')) {
      for (const ext of ['.ts', '.tsx']) {
        const url = new URL(specifier + ext, context.parentURL)
        if (existsSync(url)) return { url: url.href, shortCircuit: true }
      }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.startsWith(src)) return next(url, context)
    loaded.add(url.slice(src.length))
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (!url.endsWith('.tsx')) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
    })
    return { format: 'module', source: outputText, shortCircuit: true }
  },
})

after(() => hooks.deregister())

test('路由校验保持科目别名、返回来源和两种分问格式', async () => {
  const { subjectId, subjectNames } = await import('../../src/subject.ts')
  const { studySearch, paperSearch } = await import('../../src/routeSearch.ts')
  assert.equal(subjectId('chem'), 'chemistry')
  for (const id of Object.keys(subjectNames)) assert.equal(subjectId(id), id)
  for (const id of ['phys', 'constructor', null, ['math']]) assert.equal(subjectId(id), undefined)
  const fromCockpit = { s: 'chem', p: 'ct_1' }
  const search = { part: '02', fromCockpit, msub: 'chemistry', mtopic: 'ct_1', archiveFrom: 'paper:1' }
  const study = studySearch({ ...search, back: '//invalid', q: 42, view: 'archive' })
  assert.equal(study.back, undefined)
  assert.equal(study.q, '')
  assert.equal(study.part, '02')
  assert.equal(study.fromCockpit.s, 'chemistry')
  assert.deepEqual(paperSearch(search), { ...search, fromCockpit: study.fromCockpit, part: 2 })
  for (const part of [0, -1, 1.2, '1e2', Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(paperSearch({ part }), {})
  }
})

test('旧年卷面板保留有效题号，其他驾驶舱查询不接收 q', async () => {
  const { cockpitSearch } = await import('../../src/cockpitOrigin.ts')
  const panel = 'year-2024'
  for (const q of [1, '1', '011', 999]) {
    const parsed = cockpitSearch({ panel, q })
    assert.deepEqual(parsed, { panel, q: Number(q) })
    assert.deepEqual(cockpitSearch(parsed), parsed)
  }
  for (const q of [undefined, '', '1e2', '1.5', '0000', 'p2', 0, -1, 1.5, 1000, true, [1]]) {
    assert.deepEqual(cockpitSearch({ panel, q }), { panel })
  }
  for (const other of [undefined, 'all', 'domain-电学', 'year-24', 'year-2024-extra']) {
    assert.ok(!Object.hasOwn(cockpitSearch({ panel: other, q: 1 }), 'q'))
  }
})

test('学档回链仅带回原错题的科目、考点、锚点和分问', async () => {
  const { archiveLink } = await import('../../src/routeSearch.ts')
  const search = { msub: 'physics', mtopic: 'pt_8a_ch1_006', focus: 'skill:pt_8a_ch1_006:计算平均速度', part: 'p2' }
  for (const q of ['phys-motion-basic', 'unavailable-archive-question']) {
    assert.deepEqual(archiveLink({ ...search, q, view: 'archive', origin: ['other'] }), { to: '/archive', search })
  }
})

test('三科年卷、选题和返回定位共用规范地址', async () => {
  const { questionLink, yearLink, studySearch, paperSearch } = await import('../../src/routeSearch.ts')
  for (const [subject, to] of [['math', '/solve/$year'], ['physics', '/solve/physics/$year'], ['chemistry', '/solve/chem/$year']]) {
    const link = yearLink(subject, 2024, undefined, 10)
    assert.equal(link.to, to)
    assert.equal(link.params.year, '2024')
    assert.equal(link.hash, 'q=10')
    const item = questionLink(subject, 2024, 10)
    assert.equal(item.to, subject === 'math' ? '/solve/$year/$q' : '/item/$id')
    assert.deepEqual(item.params, subject === 'math' ? { year: '2024', q: '10' } : { id: 'paper-' + subject + '-2024-10' })
  }
  assert.equal(studySearch({ part: 'p10' }).part, 'p10')
  assert.equal(paperSearch({ part: '2', fromQuestion: 10 }).fromQuestion, 10)
  assert.deepEqual(paperSearch({ fromQuestion: -2 }), {})
  assert.equal(paperSearch({ fromCockpit: { s: 'math', point: 'mt_1', panel: 'year-2024' } }).fromCockpit.panel, undefined)
})

test('地图重定向和首页不执行其他页面模块', async () => {
  await import('../../src/routes/map.tsx')
  assert.deepEqual([...loaded].filter(name => name.endsWith('.tsx')), ['routes/map.tsx'])
  await import('../../src/routes/index.tsx')
  assert.ok(loaded.has('StudyHome.tsx'))
  for (const name of ['ArchiveView', 'Review', 'Subjects', 'ExamDocs', 'MathPaper', 'SciencePaper',
    'LegacyLessonView', 'Formula', 'QuestionMedia', 'Reports', 'Workshop', 'Bank', 'Knowledge']) {
    assert.ok(!loaded.has(name + '.tsx'), name + ' 不应随首页加载')
  }
})

function PartButton({ part }) {
  return createElement('button', { type: 'button', 'data-part': part }, part)
}

test('异步页面按需加载一次，再次渲染时控件收到当前分问', async () => {
  const { lazyView } = await import('../../src/lazyView.tsx')
  let loads = 0
  const View = lazyView(async () => {
    loads++
    return PartButton
  })
  assert.equal(loads, 0)
  for (const part of ['p1', 'p2']) {
    const stream = await renderToReadableStream(createElement(View, { part }))
    await stream.allReady
    const html = await new Response(stream).text()
    assert.ok(html.includes('data-part="' + part + '"'))
    assert.equal(loads, 1)
  }
})

test('异步页面加载失败可在服务端渲染提示和重载入口', async () => {
  const { lazyView } = await import('../../src/lazyView.tsx')
  const View = lazyView(async () => { throw new Error('offline') })
  const stream = await renderToReadableStream(createElement(View))
  await stream.allReady
  const html = await new Response(stream).text()
  assert.match(html, /role="alert"/)
  assert.match(html, /重新加载/)
})
