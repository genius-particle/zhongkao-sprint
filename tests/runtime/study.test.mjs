import { repoUrl, repoPath } from '../../scripts/paths.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createPractice } from '../../shared/runtime/practice.mjs';
import { publish } from '../../catalog/catalog.mjs';
import { handleRequest } from '../../shared/runtime/http.mjs';
import paperPractice from '../../catalog/paper-practice.json' with { type: 'json' };

const items = readdirSync(repoPath('content-v2')).map(file => JSON.parse(readFileSync(repoPath('content-v2/' + file))));
const slope = 'math-mt8b-ch23-002-slope-';
const student = crypto.randomUUID();

test('只进入一周复习还没提交时，关掉新复习仍可从断点继续', () => {
  let day = 1;
  const store = new Map();
  const open = () => createPractice(items, store, () => new Date(Date.UTC(2027, 0, day)));
  const service = open();
  const original = 'math-mt8b-ch23-001-concept-basic';
  assert.equal(service.grade({ id: original, given: 'A' }, student).result, 'ok');
  day = 8;
  const state = service.saveSettings(student, { budget: 40, weekly: true, goals: {} });
  const { id } = state.plan.items.find(row => row.kind === 'weekly');
  assert.ok(service.event(student, id, { kind: 'start', part_id: 'p1' }));
  const off = open().saveSettings(student, { budget: 40, weekly: false, goals: {} });
  assert.equal(off.resume?.id, id);
  assert.equal(off.archive.studyDays, 1);
  assert.equal(off.plan.items.find(row => row.id === id)?.done, false);
  day = 9;
  assert.equal(open().study(student).resume?.id, id);
  assert.equal(service.grade({ id, given: 'A' }, student).result, 'ok');
  assert.equal(open().study(student).archive.studyDays, 2);
});

test('调短预算保留仅打开过的计划题，未入选的选做题不占预算', () => {
  const bank = readdirSync(repoPath('bank')).map(file => JSON.parse(readFileSync(repoPath('bank/' + file))));
  const service = createPractice(items, new Map(), undefined, [], bank);
  const before = service.study(student);
  const ids = before.plan.items.map(q => q.id);
  const other = before.tasks.flatMap(t => t.questions).find(q => !ids.includes(q.id));
  for (const id of [...ids, other.id]) assert.ok(service.event(student, id, { kind: 'start', part_id: 'p1' }));
  const shorter = service.saveSettings(student, { budget: 20, goals: {} });
  assert.deepEqual(new Set(shorter.budgetHistory[0].active), new Set(ids));
  const active = [...shorter.plan.items, ...shorter.plan.activeExtra];
  assert.deepEqual(new Set(active.map(row => row.id)), new Set(ids));
  assert.ok(shorter.plan.activeExtra.length > 0);
  assert.equal(shorter.archive.studyDays, 0);
});

test('一周后自愿再答计入预算，重新作答才能完成，免费回看与独立证据不变', () => {
  let day = 1;
  const store = new Map();
  const service = createPractice(items, store, () => new Date(Date.UTC(2027, 0, day)));
  const id = 'math-mt8b-ch23-001-concept-basic';
  const other = crypto.randomUUID();
  const read = () => service.study(student);
  const weekly = () => read().plan.items.find(q => q.kind === 'weekly');
  const toggle = weekly => service.saveSettings(student, { budget: 40, goals: {}, weekly });
  assert.equal(service.grade({ id, given: 'A' }, student).result, 'ok');
  assert.equal(toggle('true'), null);
  assert.equal(toggle(true).settings.weekly, true);
  day = 7;
  assert.equal(weekly(), undefined);
  day = 8;
  const q = weekly();
  assert.notEqual(q.id, id);
  assert.equal(q.minutes, 3);
  assert.equal(q.done, false);
  assert.equal(read().archive.studyDays, 1);
  assert.equal(read().drills.find(d => d.id === q.id).given, undefined);
  assert.equal(service.grade({ id: q.id, given: 'A' }, other), null);
  const off = toggle(false);
  assert.equal(off.plan.items.find(row => row.id === id).minutes, 0);
  assert.equal(service.grade({ id: q.id, given: 'A' }, student), null);
  toggle(true);
  assert.equal(weekly().id, q.id);
  assert.equal(service.grade({ id: q.id, given: 'B' }, student).result, 'wrong');
  assert.equal(weekly().done, false);
  assert.equal(read().archive.studyDays, 2);
  assert.ok(read().review.mistakes.some(m => m.id === q.id));
  const attempt = { id: q.id, given: 'A', requestId: crypto.randomUUID() };
  assert.equal(service.grade(attempt, student).result, 'ok');
  assert.equal(service.grade(attempt, student).result, 'ok');
  assert.equal(weekly().done, true);
  const after = read();
  assert.equal(after.archive.independent, 1);
  assert.equal(after.archive.attempts, 3);
  assert.equal(after.review.summary.independent, 0);
  assert.equal(after.review.summary.retests, 0);
  assert.equal(after.review.mistakes.length, 0);
  assert.equal(after.archive.todayCompleted, 0);
  assert.equal(after.tasks[0].questions[0].result, 'ok');
  day = 14;
  assert.equal(weekly(), undefined);
  day = 15;
  assert.notEqual(weekly().id, q.id);
  assert.equal(weekly().done, false);
});

