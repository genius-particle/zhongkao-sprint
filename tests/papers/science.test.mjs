import test from 'node:test';
import assert from 'node:assert/strict';
import { createSciencePapers, clearScienceRecords, listScienceRecords, scienceSlotShape, legacyHistory } from '../../papers/science.mjs';
import physicsSamples from '../../papers/physics-samples.json' with { type: 'json' };
import chemistrySamples from '../../papers/chemistry-samples.json' with { type: 'json' };

// store 直接用 Map，支持 clearScienceRecords 遍历删除。
function makeStore() {
  return new Map();
}
const clock = () => '2027-01-01T00:00:00Z';

// 最小 catalog fixture，形状与 catalog/catalog.mjs 的 buildCatalog 输出一致：
// catalog.papers[subject] = [{ year, slots: [{ number, selfTests }] }]，年份倒序。
// selfTests 标签照抄 exam-tags.json 的考点自测映射，但不决定题型口径（题型看有无选项）。
const selfTestMap = {
  physics: { '2024/24': 1, '2025/4': 1, '2025/14': 1, '2026/7': 1, '2026/8': 1, '2026/10': 1, '2026/11': 1, '2026/22': 1 },
  chemistry: { '2025/11': 1, '2026/9': 1, '2026/14': 1 },
};
function fixtureCatalog() {
  const papers = {};
  for (const [subject, counts] of [['physics', 24], ['chemistry', 14]]) {
    papers[subject] = [2026, 2025, 2024].map(year => ({
      year,
      slots: Array.from({ length: counts }, (_, i) => ({
        number: i + 1,
        selfTests: selfTestMap[subject][year + '/' + (i + 1)] ? ['st'] : [],
      })),
    }));
  }
  return { papers };
}

function setup() {
  const store = makeStore();
  const handle = createSciencePapers(store, fixtureCatalog(), clock);
  return { store, handle };
}

test('114 个题位：物理 3×24，化学 3×14，79 个缺位由 samples 文件补齐', () => {
  const { handle } = setup();
  const phys = handle('u1', 'GET', '/solve/physics', {});
  const chem = handle('u1', 'GET', '/solve/chem', {});
  assert.equal(phys.status, 200);
  assert.equal(chem.status, 200);
  const physSlots = phys.data.years.flatMap(y => y.slots);
  const chemSlots = chem.data.years.flatMap(y => y.slots);
  assert.equal(physSlots.length, 72);
  assert.equal(chemSlots.length, 42);
  const filled = [...physSlots, ...chemSlots].filter(s => s.sample === true);
  assert.equal(filled.length, 79);
  // 补齐题是真实内容，不是固定占位：答案不全是 C，题面不带占位标记。
  for (const slot of filled) {
    assert.ok(!slot.title.includes('示范题'), slot.number + ' 不应是占位题');
    assert.ok(!slot.stem.startsWith('【示范题】'));
  }
});

test('补齐题答案分布不固定为 C', () => {
  const { handle } = setup();
  const q1 = handle('u1', 'GET', '/solve/physics/2024/1', {});
  assert.equal(q1.data.title, '时间的估测');
  assert.equal(q1.data.options?.length, 4);
  const answers = new Set();
  for (const year of [2024, 2025, 2026]) {
    for (let n = 1; n <= 24; n++) {
      const d = handle('u1', 'GET', `/solve/physics/${year}/${n}`, {}).data;
      if (d.options) answers.add(JSON.stringify(d.options) + d.parts.map(p => p.refAnswer).join('|'));
    }
  }
  assert.ok(answers.size > 10, '答案/选项应有足够多样性');
});

test('已存 35 题沿用 paper-practice 原创内容，不标示范题', () => {
  const { handle } = setup();
  const phys = handle('u1', 'GET', '/solve/physics/2025', {});
  const q4 = phys.data.slots.find(s => s.number === 4);
  assert.equal(q4.sample, false);
  assert.equal(q4.title, '做功与内能');
  const chem = handle('u1', 'GET', '/solve/chem/2024', {});
  assert.equal(chem.data.slots.filter(s => s.sample === false).length, 4);
});

