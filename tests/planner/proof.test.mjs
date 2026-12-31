import test from 'node:test';
import assert from 'node:assert/strict';
import { buildKnowledge } from '../../planner/knowledge.mjs';
import { paperEvidence, sumPaperEvidence } from '../../planner/proof.mjs';

const graph = 'mt_8b_ch23_002';
const concept = 'mt_8b_ch23_001';
const slope = '判断增减性';

function item(id, topic, skill, order = 1, purpose = 'diagnostic', difficulty = 'basic') {
  return { id, title: '标题' + id, practice: { topic, skill, order, purpose, difficulty, grading: 'server' },
    model: { answer: '不可公开' }, hints: ['不可公开'] };
}

// 合成分问带可答 interaction，对齐 player.mjs requiredPart 的必答口径。
const answerable = { model: { answer: { kind: 'value', input: { kind: 'number' } } } };

function partItem(id, topic, skill, parts) {
  const entry = item(id, topic, skill, 3, 'practice', 'standard');
  entry.parts = parts;
  return entry;
}

function attempt(entry, given, result = 'wrong') {
  return { item_id: entry.id, topic: entry.practice.topic, skill: entry.practice.skill,
    source: 'drill', given, result, grading: 'server', grader: 'shared-grade-kernel' };
}

const drill = item('math-mt8b-ch23-002-slope-start', graph, slope, 2, 'practice');
const other = item('math-mt8b-ch23-001-concept-drill', concept, '辨认正比例函数', 1, 'practice');

test('K09：同一分钟按秒取最新，非法日期及尾部杂项不能成为证据', () => {
  const row = { topic: 'topic', subject: 'math', year: 2024, number: '2',
    result: 'ok', itemId: 'test-paper', answeredAt: '2027-02-28 10:20:45' };
  const evidence = paperEvidence({ papers: [row,
    { ...row, answeredAt: '2027-02-28 10:20:10', result: 'wrong' },
    { ...row, answeredAt: '2027-02-29 10:20:59' },
    { ...row, answeredAt: '2027-02-28 10:20 xyz' },
  ] });
  assert.equal(evidence.papers.length, 2);
  assert.equal(sumPaperEvidence(evidence, 'topic').papers[0].result, 'ok');
});

test('K09：匹配、无匹配、数据未就绪三类分开展示', () => {
  const evidence = {
    pendingTopics: [concept],
    papers: [{ topic: graph, subject: 'math', year: 2024, number: '22',
      answeredAt: '2024-06-17T15:30:00+08:00', result: 'ok', given: 'y = 2x − 2',
      itemId: 'math-zhongkao-2024-22' }],
  };
  const { topics } = buildKnowledge({ items: [drill, other], paperEvidence: evidence });
  const matched = topics.find(t => t.id === graph).paper;
  assert.equal(matched.status, 'matched');
  assert.equal(matched.papers.length, 1);
  assert.equal(matched.papers[0].at, '2024-06-17 15:30');
  assert.equal(matched.papers[0].trace, 'math · 2024 年 · 第 22 题');
  assert.equal(matched.papers[0].resultText, '答对');
  assert.equal(matched.papers[0].itemId, 'math-zhongkao-2024-22');
  const pending = topics.find(t => t.id === concept).paper;
  assert.equal(pending.status, 'pending');
  assert.equal(pending.papers, undefined);
});

test('K09：未注入真题数据时一律按数据未就绪，不冒充无匹配', () => {
  const { topics } = buildKnowledge({ items: [drill] });
  assert.equal(topics.find(t => t.id === graph).paper.status, 'pending');
});

test('K09：UTC 作答时间换算为北京时间，非法时间保留原样标注', () => {
  const utc = sumPaperEvidence({ papers: [{ topic: graph, subject: 'math', year: 2023, number: '7',
    answeredAt: '2023-06-16T07:30:00Z', result: 'wrong', itemId: 'x' }] }, graph);
  assert.equal(utc.papers[0].at, '2023-06-16 15:30');
  const plain = sumPaperEvidence({ papers: [{ topic: graph, subject: 'math', year: 2023, number: '7',
    answeredAt: '2023-06-16 09:05', result: 'partial', itemId: 'x' }] }, graph);
  assert.equal(plain.papers[0].at, '2023-06-16 09:05');
  assert.equal(plain.papers[0].resultText, '部分对');
  const bad = sumPaperEvidence({ papers: [{ topic: graph, subject: 'math', year: 2023, number: '7',
    answeredAt: '昨天下午', result: 'ok', itemId: 'x' }] }, graph);
  assert.equal(bad.papers[0].at, '时间待核');
});

