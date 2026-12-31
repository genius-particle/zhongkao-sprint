import { repoUrl } from '../../scripts/paths.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { buildKnowledge } from '../../planner/knowledge.mjs';

const graph = 'mt_8b_ch23_002';
const concept = 'mt_8b_ch23_001';
const slope = '判断增减性';
const intercept = '辨认截距与平移';
const formula = '由点求解析式';

function item(id, topic, skill, order = 1, purpose = 'diagnostic', difficulty = 'basic') {
  return { id, title: '标题' + id, practice: { topic, skill, order, purpose, difficulty, grading: 'server' },
    model: { answer: '不可公开' }, hints: ['不可公开'] };
}

const compare = item('math-mt8b-ch23-002-slope-start', graph, slope);
const read = item('math-mt8b-ch23-002-intercept-start', graph, intercept, 6);
const line = item('math-mt8b-ch23-002-formula-variant', graph, formula, 14, 'variant', 'advanced');
const term = item('math-mt8b-ch23-001-constant-term-check', concept);
const axis = item('math-mt8b-ch22-002-axis-value-check', 'mt_8b_ch22_002');
const point = item('math-mt7b-ch9-001-coord-check', 'mt_7b_ch9_001');
const change = item('math-mt8b-ch22-001-change-check', 'mt_8b_ch22_001');
const items = [line, point, read, term, axis, compare, change];

function row({ id, practice: { topic, skill } }, fields) {
  return { item_id: id, topic, skill, source: skill ? 'drill' : 'prerequisite', ...fields };
}

function attempt(item, given, result = 'wrong') {
  return row(item, { given, result, grading: 'server', grader: 'shared-grade-kernel' });
}

test('按考点、技能和元数据顺序展示专项，隔离短题、复测、缺失字段和私有内容', () => {
  const basic = item('daily', graph, slope, 2, 'practice');
  const standard = item('standard', graph, slope, 3, 'practice', 'standard');
  const variant = item('variant', graph, slope, 4, 'variant', 'advanced');
  const hidden = [{ purpose: 'retest' }, { retest_stage: 'next' }, { retest_stage: null },
    { purpose: undefined }, { skill: undefined }, { order: undefined }, { grading: 'self' }]
    .map(fields => ({ id: '不可公开', title: '不可公开', practice: { ...basic.practice, ...fields } }));
  const input = Object.freeze([null, {}, ...hidden, variant, standard, basic, ...items]);
  const result = buildKnowledge({ items: input, events: [row(basic, { kind: 'hint' }), attempt(basic, '不可公开')] });
  assert.doesNotMatch(JSON.stringify(result), /不可公开/);
  const [first, second] = result.topics;
  assert.deepEqual(first.skills, []);
  assert.deepEqual(second.skills.map(s => s.name), [slope, intercept, formula]);
  const drills = second.skills[0].drills;
  assert.deepEqual(drills.map(d => d.id), [compare.id, basic.id, standard.id, variant.id]);
  assert.deepEqual(drills.map(d => d.label), ['基础诊断', '基础练习', '标准练习', '进阶变式']);
  assert.equal(drills[1].helped, true);
  assert.equal(drills[1].result, 'wrong');
  assert.deepEqual(result.recommendations, {});
});

test('图象到一次函数概念再到函数概念，第二层未绑定检查，不借用辅助短题', () => {
  const { topics: [first, second], recommendations } = buildKnowledge({
    items, events: [attempt(read, '-2'), attempt(term, 'x'), attempt(change, 'y', 'ok')],
  });
  assert.deepEqual(second.prerequisites.map(p => p.itemId), [term.id, axis.id, point.id, change.id]);
  assert.deepEqual(second.prerequisites.map(p => p.strength), ['hard', 'hard', 'hard', 'soft']);
  assert.equal(recommendations[read.id].topic, first.id);
  assert.equal(recommendations[read.id].evidence, 'failed');
  assert.equal(first.prerequisites[0].topic, change.practice.topic);
  assert.equal(first.prerequisites[0].strength, 'hard');
  assert.equal(first.prerequisites[0].itemId, undefined);
  assert.equal(first.prerequisites[0].evidence, 'untested');
  assert.deepEqual(Object.keys(recommendations), [read.id]);
});

test('仅对具体错答给出对应建议，兼容同值数字', () => {
  for (const [origin, target, values] of [
    [compare, change, ['3', '＋３', ' 6 / 2 ', '-3/-1', '3.0']],
    [read, axis, ['0', '−0', '0.0', '０/２']],
    [read, term, ['−2', '－２.０', '4/-2', '-4/2']],
    [line, point, ['A', ' d ']],
    [line, null, ['B', 'C', 'AD']],
    [read, null, ['', ' ', '2', '0/0', '0x0', '4']],
    [compare, null, ['3x', '-3', '3.1', '1/0', '3e0']],
  ]) {
    for (const given of values) {
      const { recommendations } = buildKnowledge({ items, events: [attempt(origin, given)] });
      assert.equal(recommendations[origin.id]?.itemId, target?.id, given);
    }
  }
});

