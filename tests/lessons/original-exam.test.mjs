import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, inflateSync } from 'node:zlib';
import registered from '../../shared/lessons/exam-bindings.json' with { type: 'json' };
import contents from '../../catalog/contents.json' with { type: 'json' };
import { part, png, sha256 } from '../../scripts/browser/synthetic-lessons.mjs';
import { validateExamPack } from '../../scripts/import-exams.mjs';
import { examText } from '../../scripts/lib/exam-pack.mjs';
import { repoRoot } from '../../scripts/paths.mjs';
import { createLessonRuntime } from '../../shared/lessons/lesson-runtime.mjs';
import { paperHashes } from '../../shared/lessons/original-exam.mjs';
import { createStagedLessonStore, LESSON_STAGE_SCHEMA } from '../../shared/lessons/staged-lessons.mjs';
import { createPractice } from '../../shared/runtime/practice.mjs';
import { handleRequest } from '../../shared/runtime/http.mjs';

function pack(rows = contents.slice(0, 1), count = 1) {
  const assets = {};
  const entries = rows.map(({ slot }, n) => {
    const id = 'syn-test-' + n;
    const [subject, year] = slot.split('/');
    const raw = JSON.stringify({ v: 2, id, subject, title: '合成题', source: { exam: '合成来源' },
      stem: { text: '合成题干' }, parts: [part('p1', '（1）')] });
    const images = Array.from({ length: count }, (_, i) => {
      const src = 'content/assets/exam-' + slot.replaceAll('/', '-') + '/q-' + (i + 1) + '.png';
      const bytes = png(n + i);
      assets[src] = bytes.toString('base64');
      return { src, sha256: sha256(bytes), alt: '合成图 ' + (i + 1) };
    });
    return { id, slot, raw, sha256: sha256(raw), originalExam: { paperSha256: paperHashes[subject + '/' + year], images } };
  });
  return { schema: LESSON_STAGE_SCHEMA, entries, assets };
}

function syntheticBindings(manifest) {
  return Object.fromEntries(manifest.entries.filter(e => e.originalExam).map(({ slot, sha256: rawHash, originalExam }) =>
    [slot, sha256([slot, rawHash, ...originalExam.images.map(image => image.sha256)].join('|')).replace(/(.{8})(?=.)/g, '$1-')]));
}

test('三科年卷和学档只汇总当版真题作答，重开恢复分问，样例、纯讲解和其他学档隔离', async () => {
  const subjects = ['math', 'physics', 'chemistry'];
  const manifest = pack(subjects.map(subject => ({ slot: subject + '/2024/1' })));
  for (const entry of manifest.entries) {
    const item = JSON.parse(entry.raw);
    const explanation = part('ex', '推导');
    explanation.model.answer = { kind: 'value', expr: '2' };
    item.parts.push(explanation, part('p2', '（2）'));
    entry.raw = JSON.stringify(item);
    entry.sha256 = sha256(entry.raw);
  }
  const mem = new Map();
  const user = crypto.randomUUID(), other = crypto.randomUUID();
  const catalog = { papers: Object.fromEntries(subjects.map(subject =>
    [subject, [{ year: 2024, slots: [{ number: 1 }] }]])) };
  const open = () => createPractice([], mem, undefined, [], [], undefined, {},
    createStagedLessonStore(manifest, syntheticBindings(manifest)));
  const first = open();
  for (const { id } of manifest.entries) {
    first.lessons.help(user, id, { partKey: 'ex', mode: 'all' });
    first.lessons.savePosition(user, id, { partKey: 'p1', step: 0 });
  }
  assert.deepEqual(first.study(user).archive.events, []);
  for (const { id } of manifest.entries) {
    first.lessons.help(user, id, { partKey: 'p1', mode: 'step' });
    first.lessons.submit(user, id, { partKey: 'p1', given: 'B' });
    first.lessons.savePosition(user, id, { partKey: 'p2', step: 0 });
  }
  const reopened = open();
  const read = async (path, student = user) => {
    const res = await handleRequest(new Request('http://localhost/api/me/' + path,
      { headers: { 'X-Study': student } }), reopened, catalog);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control'), /no-store/);
    return res.json();
  };
  const archive = await read('archive');
  assert.equal(archive.independent, 0);
  assert.equal(archive.events.length, 3);
  assert.deepEqual(archive.events, archive.recent);
  assert.deepEqual((await read('archive', other)).events, []);
  for (const { slot, id } of manifest.entries) {
    const [subject] = slot.split('/');
    const path = 'solve/' + (subject === 'math' ? '' : subject + '/') + '2024';
    const [row] = (await read(path)).slots;
    if (subject === 'math') assert.equal(row.last, null);
    else assert.equal(row.done, 0);
    assert.equal((await read(path, other)).slots[0].legacyLesson.progress, undefined);
    assert.equal(reopened.lessons.viewFor(user, id).position.partKey, 'p2');
    assert.deepEqual(row.legacyLesson.progress, { partId: 'p2', label: '（2）', required: 2,
      answered: 1, solved: 1, helped: true, pending: 0 });
    assert.deepEqual(archive.events.find(e => e.subject === subject).progress, row.legacyLesson.progress);
    assert.doesNotMatch(JSON.stringify([row, archive.events]), /合成题干|讲解句|设问 |"given"|"model"|"answer"/);
  }
  const sample = reopened.mathPaper(catalog, user, 'POST', '/api/me/solve/2024/1/answer',
    { given: 'A', requestId: crypto.randomUUID() });
  assert.equal(sample.status, 200);
  const [both] = (await read('solve/2024')).slots;
  assert.equal(both.last, sample.data.result);
  assert.deepEqual(both.legacyLesson.progress, archive.events.find(row => row.subject === 'math').progress);
  const mixed = (await read('archive')).events.filter(row => row.subject === 'math');
  assert.deepEqual(mixed.map(row => row.kind).sort(), ['exam', 'paper']);
  const changed = manifest.entries[0];
  changed.raw += ' ';
  changed.sha256 = sha256(changed.raw);
  assert.deepEqual(open().study(user).archive.events.filter(row => row.subject === 'math').map(row => row.kind), ['paper']);
});