test('K09：专项通过与真题表现相互独立，事件不改写真题注入结果', () => {
  const evidence = { papers: [{ topic: graph, subject: 'math', year: 2024, number: '22',
    answeredAt: '2024-06-17 15:30', result: 'wrong', given: 'y = x', itemId: 'math-zhongkao-2024-22' }] };
  const plain = buildKnowledge({ items: [drill], paperEvidence: evidence });
  const passed = buildKnowledge({ items: [drill],
    events: [attempt(drill, 'y = 2x − 2', 'ok')], paperEvidence: evidence });
  const failedPractice = buildKnowledge({ items: [drill],
    events: [attempt(drill, 'y = 3', 'wrong')], paperEvidence: evidence });
  assert.deepEqual(plain.topics.find(t => t.id === graph).paper, passed.topics.find(t => t.id === graph).paper);
  assert.deepEqual(plain.topics.find(t => t.id === graph).paper, failedPractice.topics.find(t => t.id === graph).paper);
  assert.equal(plain.topics.find(t => t.id === graph).paper.papers[0].result, 'wrong');
  // 专项练习自己的结果照常记录，不被真题覆盖。
  assert.equal(passed.topics.find(t => t.id === graph).skills[0].drills[0].result, 'ok');
  assert.equal(failedPractice.topics.find(t => t.id === graph).skills[0].drills[0].result, 'wrong');
});

test('K09：同一份真题同题多次作答取最近一次，证据行可追溯', () => {
  const paper = sumPaperEvidence({ papers: [
    { topic: graph, subject: 'math', year: 2024, number: '22', answeredAt: '2024-06-17 15:30',
      result: 'wrong', given: 'y = x', itemId: 'math-zhongkao-2024-22' },
    { topic: graph, subject: 'math', year: 2024, number: '22', answeredAt: '2024-06-18 10:00',
      result: 'ok', given: 'y = 2x − 2', itemId: 'math-zhongkao-2024-22' },
  ] }, graph);
  assert.equal(paper.papers.length, 1);
  assert.equal(paper.papers[0].result, 'ok');
  assert.equal(paper.papers[0].at, '2024-06-18 10:00');
});

test('K09：同题多答按时区折算取真正最近的一次，不做字符串比较', () => {
  // UTC 02:00 即北京 10:00，晚于北京 09:00 的明文时间。
  const crossed = sumPaperEvidence({ papers: [
    { topic: graph, subject: 'math', year: 2024, number: '22', answeredAt: '2024-06-18 09:00',
      result: 'wrong', itemId: 'math-zhongkao-2024-22' },
    { topic: graph, subject: 'math', year: 2024, number: '22', answeredAt: '2024-06-18T02:00:00Z',
      result: 'ok', itemId: 'math-zhongkao-2024-22' },
  ] }, graph);
  assert.equal(crossed.papers[0].result, 'ok');
  // 北京 23:00 晚于 UTC 02:00（北京 10:00），明文在前也应取明文；字符串比较会选错。
  const reversed = sumPaperEvidence({ papers: [
    { topic: graph, subject: 'math', year: 2024, number: '22', answeredAt: '2024-06-18T02:00:00Z',
      result: 'wrong', itemId: 'math-zhongkao-2024-22' },
    { topic: graph, subject: 'math', year: 2024, number: '22', answeredAt: '2024-06-18 23:00',
      result: 'ok', itemId: 'math-zhongkao-2024-22' },
  ] }, graph);
  assert.equal(reversed.papers[0].result, 'ok');
});

test('K04：分技能进度汇总未答、错、部分对、对', () => {
  const parts = partItem('math-mt8b-ch23-002-part-item', graph, slope,
    [{ id: 'p1', label: '第一问', ...answerable }, { id: 'p2', label: '第二问', ...answerable }]);
  const rows = [
    { ...attempt(parts, 'a'), part_id: 'p1', result: 'ok' },
    { ...attempt(parts, 'b'), part_id: 'p2', result: 'wrong' },
  ];
  const { topics } = buildKnowledge({ items: [drill, parts], events: rows });
  const group = topics.find(t => t.id === graph).skills[0];
  assert.deepEqual(group.progress, { unanswered: 1, wrong: 1, partial: 0, ok: 0 });
  // 已作答但尚无错问时记部分对：只答了第一问。
  const half = buildKnowledge({ items: [drill, parts],
    events: [{ ...attempt(parts, 'a'), part_id: 'p1', result: 'ok' }] });
  assert.deepEqual(half.topics.find(t => t.id === graph).skills[0].progress, { unanswered: 1, wrong: 0, partial: 1, ok: 0 });
  assert.equal(half.topics.find(t => t.id === graph).skills[0].drills[1].result, 'partial');
});

test('K04：分问状态逐问展示，答对一问不覆盖未订正的另一问', () => {
  const parts = partItem('math-mt8b-ch23-002-part-item', graph, slope,
    [{ id: 'p1', label: '第一问', ...answerable }, { id: 'p2', label: '第二问', ...answerable }]);
  const rows = [
    { ...attempt(parts, 'a'), part_id: 'p1', result: 'wrong' },
    { ...attempt(parts, 'a2'), part_id: 'p1', result: 'ok' },
    { ...attempt(parts, 'b'), part_id: 'p2', result: 'wrong' },
    { ...attempt(parts, 'b2'), part_id: 'p2', result: 'ok' },
    { ...attempt(parts, 'b3'), part_id: 'p2', result: 'wrong' },
  ];
  const { topics } = buildKnowledge({ items: [parts], events: rows });
  const [entry] = topics.find(t => t.id === graph).skills[0].drills;
  assert.deepEqual(entry.parts, [
    { id: 'p1', label: '第一问', result: 'ok' },
    { id: 'p2', label: '第二问', result: 'wrong' },
  ]);
  assert.equal(entry.result, 'wrong');
  assert.deepEqual(topics.find(t => t.id === graph).skills[0].progress, { unanswered: 0, wrong: 1, partial: 0, ok: 0 });
});