test('按北京日追溯调整前的清单，重启和重发不重复，换档和重置隔离历史', () => {
  const store = new Map();
  let now = new Date('2027-01-01T15:59:59Z');
  const open = () => createPractice(items, store, () => now);
  const change = (budget, goals = {}) => open().saveSettings(student, { budget, goals });
  const initial = open().study(student);
  assert.equal(initial.date, '2027-01-01');
  assert.equal(initial.settings.budget, 40);
  const ids = initial.plan.items.map(row => row.id);
  for (const id of ids.slice(0, 3)) {
    assert.equal(open().grade({ id, given: id.includes('slope') ? 'C' : 'A' }, student).result, 'ok');
  }
  open().help({ id: ids[3], kind: 'hint' }, student);
  const shorter = change(20);
  assert.deepEqual(shorter.plan.completedExtra.map(row => row.id), ids.slice(2, 3));
  assert.deepEqual(shorter.plan.activeExtra.map(row => row.id), ids.slice(3, 4));
  assert.deepEqual(shorter.budgetHistory, [
    { at: now.toISOString(), from: 40, to: 20, completed: ids.slice(0, 3), active: ids.slice(3, 4) },
  ]);
  assert.deepEqual(change(20).budgetHistory, shorter.budgetHistory);
  change(60);
  const saved = change(40, { math: { recent: 0 }, physics: { target: 80 } });
  assert.deepEqual(saved.budgetHistory.map(row => [row.from, row.to]), [[40, 20], [20, 60], [60, 40]]);
  assert.deepEqual(open().study(student), saved);
  assert.deepEqual(open().study(crypto.randomUUID()).budgetHistory, []);
  assert.equal(saved.archive.todayCompleted, 3);
  assert.equal(saved.plan.items.filter(row => row.done).length, 3);
  assert.deepEqual(change(40).settings.goals, {});
  now = new Date('2027-01-01T16:00:00Z');
  assert.equal(open().study(student).date, '2027-01-02');
  assert.deepEqual(open().study(student).budgetHistory, []);
  const after = change(60);
  assert.equal(after.budgetHistory.length, 1);
  open().reset(student);
  assert.equal(open().study(student).settings.budget, 60);
  assert.deepEqual(open().study(student).budgetHistory, []);
});

test('跨标签重合、离页重传、跨日和纯计时都不虚增学习日', () => {
  const now = new Date('2027-01-01T16:00:20Z');
  const service = createPractice(items, new Map(), () => now);
  const start = now.getTime() - 30000;
  const first = { id: slope + 'basic', start, end: start + 15000 };
  service.time(student, first);
  const other = items.find(item => item.practice.purpose === 'practice' && item.id !== first.id);
  assert.equal(service.time(student, { id: slope + 'retest', start, end: now.getTime() }), null);
  service.time(student, { id: other.id, start: start + 12000, end: now.getTime() });
  assert.deepEqual(service.time(student, first), { todaySeconds: 20, totalSeconds: 30 });
  const data = service.study(student);
  assert.deepEqual(data.time, { todaySeconds: 20, totalSeconds: 30 });
  assert.equal(data.archive.studyDays, 0);
  assert.equal(data.archive.attempts, 0);
});

test('分科时长按实际入选项统计，只有双填分数才改变分配', () => {
  const load = dir => readdirSync(repoPath(dir)).map(file => JSON.parse(readFileSync(repoPath(dir + '/' + file))));
  const service = createPractice(items, new Map(), undefined, load('drills'), load('bank'));
  const set = goals => service.saveSettings(student, { budget: 40, goals });
  const before = set({});
  assert.deepEqual(set({ physics: { target: 80 } }).plan, before.plan);
  const scored = set({ physics: { target: 80, recent: 0 } });
  assert.equal(scored.allocation.find(s => s.id === 'physics').gap, 80);
  assert.equal(scored.allocation.find(s => s.id === 'math').gap, null);
  assert.equal(scored.allocation.find(s => s.id === 'chemistry').deferred, true);
  const small = createPractice(items).study(student);
  assert.equal(small.allocation.find(s => s.id === 'chemistry').deferred, false);
  for (const { id, minutes } of scored.allocation) {
    assert.equal(minutes, scored.plan.items.filter(q => q.subject === id).reduce((n, q) => n + q.minutes, 0));
  }
  assert.ok(scored.allocation[1].minutes > before.allocation[1].minutes);
  assert.equal(set({ chemistry: { target: 50.5 } }), null);
  assert.deepEqual(set({}).allocation, before.allocation);
  assert.deepEqual(set({}).budgetHistory, []);
});