test('真题同毫秒按本人最后提交倒排，重复作答、重开及旧档续写保留每题一条摘要', () => {
  const manifest = pack(contents.slice(0, 2));
  const [a, b] = manifest.entries.map(entry => entry.id);
  const lessons = createStagedLessonStore(manifest, syntheticBindings(manifest));
  const user = crypto.randomUUID(), other = crypto.randomUUID();
  const clock = () => new Date('2027-03-03T01:00:00.000Z');
  let mem = new Map();
  const open = () => createPractice([], mem, clock, [], [], undefined, {}, lessons);
  const answer = (student, id) => open().lessons.submit(student, id, { partKey: 'p1', given: 'A' });
  const check = (student, numbers) => {
    mem = new Map(JSON.parse(JSON.stringify([...mem])));
    const { events, recent } = open().study(student).archive;
    assert.deepEqual(events.map(row => row.number), numbers);
    assert.deepEqual(recent, events);
    assert.ok(events.every(row => row.at === clock().toISOString() && row.progress.answered === 1));
  };
  answer(user, a);
  answer(user, b);
  check(user, [2, 1]);
  check(other, []);
  answer(other, b);
  answer(other, a);
  check(other, [1, 2]);
  open().lessons.help(user, a, { partKey: 'p1', mode: 'step' });
  open().lessons.savePosition(user, a, { partKey: 'p1', step: 0 });
  check(user, [2, 1]);
  answer(user, a);
  check(user, [1, 2]);
  assert.equal(open().lessons.viewFor(user, a).state.p1.attempts, 2);

  // 旧记录没有提交序号，读回保留原有分问；首次新提交优先于同刻旧记录。
  const old = mem.get('lessonRuntime/' + user);
  delete old.submitOrder;
  for (const record of Object.values(old.records)) delete record.submitOrder;
  check(user, [2, 1]);
  answer(user, a);
  check(user, [1, 2]);
  answer(user, b);
  check(user, [2, 1]);
  check(other, [1, 2]);
  assert.equal(open().lessons.viewFor(user, a).state.p1.attempts, 3);
});

test('正式登记逐项覆盖九卷，默认装载和导入均拒绝清单自报的登记', () => {
  assert.deepEqual(Object.keys(registered).sort(), contents.map(row => row.slot).sort());
  assert.equal(new Set(Object.values(registered)).size, 183);
  for (const digest of Object.values(registered)) {
    assert.match(digest, /^[0-9a-f]{8}(?:-[0-9a-f]{8}){7}$/);
    assert.match(digest.replaceAll('-', ''), /^[0-9a-f]{64}$/);
  }
  const m = pack(contents);
  m.examBindings = syntheticBindings(m);
  m.entries[0].binding = m.examBindings[m.entries[0].slot];
  assert.throws(() => createStagedLessonStore(m), { code: 'E_ORIGINAL_EXAM' });
  assert.throws(() => validateExamPack(m), { code: 'E_ORIGINAL_EXAM' });
});

