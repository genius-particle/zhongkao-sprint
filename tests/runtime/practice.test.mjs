import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../../shared/runtime/http.mjs';
import { assemblePractice, createPractice } from '../../shared/runtime/practice.mjs';

function item(id, purpose, topic = '函数', skill = '增减性') {
  return {
    id, practice: { purpose, topic, skill },
    source: { exam: '原创', books: ['math-8-down', '9-full'], author: '作者' },
    stem: { text: '选择' + id },
    model: {
      answer: { kind: 'choice', key: 'B', options: [{ key: 'A', text: '增' }, { key: 'B', text: '减' }] },
      steps: [{ say: '看斜率' }],
    },
  };
}

const exercise = item('a', 'practice');
const retest = item('b', 'retest');

test('展示计划只记一次，读取存档不记展示，作答重试不重写学档', () => {
  const calls = [];
  class Store extends Map {
    get(key) {
      calls.push(key);
      return super.get(key);
    }
    set(key, value) {
      calls.push('+' + key);
      return super.set(key, value);
    }
  }
  const practice = createPractice([exercise, retest].map(row => ({ ...row, subject: 'math' })), new Store(), () => {
    calls.push('时钟');
    return new Date('2027-03-01T08:00:00Z');
  });
  const schedule = ['settings/u', 'position/u', 'time/u', 'shown/u'];
  const snapshot = ['position/u', 'papers/u', 'position/u', 'lessons/u', 'goal/u', 'solve/u', 'attempts/u',
    'science-index/u', 'papers/u', 'states/u', 'lesson-events/u', 'legacy/a07/user/u', 'revision/u'];
  for (const [display, writes] of [[false, []], [true, ['+shown/u']], [true, []]]) {
    calls.length = 0;
    practice.study('u', display);
    assert.deepEqual(calls, ['时钟', 'u', ...schedule, ...writes, ...snapshot]);
  }
  const input = { id: 'a', given: 'B', requestId: crypto.randomUUID() };
  const validate = ['时钟', 'u', 'u', '时钟', 'revision/u', 'attempts/u'];
  calls.length = 0;
  assert.deepEqual(practice.grade(input, 'u'), { result: 'ok' });
  assert.deepEqual(calls, [...validate, ...schedule, '+u', 'u', ...schedule, 'goal/u', 'part-views/u']);
  calls.length = 0;
  assert.deepEqual(practice.grade(input, 'u'), { result: 'ok' });
  assert.deepEqual(calls, validate);
  calls.length = 0;
  assert.equal(practice.grade({ ...input, given: 'A' }, 'u'), null);
  assert.deepEqual(calls, validate);
});

test('同一错答重试只记一次，换请求编号再答会另记，重置后旧版本无法重放', async () => {
  const store = new Map();
  const user = crypto.randomUUID();
  const practice = createPractice([exercise, retest], store);
  const send = requestId => handleRequest(new Request('http://localhost/api/grade', {
    method: 'POST', headers: { 'x-study': user, 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'a', given: 'A', requestId }),
  }), practice);
  const first = crypto.randomUUID();
  const next = crypto.randomUUID();
  for (const id of [first, first, next]) {
    const response = await send(id);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { result: 'wrong' });
  }
  assert.deepEqual(store.get(user).map(row => row.requestId), [first, next]);
  practice.reset(user);
  assert.equal((await send(first)).status, 409);
  assert.equal(store.has(user), false);
});

test('卷面未命中与学档不支持的方法走通用兜底，课片保留私有错误响应', async () => {
  const calls = [];
  const practice = {
    mathPaper() { calls.push('数学'); },
    sciencePaper() { calls.push('理化'); },
    lessons: { enabled: true },
  };
  const headers = { 'x-study': crypto.randomUUID() };
  const send = (path, method = 'GET') => handleRequest(new Request('http://localhost/api/me/' + path,
    { method, headers }), practice);
  for (const [path, method, status] of [
    ['solve/2027/missing', 'GET', 404], ['solve/unknown', 'GET', 404], ['solve/2027', 'PUT', 405],
    ['profile', 'POST', 404], ['profile?extra=1', 'GET', 404], ['unknown', 'POST', 404],
  ]) {
    const response = await send(path, method);
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(await response.json(), null);
  }
  assert.deepEqual(calls, ['数学', '理化']);
  const lesson = await send('lessons/missing');
  assert.equal(lesson.status, 404);
  assert.equal(lesson.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await lesson.json(), { error: 'not-found' });
});

