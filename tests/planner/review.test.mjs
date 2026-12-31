import { repoUrl } from '../../scripts/paths.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createPractice } from '../../shared/runtime/practice.mjs';
import { reviewFor } from '../../planner/review.mjs';

const date = '2027-01-02';
const skill = { name: '配方', topic: '方程', subject: 'math' };
const question = id => ({ id, title: '题目' + id });
const drill = id => ({ ...question(id), ...skill });
const multi = { ...drill('d'), parts: [{ id: 'x', label: '第一问' }, { id: 'y', label: '第二问' }] };
const tasks = [{ ...skill, questions: [question('planned'), { ...question('instant'), retest: true },
  { ...question('reserved'), retest: true, stage: 'next' }] }];
const drills = [{ ...drill('other'), topic: '不同考点' }, { ...drill('phys'), subject: 'physics' },
  { ...drill('chem'), subject: 'chemistry' }, ...['a', 'b', 'c'].map(drill), multi];
const plan = { items: [{ id: 'planned' }] };

function review(...rows) {
  const events = rows.map(([item_id, result = 'wrong', extra], i) => ({
    id: i + 1, item_id, result, grading: 'server', grader: 'shared-grade-kernel',
    created_at: '2027-01-01T16:00:00Z', ...extra,
  }));
  return reviewFor({ tasks, drills, events, date, plan });
}

test('后问受助或复测受助，只记完成，独立与复测通过均不增加', () => {
  const { parts, summary } = review(['d', 'ok', { part_id: 'x' }], ['d', 'ok', { part_id: 'y', assisted: true }],
    ['instant', 'ok', { assisted: true }], ['reserved', 'ok', { source: 'courseware-assisted' }]);
  assert.deepEqual(parts, { attempts: 2, correct: 2, completed: 1, independent: 0, corrected: 0 });
  assert.deepEqual(summary, { completed: 3, independent: 0, corrected: 0, retests: 0 });
});

test('自评、已订正和仅复测错答不推荐，错题本仍保留未订正的复测', () => {
  for (const rows of [[], [['a', 'wrong', { grading: 'self' }]], [['a'], ['a', 'ok']],
    [['instant']], [['reserved']]]) {
    assert.deepEqual(review(...rows).suggestions, []);
  }
  assert.deepEqual(review(['instant'], ['reserved']).mistakes.map(r => r.id), ['reserved', 'instant']);
  assert.deepEqual(review(['a'], ['a', 'ok']).mistakes, []);
});

test('清单内错答带出同科同考点同技能未见题，加练去重且待订正优先', () => {
  const { suggestions, mistakes } = review(['planned'], ['d', 'wrong', { part_id: 'x' }],
    ['d', 'wrong', { part_id: 'y' }], ['d', 'wrong', { part_id: 'x' }]);
  assert.deepEqual(mistakes.map(r => [r.id, r.partId]), [['d', 'x'], ['d', 'y'], ['planned', undefined]]);
  assert.deepEqual(suggestions.map(r => r.id), ['d', 'a', 'b']);
  assert.equal(suggestions[0].label, '第一问');
  assert.match(suggestions[0].reason, /答错/);
  assert.match(suggestions[1].reason, /配方/);
  assert.deepEqual(review(['planned'], ['a', 'ok'], ['b', undefined, { kind: 'hint', result: undefined }],
    ['d', 'ok', { part_id: 'x' }]).suggestions.map(r => r.id), ['c']);
  assert.deepEqual(review(['chem'], ['phys'], ['a']).mistakes.map(r => r.subject), ['math', 'physics', 'chemistry']);
});

test('清单外单列的进行中和已完成项不推荐，无效与未来记录不计入今天', () => {
  const events = ['planned', 'a', 'b', 'c'].map((item_id, index) => ({
    id: index + 1, item_id, result: 'wrong', grading: 'server', grader: 'shared-grade-kernel',
    created_at: ['2027-01-02T01:00:00Z', '2027-01-02T02:00:00Z', 'invalid', '2027-01-02T16:00:00Z'][index],
  }));
  const state = reviewFor({ tasks, drills, events, date,
    plan: { ...plan, activeExtra: [{ id: 'a' }], completedExtra: [{ id: 'b' }] } });
  assert.deepEqual(state.mistakes.map(r => r.id), ['a', 'planned']);
  assert.deepEqual(state.suggestions.map(r => r.id), ['c', 'd']);
});