test('原题改答替换或清除旧建议，其他原题保留', () => {
  const events = [attempt(compare, '3'), attempt(read, '0'), attempt(read, '-2')];
  assert.equal(buildKnowledge({ items, events }).recommendations[read.id].itemId, term.id);
  for (const latest of [attempt(read, '2'), attempt(read, '0', 'ok'), { ...attempt(read, '0'), grader: 'local' }]) {
    assert.deepEqual(Object.keys(buildKnowledge({ items, events: [...events, latest] }).recommendations), [compare.id]);
  }
});

test('首答证据与最新判分分开，首答后的求助和订正不重写首次表现', () => {
  const hint = row(axis, { kind: 'hint' });
  const wrong = attempt(axis, 'x');
  const ok = attempt(axis, 'y', 'ok');
  for (const [rows, evidence, result] of [
    [[hint], 'untested', undefined], [[hint, ok], 'guided', 'ok'],
    [[row(axis, { kind: 'answer' }), wrong], 'guided', 'wrong'],
    [[ok, hint], 'passed', 'ok'], [[wrong, hint, ok], 'failed', 'ok'],
    [[{ ...ok, grading: 'self' }], 'guided', undefined],
  ]) {
    const check = buildKnowledge({ items, events: [attempt(read, '0'), ...rows] }).recommendations[read.id];
    assert.equal(check.evidence, evidence);
    assert.equal(check.result, result);
  }
});

test('缺题、错技能、错考点和保留题均不能触发检查', () => {
  const events = [attempt(read, '0')];
  for (const fields of [null, { skill: intercept }, { topic: graph }, { grading: 'self' }, { retest_stage: 'transfer' }]) {
    const check = fields && { ...axis, practice: { ...axis.practice, ...fields } };
    assert.deepEqual(buildKnowledge({ items: [read, check], events }).recommendations, {});
  }
  const other = { ...read, practice: { ...read.practice, skill: slope } };
  assert.deepEqual(buildKnowledge({ items: [other, axis], events: [attempt(other, '0')] }).recommendations, {});
  assert.deepEqual(buildKnowledge({ items, events: [attempt(other, '0')] }).recommendations, {});
});

const bank = ['content-v2', 'drills', 'bank'].flatMap(dir => {
  const base = new URL('./' + dir + '/', repoUrl);
  return readdirSync(base).filter(file => file.endsWith('.json'))
    .map(file => JSON.parse(readFileSync(new URL(file, base), 'utf8')));
});
const byId = new Map(bank.map(item => [item.id, item]));

test('三科 20 个考点按实有题分出 35 项技能，原题和先修检查各出现一次', () => {
  const { topics } = buildKnowledge({ items: bank });
  assert.deepEqual(topics.slice(0, 2).map(t => t.id), [concept, graph]);
  assert.equal(new Set(topics.map(t => t.id)).size, 20);
  const ids = [];
  for (const [subject, count] of [['math', 27], ['physics', 4], ['chemistry', 4]]) {
    assert.equal(topics.filter(t => t.subject === subject).flatMap(t => t.skills).length, count);
  }
  for (const topic of topics) {
    assert.ok(topic.name && topic.summary);
    for (const check of topic.prerequisites) {
      if (!check.itemId) continue;
      const { practice } = byId.get(check.itemId);
      assert.equal(practice.topic, check.topic);
      assert.equal(practice.skill, undefined);
      ids.push(check.itemId);
    }
    for (const { name, drills } of topic.skills) {
      assert.ok(drills.length);
      for (const drill of drills) {
        const { practice, subject } = byId.get(drill.id);
        assert.equal(topic.subject, { math: 'math', phys: 'physics', chem: 'chemistry' }[subject]);
        assert.equal(practice.topic, topic.id);
        assert.equal(practice.skill, name);
        assert.ok(drill.label);
        ids.push(drill.id);
      }
    }
  }
  assert.deepEqual(ids.sort(), bank.filter(i => i.practice.purpose !== 'retest').map(i => i.id).sort());
  assert.equal(new Set(ids).size, 118);
  const reserved = bank.filter(i => i.practice.purpose === 'retest');
  const hidden = buildKnowledge({ items: reserved, events: reserved.map(i => attempt(i, '1')) });
  assert.deepEqual(hidden, buildKnowledge({ items: [] }));
});