function demo() {
  let day = 1;
  const history = new Map();
  const practice = createPractice(items, history, () => new Date(Date.UTC(2027, 0, day, 0)));
  async function request(path, data) {
    const response = await handleRequest(new Request('http://localhost/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Study': student },
      body: JSON.stringify(data),
    }), practice);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  }
  return {
    today: async n => {
      day = n;
      const tasks = await request('today');
      assert.ok(tasks.filter(t => t.name !== '判断增减性').every(t => t.level === 'new'));
      return tasks.find(t => t.name === '判断增减性');
    },
    grade: (id, given, requestId) => request('grade', { id: slope + id, given, requestId }),
    help: (id, kind) => request('help', { id: slope + id, kind }),
    events: () => history.get(student),
  };
}

test('真实题面仅在到期后开放，按北京时间跨日独立通过才掌握', async () => {
  const { today, grade, help } = demo();
  const initial = await today(1);
  assert.equal(initial.questions.length, 1);
  assert.equal(await grade('retest', '2'), null);
  assert.doesNotMatch(JSON.stringify(initial), /slope-next|slope-transfer|f\(6\)|水温/);
  assert.equal(await grade('next', 'B'), null);
  assert.equal(await help('transfer', 'answer'), null);
  assert.equal((await grade('basic', 'C')).result, 'ok');
  assert.equal((await today(1)).questions.length, 2);
  assert.equal((await grade('retest', '2')).result, 'ok');
  assert.equal((await today(1)).due, '2027-01-02');
  const due = await today(2);
  assert.equal(due.questions.at(-1).id, slope + 'next');
  assert.doesNotMatch(JSON.stringify(due), /水温|slope-transfer/);
  assert.deepEqual(await today(2), due);
  await grade('next', 'B');
  await help('next', 'step');
  assert.equal((await today(3)).level, 'consolidated');
  assert.equal(await grade('transfer', 'D'), null);
  assert.equal((await today(4)).questions.at(-1).id, slope + 'transfer');
  await grade('transfer', 'D');
  assert.equal((await today(4)).level, 'mastered');
});

test('错答、看讲解、订正与即时换题保留顺序，刷新不改写历史', async () => {
  const { today, grade, help, events } = demo();
  await grade('basic', 'A');
  await help('basic', 'step');
  await grade('basic', 'C');
  await grade('basic', 'C');
  await grade('retest', '2');
  const state = await today(2);
  assert.equal(state.level, 'guided');
  assert.equal(state.due, null);
  assert.deepEqual(await today(2), state);
  assert.deepEqual(events().map(e => e.kind ?? e.result), ['wrong', 'step', 'ok', 'ok']);
});

test('求助、复测失败和同题订正不能解锁变式，缺少新题时明确提示', async () => {
  for (const kind of ['hint', 'answer', 'wrong']) {
    const { today, grade, help } = demo();
    await grade('basic', 'C');
    await today(2);
    if (kind === 'wrong') await grade('next', 'A');
    else await help('next', kind);
    await grade('next', 'B');
    assert.equal((await today(2)).level, 'independent');
    assert.equal((await today(3)).status, 'missing');
    assert.equal(await grade('transfer', 'D'), null);
  }
});

test('同一请求重试不重复记分，跨日重复错答保留两条记录', async () => {
  const { grade, help, today, events } = demo();
  const first = crypto.randomUUID();
  await grade('basic', 'A', first);
  await help('basic', 'step');
  await today(2);
  await grade('basic', 'A', first);
  assert.equal(events().length, 2);
  await grade('basic', 'A', crypto.randomUUID());
  assert.deepEqual(events().map(e => e.kind ?? e.result), ['wrong', 'step', 'wrong']);
  assert.match(events().at(-1).created_at, /^2027-01-02/);
});

test('求助后的巩固题可继续跟练，不能充当到期任务', async () => {
  const { grade, help, today } = demo();
  await grade('basic', 'C');
  const due = await today(2);
  assert.equal(due.dueItem, slope + 'next');
  await help('next', 'hint');
  const assisted = await today(2);
  assert.equal(assisted.dueItem, null);
  assert.equal(assisted.questions.at(-1).help, 'hint');
  const missing = await today(3);
  assert.equal(missing.status, 'missing');
  assert.equal(missing.dueItem, null);
});