test('多问按请求和事件去重，跨北京午夜订正，未完成时另一问仍显示', () => {
  const x = { part_id: 'x', requestId: 'retry', created_at: '2027-01-01T15:59:59Z' };
  const rows = [['d', 'wrong', x], ['d', 'wrong', x], ['d', 'wrong', { ...x, id: 1, requestId: 'other' }],
    ['d', 'ok', { part_id: 'y' }]];
  const before = review(...rows);
  assert.deepEqual(before.parts, { attempts: 2, correct: 1, completed: 0, independent: 0, corrected: 0 });
  assert.equal(before.mistakes[0].partId, 'x');
  const after = review(...rows, ['d', 'ok', { part_id: 'x', complete: true }]);
  assert.deepEqual(after.mistakes, []);
  assert.deepEqual(after.parts, { attempts: 3, correct: 2, completed: 1, independent: 0, corrected: 1 });
  assert.deepEqual(after.summary, { completed: 1, independent: 0, corrected: 1, retests: 0 });
});

test('即时复测独立通过单列，求助和订正不能算复测通过', () => {
  const state = review(['instant', 'ok'], ['reserved', 'wrong'], ['reserved', 'ok'],
    ['a', undefined, { kind: 'answer', result: undefined }], ['a', 'ok'], ['b', 'ok']);
  assert.deepEqual(state.summary, { completed: 4, independent: 1, corrected: 1, retests: 1 });
});

test('服务端真实多问复测全问首答正确才单列，个人多问统计跨日累积', () => {
  const bank = ['basic', 'retest', 'next'].map(stage =>
    JSON.parse(readFileSync(new URL('./bank/phys-motion-' + stage + '.json', repoUrl), 'utf8')));
  for (const helped of [false, true]) {
    const store = new Map();
    let day = 1;
    const service = createPractice([], store, () => new Date(Date.UTC(2027, 0, day)), [], bank);
    const current = () => reviewFor({ ...service.study('u'), events: store.get('u') });
    function answer(stage, partId, given) {
      assert.equal(service.grade({ id: 'phys-motion-' + stage, partId, given }, 'u').result, 'ok');
    }
    answer('basic', 'p1', '3');
    answer('basic', 'p2', '2.4');
    day++;
    answer('next', 'p2', '2');
    assert.equal(current().summary.completed, 0);
    if (helped) service.help({ id: 'phys-motion-next', partId: 'p1', kind: 'hint' }, 'u');
    answer('next', 'p1', '160');
    assert.deepEqual(current().summary, { completed: 1, independent: 0, corrected: 0, retests: helped ? 0 : 1 });
    assert.deepEqual(current().parts, { attempts: 4, correct: 4, completed: 2, independent: helped ? 1 : 2, corrected: 0 });
  }
});

test('加练建议至多三道未锁定普通题，已见与清单内排除，分问不互相清错', () => {
  const pool = ['a', 'b', 'c', 'd', 'e'].map(drill);
  const half = { ...drill('half'), parts: [{ id: 'x', label: '第一问' }, { id: 'y', label: '第二问' }] };
  const wrongPlanned = { id: 1, item_id: 'planned', result: 'wrong', grading: 'server',
    grader: 'shared-grade-kernel', created_at: '2027-01-01T16:00:00Z' };
  const capped = reviewFor({ tasks, drills: [...pool, half], events: [wrongPlanned], date, plan });
  assert.deepEqual(capped.suggestions.map(r => r.id), ['a', 'b', 'c']);
  assert.ok(capped.suggestions.every(r => !r.retest && !r.weeklyOf));
  // 已见（部分通过）的同技能题不再进入建议。
  const seen = reviewFor({ tasks, drills: [half, ...pool], events: [wrongPlanned,
    { id: 2, item_id: 'half', part_id: 'x', result: 'ok', grading: 'server',
      grader: 'shared-grade-kernel', created_at: '2027-01-01T16:00:00Z' }], date, plan });
  assert.deepEqual(seen.suggestions.map(r => r.id), ['a', 'b', 'c']);
  // 另一分问答对不清错分问：建议仍带待订正分问，同技能补一道，多余截断。
  const perPart = reviewFor({ tasks, drills: [multi, drill('f')], events: [wrongPlanned,
    { id: 2, item_id: 'd', part_id: 'x', result: 'wrong', grading: 'server',
      grader: 'shared-grade-kernel', created_at: '2027-01-01T16:00:00Z' },
    { id: 3, item_id: 'd', part_id: 'y', result: 'ok', grading: 'server',
      grader: 'shared-grade-kernel', created_at: '2027-01-01T16:00:00Z' }], date, plan });
  assert.deepEqual(perPart.suggestions.map(r => [r.id, r.partId]), [['d', 'x'], ['f', undefined]]);
  assert.deepEqual(perPart.mistakes.map(r => [r.id, r.partId]), [['d', 'x'], ['planned', undefined]]);
});
