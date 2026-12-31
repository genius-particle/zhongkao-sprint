const point = (id, x, y) => ({ id, coord: [x, y] });
const exercises = [
  {
    id: 'lab-area', subject: 'math', title: '围成的最大面积',
    text: '用 16 m 长的绳子围成长方形。当底边从 2 m 变到 6 m，面积最大是多少平方米？',
    board: {
      vars: [{ id: 'x', init: 3, min: 2, max: 6, step: 0.1, name: '底边', unit: 'm' }],
      defs: [{ id: 'h', expr: '8-x' }],
      points: [point('A', -3, -2.5), point('B', 'x-3', -2.5), point('C', 'x-3', 'h-2.5'), point('D', -3, 'h-2.5')],
      scene: [{ id: 'field', kind: 'polygon', pts: ['A', 'B', 'C', 'D'] },
        { id: 'diagonal', kind: 'segment', ab: ['A', 'C'] }],
      measures: [{ id: 'height', name: '高', kind: 'length', a: 'A', b: 'D', unit: 'm' },
        { id: 'area', name: '面积', expr: 'x*h', unit: 'm²' }],
      steps: [
        { say: '移动滑杆，观察底边增加时高和面积的变化。', show: ['field'] },
        { say: '把底边调到 4 m。对角线分出的两个三角形全等，尝试向两侧微调底边。', bind: { x: 4 } },
      ],
    },
    answer: { kind: 'extremum', mode: 'max', var: 'x', expr: 'x*(8-x)' },
    explanation: '设底边为 x，则高为 8−x。面积 x(8−x) = 16−(x−4)²，最大为 16 m²。',
  },
  {
    id: 'lab-value', subject: 'math', title: '半径与分点',
    text: '点 D 在直径 AB 上。若 AD 是 DB 的一半，AD 占 AB 的几分之几？允许误差 0.001。',
    board: {
      vars: [{ id: 'r', init: 2.4, min: 1.5, max: 3, step: 0.1, name: '半径', unit: 'cm' }],
      points: [point('O', 0, 0), point('A', '-r', 0), point('B', 'r', 0),
        { id: 'D', on: { a: 'A', b: 'B', t: 0.6 } }, point('R', 0, 'r')],
      scene: [{ id: 'circle', kind: 'circle', center: 'O', r: 'r', solid: true },
        { id: 'diameter', kind: 'segment', ab: ['A', 'B'] }, { id: 'radius', kind: 'segment', ab: ['O', 'R'] },
        { id: 'A', kind: 'label', at: ['-r-0.45', -0.5], text: 'A' },
        { id: 'B', kind: 'label', at: ['r+0.45', -0.5], text: 'B' },
        { id: 'O', kind: 'point', point: 'O', label: 'O' },
        { id: 'division', kind: 'point', point: 'D', drag: 'along' },
        { id: 'radial', kind: 'point', point: 'R', drag: 'radius', center: 'O', var: 'r' }],
      measures: [{ id: 'left', name: 'AD', kind: 'length', a: 'A', b: 'D', unit: 'cm' },
        { id: 'right', name: 'DB', kind: 'length', a: 'D', b: 'B', unit: 'cm' }],
      steps: [{ say: '拖动 D 找到 DB 约为 AD 两倍的位置。' },
        { say: '拖动 R 改变半径，再找一次满足条件的分点。', bind: { r: 3 } }],
    },
    answer: { kind: 'value', expr: '1/3', tol: 0.001 },
    explanation: '设 AD 长度为一份，DB 就有两份，直径一共三份。AD 占 1/3。',
  },
  {
    id: 'lab-force', subject: 'phys', title: '画出重力',
    text: '小球静止在水平桌面上。拖动笔点 P，从球心 O 画出重力示意图。箭头长度至少 2 格，允许偏差 5°。',
    board: {
      points: [point('O', 0, 0), point('P', 2, 1), point('A', -3, 1.5), point('L', -4, -1), point('R', 4, -1)],
      scene: [{ id: 'ball', kind: 'circle', center: 'O', r: 1, solid: true },
        { id: 'table', kind: 'segment', ab: ['L', 'R'] }, { id: 'force', kind: 'segment', ab: ['O', 'P'], arrow: true },
        { id: 'guide', kind: 'segment', ab: ['A', 'O'], origin: true },
        { id: 'O', kind: 'point', point: 'O', label: 'O' },
        { id: 'P', kind: 'point', point: 'P', drag: 'xy', pen: true },
        { id: 'A', kind: 'point', point: 'A', drag: 'xy' }],
      measures: [{ id: 'len', name: '箭头长度', kind: 'length', a: 'O', b: 'P', unit: '格' }],
      steps: [{ say: '只提交橙色笔点 P。蓝色辅助点 A 可自由移动，帮助你比较方向。' },
        { say: '隐藏辅助线，检查箭头的起点、方向和长度。', show: ['ball', 'table', 'force', 'O', 'P'] }],
    },
    answer: { kind: 'draw', strokes: [{ mode: 'dir', points: ['O', 'P'], angle: '-90', angleTol: 5, minLen: 2 }] },
    explanation: '重力作用在重心 O，方向竖直向下。桌面对球的支持力才竖直向上。',
  },
  {
    id: 'lab-wire', subject: 'phys', title: '接通小灯泡',
    text: '开关已断开。把灯泡右端引出的导线 P 接到右下方的接线柱，使闭合开关后电流能通过小灯泡。',
    board: {
      points: [point('S', -3, 2), point('T', -1.5, 2), point('U', 0.5, 2), point('V', 1.8, 2),
        point('L', -3, -2), point('K', -2, -2), point('O', 0, -2), point('P', 0.7, 0),
        point('X', 3, 2), point('Y', 3, -2), point('A', 1.6, -2), point('B', 2.4, -2)],
      scene: [{ id: 'switch', kind: 'symbol', ab: ['S', 'T'], of: 'switch', open: true },
        { id: 'cell', kind: 'symbol', ab: ['U', 'V'], of: 'battery' },
        { id: 'lamp', kind: 'symbol', ab: ['K', 'O'], of: 'lamp' },
        { id: 'lamp-name', kind: 'label', text: '小灯泡', at: [-1, -3.1] },
        { id: 'switch-name', kind: 'label', text: '开关', at: [-2.25, 1.3] },
        { id: 'left', kind: 'wire', via: ['S', 'L', 'K'] }, { id: 'top', kind: 'wire', via: ['T', 'U'] },
        { id: 'right', kind: 'wire', via: ['V', 'X', 'Y', 'B'] }, { id: 'terminal', kind: 'wire', via: ['A', 'B'], terminal: true },
        { id: 'lead', kind: 'wire', via: ['O', 'P'], pen: true }],
      handles: [{ mode: 'xy', point: 'P', pen: true }],
      steps: [{ say: '拖动橙色笔点连接导线。电源、开关、灯泡应串联。' },
        { say: '沿导线检查回路。图中保持开关断开，确认没有导线直接跨接电源两端。', set: { lead: { highlight: true } } }],
    },
    answer: { kind: 'draw', strokes: [{ mode: 'link', points: ['O', 'P'], on: 'terminal', snap: 0.25 }] },
    explanation: '导线末端应落在接线柱的金属段上。合上开关后，电源、灯泡、开关组成闭合回路。',
  },
  {
    id: 'lab-curve', subject: 'math', title: '抛物线上的对称点',
    text: '抛物线 y = x² − 2 上有两点 A、B，它们的横坐标分别是 −2 和 2。线段 AB 长多少个单位？',
    board: {
      points: [point('A', -2, 2), point('B', 2, 2), point('M', 0, 2), point('V', 0, -2)],
      scene: [{ id: 'parabola', kind: 'curve', fn: 'x*x-2', domain: [-2.4, 2.4] },
        { id: 'axis', kind: 'segment', ab: ['M', 'V'], dash: 2 },
        { id: 'A', kind: 'point', point: 'A', label: 'A' }, { id: 'B', kind: 'point', point: 'B', label: 'B' },
        { id: 'M', kind: 'point', point: 'M', label: 'M' }, { id: 'chord', kind: 'segment', ab: ['A', 'B'] },
        { id: 'mark1', kind: 'tick', ab: ['A', 'M'] }, { id: 'mark2', kind: 'tick', ab: ['M', 'B'] },
        { id: 'arc', kind: 'arc', center: 'M', from: 'A', to: 'B', r: 2 }],
      steps: [{ say: '观察两个点相对于对称轴的位置。', show: ['parabola', 'axis', 'A', 'B'] },
        { say: 'M 是 AB 的中点，以 AB 为直径画半圆。两条半径 AM 和 MB 等长。' }],
    },
    answer: { kind: 'value', expr: '4' },
    explanation: '两点纵坐标均为 2，AB 等于横坐标之差，即 2 − (−2) = 4。',
  },
  {
    id: 'lab-table', subject: 'phys', title: '静止木块受力',
    text: '水平桌面上的木块静止，只受到重力和支持力。若木块重 8 N，支持力大小是多少牛？',
    board: {
      points: [point('L', -4, -1), point('R', 4, -1), point('A', -1.5, -1), point('B', 1.5, 1),
        point('O', 0, 0), point('F', 0, 3), point('G', 0, -3)],
      scene: [{ id: 'table', kind: 'surface', of: 'table', ab: ['L', 'R'] },
        { id: 'block', kind: 'box', of: 'solid', rect: ['A', 'B'] },
        { id: 'weight', kind: 'arrow', of: 'force', ab: ['O', 'G'] },
        { id: 'g', kind: 'label', at: [1.2, -2.6], text: 'G = 8 N' },
        { id: 'support', kind: 'arrow', of: 'force', ab: ['O', 'F'] },
        { id: 'f', kind: 'label', at: [1.2, 2.6], text: '支持力 F' }],
      steps: [{ say: '观察木块受到的重力。还有哪个力作用在木块上？', show: ['table', 'block', 'weight', 'g'] },
        { say: '木块静止，两力方向相反，作用在同一条直线上。' }],
    },
    answer: { kind: 'value', expr: '8' },
    explanation: '木块受力平衡，支持力与重力大小相等，方向相反。',
  },
  {
    id: 'lab-symbol', subject: 'math', title: '长方形周长',
    text: '长方形的长为 x，宽为 3。用含 x 的式子写出周长。',
    answer: { kind: 'symbolic', expr: '2*(x+3)', var: 'x' },
    explanation: '周长是长与宽之和的两倍，2(x+3) 和 2x+6 都正确。',
  },
  {
    id: 'lab-roots', subject: 'math', title: '一元二次方程的两根',
    text: '解方程 (x−3)(x+2)=0。请用逗号隔开两个根。',
    answer: { kind: 'text', rootPair: true, accept: ['-2,3'] },
    explanation: '两个因式至少有一个为零，所以 x=3 或 x=−2，次序不限。',
  },
  {
    id: 'lab-choice', subject: 'chem', title: '观察物质变化',
    text: '选出所有发生化学变化的现象，用选项字母作答。',
    options: ['A 铁钉生锈', 'B 冰块融化', 'C 蜡烛燃烧', 'D 玻璃破碎'],
    answer: { kind: 'choice', key: 'AC' },
    explanation: '铁钉生锈和蜡烛燃烧都有新物质生成。融化和破碎只改变状态或形状。',
  },
  {
    id: 'lab-text', subject: 'chem', title: '石灰水变浑浊',
    text: '呼出的气体比吸入的空气中含有更多的哪种气体，会使澄清石灰水变浑浊？填写中文名称。',
    answer: { kind: 'text', accept: ['二氧化碳', '二氧化碳气体'] },
    explanation: '呼出气体中二氧化碳含量较高，通入澄清石灰水后会生成碳酸钙沉淀。',
  },
];

const subjects = { math: 'math', phys: 'physics', chem: 'chemistry' };
export const activityList = exercises.map(({ id, title, subject }) => ({ id, title, subject: subjects[subject] }));
export const activities = new Map(exercises.map(({ answer, explanation, ...question }) => {
  if (question.board) question.board.board = { range: [[-6, 6], [-4.5, 4.5]] };
  const model = { ...question.board, answer };
  if (answer.strokes?.some(s => s.mode === 'link')) {
    model.scene = model.scene.map(s => s.terminal ? { ...s, kind: 'segment', ab: s.via } : s);
  }
  return [question.id, { question, model, explanation }];
}));
