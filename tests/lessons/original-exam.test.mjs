import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, inflateSync } from 'node:zlib';
import registered from '../../shared/lessons/exam-bindings.json' with { type: 'json' };
import contents from '../../catalog/contents.json' with { type: 'json' };
import { part, png, sha256 } from '../../scripts/browser/synthetic-lessons.mjs';
import { validateExamPack } from '../../scripts/import-exams.mjs';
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
