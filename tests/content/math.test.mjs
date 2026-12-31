import { repoUrl } from '../../scripts/paths.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { evaluateAnswer } from '../../shared/runtime/attempts.mjs';
import { gradeItemAnswer } from '../../shared/grade.mjs';

// 按考点和技能分组。每行记录题号后缀、核对后的作答、顺序、难度、用途和可选复测阶段。
const groups = [
  ['mt_7b_ch8_001', undefined, [
    ['root-check', '-6,6', 1, 'basic', 'diagnostic'],
  ]],
  ['mt_8a_ch16_004', undefined, [
    ['square-check', '16', 1, 'basic', 'diagnostic'],
  ]],
  ['mt_8b_ch23_001', '辨别一次函数与正比例函数', [
    ['concept-next', 'A', 5, 'standard', 'retest', 'next'],
    ['concept-transfer', '-3', 6, 'advanced', 'retest', 'transfer'],
  ]],
  ['mt_8b_ch23_002', '由点求解析式', [
    ['formula-next', '-7', 15, 'standard', 'retest', 'next'],
    ['formula-transfer', '12', 16, 'advanced', 'retest', 'transfer'],
  ]],
  ['mt_8b_ch23_002', '辨认截距与平移', [
    ['intercept-next', '7', 10, 'standard', 'retest', 'next'],
    ['intercept-retest', '-8', 10, 'standard', 'retest'],
    ['intercept-transfer', '-10', 11, 'advanced', 'retest', 'transfer'],
  ]],
  ['mt_8b_ch23_003', '读图解方程', [
    ['equation', '-2', 1, 'basic', 'diagnostic'],
    ['equation-basic', '-3', 4, 'basic', 'practice'],
    ['equation-next', '3', 7, 'standard', 'retest', 'next'],
    ['equation-retest', '-2', 7, 'standard', 'retest'],
    ['equation-standard', '2', 5, 'standard', 'practice'],
    ['equation-transfer', '3', 8, 'advanced', 'retest', 'transfer'],
    ['equation-variant', '1', 6, 'advanced', 'variant'],
  ]],
  ['mt_8b_ch23_003', '读图定范围', [
    ['inequality', 'C', 2, 'standard', 'diagnostic'],
    ['inequality-basic', 'B', 8, 'basic', 'practice'],
    ['inequality-next', 'A', 11, 'standard', 'retest', 'next'],
    ['inequality-retest', '4', 11, 'standard', 'retest'],
    ['inequality-standard', '-1', 9, 'standard', 'practice'],
    ['inequality-transfer', 'C', 12, 'advanced', 'retest', 'transfer'],
    ['inequality-variant', 'D', 10, 'advanced', 'variant'],
  ]],
  ['mt_8b_ch23_003', '读交点解方程组', [
    ['system', '(1,2)', 3, 'standard', 'diagnostic'],
    ['system-basic', '(-2,3)', 12, 'basic', 'practice'],
    ['system-next', '(-1,2)', 15, 'standard', 'retest', 'next'],
    ['system-retest', '(2,-3)', 15, 'standard', 'retest'],
    ['system-standard', '5', 13, 'standard', 'practice'],
    ['system-transfer', '(3,-1)', 16, 'advanced', 'retest', 'transfer'],
    ['system-variant', '(-3,-2)', 14, 'advanced', 'variant'],
  ]],
  ['mt_8b_ch23_004', '确定实际取值范围', [
    ['domain-basic', '11', 7, 'basic', 'practice'],
    ['domain-next', '10', 10, 'standard', 'retest', 'next'],
    ['domain-retest', '10', 10, 'standard', 'retest'],
    ['domain-standard', '11', 8, 'standard', 'practice'],
    ['domain-start', 'C', 6, 'basic', 'diagnostic'],
    ['domain-transfer', '23', 11, 'advanced', 'retest', 'transfer'],
    ['domain-variant', '8', 9, 'advanced', 'variant'],
  ]],
  ['mt_8b_ch23_004', '建立模型与比较方案', [
    ['model-basic', '11', 2, 'basic', 'practice'],
    ['model-next', 'A', 5, 'standard', 'retest', 'next'],
    ['model-retest', '75', 5, 'standard', 'retest'],
    ['model-standard', '34', 3, 'standard', 'practice'],
    ['model-start', '26', 1, 'basic', 'diagnostic'],
    ['model-transfer', '11', 6, 'advanced', 'retest', 'transfer'],
    ['model-variant', '7', 4, 'advanced', 'variant'],
  ]],
  ['mt_9a_ch21_001', '化一般式与识别系数', [
    ['form-basic', '0', 2, 'basic', 'practice'],
    ['form-next', '-12', 5, 'standard', 'retest', 'next'],
    ['form-retest', '-2', 5, 'standard', 'retest'],
    ['form-standard', '-7', 3, 'standard', 'practice'],
    ['form-start', '-8', 1, 'basic', 'diagnostic'],
    ['form-transfer', '-4', 6, 'advanced', 'retest', 'transfer'],
    ['form-variant', '3', 4, 'advanced', 'variant'],
  ]],
  ['mt_9a_ch21_001', '根据结构选择解法', [
    ['method-basic', 'D', 12, 'basic', 'practice'],
    ['method-next', 'A', 15, 'standard', 'retest', 'next'],
    ['method-retest', 'D', 15, 'standard', 'retest'],
    ['method-standard', 'B', 13, 'standard', 'practice'],
    ['method-start', 'A', 11, 'basic', 'diagnostic'],
    ['method-transfer', 'B', 16, 'advanced', 'retest', 'transfer'],
    ['method-variant', 'C', 14, 'advanced', 'variant'],
  ]],
  ['mt_9a_ch21_002', '配方解方程', [
    ['advanced-variant', '3,11', 4, 'advanced', 'variant'],
    ['basic-fill', '25', 1, 'basic', 'diagnostic'],
    ['complete-basic', '7', 2, 'basic', 'practice'],
    ['next', '-4,10', 5, 'standard', 'retest', 'next'],
    ['retest-reserved', '-9,1', 5, 'standard', 'retest'],
    ['standard-solve', '-5,1', 3, 'standard', 'practice'],
    ['transfer', '7', 6, 'advanced', 'retest', 'transfer'],
  ]],
  ['mt_9a_ch21_002', '直接开平方', [
    ['square-basic', '-1,7', 12, 'basic', 'practice'],
    ['square-next', '2/3,2/3', 15, 'standard', 'retest', 'next'],
    ['square-retest', '1/2,5/2', 15, 'standard', 'retest'],
    ['square-standard', '-4,2', 13, 'standard', 'practice'],
    ['square-start', '-6,6', 11, 'basic', 'diagnostic'],
    ['square-transfer', '1', 16, 'advanced', 'retest', 'transfer'],
    ['square-variant', '无实根', 14, 'advanced', 'variant'],
  ]],
  ['mt_9a_ch21_003', '用判别式判断实根', [
    ['delta-basic', '1', 2, 'basic', 'practice'],
    ['delta-next', '1', 5, 'standard', 'retest', 'next'],
    ['delta-retest', '0', 5, 'standard', 'retest'],
    ['delta-standard', '无实根', 3, 'standard', 'practice'],
    ['delta-start', '9', 1, 'basic', 'diagnostic'],
    ['delta-transfer', '3', 6, 'advanced', 'retest', 'transfer'],
    ['delta-variant', '3', 4, 'advanced', 'variant'],
  ]],
  ['mt_9a_ch21_003', '用求根公式求解', [
    ['formula-basic', '9', 12, 'basic', 'practice'],
    ['formula-next', '-1,3/5', 15, 'standard', 'retest', 'next'],
    ['formula-retest', '-3/2,-3/2', 15, 'standard', 'retest'],
    ['formula-standard', '-2/3,1/2', 13, 'standard', 'practice'],
    ['formula-start', '6', 11, 'basic', 'diagnostic'],
    ['formula-transfer', '6', 16, 'advanced', 'retest', 'transfer'],
    ['formula-variant', '-1/2,2', 14, 'advanced', 'variant'],
  ]],
  ['mt_9a_ch21_004', '提公因式保留零根', [
    ['common-basic', '-4,0', 2, 'basic', 'practice'],
    ['common-next', '0,1', 5, 'standard', 'retest', 'next'],
    ['common-retest', '0,3', 5, 'standard', 'retest'],
    ['common-standard', '0,3/2', 3, 'standard', 'practice'],
    ['common-start', '0,5', 1, 'basic', 'diagnostic'],
    ['common-transfer', '0,6', 6, 'advanced', 'retest', 'transfer'],
    ['common-variant', '-2,3', 4, 'advanced', 'variant'],
  ]],
  ['mt_9a_ch21_004', '分解为两个一次因式', [
    ['factor-basic', '-1/3,1/3', 12, 'basic', 'practice'],
    ['factor-next', '-3/2,1/2', 15, 'standard', 'retest', 'next'],
    ['factor-retest', '7,7', 15, 'standard', 'retest'],
    ['factor-standard', '-3,5', 13, 'standard', 'practice'],
    ['factor-start', '-3,8', 11, 'basic', 'diagnostic'],
    ['factor-transfer', '7', 16, 'advanced', 'retest', 'transfer'],
    ['factor-variant', '1/2,3', 14, 'advanced', 'variant'],
  ]],
  ['mt_9a_ch21_005', '列方程解决实际问题', [
    ['apply-basic', '6', 2, 'basic', 'practice'],
    ['apply-next', '2', 5, 'standard', 'retest', 'next'],
    ['apply-retest', '0.2', 5, 'standard', 'retest'],
    ['apply-standard', '8', 3, 'standard', 'practice'],
    ['apply-start', '5', 1, 'basic', 'diagnostic'],
    ['apply-transfer', '45', 6, 'advanced', 'retest', 'transfer'],
    ['apply-variant', '2', 4, 'advanced', 'variant'],
  ]],
  ['mt_9a_ch25_001', '辨别事件与概率范围', [
    ['event-basic', '1', 2, 'basic', 'practice'],
    ['event-next', 'B', 5, 'standard', 'retest', 'next'],
    ['event-retest', 'A', 5, 'standard', 'retest'],
    ['event-standard', '0', 3, 'standard', 'practice'],
    ['event-start', 'B', 1, 'basic', 'diagnostic'],
    ['event-transfer', 'C', 6, 'advanced', 'retest', 'transfer'],
    ['event-variant', 'D', 4, 'advanced', 'variant'],
  ]],
  ['mt_9a_ch25_001', undefined, [
    ['prob-check', '2/3', 6, 'basic', 'diagnostic'],
  ]],
  ['mt_9a_ch25_002', '按等可能结果计数', [
    ['equal-basic', '1/5', 2, 'basic', 'practice'],
    ['equal-next', '4/13', 5, 'standard', 'retest', 'next'],
    ['equal-retest', '4', 5, 'standard', 'retest'],
    ['equal-standard', '1/2', 3, 'standard', 'practice'],
    ['equal-start', '1/4', 1, 'basic', 'diagnostic'],
    ['equal-transfer', '2/3', 6, 'advanced', 'retest', 'transfer'],
    ['equal-variant', '2/3', 4, 'advanced', 'variant'],
  ]],
  ['mt_9a_ch25_002', '不放回抽取的概率', [
    ['remove-basic', '1/2', 17, 'basic', 'practice'],
    ['remove-key', '2/5', 22, 'advanced', 'variant'],
    ['remove-next', '2/7', 20, 'standard', 'retest', 'next'],
    ['remove-prize', '3/10', 21, 'standard', 'practice'],
    ['remove-retest', '1/3', 20, 'standard', 'retest'],
    ['remove-standard', '1/2', 18, 'standard', 'practice'],
    ['remove-start', 'C', 16, 'basic', 'diagnostic'],
    ['remove-transfer', '4/5', 21, 'advanced', 'retest', 'transfer'],
    ['remove-variant', '7/10', 19, 'advanced', 'variant'],
  ]],
  ['mt_9a_ch25_002', '放回抽取的概率', [
    ['replace-basic', '1/9', 12, 'basic', 'practice'],
    ['replace-next', '1/4', 15, 'standard', 'retest', 'next'],
    ['replace-retest', '2/9', 15, 'standard', 'retest'],
    ['replace-standard', '12/25', 13, 'standard', 'practice'],
    ['replace-start', 'B', 11, 'basic', 'diagnostic'],
    ['replace-transfer', '3/8', 16, 'advanced', 'retest', 'transfer'],
    ['replace-variant', '37/64', 14, 'advanced', 'variant'],
  ]],
  ['mt_9a_ch25_002', '列表与树状图的样本空间', [
    ['space-basic', '24', 7, 'basic', 'practice'],
    ['space-next', '6', 10, 'standard', 'retest', 'next'],
    ['space-retest', 'B', 10, 'standard', 'retest'],
    ['space-standard', 'A', 8, 'standard', 'practice'],
    ['space-start', 'C', 6, 'basic', 'diagnostic'],
    ['space-transfer', '6', 11, 'advanced', 'retest', 'transfer'],
    ['space-variant', 'D', 9, 'advanced', 'variant'],
  ]],
  ['mt_9a_ch25_003', '用多次试验的频率估计概率', [
    ['frequency-archery', '0.729', 7, 'advanced', 'variant'],
    ['frequency-basic', '0.81', 2, 'basic', 'practice'],
    ['frequency-next', '215/1000', 5, 'standard', 'retest', 'next'],
    ['frequency-retest', '0.07', 5, 'standard', 'retest'],
    ['frequency-sprout', '0.872', 6, 'standard', 'practice'],
    ['frequency-standard', '0.3', 3, 'standard', 'practice'],
    ['frequency-start', '0.37', 1, 'basic', 'diagnostic'],
    ['frequency-transfer', '1500', 6, 'advanced', 'retest', 'transfer'],
    ['frequency-variant', 'B', 4, 'advanced', 'variant'],
  ]],
];