test('写请求读完正文后复查会话，失效时不再读取版本或写入', async () => {
  for (const [path, method, before] of [
    ['solve/2026', 'POST', []], ['solve/phys/2026', 'POST', ['版本']],
    ['lessons/item/a/help', 'POST', ['版本']], ['profile', 'PUT', []], ['attempts', 'POST', []],
  ]) {
    const calls = [];
    const identity = { current() {
      calls.push('会话');
      return calls.length === 1 ? { user_id: 'member-test' } : null;
    } };
    const practice = { lessons: { enabled: true }, revision() { calls.push('版本'); return 0; } };
    const request = new Request('http://localhost/api/me/' + path, {
      method, headers: { 'content-type': 'application/json' }, body: '{}',
    });
    const response = await handleRequest(request, practice, null, null, identity);
    assert.equal(response.status, 401, path);
    assert.equal(request.bodyUsed, true);
    assert.deepEqual(calls, ['会话', ...before, '会话'], path);
  }
});

test('完整装配使用传入的题组、专项、题库、配图和学档，默认不挂载课片', () => {
  const user = crypto.randomUUID();
  const store = new Map();
  const instant = '2027-03-01T08:00:00.000Z';
  const illustrated = { ...exercise, stem: { ...exercise.stem, figures: ['slope'] } };
  const variant = item('c', 'variant', '数列');
  const practice = assemblePractice({
    items: [illustrated], drills: [retest], bank: [variant], store,
    graphFor: question => ({ forId: question.id }), clock: () => new Date(instant),
  });
  assert.equal(practice.lessons.enabled, false);
  assert.deepEqual(practice.today(user)[0].questions[0].diagram, { forId: 'a' });
  assert.deepEqual(practice.ordinaryItems(user).map(row => row.item_id), ['a', 'c']);
  assert.equal(practice.grade({ id: 'a', given: 'B' }, user).result, 'ok');
  assert.equal(store.get(user)[0].created_at, instant);
  assert.deepEqual(practice.today(user)[0].questions.map(q => q.id), ['a', 'b']);

  const preview = createPractice([exercise, retest]);
  assert.equal(preview.lessons.enabled, false);
  assert.deepEqual(preview.today(user).flatMap(task => task.questions.map(q => q.id)), ['a']);
});

test('按考点和技能选首道匹配的复测题，题面只公开题号、题干、选项和来源', () => {
  const practice = createPractice([
    item('c', 'retest', '数列'), item('d', 'retest', '函数', '解析式'),
    retest, exercise, item('e', 'retest'),
  ]);
  assert.deepEqual(practice.tasks[0].questions.map(q => q.id), ['a']);
  const user = crypto.randomUUID();
  assert.equal(practice.grade({ id: 'a', given: 'B' }, user).result, 'ok');
  const tasks = practice.today(user).map(({ name, questions }) => ({
    name, questions: questions.map(({ id, text, options, provenance }) => ({ id, text, options, provenance })),
  }));
  assert.doesNotMatch(JSON.stringify(practice.today(user)), /"answer"|"steps"|"model"|"author"/);
  assert.deepEqual(tasks, [{
    name: '增减性',
    questions: ['a', 'b'].map(id => ({
      id, text: '选择' + id, options: [{ key: 'A', text: '增' }, { key: 'B', text: '减' }],
      provenance: '来源：原创练习，八年级下册、九年级全一册',
    })),
  }]);
  assert.throws(() => createPractice([exercise, item('c', 'retest', '数列')]), /缺少复测题：a/);
});

test('练习与复测都能判分，无法识别的答案不返回讲解', () => {
  const { grade } = createPractice([exercise, retest]);
  assert.deepEqual(grade({ id: 'a', given: 'A' }), { result: 'wrong', steps: ['看斜率'] });
  assert.equal(grade({ id: 'b', given: 'b' }), null);
  const user = crypto.randomUUID();
  assert.equal(grade({ id: 'b', given: 'b' }, user), null);
  assert.equal(grade({ id: 'a', given: 'B' }, user).result, 'ok');
  assert.deepEqual(grade({ id: 'b', given: 'b' }, user), { result: 'ok' });
  assert.deepEqual(grade({ id: 'a', given: '' }), { result: 'unreadable', steps: [] });
  assert.equal(grade({ id: 'c', given: 'B' }), null);
});

test('内存中的 Web 请求可以读题、提交跨块的 UTF-8 作答并读取静态资源', async () => {
  const practice = createPractice([exercise, retest]);
  const base = 'http://localhost';
  const today = await handleRequest(new Request(base + '/api/today'), practice);
  assert.equal(today.status, 200);
  assert.deepEqual(await today.json(), practice.tasks);

  const payload = JSON.stringify({ id: 'a', given: 'B', note: '题' }).padEnd(2048);
  const bytes = new TextEncoder().encode(payload);
  const split = payload.indexOf('题') + 1;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, split));
      controller.enqueue(bytes.slice(split));
      controller.close();
    },
  });
  const request = new Request(base + '/api/grade', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body, duplex: 'half',
  });
  const response = await handleRequest(request, practice);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { result: 'ok', steps: ['看斜率'] });

  assert.equal((await handleRequest(new Request(base), practice)).status, 404);
  const hidden = await handleRequest(new Request(base + '/practice.mjs'), practice);
  assert.equal(hidden.status, 404);
  assert.equal(await hidden.json(), null);
});