test('已有记录接入学档，切换身份、修改预算与重启不改写历史', async () => {
  const history = new Map();
  let day = 1;
  const open = () => createPractice(items, history, () => new Date(Date.UTC(2027, 0, day)));
  let practice = open();
  const other = crypto.randomUUID();
  async function request(user, data, status = 200) {
    const path = data ? 'settings' : 'study';
    const response = await handleRequest(new Request('http://localhost/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(user && { 'X-Study': user }) },
      body: JSON.stringify(data),
    }), practice);
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  }

  practice.grade({ id: slope + 'basic', given: 'C' }, student);
  const initial = await request(student);
  assert.equal(initial.archive.todayCompleted, 1);
  assert.equal(initial.archive.independent, 1);
  assert.equal(initial.settings.budget, 40);
  assert.doesNotMatch(JSON.stringify(initial), /slope-next|slope-transfer|水温|f\(6\)/);
  const settings = { budget: 20, goals: { math: { recent: 87, target: 105 }, physics: { target: 70 } } };
  const saved = await request(student, settings);
  assert.ok(saved.plan.minutes <= 20);
  assert.deepEqual(saved.archive, initial.archive);
  practice = open();
  assert.deepEqual(await request(student), saved);
  assert.equal((await request(other)).archive.attempts, 0);
  assert.deepEqual((await request(other)).settings, { budget: 40, goals: {} });
  for (const invalid of [{ budget: 10 }, { goals: { math: { target: 121 } } },
    { goals: { chemistry: { recent: -1 } } }, { goals: { physics: { recent: '50' } } },
    { goals: { english: {} } }, { goals: [] }, { goals: { math: { name: 1 } } }, { events: [] }]) {
    await request(student, { ...settings, ...invalid }, 400);
  }
  assert.deepEqual(await request(student), saved);
  await request(null, undefined, 400);
  await request(null, settings, 400);
  day = 2;
  const next = await request(student);
  assert.equal(next.plan.items[0].id, slope + 'next');
  assert.equal(next.archive.todayCompleted, 0);
  assert.equal(next.archive.streak, 1);
  assert.deepEqual(next.settings, settings);
  practice.reset(student);
  assert.equal((await request(student)).archive.attempts, 0);
  assert.deepEqual((await request(student)).settings, settings);
});

test('没有对应阶段题时保留独立通过，不预告无法安排的复测', () => {
  const practice = createPractice(items);
  const question = items.find(i => i.id.endsWith('concept-basic'));
  practice.grade({ id: question.id, given: 'A' }, student);
  const skill = practice.study(student).tasks.find(t => t.name === question.practice.skill);
  assert.equal(skill.level, 'independent');
  assert.equal(skill.status, 'missing');
  assert.equal(skill.due, null);
  assert.equal(skill.dueItem, null);
});

test('专项错答按原因补先修，重开学档可回原题，订正不会提前解锁保留题', () => {
  const drills = readdirSync(repoPath('drills')).map(file => JSON.parse(readFileSync(repoPath('drills/' + file))));
  const history = new Map();
  const open = () => createPractice(items, history, undefined, drills);
  const original = 'math-mt8b-ch23-002-intercept-start';
  const check = 'math-mt8b-ch23-001-constant-term-check';
  const service = open();
  const initial = service.study(student);
  assert.equal(initial.drills.length, 17);
  assert.equal(initial.knowledge.topics.flatMap(t => t.skills.flatMap(s => s.drills)).length, 16);
  assert.doesNotMatch(JSON.stringify(initial.drills), /"steps"|"answer"|"model"|slope-next|slope-transfer/);
  assert.equal(service.grade({ id: original, given: '4' }), null);
  assert.equal(service.grade({ id: original, given: '-2' }, student).result, 'wrong');
  assert.equal(service.study(student).knowledge.recommendations[original].itemId, check);
  assert.equal(service.grade({ id: check, given: 'A' }, student).result, 'ok');
  const state = open().study(student);
  assert.equal(state.knowledge.recommendations[original].evidence, 'passed');
  assert.equal(state.drills.find(d => d.id === original).result, 'wrong');
  assert.equal(state.archive.attempts, 2);
  assert.equal(state.archive.todayCompleted, 1);
  assert.deepEqual(initial.plan, state.plan);
  assert.equal(service.grade({ id: original, given: '4' }, student).result, 'ok');
  const end = service.study(student);
  assert.equal(end.knowledge.recommendations[original], undefined);
  assert.equal(end.archive.corrected, 1);
  assert.equal(end.archive.independent, 1);
  assert.ok(end.tasks.every(t => t.level === 'new'));
  assert.equal(service.study(crypto.randomUUID()).archive.attempts, 0);
  assert.equal(service.grade({ id: slope + 'next', given: 'B' }, student), null);
});

test('先修学档技能名剥离新旧来源尾注且题名与来源署名不变，旧尾注与真实技能名兼容', () => {
  const drills = readdirSync(repoPath('drills')).map(file => JSON.parse(readFileSync(repoPath('drills/' + file))));
  const service = createPractice(items, new Map(), undefined, drills);
  const learner = crypto.randomUUID();
  const constId = 'math-mt8b-ch23-001-constant-term-check';
  const coordId = 'math-mt7b-ch9-001-coord-check';
  assert.equal(service.grade({ id: constId, given: 'A' }, learner).result, 'ok');
  assert.equal(service.grade({ id: coordId, given: 'A' }, learner).result, 'ok');
  const state = service.study(learner);
  for (const [id, skillName, fullTitle, provenance] of [
    [constId, '一次函数的常数项', '一次函数的常数项（原创）', '来源：原创练习，八年级下册'],
    [coordId, '读点坐标', '读点坐标（原创）', '来源：原创练习，七年级下册'],
  ]) {
    const row = state.drills.find(d => d.id === id);
    assert.equal(row.name, skillName);
    assert.equal(row.title, fullTitle);
    assert.equal(row.provenance, provenance);
    const cards = state.archive.skills.filter(s => s.name === skillName);
    assert.equal(cards.length, 1);
    const { attempts, independent, corrected, helped } = cards[0];
    assert.deepEqual({ attempts, independent, corrected, helped },
      { attempts: 1, independent: 1, corrected: 0, helped: 0 });
  }

  const coord = drills.find(d => d.id === coordId);
  const legacyOld = JSON.parse(JSON.stringify({ ...coord, id: 'test-legacy-suffix-check', title: '旧尾注先修（原创先修检查）' }));
  const withSkill = JSON.parse(JSON.stringify({ ...coord, id: 'test-named-skill-check', title: '带技能字段题（原创）',
    practice: { ...coord.practice, skill: '读点坐标的真实技能名' } }));
  const synth = createPractice([], new Map(), undefined, [], [legacyOld, withSkill]);
  const learner2 = crypto.randomUUID();
  assert.equal(synth.grade({ id: legacyOld.id, given: 'A' }, learner2).result, 'ok');
  assert.equal(synth.grade({ id: withSkill.id, given: 'A' }, learner2).result, 'ok');
  const s2 = synth.study(learner2);
  assert.equal(s2.drills.find(d => d.id === legacyOld.id).name, '旧尾注先修');
  assert.equal(s2.drills.find(d => d.id === withSkill.id).name, '读点坐标的真实技能名');
  assert.equal(s2.drills.find(d => d.id === withSkill.id).title, '带技能字段题（原创）');
});

