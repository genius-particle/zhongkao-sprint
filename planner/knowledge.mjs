import topics from '../catalog/topics.json' with { type: 'json' };
import { compareIntegerRoots } from '../shared/grade.mjs';
import { requiredPart } from '../shared/runtime/player.mjs';
import { sumPaperEvidence } from './proof.mjs';

const concept = 'mt_8b_ch23_001';
const graph = 'mt_8b_ch23_002';
const functions = 'mt_8b_ch22_001';
const representations = 'mt_8b_ch22_002';
const coordinates = 'mt_7b_ch9_001';
const square = 'mt_8a_ch16_004';
const roots = 'mt_7b_ch8_001';
const probability = 'mt_9a_ch25_001';

const byTopic = new Map(topics.map(point => [point.id, point]));

function topic(id, summary, prerequisites = []) {
  const { name, subject } = byTopic.get(id);
  return { id, subject, name, summary, prerequisites };
}

const practiceTopics = [
  topic(concept,
    '一次函数可以写成 y = kx + b，其中 k ≠ 0。按常数项的取值，可以辨别正比例函数。', [
      { topic: functions, strength: 'hard', reason: '一次函数是函数的一种，需要先理解变量之间的对应关系。' },
    ]),
  topic(graph,
    '一次函数的图象是一条直线。斜率决定直线的方向，纵截距决定它与纵轴的交点。', [
      { topic: concept, strength: 'hard', itemId: 'math-mt8b-ch23-001-constant-term-check',
        reason: '辨认纵截距时，需要分清解析式中的一次项系数和常数项。' },
      { topic: representations, strength: 'hard', itemId: 'math-mt8b-ch22-002-axis-value-check',
        reason: '读纵轴交点时，需要把点的坐标和对应的函数值联系起来。' },
      { topic: coordinates, strength: 'hard', itemId: 'math-mt7b-ch9-001-coord-check',
        reason: '从图象取点求解析式时，需要分清横坐标和纵坐标的顺序。' },
      { topic: functions, strength: 'soft', itemId: 'math-mt8b-ch22-001-change-check',
        reason: '比较函数值时，可以先区分自变量的变化量和函数值的变化量。' },
    ]),
  topic('mt_8b_ch23_003',
    '两条直线交点的坐标满足两个方程。比较两条直线的高低，可以读出不等式的解集。'),
  topic('mt_8b_ch23_004',
    '找出初始量和每单位的变化量，列出解析式，再根据实际条件限定取值范围。'),
  topic('mt_9a_ch21_001',
    '把方程整理成 ax² + bx + c = 0，其中 a ≠ 0。识别系数时要带上符号。'),
  topic('mt_9a_ch21_002',
    '把二次项系数化为 1，移项后在两边加上一次项系数一半的平方，再开平方求解。', [
      { topic: square, strength: 'hard', itemId: 'math-mt8a-ch16-004-square-check',
        reason: '配方时，需要用完全平方公式确定应补的常数项。' },
      { topic: roots, strength: 'soft', itemId: 'math-mt7b-ch8-001-root-check',
        reason: '开平方时，正数有两个互为相反数的平方根。' },
    ]),
  topic('mt_9a_ch21_003',
    '用判别式 b² − 4ac 判断实根个数。有实根时，将系数代入求根公式。'),
  topic('mt_9a_ch21_004',
    '把方程化成两个一次因式的积等于零，再分别令每个因式等于零。'),
  topic('mt_9a_ch21_005',
    '根据数量关系列方程，求根后逐一检查是否符合题目的实际条件。'),
  topic(probability,
    '随机事件在一次试验中可能发生，也可能不发生。事件的概率在 0 和 1 之间，含两端。'),
  topic('mt_9a_ch25_002',
    '按抽取顺序列出全部等可能结果，再用符合条件的结果数除以总数。', [
      { topic: probability, strength: 'hard', itemId: 'math-mt9a-ch25-001-prob-check',
        reason: '用结果数的比值计算概率前，需要确认所列的每个结果都等可能。' },
    ]),
  topic('mt_9a_ch25_003',
    '在相同条件下大量重复试验，用事件发生的频率估计它的概率。'),
  topic('pt_8a_ch1_006', '用总路程除以总时间，计算前先统一单位。'),
  topic('pt_8a_ch6_002', '密度等于质量除以体积。由 ρ = m/V 可以反求质量或体积。'),
  topic('pt_8b_ch11_003', '功率表示做功的快慢，等于做的功除以所用时间。'),
  topic('pt_9_ch17_002', '用 I = U/R 计算电流时，电压和电阻要对应同一段电路。'),
  topic('ct_9a_ch2_002', '纯净物由一种物质组成，混合物由两种或多种物质组成。'),
  topic('ct_9a_ch4_008',
    '先根据化学式算出某元素的质量分数，再乘以化合物的质量求该元素的质量。'),
  topic('ct_9a_ch5_001', '参加化学反应的各物质的质量总和等于生成的各物质的质量总和。'),
  topic('ct_9b_ch9_006', '溶质的质量分数等于溶质质量除以溶液质量，通常用百分数表示。'),
];

