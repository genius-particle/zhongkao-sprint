import assert from 'node:assert/strict';
import test from 'node:test';
import { activities } from '../../shared/runtime/activities.mjs';
import { frame, drag, drawing } from '../../shared/board.mjs';
import { gradeItemAnswer } from '../../shared/grade.mjs';

const board = id => activities.get('lab-' + id).question.board;

test('场景切换、变量与测量联动，空场景不创建画板，实验装置只渲染一次', () => {
  assert.equal(frame({ scene: [] }), null);
  assert.equal(frame(board('choice')), null);
  const area = board('area');
  assert.deepEqual(frame(area).scene.map(s => s.id), ['field']);
  assert.equal(frame(area).env.area, 15);
  assert.equal(frame(area, 1).env.area, 16);
  assert.deepEqual(frame(area, 1).scene.map(s => s.id), ['field', 'diagonal']);
  assert.equal(frame(area, 1, { x: 5 }).env.height, 3);
  const wire = board('wire');
  assert.equal(frame(wire, 1).renderer, 'device');
  assert.equal(frame(wire, 1).scene.filter(s => s.highlight).length, 1);
  assert.throws(() => frame({ ...wire, scene: [...wire.scene, ...area.scene] }), /混/);
});

test('作者隐藏滑杆时仍能拖动半径，手柄自身的边界优先', () => {
  const dial = structuredClone(board('value'));
  dial.vars[0].slider = false;
  dial.scene.find(s => s.drag === 'radius').max = 2.9;
  const state = frame(dial);
  assert.equal(state.vars.length, 0);
  assert.equal(drag(state, 'R', { x: 2, y: 2 }).r, Math.hypot(2, 2));
  assert.equal(drag(state, 'R', { x: 4, y: 4 }).r, 2.9);
  assert.equal(drag(state, 'R', { x: 0, y: 0 }).r, 1.5);
});

test('沿径拖到两端，改变半径后分点仍在直径上', () => {
  const dial = board('value');
  const large = drag(frame(dial), 'R', { x: 4, y: 4 });
  const small = drag(frame(dial), 'R', { x: 0, y: 0 });
  assert.equal(frame(dial, 0, large).env.r, 3);
  assert.equal(frame(dial, 0, small).env.r, 1.5);
  const state = drag(frame(dial), 'D', { x: 20, y: 30 });
  const end = frame(dial, 0, state);
  assert.deepEqual(end.points.D, end.points.B);
  assert.equal(end.env.right, 0);
  assert.equal(frame(dial, 0, { ...state, ...small }).env.left, 3);
  const start = drag(end, 'D', { x: -20, y: -30 });
  assert.equal(frame(dial, 0, start).env.left, 0);
});

test('作图只序列化已拖动的笔点，预览与判分读取同一组坐标', () => {
  const model = board('force');
  const initial = frame(model);
  const guide = drag(initial, 'A', { x: 5, y: 2 });
  assert.equal(drawing(model, guide), '');
  const changes = { ...guide, ...drag(initial, 'P', { x: 0.1, y: -2.6 }) };
  const answer = drawing(model, changes);
  assert.deepEqual(JSON.parse(answer), { P: [0.1, -2.6] });
  assert.equal(frame(model, 0, changes).points.P.y, -2.6);
  assert.equal(gradeItemAnswer(activities.get('lab-force').model, answer).result, 'ok');
});

test('十三类图元依次按步骤解算，约束失配或未经支持的图元不能悄然消失', () => {
  const kinds = new Set();
  for (const { question } of activities.values()) {
    if (!question.board) continue;
    for (const index of question.board.steps.keys()) {
      const state = frame(question.board, index);
      for (const entry of state.scene) kinds.add(entry.kind);
      assert.ok(state.nodes.length);
      assert.doesNotMatch(JSON.stringify(state.nodes), /NaN|Infinity/);
    }
  }
  assert.deepEqual(kinds, new Set(['point', 'segment', 'label', 'wire', 'polygon', 'curve', 'arc',
    'symbol', 'box', 'circle', 'tick', 'arrow', 'surface']));
  assert.ok(frame(board('curve'), 1).nodes.some(n => n.attrs.d?.includes(' A')));
  assert.ok(frame(board('table'), 1).nodes.length > frame(board('table')).nodes.length);
  assert.throws(() => frame({ scene: [{ kind: 'unknown' }] }), /未知几何图元/);
  assert.throws(() => frame({ ...board('value'), scene: [{ kind: 'point', drag: 'xy', point: 'D' }] }), /约束/);
});

test('电池导线止于两极，灯泡与仪表导线止于圆周，开关按步闭合', () => {
  const diagram = of => ({
    board: { range: [[0, 22], [0, 13]] },
    points: [{ id: 'a', coord: [1, 5] }, { id: 'b', coord: [8, 5] }],
    scene: [{ kind: 'symbol', of, ab: ['a', 'b'], id: 'load', open: true }],
    steps: [{}, { set: { load: { open: false } } }],
  });
  for (const of of ['lamp', 'ammeter', 'voltmeter']) {
    const [left, right, circle] = frame(diagram(of)).nodes.map(n => n.attrs);
    assert.equal(left.x2, circle.cx - circle.r);
    assert.equal(right.x1, circle.cx + circle.r);
  }
  const [left, right, long, short] = frame(diagram('battery')).nodes.map(n => n.attrs);
  assert.equal(left.x2, long.x1);
  assert.equal(right.x1, short.x1);
  const blade = i => frame(diagram('switch'), i).nodes[2].attrs;
  assert.notEqual(blade(0).y1, blade(0).y2);
  assert.equal(blade(1).y1, blade(1).y2);
});