test('换一道常规专项独立通过可以进入巩固，同日即时复测和其他技能不能代替', () => {
  const load = dir => readdirSync(repoPath(dir)).map(file => JSON.parse(readFileSync(repoPath(dir + '/' + file))));
  const extra = load('drills');
  const service = createPractice(items, new Map(), undefined, extra, load('bank'));
  const skill = () => service.study(student).tasks.find(t => t.name === '判断增减性');
  const answer = (id, given) => service.grade({ id, given }, student);
  assert.equal(answer(slope + 'basic', 'A').result, 'wrong');
  assert.equal(answer(slope + 'basic', 'C').result, 'ok');
  assert.equal(answer(slope + 'retest', '2'), null);
  answer('math-mt8b-ch23-002-intercept-start', '4');
  assert.equal(skill().level, 'guided');
  const other = extra.find(item => item.id === slope + 'standard');
  assert.equal(answer(other.id, String(other.model.answer.value)).result, 'ok');
  assert.equal(skill().level, 'independent');
  for (const item of extra.filter(q => q.id.startsWith(slope) && q !== other)) {
    const a = item.model.answer;
    assert.equal(answer(item.id, String(a.key ?? a.value ?? a.expr)).result, 'ok');
  }
  assert.equal(answer(slope + 'retest', '2').result, 'ok');
  assert.equal(skill().level, 'independent');
  assert.equal(skill().stage, 'next');
});

test('K07 浏览过不算未见，K09 按账户注入真题证据且跨账户隔离', () => {
  const load = dir => readdirSync(repoPath(dir)).map(file => JSON.parse(readFileSync(repoPath(dir + '/' + file))));
  const service = createPractice(items, new Map(), undefined, load('drills'), load('bank'));
  const topicId = 'mt_8b_ch23_002';
  const topic = user => service.study(user).knowledge.topics.find(t => t.id === topicId);
  const group = user => topic(user).skills.find(s => s.name === '判断增减性');
  const answer = (user, id, given) => service.grade({ id, given }, user);

  // K07：两道未订正错题推荐题号最小的未见练习；position.marks 里浏览过的不算未见。
  const learner = crypto.randomUUID();
  assert.equal(answer(learner, slope + 'start', '1').result, 'wrong');
  assert.equal(answer(learner, slope + 'basic', 'A').result, 'wrong');
  const first = group(learner);
  assert.deepEqual(first.reinforce, { id: slope + 'standard', title: first.drills
    .find(d => d.id === slope + 'standard').title });
  assert.ok(service.position(learner, { id: slope + 'standard' }));
  assert.equal(group(learner).reinforce.id, slope + 'variant');
  assert.ok(service.position(learner, { id: slope + 'variant' }));
  assert.equal(group(learner).reinforce, undefined);
  assert.equal(group(learner).shortfall, true);
  // 订正重算：basic 答对后只剩一道未订正，建议与缺口都消失。
  assert.equal(answer(learner, slope + 'basic', 'C').result, 'ok');
  assert.equal(group(learner).reinforce, undefined);
  assert.equal(group(learner).shortfall, undefined);

  // K09：没注入时如实按数据未就绪；注入后专项通过不改写真题表现。
  assert.equal(topic(learner).paper.status, 'pending');
  const paper = topic => ({ topic, subject: 'math', year: 2024, number: '22',
    answeredAt: '2024-06-17T07:30:00Z', result: 'wrong', given: '9', itemId: 'math/2024/22' });
  const injected = service.syncPapers(learner, { papers: [paper(topicId)] });
  assert.equal(injected.papers.length, 1);
  const before = topic(learner).paper;
  assert.equal(answer(learner, slope + 'standard', '-2').result, 'ok');
  const matched = topic(learner).paper;
  assert.deepEqual(matched, before);
  assert.equal(matched.status, 'matched');
  assert.equal(matched.papers[0].at, '2024-06-17 15:30');
  assert.equal(matched.papers[0].resultText, '答错');
  assert.equal(matched.papers[0].itemId, 'math/2024/22');

  // 跨账户隔离：另一账户未注入仍按未就绪，两账户互不串档。
  const other = crypto.randomUUID();
  assert.equal(topic(other).paper.status, 'pending');
  // 原创例题、专项题号和不可读时间都不能当原卷注入。
  assert.equal(service.syncPapers(other, null), null);
  assert.equal(service.syncPapers(other, { papers: [{ ...paper(topicId), year: 2023,
    number: '7', itemId: slope + 'start' }] }), null);
  assert.equal(service.syncPapers(other, { papers: [{ ...paper(topicId), year: 2023,
    number: '7', itemId: 'math/2023/7', answeredAt: '昨天下午' }] }), null);
  assert.equal(topic(other).paper.status, 'pending');
  assert.equal(service.syncPapers(other, { papers: [{ ...paper(topicId), year: 2023,
    number: '7', itemId: 'math/2023/7', answeredAt: '2023-06-16 09:05' }] }).papers.length, 1);
  assert.notEqual(topic(other).paper.papers[0].itemId, topic(learner).paper.papers[0].itemId);
  assert.equal(topic(learner).paper.papers[0].itemId, 'math/2024/22');
  // 重置学档连带清除注入的真题证据，旧证据不残留。
  service.reset(learner);
  assert.equal(topic(learner).paper.status, 'pending');
});

