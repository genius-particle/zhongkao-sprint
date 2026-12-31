import { repoUrl } from '../../scripts/paths.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { gradeItemAnswer } from '../../shared/grade.mjs';

const directory = new URL('./drills/', repoUrl);
const concept = '辨别一次函数与正比例函数';
const slope = '判断增减性';
const formula = '由点求解析式';
const intercept = '辨认截距与平移';

// 题号、独立核算的答案、典型错答、技能、顺序。先修检查只挂考点。
const cases = [
  ['math-mt8b-ch23-001-concept-start', 'C', 'A', concept, 1],
  ['math-mt8b-ch23-001-concept-standard', 'A', 'B', concept, 3],
  ['math-mt8b-ch23-001-concept-variant', '-2', '1', concept, 4],
  ['math-mt8b-ch23-002-slope-start', '9', '-9', slope, 1],
  ['math-mt8b-ch23-002-slope-standard', '-2', '-12', slope, 3],
  ['math-mt8b-ch23-002-slope-variant', '3', '2', slope, 4],
  ['math-mt8b-ch23-002-formula-start', '3', '6', formula, 11],
  ['math-mt8b-ch23-002-formula-standard', '13', '18', formula, 13],
  ['math-mt8b-ch23-002-formula-variant', 'B', 'A', formula, 14],
  ['math-mt8b-ch23-002-intercept-start', '4', '-2', intercept, 6],
  ['math-mt8b-ch23-002-intercept-basic', '3', '-7', intercept, 7],
  ['math-mt8b-ch23-002-intercept-standard', '2', '-2', intercept, 8],
  ['math-mt8b-ch23-002-intercept-variant', '7', '-5', intercept, 9],
  ['math-mt8b-ch23-001-constant-term-check', 'A', 'B'],
  ['math-mt8b-ch22-002-axis-value-check', 'A', 'B'],
  ['math-mt7b-ch9-001-coord-check', 'A', 'B'],
  ['math-mt8b-ch22-001-change-check', 'A', 'C'],
];

const levels = {
  start: ['basic', 'diagnostic'],
  basic: ['basic', 'practice'],
  standard: ['standard', 'practice'],
  variant: ['advanced', 'variant'],
  check: ['basic', 'diagnostic'],
};

test('专项目录仅含指定的练习和先修检查', () => {
  assert.deepEqual(readdirSync(directory).sort(), cases.map(([id]) => id + '.json').sort());
});

for (const [id, correct, wrong, skill, order = 1] of cases) {
  test(id, () => {
    const item = JSON.parse(readFileSync(new URL(id + '.json', directory), 'utf8'));
    const { practice, source, model, stem } = item;
    const [, grade, chapter, point] = id.split('-');
    const topic = ['mt', grade.slice(2), chapter, point].join('_');
    const [difficulty, purpose] = levels[id.split('-').at(-1)];
    assert.equal(item.id, id);
    assert.equal(item.v, 2);
    assert.equal(item.subject, 'math');
    assert.deepEqual(item.knowledge_points.map(p => p.id), [topic]);
    assert.deepEqual(practice, {
      topic, ...(skill && { skill }), difficulty, purpose, order, grading: 'server',
    });
    assert.equal(source.exam, '原创');
    assert.equal(source.author, 'exam-prep-kb 本仓库自编');
    assert.deepEqual(source.books, [grade === 'mt7b' ? '7-down' : '8-down']);
    assert.equal(source.license, 'CC-BY-SA-4.0');
    assert.ok(item.title.trim() && stem.text.trim() && model.answer.text.trim());
    assert.equal(model.steps.length, 3);
    assert.ok(model.steps.every(step => step.say.trim()));
    assert.deepEqual(stem.figures, id.endsWith('-formula-variant') ? [{
      id: 'graph', alt: '直角坐标系，每格表示一个单位，横轴向右、纵轴向上为正方向',
    }] : []);
    if (/^[A-D]$/.test(correct)) {
      assert.deepEqual(model.answer.options.map(o => o.key), ['A', 'B', 'C', 'D']);
      assert.ok(model.answer.options.every(o => o.text.trim()));
    } else {
      assert.equal(model.answer.value, Number(correct));
    }
    assert.equal(gradeItemAnswer(model, correct).result, 'ok');
    assert.equal(gradeItemAnswer(model, wrong).result, 'wrong');
  });
}