const books = { '7b': '7-down', '8a': '8-up', '8b': '8-down', '9a': '9-up' };
const bank = new URL('./bank/', repoUrl);
const filenames = [];

function checkAnswer(model, correct) {
  const { answer } = model;
  assert.ok(answer.text.trim());
  const grade = input => gradeItemAnswer(model, input).result;
  assert.equal(grade(correct), 'ok');
  if (/^[A-D]$/.test(correct)) {
    assert.equal(answer.kind, 'choice');
    assert.deepEqual(answer.options.map(o => o.key), ['A', 'B', 'C', 'D']);
    for (const { key, text } of answer.options) {
      assert.ok(text.trim());
      if (key !== correct) assert.equal(grade(key), 'wrong');
    }
  } else if (answer.kind === 'text') {
    assert.ok(answer.accept.includes(correct));
    for (const form of answer.accept) assert.equal(grade(form), 'ok');
    const [first, second] = correct.split(',');
    if (answer.rootPair || answer.integerRootPair) {
      assert.equal(grade(second + ',' + first), 'ok');
      if (first === second) assert.equal(grade(first), 'ok');
    }
    assert.equal(grade('10,11'), 'wrong');
  } else {
    assert.equal(answer.kind, 'value');
    const [n, d = 1] = correct.split('/').map(Number);
    assert.equal(answer.value, n / d);
    assert.equal(grade(String(n / d + 1)), 'wrong');
  }
}