test('登记严格匹配八组小写十六进制，拒绝缺少分隔、错位、大小写变化和摘要改动', () => {
  const m = pack();
  const slot = m.entries[0].slot;
  const digest = syntheticBindings(m)[slot];
  assert.doesNotThrow(() => createStagedLessonStore(m, { [slot]: digest }));
  for (const value of [
    digest.replaceAll('-', ''), digest.replace(/(.)-/, '-$1'), digest.toUpperCase(),
    digest.replace('-', '--'), digest + ' ', (digest[0] === '0' ? '1' : '0') + digest.slice(1),
  ]) {
    assert.throws(() => createStagedLessonStore(m, { [slot]: value }), { code: 'E_ORIGINAL_EXAM' });
  }
});

test('同卷两项对调课片且保持题号和图不变，运行时和完整包均拒绝', () => {
  const m = pack(contents);
  const bindings = syntheticBindings(m);
  const [a, b] = m.entries;
  for (const field of ['id', 'raw', 'sha256']) [a[field], b[field]] = [b[field], a[field]];
  assert.throws(() => createStagedLessonStore(m, bindings), { code: 'E_ORIGINAL_EXAM' });
  assert.throws(() => validateExamPack(m, bindings), { code: 'E_ORIGINAL_EXAM' });
});

test('图片顺序互换或替换为 CRC 正确但无法解码的 PNG，即使重算图片摘要也拒绝', () => {
  const m = pack(undefined, 2);
  const bindings = syntheticBindings(m);
  const [a, b] = m.entries[0].originalExam.images;
  [m.assets[a.src], m.assets[b.src]] = [m.assets[b.src], m.assets[a.src]];
  [a.sha256, b.sha256] = [b.sha256, a.sha256];
  assert.throws(() => createStagedLessonStore(m, bindings), { code: 'E_ORIGINAL_EXAM' });

  const single = pack();
  const approved = syntheticBindings(single);
  const image = single.entries[0].originalExam.images[0];
  const bytes = Buffer.from(single.assets[image.src], 'base64');
  const type = bytes.indexOf('IDAT');
  const end = type + 4 + bytes.readUInt32BE(type - 4);
  bytes[type + 4] = 0;
  bytes.writeUInt32BE(crc32(bytes.subarray(type, end)), end);
  assert.throws(() => inflateSync(bytes.subarray(type + 4, end)));
  single.assets[image.src] = bytes.toString('base64');
  image.sha256 = sha256(bytes);
  assert.throws(() => createStagedLessonStore(single, approved), { code: 'E_ORIGINAL_EXAM' });
});

test('分问 ID 重复时原卷与普通课片均拒收，避免一次答对累计两问', () => {
  const m = pack();
  const entry = m.entries[0];
  const item = JSON.parse(entry.raw);
  item.parts.push(part('p1', '（2）'));
  entry.raw = JSON.stringify(item);
  entry.sha256 = sha256(entry.raw);
  assert.throws(() => createStagedLessonStore(m, syntheticBindings(m)), { code: 'E_PART_ID' });
  delete entry.originalExam;
  m.assets = {};
  assert.throws(() => createStagedLessonStore(m), { code: 'E_PART_ID' });
  item.parts[1].id = 'p2';
  entry.raw = JSON.stringify(item);
  entry.sha256 = sha256(entry.raw);
  const svc = createPractice([], new Map(), undefined, [], [], undefined, {}, createStagedLessonStore(m)).lessons;
  svc.submit('syn', entry.id, { partKey: 'p1', given: 'B' });
  const view = svc.viewFor('syn', entry.id);
  assert.equal(view.requiredCount, 2);
  assert.equal(view.doneCount, 1);
  assert.equal(view.state.p2.attempts, 0);
});

test('九卷全部 183 个题位与卷摘要逐一核对，缺件、重复和错卷不安装', () => {
  const full = pack(contents);
  const bindings = syntheticBindings(full);
  assert.doesNotThrow(() => validateExamPack(full, bindings));
  full.entries.push(full.entries[0]);
  assert.throws(() => validateExamPack(full, bindings));
  full.entries.pop();
  full.entries.pop();
  assert.throws(() => validateExamPack(full, bindings));
  assert.throws(() => validateExamPack(pack(), bindings));
});

