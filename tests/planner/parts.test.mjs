import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { partBoard, partSample, reportTable } from '../../planner/parts.mjs';

const list = [{ item: 'motion', title: '匀速运动', parts: ['first', 'second'] }];
const event = (kind, part_id) => ({ item_id: 'motion', kind, part_id });
const attempt = (result, part_id) => ({ item_id: 'motion', result, part_id, given: '个人答案', grading: 'server' });
const sample = (...rows) => partSample(list, rows);

test('空样本、没有分问标记和受限题不能形成分问指标', () => {
  assert.deepEqual(partBoard(list, []), { ready: false, item_count: 1, items: [] });
  assert.deepEqual(partBoard([], [sample(event('start', 'first'))]), { ready: false, item_count: 0, items: [] });
  assert.deepEqual(sample({ item_id: 'locked', result: 'ok' }), []);
  const report = partBoard(list, [sample(event('start'), attempt('wrong'), attempt('ok'))]);
  assert.ok(report.ready);
  const [item] = report.items;
  assert.equal(item.has_data, false);
  assert.equal(item.entered_item, 0);
  assert.deepEqual(item.uncovered, { events: 1, attempts: 2 });
  assert.equal(item.uncovered_total, 3);
  assert.equal(item.parts[0].attempts, 0);
  assert.equal(item.parts[0].correct_rate, '无数据');
  assert.equal(item.parts[0].arrival, '分母不足');
});

test('分问人数去重，重练按次计，完成与答对分开，缺失分问单列', () => {
  const students = Array.from({ length: 10 }, (_, i) => sample(
    event('start', 'first'), event('cw:start', 'first'), event('cw:complete', 'first'),
    ...(i < 6 ? [event('start', 'second'), attempt(i < 5 ? 'ok' : 'wrong', 'second')] : []),
    ...(i < 3 ? [event('cw:complete', 'second'), event('complete', 'second')] : []),
    ...(i < 2 ? [attempt('wrong', 'second')] : []),
  ));
  students.push(sample(attempt('ok')), sample(event('start')));
  assert.ok(!JSON.stringify(students).includes('个人答案'));
  const [item] = partBoard(list, students).items;
  assert.equal(item.entered_item, 10);
  assert.equal(item.parts[0].arrival, '100.0%');
  assert.equal(item.parts[0].completion, '100.0%');
  assert.deepEqual(item.parts[1], {
    part: 'second', entered_part: 6, completed: 3, arrival: '30.0%', completion: '50.0%',
    attempts: 8, correct: 5, correct_rate: '62.5%',
  });
  assert.deepEqual(item.uncovered, { events: 1, attempts: 1 });
});

test('仅整题无学习事件时才按作答兜底，分母为零或不足保留明确提示', () => {
  const saved = [sample(attempt('wrong', 'first'), attempt('ok', 'first')), sample(attempt('ok', 'second'))];
  const [fallback] = partBoard(list, saved).items;
  assert.equal(fallback.entered_item, 2);
  assert.equal(fallback.parts[0].arrival, '50.0%');
  assert.equal(fallback.parts[0].completion, '100.0%');
  assert.equal(fallback.parts[0].correct_rate, '50.0%');
  const [mixed] = partBoard(list, [...saved,
    sample(event('start', 'first'), event('complete', 'second')), sample(event('complete', 'second'))]).items;
  assert.equal(mixed.entered_item, 1);
  assert.equal(mixed.parts[0].completed, 0);
  assert.equal(mixed.parts[0].completion, '0.0%');
  assert.equal(mixed.parts[1].arrival, '分母不足');
  assert.equal(mixed.parts[1].completion, '分母不足');
  assert.equal(mixed.parts[1].correct_rate, '100.0%');
});

test('按学档替换汇总，重发、过期更新和清空不能重复累加或恢复旧样本', () => {
  const db = new DatabaseSync(':memory:');
  const table = reportTable((sql, ...params) => db.prepare(sql).all(...params), list);
  const a = { key: 'a', version: 1, rows: sample(attempt('wrong', 'first')) };
  table.replace(a);
  table.replace(a);
  table.replace({ key: 'b', version: 1, rows: sample(attempt('ok', 'first')) });
  assert.equal(table.read().items[0].parts[0].attempts, 2);
  table.replace({ key: 'a', version: 2, rows: [] });
  table.replace(a);
  assert.equal(table.read().items[0].parts[0].correct_rate, '100.0%');
  table.replace({ key: 'b', version: 2, rows: [] });
  assert.equal(table.read().ready, false);
  db.close();
});