test('E07：无年份跳最新，年卷标未做/部分/完成', () => {
  const { handle } = setup();
  const latest = handle('u1', 'GET', '/solve/physics', {});
  assert.equal(latest.data.latest, 2026);
  assert.deepEqual(latest.data.years.map(y => y.year), [2026, 2025, 2024]);
  assert.equal(latest.data.years[0].status, 'none');
  const paper = handle('u1', 'GET', '/solve/physics/2025', {});
  const q4 = paper.data.slots.find(s => s.number === 4);
  assert.equal(q4.status, 'none');
  handle('u1', 'POST', '/solve/physics/2025/5', { partId: 'p1', given: 'C' });
  const after = handle('u1', 'GET', '/solve/physics/2025', {});
  assert.equal(after.data.slots.find(s => s.number === 5).status, 'done');
  const years = handle('u1', 'GET', '/solve/physics', {});
  assert.equal(years.data.years.find(y => y.year === 2025).status, 'partial');
});

test('chem 别名与 chemistry 数据一致', () => {
  const { handle } = setup();
  const viaChem = handle('u1', 'GET', '/solve/chem/2026', {});
  const viaFull = handle('u1', 'GET', '/solve/chemistry/2026', {});
  assert.deepEqual(viaChem.data, viaFull.data);
});

test('E08：讲解型按服务端有效判分，对错均算已答，答错待订正', () => {
  const { handle } = setup();
  // physics/2025/4 是真实选择题“做功与内能”，示范答案 B；有选项，属讲解型。
  const wrong = handle('u1', 'POST', '/solve/physics/2025/4', { partId: 'p1', given: 'A' });
  assert.equal(wrong.data.parts.find(p => p.id === 'p1').state, 'wrong');
  // 已答数含答错：单问全答但答错 → 待订正，不冒充完成也不清零。
  assert.equal(wrong.data.status, 'fix');
  assert.equal(wrong.data.done, 1);
  const ok = handle('u1', 'POST', '/solve/physics/2025/4', { partId: 'p1', given: 'B' });
  assert.equal(ok.data.status, 'done');
  assert.equal(ok.data.done, 1);
  assert.equal(ok.data.required, 1);
});

test('E08：做卷型分问看自评，标记即计入，答错待订正', () => {
  const { handle } = setup();
  const slot = handle('u1', 'GET', '/solve/physics/2026/22', {});
  assert.equal(slot.data.mode, 'paper');
  handle('u1', 'POST', '/solve/physics/2026/22', { partId: 'p1', mark: 'wrong' });
  const mid = handle('u1', 'GET', '/solve/physics/2026/22', {});
  assert.equal(mid.data.status, 'partial');
  handle('u1', 'POST', '/solve/physics/2026/22', { partId: 'p2', mark: 'right' });
  // 全部自评但 p1 标错 → 待订正；改标答对后才是完成。
  assert.equal(handle('u1', 'GET', '/solve/physics/2026/22', {}).data.status, 'fix');
  handle('u1', 'POST', '/solve/physics/2026/22', { partId: 'p1', mark: 'right' });
  assert.equal(handle('u1', 'GET', '/solve/physics/2026/22', {}).data.status, 'done');
});

test('答错待订正仍可看整题讲解订正；GET 响应携带 revision 供写操作回传', () => {
  const { handle, store } = setup();
  const fresh = handle('u1', 'GET', '/solve/physics/2025/4', {});
  assert.equal(fresh.data.explain, null);
  assert.equal(fresh.data.revision, 0);
  handle('u1', 'POST', '/solve/physics/2025/4', { partId: 'p1', given: 'A' });
  const wrong = handle('u1', 'GET', '/solve/physics/2025/4', {});
  // 全部必答问已答即可看讲解订正，但完成态只认无待订正。
  assert.equal(wrong.data.explainLocked, false);
  assert.ok(wrong.data.explain);
  assert.equal(wrong.data.status, 'fix');
  store.set('revision/u1', 3);
  assert.equal(handle('u1', 'GET', '/solve/chem/2026', {}).data.revision, 3);
  // H19 清单保持契约形状，不带 revision。
  const items = handle('u1', 'GET', '/api/me/items?subject=physics&year=2026', {});
  assert.equal('revision' in items.data, false);
});

test('题位透传原卷分值与题图', () => {
  const { handle } = setup();
  const fig = handle('u1', 'GET', '/solve/physics/2024/9', {}).data;
  assert.ok(fig.figure?.path && Array.isArray(fig.figure.labels) && fig.figure.labels.length > 0);
  const listed = handle('u1', 'GET', '/solve/physics/2024', {}).data;
  assert.ok(listed.slots.every(s => typeof s.score === 'string' || s.score === null));
});

