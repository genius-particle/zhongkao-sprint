import { crc32, deflateSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { LESSON_STAGE_SCHEMA } from '../../shared/lessons/staged-lessons.mjs'

export const sha256 = (s) => createHash('sha256').update(s).digest('hex')

export function part(id, label, key = 'B', stepPrefix = '讲解句') {
  return {
    id,
    label,
    ask: '设问 ' + id,
    model: {
      answer: {
        kind: 'choice',
        key,
        text: '选 ' + key,
        options: [
          { key: 'A', text: '甲' },
          { key: 'B', text: '乙' },
        ],
        input: { placeholder: '选字母' },
      },
      steps: [
        { id: id + '-s1', say: stepPrefix + '-首步内容' + id },
        {
          id: id + '-s2',
          say: stepPrefix + '-次步内容' + id,
          bind: { x: '2' },
        },
      ],
    },
  }
}

export function interactivePart(id, label, key = 'B') {
  return {
    id,
    label,
    ask: '设问 ' + id,
    model: {
      answer: {
        kind: 'choice',
        key,
        text: '选 ' + key,
        options: [
          { key: 'A', text: '甲' },
          { key: 'B', text: '乙' },
        ],
        input: { placeholder: '选字母' },
      },
      steps: [
        { id: id + '-i1', say: '互动首步' },
        { id: id + '-i2', say: '互动次步' },
        { id: id + '-i3', say: '互动第三步', interactive: true },
      ],
    },
  }
}

export function syntheticStage() {
  const shared = {
    board: {
      range: [
        [-1, 6],
        [-2, 4],
      ],
    },
    points: [
      { id: 'P', coord: ['0', '0'] },
      { id: 'Q', coord: ['x', '0'] },
    ],
    vars: [{ id: 'x', min: 1, max: 6, init: 2, step: 1 }],
    scene: [{ id: 'seg1', kind: 'segment', ab: ['P', 'Q'] }],
  }
  const items = [
    {
      v: 2,
      id: 'syn-ls-multi',
      subject: 'math',
      title: '合成多问题',
      source: {
        exam: '2025 合成中考 第 2 题',
        author: '署名甲',
        license: '合成许可',
      },
      stem: { text: '合成题干多问题' },
      shared,
      parts: [part('pa', '（1）', 'B'), part('pb', '（2）①', 'B'), part('pc', '（2）②', 'A')],
    },
    {
      v: 2,
      id: 'syn-ls-interactive',
      subject: 'math',
      title: '合成互动讲解题',
      source: { exam: '2025 合成中考 第 6 题', author: '署名丙' },
      stem: { text: '合成互动讲解题干' },
      shared: {
        board: {
          range: [
            [-1, 6],
            [-2, 4],
          ],
        },
        points: [
          { id: 'P', coord: ['0', '0'] },
          { id: 'Q', coord: ['x', '0'] },
          { id: 'R', coord: ['0', 't'] },
        ],
        vars: [
          {
            id: 'x',
            label: '步长 x',
            unit: '米',
            min: 1,
            max: 6,
            init: 2,
            step: 1,
          },
          {
            id: 't',
            label: '高度 t',
            unit: '米',
            min: 0.5,
            max: 2.5,
            init: 1,
            step: 0.3,
          },
          { id: 'k', min: 0, max: 1, init: 1, slider: false },
          { id: 'bad', label: '坏变量', min: 'x', max: 9, init: 0 },
        ],
        defs: [{ id: 'double', expr: '2 * x' }],
        measures: [
          { id: 'len', label: '线段长', kind: 'length', a: 'P', b: 'Q' },
          { id: 'tval', label: '高度读数', expr: 't' },
        ],
        scene: [
          { id: 'seg1', kind: 'segment', ab: ['P', 'Q'] },
          { id: 'height', kind: 'segment', ab: ['P', 'R'] },
        ],
      },
      parts: [interactivePart('pi', '（1）')],
    },
    {
      v: 2,
      id: 'syn-ls-draw',
      subject: 'physics',
      title: '合成作图题',
      source: { exam: '2025 合成中考物理 第 8 题', author: '署名乙' },
      stem: { text: '合成作图题干' },
      model: {
        board: {
          range: [
            [-5, 5],
            [-5, 5],
          ],
        },
        points: [
          { id: 'O', coord: ['0', '0'] },
          { id: 'T', coord: ['0', '1'] },
        ],
        scene: [{ id: 'penT', kind: 'point', point: 'T', drag: 'xy', pen: true }],
        steps: [{ id: 'ds', say: '作图讲解句' }],
        answer: {
          kind: 'draw',
          input: { kind: 'draw' },
          text: '作图参考',
          strokes: [
            {
              id: 'st',
              mode: 'dir',
              points: ['O', 'T'],
              angle: '90',
              angleTol: 5,
              minLen: 1,
            },
          ],
        },
      },
    },
    {
      v: 2,
      id: 'syn-ls-plain-value',
      subject: 'math',
      title: '合成普通数值题',
      source: { exam: '2025 合成中考 第 11 题', author: '署名丁' },
      stem: { text: '合成普通数值题干' },
      model: {
        answer: {
          kind: 'value',
          expr: '3 * sqrt(2)',
          input: { placeholder: '填数值' },
        },
        steps: [{ id: 'sv-s1', say: '数值讲解句' }],
      },
    },
    {
      v: 2,
      id: 'syn-ls-plain-symbolic',
      subject: 'math',
      title: '合成普通符号式题',
      source: { exam: '2025 合成中考 第 12 题', author: '署名戊' },
      stem: { text: '求 $y$ 关于 $x$ 的函数表达式。' },
      model: {
        answer: {
          kind: 'symbolic',
          var: 'x',
          expr: 'x^2 + 3 * x - 4',
          input: { placeholder: '填表达式' },
        },
        steps: [{ id: 'ss-s1', say: '符号式讲解句' }],
      },
    },
    {
      v: 2,
      id: 'syn-ls-plain-two-var',
      subject: 'math',
      title: '合成双变量符号式题',
      source: { exam: '2025 合成中考 第 13 题', author: '署名己' },
      stem: { text: '求 y 关于 x 的函数解析式。' },
      model: {
        answer: {
          kind: 'symbolic',
          var: 'x',
          vars: ['x', 'y'],
          expr: 'x^2 - x * y',
          input: { placeholder: '填表达式' },
        },
        steps: [{ id: 'stw-s1', say: '双变量讲解句' }],
      },
    },
    {
      v: 2,
      id: 'syn-ls-algebra',
      subject: 'math',
      title: '合成分问',
      source: { exam: '2025 合成中考 第 14 题' },
      stem: { text: '求 y 关于 x 的函数表达式。' },
      parts: ['化简关于 x 的代数式。', '写出 y 关于 x 的函数解析式。'].map((ask, i) => ({
        id: 'alg' + i,
        label: '分问' + i,
        ask,
        model: {
          answer: { kind: 'symbolic', var: 'x', expr: 'x^2 + 7', input: {} },
          steps: [{ id: 'alg-step' + i, say: '合成讲解' }],
        },
      })),
    },
    {
      v: 2,
      id: 'syn-ls-explain',
      subject: 'chemistry',
      title: '合成推导题',
      source: { exam: '2025 合成中考化学 第 4 题' },
      stem: { text: '合成推导题干' },
      parts: [
        {
          id: 'e1',
          label: '（3）①',
          ask: '推导参考段',
          model: {
            answer: { kind: 'value', expr: '2' },
            steps: [
              { id: 'es1', say: '推导第一步' },
              { id: 'es2', say: '推导末步' },
            ],
          },
        },
        part('e2', '（3）②', 'A'),
      ],
    },
  ]
  const raw = {},
    sha = {}
  for (const it of items) {
    const s = JSON.stringify(it)
    raw[it.id] = s
    sha[it.id] = sha256(s)
  }
  return {
    schema: LESSON_STAGE_SCHEMA,
    entries: items.map((it) => ({
      id: it.id,
      raw: raw[it.id],
      sha256: sha[it.id],
      slot:
        it.id === 'syn-ls-multi'
          ? 'math/2025/2'
          : it.id === 'syn-ls-draw'
            ? 'physics/2025/8'
            : it.id === 'syn-ls-interactive'
              ? 'math/2025/9'
              : it.id === 'syn-ls-explain'
                ? 'chemistry/2025/4'
                : null,
    })),
    assets: {},
  }
}

// 只生成两张灰度条纹图，避免引用真实题图。
function int(n) {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}
function chunk(type, payload) {
  const b = Buffer.concat([Buffer.from(type), payload])
  return Buffer.concat([int(payload.length), b, int(crc32(b))])
}
export function png(c) {
  const head = Buffer.concat([int(288), int(298), Buffer.from([8, 0, 0, 0, 0])])
  const rows = Array.from({ length: 298 }, (_, i) =>
    Buffer.concat([Buffer.from([0]), Buffer.alloc(288, i % 60 < 4 ? c : 246)]),
  )
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

export function browserStage(version = 1) {
  const store = syntheticStage()
  const entry = store.entries.find((row) => row.id === 'syn-ls-multi')
  const q = JSON.parse(entry.raw)
  q.title += ' 第' + version + '版'
  q.stem.figures = ['one', 'two'].map((id, i) => {
    const src = 'assets/' + q.id + '/' + id + '.png'
    store.assets[src] = png(110 + 50 * i).toString('base64')
    return { id, src, alt: '合成参考图' + id }
  })
  entry.raw = JSON.stringify(q)
  entry.sha256 = sha256(entry.raw)
  return store
}