test('配方补项、漏根、列举与不放回抽取只匹配指定错答，订正后撤销建议', () => {
  const square = 'math-mt8a-ch16-004-square-check';
  const root = 'math-mt7b-ch8-001-root-check';
  const probability = 'math-mt9a-ch25-001-prob-check';
  for (const [suffix, check, matches, misses] of [
    ['21-002-basic-fill', square, ['8'], []],
    ['21-002-standard-solve', root, ['−5', '2/2'], ['3', '-9', '-5,1', '-5,-5', '1/0']],
    ['21-002-retest-reserved', root, ['-9', '1'], ['-5', '0', '-9,1']],
    ['25-002-space-start', probability, ['A', ' b '], ['C', 'D', 'AB']],
    ['25-002-remove-start', probability, [' a '], ['B', 'C', 'D']],
  ]) {
    const original = byId.get('math-mt9a-ch' + suffix);
    const short = byId.get(check);
    const build = (...events) => buildKnowledge({ items: bank, events });
    const wrong = attempt(original, matches[0]);
    for (const given of matches) {
      const state = build(attempt(original, given), attempt(short, '0'));
      const recommendation = state.recommendations[original.id];
      assert.equal(recommendation.itemId, check);
      assert.equal(recommendation.strength, check === root ? 'soft' : 'hard');
      assert.equal(recommendation.evidence, 'failed');
    }
    for (const given of misses) assert.deepEqual(build(wrong, attempt(original, given)).recommendations, {});
    assert.deepEqual(build(wrong, attempt(original, 'x', 'ok')).recommendations, {});
    assert.deepEqual(build({ ...wrong, grader: 'local' }).recommendations, {});
    assert.deepEqual(build({ ...wrong, skill: slope }).recommendations, {});
  }
});

test('综合题只答对第一问时，考点页不标为整题通过', () => {
  const original = byId.get('integrated-linear-basic');
  const result = events => buildKnowledge({ items: [original], events }).topics.at(-1).skills[0].drills[0].result;
  const correct = attempt(original, '1', 'ok');
  const wrong = { ...attempt(original, '0'), part_id: 'p1' };
  const partial = { ...correct, part_id: 'p2', complete: false };
  assert.equal(result([{ ...partial, part_id: 'unknown' }]), undefined);
  assert.equal(result([partial]), 'partial');
  assert.equal(result([wrong, partial]), 'wrong');
  assert.equal(result([wrong, { ...partial, part_id: 'p1' }]), 'partial');
  assert.equal(result([{ ...correct, complete: true }]), 'ok');
});

test('K07 同技能补强：两道不同未订正错题才推荐未见普通练习，订正后重算，复测不入选', () => {
  const a = item('math-mt8b-ch23-002-slope-start', graph, slope);
  const b = item('slope-practice-b', graph, slope, 2, 'practice');
  const c = item('slope-practice-c', graph, slope, 3, 'practice', 'standard');
  const d = item('slope-practice-d', graph, slope, 4, 'variant', 'advanced');
  const mixed = item('slope-parts', graph, slope, 5, 'practice', 'standard');
  mixed.parts = [{ id: 'p1', label: '一', model: { answer: { kind: 'value', input: { kind: 'number' } } } },
    { id: 'p2', label: '二', model: { answer: { kind: 'value', input: { kind: 'number' } } } }];
  const reserved = { id: 'slope-retest', title: '保留题', practice: { topic: graph, skill: slope,
    order: 9, purpose: 'retest', difficulty: 'basic', grading: 'server', retest_stage: 'next' } };
  const group = (events, browsed = []) => buildKnowledge({
    items: [a, b, c, d, mixed, reserved], events, browsed })
    .topics.find(t => t.id === graph).skills[0];

  // 一道错不触发。
  const alone = group([attempt(a, '3')]);
  assert.equal(alone.reinforce, undefined);
  assert.equal(alone.shortfall, undefined);
  // 两道不同错题触发，推荐题号最小的未见普通练习，不是保留题，也不是错题本身。
  const after = group([attempt(a, '3'), attempt(b, '5')]);
  assert.deepEqual(after.reinforce, { id: c.id, title: c.title });
  assert.equal(after.shortfall, undefined);
  // 分问未订正的错算一道：另一问已对仍按错题计，与 b 凑成两道，推荐仍是题号最小的未见题。
  const partWrong = { ...attempt(mixed, '1'), part_id: 'p1' };
  const partOk = { ...attempt(mixed, '2'), part_id: 'p2', result: 'ok', complete: true };
  assert.equal(group([attempt(a, '3', 'ok'), partWrong, partOk, attempt(b, '5')]).reinforce.id, c.id);
  assert.equal(group([{ ...attempt(a, '3'), grader: 'local' }, attempt(b, '5')]).reinforce, undefined);
  // 仅浏览过（position.marks 按题号传入）的题不算未见，推荐跳到下一道。
  assert.equal(group([attempt(a, '3'), attempt(b, '5')], [mixed.id]).reinforce.id, c.id);
  // 订正重算：b 答对后只剩一道未订正，建议消失。
  assert.equal(group([attempt(a, '3'), attempt(b, '5'), attempt(b, '5', 'ok')]).reinforce, undefined);
  // 未见过的题若看过提示，不算未见；无未见题时明确缺口。
  const peeked = group([attempt(a, '3'), attempt(b, '5'),
    row(c, { kind: 'hint' }), row(d, { kind: 'hint' })], [mixed.id]);
  assert.equal(peeked.reinforce, undefined);
  assert.equal(peeked.shortfall, true);
});