const paperCatalog = {
  papers: {
    math: [2026, 2025, 2024].map(year => ({
      year, slots: Array.from({ length: 23 }, (_, i) => ({ number: i + 1, score: 3, hasFig: false })),
    })),
    physics: [2026, 2025, 2024].map(year => ({
      year, slots: Array.from({ length: 24 }, (_, i) => ({ number: i + 1 })),
    })),
    chemistry: [2026, 2025, 2024].map(year => ({
      year, slots: Array.from({ length: 14 }, (_, i) => ({ number: i + 1 })),
    })),
  },
};

const { catalog: fullCatalog } = publish({
  items, drills: readdirSync(repoPath('drills')).map(file => JSON.parse(readFileSync(repoPath('drills/' + file)))),
  bank: readdirSync(repoPath('bank')).map(file => JSON.parse(readFileSync(repoPath('bank/' + file)))),
});

test('数学年卷错问回原考点与分问：同请求重试一次计数，订正保留历史，隔离与重置', () => {
  const store = new Map();
  const practice = createPractice(items, store, () => new Date('2027-04-01T16:00:00Z'));
  const topic = 'mt_7a_ch1_010';
  const sample = paperPractice['math/2026/1'];
  const wrong = { given: sample.answer === 'B' ? 'A' : 'B', requestId: 'retry-same' };
  assert.equal(practice.mathPaper(fullCatalog, student, 'POST', '/api/me/solve/2026/1/answer',
    wrong).data.result, 'wrong');
  assert.equal(practice.mathPaper(fullCatalog, student, 'POST', '/api/me/solve/2026/1/answer',
    wrong).data.result, 'wrong');
  assert.deepEqual(practice.knowledge(crypto.randomUUID(), fullCatalog, topic).mistakes, []);
  const entry = practice.study(student).archive.mistakes.find(row => row.type === 'paper');
  assert.equal(entry.wrongCount, 1);
  assert.deepEqual(practice.knowledge(student, fullCatalog, topic).mistakes.map(row =>
    [row.href, row.corrected, row.count, row.part ?? undefined]),
    [['/solve/2026/1', false, 1, undefined]]);
  assert.equal(practice.mathPaper(fullCatalog, student, 'POST', '/api/me/solve/2026/1/answer',
    { given: sample.answer }).data.result, 'ok');
  assert.deepEqual(practice.knowledge(student, fullCatalog, topic).mistakes.map(row =>
    [row.href, row.corrected, row.count]), [['/solve/2026/1', true, 1]]);
  assert.equal(practice.study(student).archive.independent, 0);
  practice.reset(student);
  assert.deepEqual(practice.knowledge(student, fullCatalog, topic).mistakes, []);
});