for (const [topic, skill, cases] of groups) {
  const [, grade, chapter, point] = topic.split('_');
  for (const [suffix, correct, order, difficulty, purpose, stage] of cases) {
    const id = ['math', 'mt' + grade, chapter, point, suffix].join('-');
    filenames.push(id + '.json');
    test(id, () => {
      const item = JSON.parse(readFileSync(new URL(id + '.json', bank), 'utf8'));
      const { source, stem, model } = item;
      assert.equal(item.id, id);
      assert.equal(item.v, 2);
      assert.equal(item.subject, 'math');
      assert.equal(source.exam, '原创');
      assert.equal(source.author, 'exam-prep-kb 本仓库自编');
      assert.equal(source.license, 'CC-BY-SA-4.0');
      assert.deepEqual(source.books, [books[grade]]);
      assert.ok(source.note.trim());
      assert.doesNotMatch(source.note, /[\\/]/);
      assert.deepEqual(item.knowledge_points.map(p => p.id), [topic]);
      assert.ok(item.knowledge_points[0].why.trim());
      assert.deepEqual(item.practice, {
        topic, ...(skill && { skill }), order, difficulty, purpose,
        ...(stage && { retest_stage: stage }), grading: 'server',
      });
      assert.ok(item.title.trim() && stem.text.trim());
      assert.equal(stem.figures.length, topic === 'mt_8b_ch23_003' ? 1 : 0);
      for (const figure of stem.figures) {
        assert.deepEqual(figure, { id: 'graph', alt: figure.alt });
        assert.ok(figure.alt.trim());
      }
      assert.deepEqual(model.scene, []);
      assert.ok([2, 3].includes(model.steps.length));
      model.steps.forEach((step, i) => {
        assert.equal(step.id, 's' + (i + 1));
        assert.ok(step.say.trim());
      });
      checkAnswer(model, correct);
    });
  }
}