const checkIds = new Set(practiceTopics.flatMap(entry => entry.prerequisites.map(edge => edge.itemId)));

function numberOf(given) {
  const text = String(given).normalize('NFKC').replaceAll('−', '-').replace(/\s/g, '');
  const parts = text.split('/');
  if (parts.length > 2 || !parts.every(part => /^[+-]?\d+(?:\.\d+)?$/.test(part))) return NaN;
  const [numerator, denominator = 1] = parts.map(Number);
  return Number.isFinite(denominator) ? numerator / denominator : NaN;
}

const immediate = 'math-mt9a-ch21-002-retest-reserved';

function targetFor({ id, practice: { skill }, model }, given) {
  const key = String(given).trim().toUpperCase();
  if (skill === '配方解方程') {
    if (id === 'math-mt9a-ch21-002-basic-fill') return square;
    if ((id === 'math-mt9a-ch21-002-standard-solve' || id === immediate)
      && model?.answer && compareIntegerRoots(model.answer, given) === 'missing') return roots;
  }
  if (id === 'math-mt9a-ch25-002-space-start' && skill === '列表与树状图的样本空间'
    && ['A', 'B'].includes(key)) return probability;
  if (id === 'math-mt9a-ch25-002-remove-start' && skill === '不放回抽取的概率'
    && key === 'A') return probability;
  if (id === 'math-mt8b-ch23-002-formula-variant' && skill === '由点求解析式'
    && ['A', 'D'].includes(key)) return coordinates;
  if (id === 'math-mt8b-ch23-002-slope-start' && skill === '判断增减性'
    && Math.abs(numberOf(given) - 3) < 1e-9) return functions;
  if (id === 'math-mt8b-ch23-002-intercept-start' && skill === '辨认截距与平移') {
    const value = numberOf(given);
    if (Math.abs(value) < 1e-9) return representations;
    if (Math.abs(value + 2) < 1e-9) return concept;
  }
}

function trusted(row) {
  return row.grading === 'server' && row.grader === 'shared-grade-kernel';
}

function history({ id, practice, parts }, events) {
  let helped = false;
  let browsed = false;
  let evidence = 'untested';
  let last;
  // K04 只用必答问作口径，纯展示问没有可答交互，不进判分也不该把整题永卡在部分对。
  const answerable = parts?.filter(requiredPart);
  const mistakes = answerable && new Map();
  const partResults = answerable && new Map();
  for (const row of events) {
    if (row.item_id !== id || row.topic !== practice.topic || row.skill !== practice.skill) continue;
    if (row.kind === 'start') browsed = true;
    if (['hint', 'answer', 'step', 'complete'].includes(row.kind)) helped = true;
    if (row.kind || !['ok', 'wrong'].includes(row.result)) continue;
    if (row.source === 'courseware-assisted' || row.assisted) helped = true;
    if (evidence === 'untested') {
      evidence = helped || !trusted(row) ? 'guided' : row.result === 'ok' ? 'passed' : 'failed';
    }
    // 逐问判分时，答对一问不能覆盖另一问尚未订正的错答。
    if (mistakes && row.part_id) {
      if (!trusted(row) || !answerable.some(part => part.id === row.part_id)) continue;
      partResults.set(row.part_id, row);
      if (row.result === 'wrong') mistakes.set(row.part_id, row);
      else mistakes.delete(row.part_id);
      last = mistakes.values().next().value;
    } else last = row;
  }
  return { helped, browsed, evidence, last: last && trusted(last) ? last : undefined,
    partResults: mistakes && partResults, partWrongs: mistakes };
}

const labels = {
  'diagnostic/basic': '基础诊断',
  'diagnostic/standard': '标准诊断',
  'practice/basic': '基础练习',
  'practice/standard': '标准练习',
  'variant/advanced': '进阶变式',
};