test('三科年卷与旧记录接入学档聚合，按用户隔离，重置后不残留', () => {
  const store = new Map();
  const practice = createPractice(items, store, () => new Date('2027-01-02T10:00:00Z'));
  assert.equal(practice.sciencePaper(paperCatalog, student, 'POST', '/solve/physics/2025/4',
    { partId: 'p1', given: 'A' }).status, 200);
  assert.equal(practice.sciencePaper(paperCatalog, student, 'POST', '/solve/physics/2026/22',
    { partId: 'p1', mark: 'wrong' }).status, 200);
  assert.equal(practice.mathPaper(paperCatalog, student, 'POST', '/api/me/solve/2024/16/self',
    { part: 1, ok: false }).status, 200);
  // 合成旧记录：无对应题位 + 旧系统题号。
  store.set('solve/' + student, { ...(store.get('solve/' + student) ?? {}),
    '2023/20': { answers: [{ at: '2023-06-16T01:00:00Z', given: '5', result: 'wrong' }] } });
  // 分离的合成旧来源：legacy-import 保留缺失历史；普通未知事件（含锁定题号）只被过滤。
  store.set(student, [
    { id: 1, item_id: 'math-old-x', created_at: '2027-01-01T08:00:00Z', source: 'legacy-import',
      result: 'wrong', grading: 'server', grader: 'shared-grade-kernel' },
    { id: 2, item_id: 'hidden-reserved-x', created_at: '2027-01-01T08:00:00Z', source: 'practice',
      result: 'wrong', grading: 'server', grader: 'shared-grade-kernel' },
  ]);

  const archive = practice.study(student).archive;
  assert.equal(archive.user, student);
  const papers = archive.mistakes.filter(row => row.type === 'paper');
  assert.ok(papers.some(row => row.subject === 'physics' && row.year === 2025));
  assert.ok(papers.some(row => row.subject === 'physics' && row.year === 2026));
  assert.ok(papers.some(row => row.subject === 'math' && row.year === 2024 && row.number === 16));
  assert.ok(papers.some(row => row.missing === 'slot'));
  assert.ok(archive.events.some(row => row.missing && row.itemId === 'math-old-x'));
  assert.ok(!JSON.stringify(archive).includes('hidden-reserved-x'));
  assert.ok(archive.events.some(row => row.kind === 'paper' && row.self));
  assert.equal(archive.studyDays, 3); // 2023-06-16、2027-01-01、2027-01-02

  const other = practice.study(crypto.randomUUID()).archive;
  assert.equal(other.attempts, 0);
  assert.deepEqual(other.mistakes, []);
  assert.notEqual(other.user, student);

  practice.reset(student);
  const clean = practice.study(student).archive;
  assert.deepEqual(clean.mistakes, []);
  assert.equal(clean.events.length, 0);
  assert.equal(clean.studyDays, 0);
});

test('年卷作答按北京日计入学习日，昨日连学与隔日断签一致', () => {
  let now = new Date('2027-01-01T15:59:59Z');
  const store = new Map();
  const open = () => createPractice(items, store, () => now);
  const service = open();
  assert.equal(service.mathPaper(paperCatalog, student, 'POST', '/api/me/solve/2024/2/answer',
    { given: 'D' }).data.result, 'ok'); // 北京 1-1
  const before = open().study(student).archive;
  assert.deepEqual([before.studyDays, before.streak, before.lastStudy], [1, 1, now.toISOString()]);
  now = new Date('2027-01-01T16:00:00Z'); // 北京 1-2
  const across = open().study(student).archive;
  assert.deepEqual([across.studyDays, across.streak], [1, 1]);
  assert.equal(service.mathPaper(paperCatalog, student, 'POST', '/api/me/solve/2024/3/answer',
    { given: 'A' }).data.result, 'ok');
  const both = open().study(student).archive;
  assert.deepEqual([both.studyDays, both.streak], [2, 2]);
  now = new Date('2027-01-04T12:00:00Z');
  assert.equal(open().study(student).archive.streak, 0);
});

test('年卷判分与自评的学习日统一反馈口径：连学、徽章、隔离、断签与重置', () => {
  const store = new Map();
  let now = '2027-03-12T15:59:59Z';
  const open = () => createPractice(items, store, () => new Date(now));
  const stats = user => {
    const { archive: a, feedback: f } = open().study(user);
    return [a.studyDays, a.streak, f.streak,
      f.badges.find(badge => badge.key === 'streak3').unlocked, a.independent];
  };
  assert.equal(open().mathPaper(paperCatalog, student, 'POST', '/api/me/solve/2025/12/fill',
    { given: '1000000' }).status, 200); // 北京 3-12，判错也计学习日
  now = '2027-03-12T16:00:00Z';
  assert.equal(open().sciencePaper(paperCatalog, student, 'POST', '/solve/physics/2026/22',
    { partId: 'p1', mark: 'wrong' }).status, 200); // 北京 3-13，自评计学习日
  now = '2027-03-13T16:00:00Z';
  assert.equal(open().mathPaper(paperCatalog, student, 'POST', '/api/me/solve/2025/13/fill',
    { given: '2000000' }).status, 200); // 北京 3-14
  // 三天年卷学习：学档与反馈同口径点亮连续三天，自评不进当版独立掌握。
  assert.deepEqual(stats(student), [3, 3, 3, true, 0]);
  assert.deepEqual(stats(crypto.randomUUID()), [0, 0, 0, false, 0]);
  now = '2027-03-14T16:00:00Z';
  assert.deepEqual(stats(student), [3, 3, 3, true, 0]); // 昨日延续
  now = '2027-03-15T16:00:00Z';
  assert.deepEqual(stats(student), [3, 0, 0, false, 0]); // 隔日断签
  open().reset(student);
  assert.deepEqual(stats(student), [0, 0, 0, false, 0]);
});