test('2025/21 杠杆加挂钩码：分问标答与解释一致判右侧下沉', () => {
  const { handle } = setup();
  const slot = handle('u1', 'GET', '/solve/physics/2025/21', {});
  assert.equal(slot.data.required, 2);
  assert.equal(slot.data.parts[0].refAnswer, '4 N');
  assert.ok(slot.data.parts[1].refAnswer.includes('右侧下沉'));
  assert.ok(slot.data.parts[1].refAnswer.includes('2Gd'));
  assert.ok(slot.data.parts[1].refAnswer.includes('3Gd'));
  handle('u1', 'POST', '/solve/physics/2025/21', { partId: 'p1', mark: 'right' });
  handle('u1', 'POST', '/solve/physics/2025/21', { partId: 'p2', mark: 'right' });
  const done = handle('u1', 'GET', '/solve/physics/2025/21', {});
  assert.ok(String(done.data.explain).includes('右侧下沉'));
});

test('2024/15 参照物题改写后单选唯一，答案未答不泄露、作答后可见', () => {
  const { handle } = setup();
  const fresh = handle('u1', 'GET', '/solve/physics/2024/15', {});
  // 客观题未答时不得提前泄露答案：整题 answer 缺省，按问示范答案也不返回。
  assert.equal(fresh.data.answer, undefined);
  assert.equal(fresh.data.parts[0].refAnswer, null);
  assert.ok(fresh.data.stem.includes('乙车相对站台静止'));
  assert.ok(fresh.data.stem.includes('两个观察结论不同的原因'));
  assert.equal(fresh.data.options.filter(o => o.includes('参照物')).length, 1);
  // 先提交错误选项 B：单问全答但答错 → 待订正，该问示范答案此时可见。
  const wrong = handle('u1', 'POST', '/solve/physics/2024/15', { partId: 'p1', given: 'B' });
  assert.equal(wrong.data.parts[0].state, 'wrong');
  assert.equal(wrong.data.parts[0].refAnswer, 'D');
  assert.equal(wrong.data.status, 'fix');
  // 提交 D 订正后完成，整题解释可读且归因参照物。
  const ok = handle('u1', 'POST', '/solve/physics/2024/15', { partId: 'p1', given: 'D' });
  assert.equal(ok.data.status, 'done');
  assert.ok(String(ok.data.explain).includes('参照物'));
});

test('2025/17 斜面题按两问拆分并分别自评', () => {
  const { handle } = setup();
  const slot = handle('u1', 'GET', '/solve/physics/2025/17', {});
  assert.equal(slot.data.required, 2);
  assert.ok(slot.data.stem.includes('匀速直线下滑'));
  assert.equal(slot.data.parts[0].refAnswer, '沿斜面向上');
  handle('u1', 'POST', '/solve/physics/2025/17', { partId: 'p1', mark: 'right' });
  assert.equal(handle('u1', 'GET', '/solve/physics/2025/17', {}).data.status, 'partial');
  handle('u1', 'POST', '/solve/physics/2025/17', { partId: 'p2', mark: 'right' });
  assert.equal(handle('u1', 'GET', '/solve/physics/2025/17', {}).data.status, 'done');
});

test('无题图的样例不得引用如图、下图或图中', () => {
  for (const file of [physicsSamples, chemistrySamples]) {
    for (const [slot, sample] of Object.entries(file)) {
      assert.ok(!/如图|下图|图中/.test(sample.stem), slot + ' 题面无题图却引用图示');
    }
  }
});

test('进度按用户、学科、年份、题号独立保存', () => {
  const { handle } = setup();
  handle('u1', 'POST', '/solve/physics/2025/5', { partId: 'p1', given: 'C' });
  const other = handle('u2', 'GET', '/solve/physics/2025', {});
  assert.equal(other.data.slots.find(s => s.number === 5).status, 'none');
  const chem = handle('u1', 'GET', '/solve/chem/2025', {});
  assert.equal(chem.data.slots.find(s => s.number === 11).status, 'none');
});

test('H19：/api/me/items 按 subject 和 year 筛选并给出分问分母', () => {
  const { handle } = setup();
  handle('u1', 'POST', '/solve/physics/2026/22', { partId: 'p1', mark: 'right' });
  const items = handle('u1', 'GET', '/api/me/items?subject=physics&year=2026', {});
  assert.equal(items.status, 200);
  assert.equal(items.data.items.length, 24);
  const q22 = items.data.items.find(i => i.number === 22);
  assert.equal(q22.done, 1);
  assert.equal(q22.required, 2);
  assert.equal(q22.status, 'partial');
  const q7 = items.data.items.find(i => i.number === 7);
  assert.equal(q7.required, 1);
  const chemOnly = handle('u1', 'GET', '/api/me/items?subject=chem&year=2026', {});
  assert.equal(chemOnly.data.items.length, 14);
});