test('K04：整题未答、全对、订正后全对的进度与分问', () => {
  const parts = partItem('math-mt8b-ch23-002-part-item', graph, slope,
    [{ id: 'p1', label: '第一问', ...answerable }, { id: 'p2', label: '第二问', ...answerable }]);
  const untouched = buildKnowledge({ items: [parts] });
  assert.equal(untouched.topics.find(t => t.id === graph).skills[0].drills[0].result, undefined);
  assert.deepEqual(untouched.topics.find(t => t.id === graph).skills[0].progress, { unanswered: 1, wrong: 0, partial: 0, ok: 0 });

  const allOk = [
    { ...attempt(parts, 'a'), part_id: 'p1', result: 'ok' },
    { ...attempt(parts, 'b'), part_id: 'p2', result: 'ok' },
  ];
  const passed = buildKnowledge({ items: [parts], events: allOk });
  assert.equal(passed.topics.find(t => t.id === graph).skills[0].drills[0].result, 'ok');
  assert.deepEqual(passed.topics.find(t => t.id === graph).skills[0].progress, { unanswered: 0, wrong: 0, partial: 0, ok: 1 });
});

test('K04：纯展示问不进口径，必答问全对即整题通过，不再停在部分对', () => {
  const parts = partItem('math-mt8b-ch23-002-part-item', graph, slope,
    [{ id: 'note', label: '说明', model: { answer: '不可公开' } },
      { id: 'p1', label: '第一问', ...answerable }]);
  const { topics } = buildKnowledge({ items: [drill, parts],
    events: [{ ...attempt(parts, '9'), part_id: 'p1', result: 'ok' }] });
  const group = topics.find(t => t.id === graph).skills[0];
  assert.deepEqual(group.drills[1].parts, [{ id: 'p1', label: '第一问', result: 'ok' }]);
  assert.equal(group.drills[1].result, 'ok');
  assert.deepEqual(group.progress, { unanswered: 1, wrong: 0, partial: 0, ok: 1 });
});

test('K09 注入：按账户隔离，只收可信年卷行，原创与专项题号不当原卷', () => {
  const items = new Set([drill.id, other.id]);
  const evidence = paperEvidence({
    papers: [{ topic: graph, subject: 'math', year: 2024, number: '22',
      answeredAt: '2024-06-17T15:30:00+08:00', result: 'ok', given: 'y = 2x − 2',
      itemId: 'math/2024/22' },
      { topic: graph, subject: 'math', year: 2024, number: '23', answeredAt: '2024-06-17 16:00',
        result: 'ok', itemId: drill.id }],
    pendingTopics: [concept, concept, ''],
  }, items);
  // 命中本仓原创/专项题号的行被剔除，其余收下；重复与空串的待接入考点去重。
  assert.deepEqual(evidence.papers, [{ topic: graph, subject: 'math', year: 2024, number: '22',
    answeredAt: '2024-06-17T15:30:00+08:00', result: 'ok', given: 'y = 2x − 2',
    itemId: 'math/2024/22' }]);
  assert.deepEqual(evidence.pendingTopics, [concept]);
  // 只剩无效行视同未注入，展示层按数据未就绪处理。
  assert.equal(paperEvidence({ papers: [{ topic: graph, subject: 'math', year: 2024, number: '23',
    answeredAt: '2024-06-17 16:00', result: 'ok', itemId: drill.id }] }, items), null);
  // 缺题号、时间不可读、未知学科的行逐条剔除。
  const partial = paperEvidence({ papers: [
    { topic: graph, subject: 'math', year: 2024, number: '24', answeredAt: '2024-06-17 15:30', result: 'ok', itemId: 'math/2024/24' },
    { topic: graph, subject: 'math', year: 2024, number: '25', answeredAt: '昨天下午', result: 'ok', itemId: 'math/2024/25' },
    { topic: graph, subject: 'math', year: 2024, number: '26', answeredAt: '2024-06-17 15:30', result: 'ok' },
    { topic: graph, subject: 'geography', year: 2024, number: '27', answeredAt: '2024-06-17 15:30', result: 'ok', itemId: 'geo/2024/27' },
  ] }, items);
  assert.deepEqual(partial.papers.map(row => row.number), ['24']);
  assert.equal(paperEvidence({ papers: [] }, items), null);
  assert.equal(paperEvidence(undefined, items), null);
});