test('原卷与补图分别计数，锁定态仅发必要图片元数据，按学档鉴权取图', async () => {
  const manifest = pack(undefined, 12);
  const entry = manifest.entries[0];
  const bytes = png(200);
  const src = 'supplementary/' + sha256(bytes) + '.png';
  manifest.assets[src] = bytes.toString('base64');
  entry.supplementalFigures = [{ src, sha256: sha256(bytes), alt: '合成补图' }];
  const store = createStagedLessonStore(manifest, syntheticBindings(manifest));
  const practice = createPractice([], new Map(), undefined, [], [], undefined, {}, store);
  const user = crypto.randomUUID();
  const get = (path, auth = true) => handleRequest(new Request('http://localhost/api/me/lessons/' + path,
    { headers: auth ? { 'X-Study': user } : {} }), practice, { papers: {} }, undefined, null, 'test');
  assert.equal(practice.lessons.slotBadge(entry.slot).originalExam, true);
  const view = await (await get('item/' + entry.id)).json();
  assert.equal(view.stem.figures.length, 1);
  assert.equal(view.originalExam.images.length, 12);
  assert.equal(view.parts[0].steps, undefined);
  assert.equal(view.parts[0].referenceAnswer, undefined);
  assert.doesNotMatch(JSON.stringify(view), /paperSha256|content\/assets|supplementary\/|base64/);
  for (const [i, image] of view.originalExam.images.entries()) {
    assert.deepEqual(Object.keys(image).sort(), ['alt','assetRef','height','width']);
    const path = 'asset/' + image.assetRef;
    assert.equal((await get(path, false)).status, 401);
    const res = await get(path);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control'), /private, no-store/);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.equal(sha256(Buffer.from(await res.arrayBuffer())), entry.originalExam.images[i].sha256);
  }
});

test('物理 2026 第 21 题逐问提示条件差异，保存作答和解析进度但不计独立做对', () => {
  const lessons = createStagedLessonStore(JSON.parse(examText(repoRoot)));
  const store = new Map();
  const reopen = () => createLessonRuntime({ lessons, store });
  const runtime = reopen();
  const { id } = runtime.slotSummary('physics/2026/21');
  const first = runtime.viewFor('student', id);
  assert.equal(first.originalExam.images.length, 2);
  assert.equal(first.stem.figures.length, 3);
  assert.ok(first.source.exam);
  assert.doesNotMatch(JSON.stringify(first), /1267|12\.67|referenceAnswer|"steps"/);
  const notices = first.parts.map(p => p.disputedCondition);
  assert.match(notices[0], /木板.*电路/);
  assert.match(notices[1], /改正后的电路/);
  assert.match(notices[2], /原图.*999\.9 Ω.*本练习.*9999\.9 Ω.*无法.*读数.*配套解析的参考读数判分/);
  assert.match(notices[3], /S 和 S₁.*热敏电阻.*电阻箱不参与.*10 ℃.*指针.*不用.*趋势/);
  assert.match(notices[4], /趋势.*不代入/);
  assert.match(notices[5], /假定.*趋势/);

  const wrong = runtime.submit('reader', id, { partKey: 'p3', given: '999.9' }).view;
  assert.equal(wrong.state.p3.lastResult, 'wrong');
  assert.equal(wrong.parts[2].referenceAnswer, undefined);
  runtime.savePosition('reader', id, { partKey: 'p4', step: 0 });
  const back = runtime.savePosition('reader', id, { partKey: 'p3', step: 0 });
  assert.equal(back.view.parts[2].disputedCondition, notices[2]);
  assert.equal(back.view.state.p3.lastGiven, '999.9');

  const answers = [JSON.stringify({ P1: [-60, 40] }), '左', '1267', '大', '20', '大'];
  for (const [index, given] of answers.entries()) {
    const partKey = first.parts[index].id;
    const { view } = runtime.submit('student', id, { partKey, given, independentOk: true });
    assert.equal(view.state[partKey].solved, true);
    assert.equal(view.state[partKey].independentOk, false);
    assert.equal(view.state[partKey].history[0].assisted, false);
    assert.ok(view.parts[index].steps.length);
  }
  const saved = store.get('lessonRuntime/student').records[id + '@' + first.progressKey];
  assert.equal(saved.parts.p3.independentOk, false);
  saved.parts.p3.independentOk = true; // 模拟修订前已独立答对的记录
  runtime.savePosition('student', id, { partKey: 'p3', step: 1 });
  const restored = reopen().viewFor('student', id);
  assert.deepEqual(restored.parts.map(p => p.disputedCondition), notices);
  assert.equal(restored.position.partKey, 'p3');
  assert.equal(restored.position.step, 1);
  assert.equal(restored.doneCount, 6);
  assert.equal(restored.state.p3.independentOk, false);
  assert.equal(restored.state.p3.history[0].given, '1267');
  assert.match(restored.parts[2].referenceAnswer, /1267/);
  const help = runtime.help('viewer', id, { partKey: 'p3', mode: 'all' }).view;
  assert.ok(help.parts[2].steps.length);
  assert.equal(help.state.p3.attempts, 0);
  assert.equal(help.parts[3].steps, undefined);

  const ordinary = runtime.slotSummary('physics/2026/1').id;
  runtime.submit('student', ordinary, { partKey: 'p1', given: 'C' });
  const other = reopen().viewFor('student', ordinary);
  assert.equal(other.parts[0].disputedCondition, undefined);
  assert.equal(other.state.p1.independentOk, true);
  assert.equal(other.doneCount, 1);
});