test('考点标记进入学档动态并按真实状态分类，重置一并清理', () => {
  const catalog = { knowledge: { kt_x: {} } };
  const store = new Map();
  const practice = createPractice(items, store, () => new Date('2027-01-02T10:00:00Z'));
  assert.ok(practice.mark(student, catalog, { pid: 'kt_x', st: 'learning' }));
  assert.ok(practice.mark(student, catalog, { pid: 'kt_x', st: 'weak' }));
  const archive = practice.study(student).archive;
  // 同一毫秒先 learning 后 weak：动态保持写入倒序，from 记录来源状态。
  assert.deepEqual(archive.pointEvents.map(row => [row.pid, row.action, row.from]),
    [['kt_x', 'weak', 'learning'], ['kt_x', 'learning', null]]);
  assert.deepEqual(archive.learningItems, []);
  assert.deepEqual(archive.suggestedItems, [{ pid: 'kt_x', name: 'kt_x' }]);
  practice.reset(student);
  const clean = practice.study(student).archive;
  assert.deepEqual(clean.pointEvents, []);
  assert.deepEqual(clean.suggestedItems, []);
});

test('完成最后一题或下调预算揭露完成都以当刻落首达，重启扩预算不改首次', () => {
  const bank = ['motion', 'density', 'power', 'circuit'].flatMap(name =>
    ['basic', 'retest', 'next', 'transfer'].map(stage =>
      JSON.parse(readFileSync(new URL(`bank/phys-${name}-${stage}.json`, repoUrl), 'utf8'))));
  const byId = new Map(bank.map(item => [item.id, item]));
  let day = 1;
  const store = new Map();
  const service = createPractice([], store, () => new Date(Date.UTC(2027, 0, day)), [], bank);
  const answer = id => {
    const item = byId.get(id);
    for (const part of item.parts)
      assert.equal(service.grade({ id, partId: part.id, given: part.model.answer.expr }, student).result, 'ok');
  };
  // 按扩容或换预算后的最新清单循环完成全部必修，直到清单无未完成题。
  const finishPlan = () => {
    for (let round = 0; round < 10; round++) {
      const pending = service.study(student).plan.items.filter(row => !row.done);
      if (!pending.length) return round;
      for (const { id } of pending) answer(id);
    }
    assert.fail('清单始终无法完成');
  };
  const at = () => new Date(Date.UTC(2027, 0, day)).toISOString();
  const goals = () => store.get('goal/' + student) ?? {};

  service.saveSettings(student, { budget: 40, goals: {} });
  const start = service.study(student);
  assert.deepEqual(start.plan.items.map(row => row.id),
    ['phys-motion-basic', 'phys-density-basic', 'phys-power-basic', 'phys-circuit-basic']);
  assert.equal(start.feedback.firstGoal, null);
  answer('phys-motion-basic');
  answer('phys-density-basic');
  // 40 分钟清单还差两题，未达标也没有任何落档。
  assert.equal(goals()['2027-01-01'], undefined);
  // 下调预算揭露既有完成：换设置当刻即按新清单落首达，读取不再另造时间。
  const lowered = service.saveSettings(student, { budget: 20, goals: {} });
  const first = { at: at(), minutes: 20, total: 2 };
  assert.deepEqual(goals(), { '2027-01-01': first });
  assert.deepEqual(lowered.feedback.firstGoal, first);
  assert.deepEqual(lowered.plan.items.map(row => row.id), ['phys-motion-basic', 'phys-density-basic']);
  // 同日扩预算：清单变大，首达展示钉在首次记录上。
  const expanded = service.saveSettings(student, { budget: 60, goals: {} });
  assert.ok(expanded.plan.items.length > lowered.plan.items.length);
  assert.deepEqual(expanded.feedback.firstGoal, first);
  finishPlan();
  const again = service.study(student);
  // 再达标不重复落档，首次时间与当时的预算、题数保持不变。
  assert.ok(again.plan.items.length > 0 && again.plan.items.every(row => row.done));
  assert.deepEqual(again.feedback.firstGoal, first);
  assert.deepEqual(goals(), { '2027-01-01': first });
  assert.deepEqual(again.feedback.badges.find(b => b.key === 'all'),
    { key: 'all', label: '今日达标', unlocked: true, have: 2, goal: 2 });
  // 次日换预算后完成当日清单，按学习日各留一条历史便于联验。
  day = 2;
  service.saveSettings(student, { budget: 20, goals: {} });
  answer('phys-motion-next');
  assert.equal(goals()['2027-01-02'], undefined);
  answer('phys-density-next');
  assert.deepEqual(goals(), { '2027-01-01': first, '2027-01-02': { at: at(), minutes: 20, total: 2 } });
  const nextDay = service.study(student);
  assert.deepEqual(nextDay.feedback.firstGoal, { at: at(), minutes: 20, total: 2 });
  assert.equal(nextDay.feedback.streak, 2);
  // 只读快照不落新键，回放读取不改变学档。
  const keys = [...store.keys()].sort();
  service.study(student, false);
  assert.deepEqual([...store.keys()].sort(), keys);
  // 重置学档清空全部首达历史。
  service.reset(student);
  assert.equal(store.get('goal/' + student), undefined);
  assert.equal(service.study(student).feedback.firstGoal, null);
});