test('H19：/api/me/items 只精确匹配清单路径，不拦截其它题目接口', () => {
  const { handle } = setup();
  assert.equal(handle('u1', 'GET', '/api/me/items/physics/2026', {}), undefined);
  assert.equal(handle('u1', 'POST', '/api/me/items?subject=physics&year=2026', {}), undefined);
  assert.equal(handle('u1', 'GET', '/solve/physics/2026', {}).status, 200);
});

test('讲解在做完才开放：讲解型单问与做卷型多问都先锁定', () => {
  const { handle } = setup();
  // 讲解型单问 physics/2024/1“时间的估测”，示范答案 A
  const fresh = handle('u1', 'GET', '/solve/physics/2024/1', {});
  assert.equal(fresh.data.explain, null);
  assert.equal(fresh.data.explainLocked, true);
  handle('u1', 'POST', '/solve/physics/2024/1', { partId: 'p1', given: 'A' });
  const done = handle('u1', 'GET', '/solve/physics/2024/1', {});
  assert.equal(done.data.explainLocked, false);
  assert.ok(String(done.data.explain).includes('眼保健操'));
  // 两问做卷型：只自评一问仍锁讲解
  handle('u1', 'POST', '/solve/physics/2024/22', { partId: 'p1', mark: 'right' });
  assert.equal(handle('u1', 'GET', '/solve/physics/2024/22', {}).data.explain, null);
  handle('u1', 'POST', '/solve/physics/2024/22', { partId: 'p2', mark: 'right' });
  assert.ok(handle('u1', 'GET', '/solve/physics/2024/22', {}).data.explain);
});

test('客观题不提前给示范答案，作答后才按问展示；selfTests 标签不改变题型口径', () => {
  const { handle } = setup();
  // physics/2025/4 带考点自测标签但是选择题，仍按讲解型服务端判分。
  const fresh = handle('u1', 'GET', '/solve/physics/2025/4', {});
  assert.equal(fresh.data.mode, 'explain');
  assert.equal(fresh.data.parts.find(p => p.id === 'p1').refAnswer, null);
  const wrong = handle('u1', 'POST', '/solve/physics/2025/4', { partId: 'p1', given: 'A' });
  assert.equal(wrong.data.parts.find(p => p.id === 'p1').state, 'wrong');
  assert.equal(wrong.data.parts.find(p => p.id === 'p1').refAnswer, 'B');
  handle('u1', 'POST', '/solve/physics/2025/4', { partId: 'p1', given: 'B' });
  const after = handle('u1', 'GET', '/solve/physics/2025/4', {});
  assert.equal(after.data.parts.find(p => p.id === 'p1').state, 'right');
  assert.equal(after.data.parts.find(p => p.id === 'p1').refAnswer, 'B');
});

test('自评型作答前即可按问看示范答案再自评', () => {
  const { handle } = setup();
  const slot = handle('u1', 'GET', '/solve/physics/2026/22', {});
  assert.equal(slot.data.mode, 'paper');
  const refs = slot.data.parts.map(p => p.refAnswer);
  assert.ok(refs.every(r => typeof r === 'string' && r.length > 0));
  assert.ok(refs[0].includes('150 N'));
  handle('u1', 'POST', '/solve/physics/2026/22', { partId: 'p1', mark: 'right' });
  assert.equal(handle('u1', 'GET', '/solve/physics/2026/22', {}).data.parts.find(p => p.id === 'p1').state, 'right');
});

test('多问拆分：题干描述留在 intro，各分问关联内容与示范答案', () => {
  const { handle } = setup();
  const slot = handle('u1', 'GET', '/solve/physics/2024/22', {});
  assert.equal(slot.data.required, 2);
  assert.ok(slot.data.intro.includes('设备'), '描述段应留在 intro');
  assert.equal(slot.data.parts[0].prompt, '求压强');
  assert.equal(slot.data.parts[0].refAnswer, '5000 Pa');
  assert.equal(slot.data.parts[1].prompt, '面积加倍后压强为多少');
  assert.equal(slot.data.parts[1].refAnswer, '2500 Pa');
  // 单问不带 intro
  const single = handle('u1', 'GET', '/solve/physics/2024/11', {});
  assert.equal(single.data.intro, null);
  assert.equal(single.data.required, 1);
});

