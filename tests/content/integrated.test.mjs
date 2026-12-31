import { repoUrl } from '../../scripts/paths.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { gradeItemAnswer } from '../../shared/grade.mjs';

const bank = new URL('./bank/', repoUrl);
const stages = ['basic', 'retest', 'next', 'transfer'];
const skills = {
  linear: ['mt_8b_ch23_004', '分段计算用量与时间', 12],
  quadratic: ['mt_9a_ch21_005', '根据面积还原尺寸', 7],
  probability: ['mt_9a_ch25_002', '按不同条件筛选有序结果', 23],
};

// 各行独立记录题干条件、所求量、正确作答、典型误答和推导依据。
const cases = {
  'linear-basic': ['180升', ['10分钟', '84', '60', '12×4'], ['排空', '17', '11', '132÷12']],
  'linear-retest': ['制版费30元', ['13块', '200', '170', '5×10'], ['225元', '15', '16', '余5元']],
  'linear-next': ['420本', ['第9分钟', '210', '150', '12×(9−5)'], ['60本', '14', '9', '18+12']],
  'linear-transfer': ['45瓦时', ['11小时', '25', '35', '60−45'], ['至少剩12瓦时', '6', '7', '12×5']],
  'quadratic-basic': ['多3厘米', ['宽是多少厘米', '5', '8', 'x(x+3)=40'], ['多少厘米边条', '34', '17', 'x(x+3)=70']],
  'quadratic-retest': ['宽18厘米', ['留边宽多少厘米', '2', '19', '(24−2x)(18−2x)'], ['长是多少厘米', '16', '10', '24×18−272']],
  'quadratic-next': ['26米围栏', ['72平方米', '4', '9', 'x(26−2x)=72'], ['60平方米', '20', '6', 'y(26−y)÷2']],
  'quadratic-transfer': ['多4', ['120块', '8', '10', '(x+2)(x+4)'], ['128块', '117', '128', '(x−1)(x+7)']],
  'probability-basic': ['四个等大扇区', ['和为5', '1/4', '1/3', '(3,2)'], ['积至少为6', '5/12', '1/4', '3或4']],
  'probability-retest': ['不放回', ['大于30', '1/2', '1/4', '十位为3或4'], ['3的倍数', '1/3', '1/6', '12、21、24、42']],
  'probability-next': ['放回洗匀', ['原点右侧', '2/3', '1/3', '1+2+3'], ['路程合计', '1/3', '2/9', '(−2,−2)']],
  'probability-transfer': ['1至5号', ['隔一个', '3/10', '3/20', '相差2'], ['至少一个', '7/10', '2/5', '3×2=6']],
};

test('每项综合技能恰有四个阶段', () => {
  const files = Object.keys(skills).flatMap(key => stages.map(stage => 'integrated-' + key + '-' + stage + '.json'));
  assert.deepEqual(readdirSync(bank).filter(name => name.startsWith('integrated-')).sort(), files.sort());
  assert.deepEqual(Object.keys(cases).map(key => 'integrated-' + key + '.json').sort(), files);
});

for (const [key, [condition, ...checks]] of Object.entries(cases)) {
  test('综合应用 ' + key, () => {
    const id = 'integrated-' + key;
    const item = JSON.parse(readFileSync(new URL(id + '.json', bank), 'utf8'));
    const [group, stage] = key.split('-');
    const [topic, skill, order] = skills[group];
    const i = stages.indexOf(stage);
    assert.deepEqual([item.id, item.v, item.subject], [id, 2, 'math']);
    assert.ok(item.title.trim());
    assert.equal(item.source.exam, '原创');
    assert.match(item.source.author, /AI辅助编写/);
    assert.equal(item.source.license, 'CC-BY-SA-4.0');
    assert.deepEqual(item.source.books, [group === 'linear' ? 'math-8-down' : 'math-9-up']);
    assert.equal(item.knowledge_points[0].id, topic);
    assert.deepEqual(item.practice, {
      topic, skill, order: order + i, grading: 'server',
      difficulty: ['basic', 'basic', 'standard', 'advanced'][i],
      purpose: i === 0 ? 'practice' : 'retest',
      ...(i >= 2 && { retest_stage: stage }),
    });
    assert.ok(item.stem.text.includes(condition));
    assert.deepEqual(item.stem.figures, []);
    assert.deepEqual(item.shared, { scene: [] });
    assert.equal(item.parts.length, checks.length);
    checks.forEach(([target, correct, wrong, reasoning], j) => {
      const { id, label, ask, knowledge_points, model } = item.parts[j];
      assert.deepEqual([id, label], ['p' + (j + 1), '第' + (j + 1) + '问']);
      assert.ok(ask.includes(target));
      assert.equal(knowledge_points[0].id, topic);
      assert.ok(knowledge_points[0].why.length >= 4);
      assert.deepEqual(model.events, ['cw:complete']);
      assert.deepEqual(model.steps.map(step => step.id), ['s1', 's2', 's3']);
      const [hint, work, conclusion] = model.steps.map(step => step.say);
      assert.ok(hint.length >= 10);
      assert.doesNotMatch(hint, /=/);
      assert.ok(!hint.match(/[0-9]+(?:\/[0-9]+)?/g)?.includes(correct));
      assert.ok(work.includes(reasoning));
      assert.ok(conclusion.includes(correct));
      assert.equal(model.answer.text, conclusion);
      assert.equal(model.answer.kind, 'value');
      const [a, b = 1] = correct.split('/');
      assert.equal(model.answer.value, a / b);
      assert.equal(gradeItemAnswer(model, correct).result, 'ok');
      assert.equal(gradeItemAnswer(model, wrong).result, 'wrong');
      assert.equal(gradeItemAnswer(model, ' ').result, 'unreadable');
    });
  });
}

test('逐个枚举等可能有序结果，交叉核对分数答案', () => {
  function verify(stage, pairs, ...events) {
    events.forEach((event, i) => {
      const [a, b] = cases['probability-' + stage][i + 1][1].split('/').map(Number);
      assert.equal(pairs.filter(([x, y]) => event(x, y)).length * b, pairs.length * a);
    });
  }
  const pairs = (xs, ys = xs) => xs.flatMap(x => ys.map(y => [x, y]));
  const distinct = ([x, y]) => x !== y;
  verify('basic', pairs([1, 2, 3], [1, 2, 3, 4]), (x, y) => x + y === 5, (x, y) => x * y >= 6);
  verify('retest', pairs([1, 2, 3, 4]).filter(distinct), (x, y) => 10 * x + y > 30, (x, y) => (10 * x + y) % 3 === 0);
  verify('next', pairs([-2, 1, 3]), (x, y) => x + y > 0, (x, y) => Math.abs(x) + Math.abs(y) === 4);
  verify('transfer', pairs([1, 2, 3, 4, 5]).filter(distinct),
    (x, y) => Math.abs(x - y) === 2, (x, y) => [x, y].some(n => n === 1 || n === 5));
});
