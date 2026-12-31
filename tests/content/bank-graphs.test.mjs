import { repoUrl } from '../../scripts/paths.mjs';
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { graphFor } from '../../shared/runtime/bank-graphs.mjs'

function itemFor(key) {
  return JSON.parse(readFileSync(new URL(`./bank/math-mt8b-ch23-003-${key}.json`, repoUrl)))
}

// Independent readings of slope and intercept from the original unit grids.
function checkPlot(key, ...equations) {
  const item = itemFor(key)
  const graph = graphFor(item)
  assert.deepEqual(JSON.parse(JSON.stringify(graph)), graph)
  assert.deepEqual(Object.keys(graph), ['lines'])
  assert.equal(graph.lines.length, equations.length)
  graph.lines.forEach((segment, i) => {
    const { x1, y1, x2, y2 } = segment
    assert.deepEqual(segment, { x1, y1, x2, y2 })
    assert.ok(x1 < x2)
    const [m, b] = equations[i]
    for (const [x, y] of [[x1, y1], [x2, y2]]) {
      assert.equal(Math.max(Math.abs(x) / 5, Math.abs(y) / 4), 1)
      assert.equal(y, m * x + b)
    }
  })
  return item.model.answer
}

for (const [key, m, b, height] of [
  ['equation', -2, -4, 0],
  ['equation-basic', -1, -1, 2],
  ['equation-standard', 1, -4, -2],
  ['equation-variant', 2, 1, 3],
  ['equation-retest', 1, 1, -1],
  ['equation-next', 2, -3, 3],
  ['equation-transfer', -1, 4, 1],
]) {
  test(key, () => {
    const answer = checkPlot(key, [m, b])
    assert.equal(m * answer.value + b, height)
  })
}

for (const [key, first, second] of [
  ['system', [-1, 3], [1, 1]],
  ['system-basic', [1, 5], [-1, 1]],
  ['system-standard', [1, -5], [-1, 1]],
  ['system-variant', [1, -1], [-1, -3]],
  ['system-retest', [-2, 1], [0, -3]],
  ['system-next', [1, 3], [-1, 1]],
  ['system-transfer', [1, -4], [-2, 5]],
]) {
  test(key, () => {
    const answer = checkPlot(key, first, second)
    const x = (second[1] - first[1]) / (first[0] - second[0])
    const y = first[0] * x + first[1]
    if (key === 'system-standard') assert.equal(x - y, answer.value)
    else assert.ok(answer.accept.includes(`(${key === 'system-variant' ? x - 2 : x},${y})`))
  })
}

test('inequalities read the correct side and include only closed boundaries', () => {
  function choice(key, ...equations) {
    const { options, key: correct } = checkPlot(key, ...equations)
    return options.find(option => option.key === correct).text
  }
  assert.equal(choice('inequality', [-1, 2]), '$x < 2$，$x \\le 2$')
  assert.equal(choice('inequality-basic', [-2, 2]), '$x > 1$')
  assert.equal(choice('inequality-next', [2, -1]), '$x \\le 2$')
  assert.equal(choice('inequality-variant', [1, 3], [-1, -1]), '$x \\le -2$')
  assert.equal(choice('inequality-transfer', [1, -1], [-1, 3]), '$x > 2$')
  const integers = [-3, -2, -1, 0, 1, 2, 3]
  assert.equal(checkPlot('inequality-retest', [-1, 2]).value, integers.filter(x => -x + 2 > 1).length)
  assert.equal(checkPlot('inequality-standard', [1, 3]).value, integers.find(x => x + 3 >= 2))
})

test('absent figures, unrelated items and the existing formula graph are excluded', () => {
  const item = itemFor('equation')
  assert.equal(graphFor({ ...item, stem: { figures: [] } }), undefined)
  assert.equal(graphFor({ ...item, id: 'math-mt8b-ch23-002-formula-variant' }), undefined)
  assert.equal(graphFor({ ...item, id: 'math-mt8b-ch23-003-unknown' }), undefined)
})