test('客观题判分与自评分开：讲解型拒绝伪造 mark，自评型拒绝 given', () => {
  const { handle } = setup();
  assert.equal(handle('u1', 'POST', '/solve/physics/2025/4', { partId: 'p1', mark: 'right' }).status, 400);
  assert.equal(handle('u1', 'POST', '/solve/physics/2026/22', { partId: 'p1', given: 'abc' }).status, 400);
  // 讲解型可自判的 mark 不被采纳
  const forged = handle('u1', 'POST', '/solve/physics/2024/1', { partId: 'p1', given: 'A', mark: 'right' });
  assert.equal(forged.status, 400);
  assert.equal(handle('u1', 'GET', '/solve/physics/2024/1', {}).data.status, 'none');
});

test('E08：无效选项不记作答，多选按集合判分，重开题位保留我的选择', () => {
  const { handle } = setup();
  const path = '/solve/physics/2024/9';
  const grade = given => handle('u1', 'POST', path, { partId: 'p1', given });
  for (const raw of ['Z', '1', 'AAB', 'A💡', 'X,Y']) assert.equal(grade(raw).status, 400);
  const empty = handle('u1', 'GET', path).data;
  assert.equal(empty.done, 0);
  assert.equal(empty.multiple, true);
  assert.equal(empty.explain, null);
  assert.equal(grade('A').data.status, 'fix');
  assert.equal(grade('c, A').data.status, 'done');
  const reopened = handle('u1', 'GET', path).data;
  assert.equal(reopened.parts[0].given, 'AC');
  assert.equal(handle('u2', 'GET', path).data.parts[0].given, null);
  assert.equal(handle('u1', 'POST', '/solve/physics/2025/4', { partId: 'p1', given: 'AB' }).status, 400);
});

test('拒绝非法 partId、空作答和超长输入', () => {
  const { handle } = setup();
  assert.equal(handle('u1', 'POST', '/solve/physics/2026/22', { partId: 'p9', mark: 'right' }).status, 400);
  assert.equal(handle('u1', 'POST', '/solve/physics/2026/22', { partId: 'p1' }).status, 400);
  assert.equal(handle('u1', 'POST', '/solve/physics/2025/4', { partId: 'p1' }).status, 400);
  assert.equal(handle('u1', 'POST', '/solve/physics/2025/4', { partId: 'p1', given: '   ' }).status, 400);
  assert.equal(handle('u1', 'POST', '/solve/physics/2025/4', { partId: 'p1', given: 'x'.repeat(201) }).status, 400);
  assert.equal(handle('u1', 'POST', '/solve/physics/2025/4', { partId: 'p1', given: 42 }).status, 400);
  assert.equal(handle('u1', 'POST', '/solve/physics/2026/22', { partId: 'p1', mark: 'yes' }).status, 400);
});

test('不匹配的路由返回 undefined，未知年份/题号返回 404', () => {
  const { handle } = setup();
  assert.equal(handle('u1', 'GET', '/solve/unknown', {}), undefined);
  assert.equal(handle('u1', 'DELETE', '/solve/physics', {}), undefined);
  assert.equal(handle('u1', 'GET', '/solve/physics/2019', {}).status, 404);
  assert.equal(handle('u1', 'POST', '/solve/physics/2025/99', { partId: 'p1', given: 'x' }).status, 404);
  assert.equal(handle('u1', 'GET', '/api/me/items', {}).status, 400);
});

test('clearScienceRecords 清除指定用户记录，不影响他人', () => {
  const { store, handle } = setup();
  handle('u1', 'POST', '/solve/physics/2025/5', { partId: 'p1', given: 'C' });
  handle('u1', 'POST', '/solve/physics/2024/22', { partId: 'p2', mark: 'wrong' });
  handle('u2', 'POST', '/solve/physics/2025/5', { partId: 'p1', given: 'C' });
  const cleared = clearScienceRecords(store, 'u1');
  assert.equal(cleared, 2);
  assert.equal(handle('u1', 'GET', '/solve/physics/2025', {}).data.slots.find(s => s.number === 5).status, 'none');
  assert.equal(handle('u2', 'GET', '/solve/physics/2025', {}).data.slots.find(s => s.number === 5).status, 'done');
  assert.equal(clearScienceRecords(store, 'u1'), 0);
});

