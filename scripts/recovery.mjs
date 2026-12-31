import { repoUrl } from './paths.mjs';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { graphFor } from '../shared/runtime/bank-graphs.mjs';
import { createPractice } from '../shared/runtime/practice.mjs';

function load(folder) {
  const dir = new URL(folder, repoUrl);
  return readdirSync(dir).filter(name => name.endsWith('.json')).sort()
    .map(name => JSON.parse(readFileSync(new URL(name, dir), 'utf8')));
}

const slope = 'math-mt8b-ch23-002-slope';
const formula = 'math-mt8b-ch23-002-formula';
const supplement = 'test-slope-next';

function newCandidate(original) {
  const item = structuredClone(original);
  item.id = supplement;
  item.title = '判断函数变化（回放测试）';
  item.practice.order++;
  item.stem.text = '一次函数满足 f(1) = 3，f(4) = 9。当 x 增大时，函数值怎样变化？';
  item.model.steps = [{ id: 's1', say: '从两点计算斜率 (9 - 3) / (4 - 1) = 2。' }];
  item.model.answer.key = 'A';
  item.model.answer.text = '斜率为正，函数值随 x 增大而增大，选 A。';
  return item;
}

export function replayRecovery() {
  const items = load('./content-v2/');
  const drills = load('./drills/');
  const bank = load('./bank/');
  const store = new Map();
  const user = 'recovery';
  let day = 1;
  const clock = () => new Date(Date.UTC(2027, 0, day, 3));
  let practice = createPractice(items, store, clock, drills, bank, graphFor);
  const history = [];

  function answer(id, given, result = 'ok') {
    const before = store.get(user)?.length ?? 0;
    assert.equal(practice.grade({ id, given }, user)?.result, result, id);
    const events = store.get(user);
    assert.equal(events.length, before + 1);
    const row = events.at(-1);
    assert.deepEqual([row.item_id, row.result, row.grading, row.grader, row.created_at],
      [id, result, 'server', 'shared-grade-kernel', clock().toISOString()]);
  }

  for (; day <= 200; day++) {
    if (day === 101) {
      const extra = newCandidate(items.find(q => q.id === slope + '-next'));
      practice = createPractice([...items, extra], store, clock, drills, bank, graphFor);
    }
    const { date, tasks, plan } = practice.study(user);
    assert.equal(date, clock().toISOString().slice(0, 10));
    assert.ok(plan.minutes <= 40, date);
    const pending = plan.items.filter(row => row.kind === 'retest' && !row.done).map(row => row.id);
    function snapshot(prefix) {
      const task = tasks.find(t => t.questions[0].id === prefix + '-basic');
      const { level, stage, status, due, dueItem } = task;
      if (level !== 'mastered' && (stage !== 'transfer' || status === 'scheduled')) {
        assert.ok(!task.questions.some(q => q.id === prefix + '-transfer'), date);
      }
      return { level, stage, status, due, dueItem };
    }
    history.push({ date, slope: snapshot(slope), formula: snapshot(formula), pending });

    switch (day) {
      case 1: answer(slope + '-basic', 'C'); break;
      case 2:
        answer(slope + '-next', 'A', 'wrong');
        answer(slope + '-next', 'B');
        break;
      case 40: answer(formula + '-basic', 'A'); break;
      case 49: answer(formula + '-next', '-7'); break;
      case 51: answer(formula + '-transfer', '12'); break;
      case 101: answer(supplement, 'A'); break;
      case 103: answer(slope + '-transfer', 'D'); break;
    }
  }
  return history;
}

if (import.meta.main) {
  const days = replayRecovery();
  console.log(JSON.stringify({
    days: days.length,
    missingDays: days.filter(d => d.slope.status === 'missing').length,
    overdueDays: days.filter(d => d.formula.status === 'overdue').length,
    supplement: days[100].slope,
    final: days.at(-1),
  }, null, 2));
}