test('物理 2026 第 21 题移除可选 history 后沿用原学档和待核条件，另行登记的修订件不继承', () => {
  const manifest = JSON.parse(examText(repoRoot));
  const entry = manifest.entries.find(e => e.slot === 'physics/2026/21');
  const { id, history } = entry;
  const item = JSON.parse(entry.raw);
  const assets = Object.fromEntries([...entry.originalExam.images, ...item.stem.figures]
    .map(({ src }) => [src, manifest.assets[src]]));
  const subset = { schema: manifest.schema, entries: [entry], assets };
  const store = new Map();
  const load = bindings => createLessonRuntime({ lessons: createStagedLessonStore(subset, bindings), store });
  const input = { partKey: 'p3', given: '1267' };
  const initial = load().submit('old', id, input).view;
  const key = id + '@' + initial.progressKey;
  store.get('lessonRuntime/old').records[key].parts.p3.independentOk = true;

  delete entry.history;
  const runtime = load();
  const restored = runtime.viewFor('old', id);
  assert.equal(restored.progressKey, initial.progressKey);
  assert.deepEqual(restored.parts.map(p => p.disputedCondition), initial.parts.map(p => p.disputedCondition));
  assert.equal(restored.state.p3.independentOk, false);
  assert.equal(restored.state.p3.history[0].given, input.given);
  for (const user of ['old', 'new', 'new']) {
    const { view } = runtime.submit(user, id, input);
    assert.equal(view.state.p3.lastResult, 'ok');
    assert.equal(view.state.p3.independentOk, false);
    assert.equal(view.completionEventCount, 1);
    assert.equal(view.parts[2].disputedCondition, initial.parts[2].disputedCondition);
  }
  assert.equal(store.get('lessonRuntime/new').records[key].parts.p3.independentOk, false);

  entry.history = history;
  item.title += '（合成修订）';
  entry.raw = JSON.stringify(item);
  entry.sha256 = sha256(entry.raw);
  entry.attribution.sha256 = entry.sha256;
  const revised = load(syntheticBindings(subset)).viewFor('old', id);
  assert.notEqual(revised.progressKey, initial.progressKey);
  assert.ok(revised.parts.every(p => p.disputedCondition === undefined));
  assert.equal(revised.state.p3.attempts, 0);
});