test('作答与自评追加历史行，旧字段语义不变', () => {
  const { store, handle } = setup();
  handle('u1', 'POST', '/solve/physics/2026/22', { partId: 'p1', mark: 'wrong' });
  handle('u1', 'POST', '/solve/physics/2026/22', { partId: 'p2', mark: 'right' });
  handle('u1', 'POST', '/solve/physics/2025/4', { partId: 'p1', given: 'A' });
  const self = store.get('science:u1:physics:2026:22');
  assert.deepEqual(self.marks, { p1: 'wrong', p2: 'right' });
  assert.deepEqual(self.history.map(row => [row.partId, row.mark]), [['p1', 'wrong'], ['p2', 'right']]);
  assert.ok(self.history.every(row => row.at === '2027-01-01T00:00:00.000Z'));
  const explained = store.get('science:u1:physics:2025:4');
  assert.deepEqual(explained.attempts, { p1: 'A' });
  assert.deepEqual(explained.history,
    [{ at: '2027-01-01T00:00:00.000Z', partId: 'p1', given: 'A', result: 'wrong' }]);
  // 改标答对：追加行而非覆盖，待订正历史完整。
  handle('u1', 'POST', '/solve/physics/2026/22', { partId: 'p1', mark: 'right' });
  assert.deepEqual(store.get('science:u1:physics:2026:22').history.map(row => row.partId),
    ['p1', 'p2', 'p1']);
});

test('旧结构跨日续答：首次写入先投影旧状态，跨日订正不丢旧错问与学习日', () => {
  const { store, handle } = setup();
  store.set('science:u1:physics:2026:22',
    { attempts: { p1: 'wrong' }, right: {}, marks: { p1: 'wrong' }, updatedAt: '2027-01-01T00:00:00Z' });
  // 次日续答：先按旧时刻投影 p1，再追加本次 p2，旧错问与旧学习日不丢。
  handle('u1', 'POST', '/solve/physics/2026/22', { partId: 'p2', mark: 'right' });
  const record = store.get('science:u1:physics:2026:22');
  assert.deepEqual(record.history.map(row => [row.partId, row.mark]),
    [['p1', 'wrong'], ['p2', 'right']]);
  assert.equal(record.history[0].at, '2027-01-01T00:00:00Z');
  assert.equal(record.history[1].at, '2027-01-01T00:00:00.000Z');
  // 无 updatedAt 的旧结构：不投影，不伪造时间，只追加本次写入。
  store.set('science:u1:physics:2026:22', { attempts: { p1: 'wrong' }, right: {}, marks: { p1: 'wrong' } });
  handle('u1', 'POST', '/solve/physics/2026/22', { partId: 'p2', mark: 'right' });
  assert.deepEqual(store.get('science:u1:physics:2026:22').history.map(row => row.partId), ['p2']);
  // 无 updatedAt 的记录不投影，不伪造时间。
  assert.deepEqual(legacyHistory({ attempts: { p1: 'wrong' }, marks: { p1: 'wrong' } }), []);
});

test('旧结构记录（无 history 字段）照常展示，listScienceRecords 按用户收集', () => {
  const { store, handle } = setup();
  const legacy = { attempts: { p1: 'B' }, right: { p1: true }, marks: {} };
  store.set('science:u1:physics:2025:4', legacy);
  assert.equal(handle('u1', 'GET', '/solve/physics/2025/4', {}).data.status, 'done');
  assert.deepEqual(listScienceRecords(store, 'u1'),
    [{ subject: 'physics', year: 2025, number: 4, record: legacy }]);
  // 坏键与跨用户键不入列。
  store.set('science:u1:physics:bad:1', { attempts: {} });
  store.set('science:u2:physics:2025:4', { attempts: {} });
  store.set('science:u1:physics:2025', { attempts: {} });
  assert.equal(listScienceRecords(store, 'u1').length, 1);
  assert.equal(listScienceRecords(store, 'u2').length, 1);
});

test('scienceSlotShape 给学档聚合只读形状：口径与分问 id，缺题返回 null', () => {
  const explained = scienceSlotShape('physics', 2025, 4);
  assert.equal(explained.mode, 'explain');
  assert.deepEqual(explained.parts, ['p1']);
  assert.ok(explained.title);
  const paper = scienceSlotShape('physics', 2026, 22);
  assert.equal(paper.mode, 'paper');
  assert.deepEqual(paper.parts, ['p1', 'p2']);
  assert.equal(scienceSlotShape('physics', 2023, 5), null);
  assert.equal(scienceSlotShape('physics', 2024, 25), null);
});