export function buildKnowledge({ items, events = [], paperEvidence, browsed }) {
  const opened = new Set(Array.isArray(browsed) ? browsed.filter(id => typeof id === 'string') : []);
  const available = items.filter(item => item?.id && item.title && item.practice?.grading === 'server'
    && !('retest_stage' in item.practice) && Number.isInteger(item.practice.order)
    && Object.hasOwn(labels, item.practice.purpose + '/' + item.practice.difficulty))
    .sort((a, b) => a.practice.order - b.practice.order);
  const recommendations = {};
  const topics = [];
  for (const { id, subject, name, summary, prerequisites } of practiceTopics) {
    const skills = new Map();
    for (const item of available) {
      const { topic, skill } = item.practice;
      if (topic !== id || typeof skill !== 'string' || !skill.trim() || checkIds.has(item.id)) continue;
      if (!skills.has(skill)) skills.set(skill, []);
      skills.get(skill).push(item);
    }
    if (!skills.size && id !== concept && id !== graph) continue;
    const checks = prerequisites.map(({ topic, strength, reason, itemId }) => {
      const check = { topic, name: byTopic.get(topic).name, strength, reason, evidence: 'untested' };
      const item = available.find(item => item.id === itemId && item.practice.topic === topic
        && !item.practice.skill && item.practice.purpose === 'diagnostic');
      if (!item) return check;
      const { evidence, last } = history(item, events);
      return { ...check, itemId, evidence, result: last?.result };
    });
    function recommend(item, last) {
      if (last?.result !== 'wrong') return;
      const target = targetFor(item, last.given);
      const check = checks.find(check => check.topic === target);
      if (check?.itemId) recommendations[item.id] = check;
    }
    // 即时换题仅在已作答后提供漏根建议，不进入专项题单。
    if (id === 'mt_9a_ch21_002') {
      const retry = items.find(item => item?.id === immediate && item.practice?.topic === id
        && item.practice.grading === 'server' && item.practice.purpose === 'retest'
        && !('retest_stage' in item.practice));
      if (retry) recommend(retry, history(retry, events).last);
    }
    const groups = Array.from(skills, ([name, entries]) => {
      const counts = { unanswered: 0, wrong: 0, partial: 0, ok: 0 };
      const states = entries.map(item => {
        const { helped, browsed, last, partResults, partWrongs } = history(item, events);
        recommend(item, last);
        const { purpose, difficulty } = item.practice;
        // K04 分问状态：逐问保留最近一次判分，答对一问不覆盖未订正的另一问；只列必答问。
        const answerable = item.parts?.filter(requiredPart);
        const parts = answerable?.length ? answerable.map(({ id, label }) => {
          const row = partResults?.get(id);
          return { id, label, ...(row?.result && { result: row.result }) };
        }) : undefined;
        let result = last?.result;
        if (parts) {
          // complete 属于整题，不能要求此前答对的每一问都带此标记。
          result = partWrongs?.size ? 'wrong'
            : last?.result ?? (parts.every(p => p.result === 'ok') ? 'ok'
              : partResults?.size ? 'partial' : undefined);
        }
        counts[result === undefined ? 'unanswered' : result] += 1;
        return { id: item.id, title: item.title, label: item.practice.recovery ? '独立加练' : labels[purpose + '/' + difficulty],
          result, helped, browsed, ...(parts && { parts }) };
      });
      const drills = states.map(({ browsed, ...drill }) => drill);
      const progress = drills.some(d => d.result !== undefined || d.parts)
        ? { ...counts } : undefined;
      // K07 同技能补强：至少两道不同未订正错题，才推荐组内未见过的普通练习；
      // 看过求助、仅浏览过（position.marks 按题号传入）的都不算未见；
      // 订正后 last 变 ok，wrongs 重算，建议随之消失。复测/保留题不进入 available，永不推荐。
      const wrongs = drills.filter(d => d.result === 'wrong');
      const unseen = states.find(d => d.result === undefined && !d.helped && !d.browsed && !opened.has(d.id));
      const reinforce = wrongs.length >= 2 && unseen
        ? { id: unseen.id, title: unseen.title } : undefined;
      const shortfall = wrongs.length >= 2 && !unseen;
      return { name, drills, ...(progress && { progress }),
        ...(reinforce && { reinforce }), ...(shortfall && { shortfall: true }) };
    });
    topics.push({ id, subject, name, summary, prerequisites: checks, skills: groups,
      paper: sumPaperEvidence(paperEvidence, id) });
  }
  return { topics, recommendations };
}