test('#15 六题逐分问挂待核提示，只说明条件来源且不误伤其他分问', () => {
  const lessons = createStagedLessonStore(JSON.parse(examText(repoRoot)));
  const store = new Map();
  const runtime = createLessonRuntime({ lessons, store });
  const expectedParts = {
    'physics/2026/18': ['p3'],
    'physics/2026/22': ['p1', 'p2', 'p3'],
    'physics/2026/24': ['p2', 'p6'],
    'physics/2024/9': ['p1'],
    'math/2025/16': ['p2'],
    'math/2025/18': ['p4'],
    'physics/2026/21': ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
  };
  const notes = {};
  for (const [slot, partKeys] of Object.entries(expectedParts)) {
    const view = runtime.viewFor('reader', runtime.slotSummary(slot).id);
    const flagged = view.parts.filter(p => p.disputedCondition);
    assert.deepEqual(flagged.map(p => p.id), partKeys, slot);
    assert.ok(view.originalExam.images.length, slot + ' 保留原卷裁图');
    assert.doesNotMatch(JSON.stringify(view), /"referenceAnswer"|"steps"/);
    for (const part of flagged) {
      assert.equal(typeof part.disputedCondition, 'string');
      assert.ok(part.disputedCondition.length >= 40 && part.disputedCondition.length <= 130, slot + ' 提示长度');
    }
    notes[slot] = Object.fromEntries(flagged.map(p => [p.id, p.disputedCondition]));
  }
  // 提示只说明条件来源：不含答案、推算中间量，不写无根据定论或高低比较，不暗示选项对错，不解法指导
  assert.doesNotMatch(notes['physics/2026/18'].p3, /85|95|90|低于|高于/);
  assert.match(notes['physics/2026/18'].p3, /等距刻度/);
  assert.doesNotMatch(notes['physics/2026/22'].p1, /900|0\.9|2700|2\.7|勿|不要|切忌|质量与体积/);
  assert.match(notes['physics/2026/22'].p1, /物块|空心|漂浮/);
  assert.doesNotMatch(notes['physics/2026/24'].p2, /25000|625|缺损|乱码/);
  assert.match(notes['physics/2026/24'].p2, /无法辨认|左列为风速/);
  assert.doesNotMatch(notes['physics/2026/24'].p6, /2400000|2\.4|3\.36|14 倍|14倍|印制参考/);
  assert.match(notes['physics/2026/24'].p6, /IT 设备年耗电量/);
  assert.doesNotMatch(notes['physics/2024/9'].p1, /选项 B|对 B 的判断|与印制参考不同|BCD|CD/);
  assert.match(notes['physics/2024/9'].p1, /离散|连续且严格递增/);
  assert.doesNotMatch(notes['math/2025/16'].p2, /1\/m\^2/);
  assert.doesNotMatch(notes['math/2025/18'].p4, /96/);
  assert.equal(notes['physics/2026/22'].p3, notes['physics/2026/22'].p1);
  assert.equal(notes['physics/2026/22'].p2, notes['physics/2026/22'].p1);
  assert.match(notes['math/2025/18'].p4, /320/);
  // 提示不含分号，且均为短句
  for (const slot of Object.keys(notes)) {
    for (const text of Object.values(notes[slot])) {
      if (slot !== 'physics/2026/21') assert.doesNotMatch(text, /；/);
    }
  }
});

test('#15 争议分问首次作答保留判分但不计独立做对，历史已答与其他题不受影响', () => {
  const lessons = createStagedLessonStore(JSON.parse(examText(repoRoot)));
  const store = new Map();
  const reopen = () => createLessonRuntime({ lessons, store });
  const runtime = reopen();
  const idOf = slot => runtime.slotSummary(slot).id;
  const id24 = idOf('physics/2026/24');
  const wrong = runtime.submit('reader', id24, { partKey: 'p2', given: '12500' }).view;
  assert.equal(wrong.state.p2.lastResult, 'wrong');
  assert.equal(wrong.parts[1].referenceAnswer, undefined);
  assert.ok(wrong.parts[1].disputedCondition);
  const cases = [
    ['physics/2026/18', 'p3', '85'],
    ['physics/2026/22', 'p1', '900'],
    ['physics/2026/22', 'p2', '4.5'],
    ['physics/2026/22', 'p3', '4.5*10^-4'],
    ['physics/2026/24', 'p2', '25000'],
    ['physics/2026/24', 'p6', '2400000'],
    ['physics/2024/9', 'p1', 'BCD'],
    ['math/2025/18', 'p4', '96'],
    ['math/2025/16', 'p2', '1/m^2'],
  ];
  for (const [slot, partKey, given] of cases) {
    const id = idOf(slot);
    const { view } = runtime.submit('student', id, { partKey, given, independentOk: true });
    assert.equal(view.state[partKey].lastResult, 'ok', slot + ' ' + partKey);
    assert.equal(view.state[partKey].solved, true, slot + ' ' + partKey);
    assert.equal(view.state[partKey].independentOk, false, slot + ' ' + partKey);
    assert.equal(view.state[partKey].history[0].assisted, false, slot + ' ' + partKey);
    assert.equal(view.state[partKey].history[0].given, given, slot + ' ' + partKey);
    assert.ok(view.parts.find(p => p.id === partKey).disputedCondition, slot + ' ' + partKey);
  }

  // 返回刷新：位置换到未答分问再回来，提示与作答证据都保留
  runtime.savePosition('student', id24, { partKey: 'p1', step: 0 });
  const back = runtime.savePosition('student', id24, { partKey: 'p2', step: 0 });
  assert.ok(back.view.parts[1].disputedCondition);
  assert.equal(back.view.state.p2.lastGiven, '25000');

  // 历史已答证据：修订前的独立做对记录重开后不展示，作答历史保留
  const saved = store.get('lessonRuntime/student').records[id24 + '@' + back.view.progressKey];
  assert.equal(saved.parts.p2.independentOk, false);
  saved.parts.p2.independentOk = true;
  saved.parts.p6.independentOk = true;
  const restored = reopen().viewFor('student', id24);
  assert.equal(restored.doneCount, 2);
  assert.deepEqual(restored.parts.filter(p => p.disputedCondition).map(p => p.id), ['p2', 'p6']);
  assert.equal(restored.state.p2.independentOk, false);
  assert.equal(restored.state.p6.independentOk, false);
  assert.equal(restored.state.p2.history[0].given, '25000');

  // 未登记争议的题位照常计独立做对
  const ordinary = idOf('physics/2026/1');
  runtime.submit('student', ordinary, { partKey: 'p1', given: 'C' });
  const other = reopen().viewFor('student', ordinary);
  assert.equal(other.parts[0].disputedCondition, undefined);
  assert.equal(other.state.p1.independentOk, true);
  assert.equal(other.doneCount, 1);
});