test('数学补充题库共 154 题，和已有题目无重复', () => {
  assert.equal(filenames.length, 154);
  assert.deepEqual(readdirSync(bank).filter(f => f.startsWith('math-')).sort(), filenames.sort());
  for (const dir of ['content-v2', 'drills']) {
    const existing = readdirSync(new URL('./' + dir + '/', repoUrl));
    assert.deepEqual(existing.filter(f => filenames.includes(f)), []);
  }
});

test('原创精确分数题：练习口径只收精确分数，普通对照单元与默认旧件口径不变', () => {
  const load = dir => readdirSync(new URL('./' + dir + '/', repoUrl))
    .filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(new URL('./' + dir + '/' + f, repoUrl), 'utf8')));
  const models = ['bank', 'content-v2', 'drills'].flatMap(load).flatMap(item => item.parts ?? [item]).map(p => p.model);
  const exact = models.filter(m => m.answer.kind === 'value' && m.answer.input?.exact === true);
  const controls = models.filter(m => m.answer.kind === 'value' && !m.answer.input.exact && m.answer.input.placeholder?.includes('分数'));
  assert.equal(exact.length, 8);
  assert.equal(controls.length, 32);
  for (const model of exact) {
    const a = model.answer;
    const [n, d] = a.expr.split('/').map(Number);
    assert.ok(Number.isInteger(n) && Number.isInteger(d) && d > 0, a.expr);
    const equivalent = [a.expr, ' (' + a.expr + ') ', n + '÷' + d, '(' + n + '*3)/(' + d + '×3)', '-(-' + n + '/' + d + ')',
      '(' + a.expr + ')^1', '\\frac{' + n + '}{' + d + '}', a.expr + '+1-1', a.expr + '+0/3', '(' + a.expr + ')*2/2',
      2 * n + '/' + (2 * d), '(' + n + '+' + n + ')/(' + d + '*2)', '1-(' + d + '-' + n + ')/' + d];
    const approx = [String(a.value), n + '.0/' + d, a.expr + '+0.0', n + '/' + d + '.00',
      '(' + a.expr + ')+1/10000000000000', '(' + a.expr + ')+1/1000000000000000000',
      Math.round(a.value * 1e12) + '/1000000000000'];
    const unreadable = ['', ' ', a.expr + '+', a.expr + '/0', a.expr + '/(1-1)', a.expr + '*0^0', a.expr + '*(3-3)^0', a.expr + '+0/0',
      // 带小数但非法或未定义：不记错，仍按读不出处理
      a.expr + '+0.0+', a.expr + '*0.0^0'];
    const unequal = ['(' + a.expr + ')+1', a.expr + '-1/10^14', a.expr + '+1/10^18', '(' + a.expr + ')*2', a.expr + '+1/9007199254740993'];
    for (const given of equivalent) {
      assert.equal(evaluateAnswer(model, given)?.result, 'ok', given);
      assert.equal(gradeItemAnswer(model, given, { practice: true }).result, 'ok', given);
    }
    for (const given of approx) {
      assert.equal(evaluateAnswer(model, given)?.result, 'wrong', given);
      assert.equal(gradeItemAnswer(model, given, { practice: true }).result, 'wrong', given);
      // 缺省口径维持旧件约定：容差内的小数与近似展开仍收
      assert.equal(gradeItemAnswer(model, given).result, 'ok', given);
    }
    for (const given of unreadable) {
      assert.equal(evaluateAnswer(model, given)?.result, 'unreadable', given);
      assert.equal(gradeItemAnswer(model, given, { practice: true }).result, 'unreadable', given);
    }
    for (const given of unequal) {
      assert.equal(evaluateAnswer(model, given)?.result, 'wrong', given);
      assert.equal(gradeItemAnswer(model, given, { practice: true }).result, 'wrong', given);
    }
    assert.equal(gradeItemAnswer(model, '(' + a.expr + ')+1').result, 'wrong');
    // 排版壳会整段吞掉其中的运算：剥壳后恰为标答串也不许过（练习口径）；缺省口径照旧不动
    for (const given of [a.expr + '\\text{+1}', a.expr + '\\mathrm{/0}', a.expr + '\\le\\leftft\\text{+1}']) {
      assert.notEqual(gradeItemAnswer(model, given, { practice: true }).result, 'ok', given);
      assert.notEqual(evaluateAnswer(model, given)?.result, 'ok', given);
    }
    assert.equal(evaluateAnswer(model, a.expr.padStart(33)), null);
  }
  for (const model of controls) {
    const a = model.answer;
    for (const [given, want] of [[String(a.value), 'ok'], [a.expr, 'ok'], [String(a.value + 1), 'wrong']]) {
      assert.equal(gradeItemAnswer(model, given).result, want, given);
      assert.equal(gradeItemAnswer(model, given, { practice: true }).result, want, given);
      assert.equal(evaluateAnswer(model, given)?.result, want, given);
    }
  }
  // 合成红例：幂与非整数算式、未定义式、小数等式、等值大分数；识别只按结构标记，不针对具体题
  const synthetic = { answer: { kind: 'value', input: { kind: 'expr', exact: true }, expr: '3/4', value: 0.75, tol: 1e-6 } };
  const grade = (given, options) => gradeItemAnswer(synthetic, given, options).result;
  for (const [given, want] of [
    ['3/4', 'ok'], ['-(-3/4)', 'ok'], ['6000000/8000000', 'ok'], ['-3/4', 'wrong'], ['2000000/3000000', 'wrong'],
    ['(3/4)^2', 'wrong'], ['sqrt(3)/4', 'unreadable'], ['3/4*x', 'unreadable'],
    ['3/4*pi', 'unreadable'], ['3/4^0.5', 'unreadable'], ['(3/4)^x', 'unreadable'], ['3/4*2^-1', 'unreadable'],
    ['9^999999', 'unreadable'], ['3/0', 'unreadable'], ['0/4', 'wrong'],
    ['3/4+0.0+', 'unreadable'], ['3/4*0.0^0', 'unreadable'],
  ]) assert.equal(grade(given, { practice: true }), want, given);
  for (const given of ['3/4\\text{+1}', '3/4\\mathrm{/0}', '3/4\\tex\\leftt{+1}', '3/4\\quad']) {
    assert.notEqual(grade(given, { practice: true }), 'ok', given);
  }
  // 目标不是普通整数字面量分数的 exact 单元不启用练习口径，保持旧件行为
  const nonFraction = { answer: { kind: 'value', input: { kind: 'expr', exact: true }, expr: '2^3/4', value: 2, tol: 1e-6 } };
  assert.equal(gradeItemAnswer(nonFraction, '2', { practice: true }).result, 'ok');
  assert.equal(gradeItemAnswer(nonFraction, '2.0', { practice: true }).result, 'ok');
  assert.equal(gradeItemAnswer(nonFraction, '8/5', { practice: true }).result, 'wrong');
});