test('#15 六题缺可选 history 沿用原学档和待核提示，另行登记的修订件不继承', () => {
  const manifest = JSON.parse(examText(repoRoot));
  const entry = manifest.entries.find(e => e.slot === 'physics/2026/24');
  const { id, history } = entry;
  const item = JSON.parse(entry.raw);
  const assets = Object.fromEntries([...entry.originalExam.images, ...item.stem.figures]
    .map(({ src }) => [src, manifest.assets[src]]));
  const subset = { schema: manifest.schema, entries: [entry], assets };
  const store = new Map();
  const load = bindings => createLessonRuntime({ lessons: createStagedLessonStore(subset, bindings), store });
  const input = { partKey: 'p2', given: '25000' };
  const initial = load().submit('old', id, input).view;
  const key = id + '@' + initial.progressKey;
  store.get('lessonRuntime/old').records[key].parts.p2.independentOk = true;

  delete entry.history;
  const runtime = load();
  const restored = runtime.viewFor('old', id);
  assert.equal(restored.progressKey, initial.progressKey);
  assert.deepEqual(restored.parts.filter(p => p.disputedCondition).map(p => p.id), ['p2', 'p6']);
  assert.equal(restored.state.p2.independentOk, false);
  assert.equal(restored.state.p2.history[0].given, input.given);
  for (const user of ['new', 'new']) {
    const { view } = runtime.submit(user, id, input);
    assert.equal(view.state.p2.lastResult, 'ok');
    assert.equal(view.state.p2.independentOk, false);
    assert.equal(view.completionEventCount, 1);
    assert.equal(view.parts[1].disputedCondition, initial.parts[1].disputedCondition);
  }
  assert.equal(store.get('lessonRuntime/new').records[key].parts.p2.independentOk, false);

  entry.history = history;
  item.title += '（合成修订）';
  entry.raw = JSON.stringify(item);
  entry.sha256 = sha256(entry.raw);
  entry.attribution.sha256 = entry.sha256;
  const revised = load(syntheticBindings(subset)).viewFor('old', id);
  assert.notEqual(revised.progressKey, initial.progressKey);
  assert.ok(revised.parts.every(p => p.disputedCondition === undefined));
  assert.equal(revised.state.p2.attempts, 0);
});

test('物理 2026/22 p3 输入提示按登记题包投影更正，两种写法判分有效且不覆盖其他问', () => {
  const manifest = JSON.parse(examText(repoRoot));
  const lessons = createStagedLessonStore(manifest);
  const store = new Map();
  const reopen = () => createLessonRuntime({ lessons, store });
  const runtime = reopen();
  const id = runtime.slotSummary('physics/2026/22').id;
  const view = runtime.viewFor('reader', id);
  assert.equal(view.parts.find(p => p.id === 'p3').placeholder, '填小数或用 a*10^n 表示，单位 m³');
  // 其他问与题位不覆盖：保留题件原占位
  assert.equal(view.parts.find(p => p.id === 'p1').placeholder, '填数值，单位 kg/m³');
  assert.equal(view.parts.find(p => p.id === 'p2').placeholder, '填数值，单位 N');
  const otherSlot = runtime.slotSummary('physics/2026/24').id;
  assert.equal(runtime.viewFor('reader', otherSlot).parts.find(p => p.id === 'p3').placeholder, '填写答案');
  // 小数与 a*10^n 两种写法判分均有效，争议隔离不因提示更正而放开
  assert.equal(runtime.submit('s1', id, { partKey: 'p3', given: '0.00045' }).view.state.p3.lastResult, 'ok');
  const second = runtime.submit('s2', id, { partKey: 'p3', given: '4.5*10^-4' }).view;
  assert.equal(second.state.p3.lastResult, 'ok');
  assert.equal(second.state.p3.independentOk, false);
  assert.equal(second.parts[2].placeholder, '填小数或用 a*10^n 表示，单位 m³');

  // 非登记修订不继承更正：占位回到题件原文
  const entry = manifest.entries.find(e => e.slot === 'physics/2026/22');
  const { id: lessonId } = entry;
  const item = JSON.parse(entry.raw);
  const assets = Object.fromEntries([...entry.originalExam.images, ...item.stem.figures]
    .map(({ src }) => [src, manifest.assets[src]]));
  const subset = { schema: manifest.schema, entries: [entry], assets };
  const load = bindings => createLessonRuntime({ lessons: createStagedLessonStore(subset, bindings), store: new Map() });
  item.title += '（合成修订）';
  entry.raw = JSON.stringify(item);
  entry.sha256 = sha256(entry.raw);
  entry.attribution.sha256 = entry.sha256;
  const revised = load(syntheticBindings(subset)).viewFor('r', lessonId);
  assert.notEqual(revised.progressKey, view.progressKey);
  assert.equal(revised.parts.find(p => p.id === 'p3').placeholder, '可用 1e-4 记法，单位 m³');
  assert.equal(revised.parts.find(p => p.id === 'p3').disputedCondition, undefined);
});

test('课片原文、图片和图注参与版本隔离，移除题面后恢复普通契约', () => {
  const m = pack();
  const entry = m.entries[0];
  const record = new Map();
  const service = () => createPractice([], record, undefined, [], [], undefined, {}, createStagedLessonStore(m, syntheticBindings(m))).lessons;
  const read = () => service().viewFor('syn', entry.id);
  const before = read();
  service().submit('syn', entry.id, { partKey: 'p1', given: 'B' });
  assert.equal(read().doneCount, 1);
  const img = entry.originalExam.images[0];
  img.alt += ' 新版';
  assert.notEqual(read().progressKey, before.progressKey);
  assert.equal(read().doneCount, 0);
  const revised = read().progressKey;
  m.assets[img.src] = png(45).toString('base64');
  img.sha256 = sha256(png(45));
  assert.notEqual(read().progressKey, revised);
  const previous = read().progressKey;
  entry.raw += ' ';
  entry.sha256 = sha256(entry.raw);
  assert.notEqual(read().progressKey, previous);
  delete entry.originalExam;
  delete m.assets[img.src];
  assert.equal(Object.hasOwn(read(), 'originalExam'), false);
  assert.equal(Object.hasOwn(service().slotBadge(entry.slot), 'originalExam'), false);
});

test('拒绝串题、摘要错配、非法字段、伪 PNG、重复图和路径别名', () => {
  for (const change of [
    e => { e.slot = 'physics/2024/1'; },
    e => { e.slot = 'math/2024/2'; },
    e => { e.history = { originalId: contents[1].items[0] }; },
    e => {
      const other = contents[1].items[0];
      e.raw = e.raw.replace(e.id, other);
      e.id = other;
      e.sha256 = sha256(e.raw);
    },
    e => { e.raw += ' '; },
    e => { e.originalExam = null; },
    e => { e.originalExam.paperSha256 = paperHashes['math/2025']; },
    e => { e.originalExam.answer = 'bad'; },
    e => { e.originalExam.images = []; },
    e => { e.originalExam.images.reverse(); },
    (_, img) => { img.alt = '<br>'; },
    (_, img) => { img.answer = 'bad'; },
    (_, img) => { img.sha256 = 'a'.repeat(64); },
    (_, img, m) => { m.assets['./' + img.src] = m.assets[img.src]; },
    (_, img, m) => { delete m.assets[img.src]; },
    (e, img, m) => {
      const other = e.originalExam.images[1];
      other.sha256 = img.sha256;
      m.assets[other.src] = m.assets[img.src];
    },
    (_, img, m) => {
      const bytes = png(0).subarray(0, -1);
      img.sha256 = sha256(bytes);
      m.assets[img.src] = bytes.toString('base64');
    },
    (e, img) => {
      const item = JSON.parse(e.raw);
      item.stem.figures = [{ id: 'copy', src: img.src }];
      e.raw = JSON.stringify(item);
      e.sha256 = sha256(e.raw);
    },
    e => {
      e.raw = e.raw.replace('合成来源', '原创');
      e.sha256 = sha256(e.raw);
    },
  ]) {
    const m = pack(undefined, 2);
    const e = m.entries[0];
    const bindings = syntheticBindings(m);
    change(e, e.originalExam.images[0], m);
    assert.throws(() => createStagedLessonStore(m, bindings), { name: 'LessonImportError' });
  }
  const tooMany = pack(undefined, 13);
  assert.throws(() => createStagedLessonStore(tooMany, syntheticBindings(tooMany)));
});
