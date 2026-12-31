import assert from 'node:assert/strict';
import { test } from 'node:test';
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

test('九卷全部 183 个题位与卷摘要逐一核对，缺件、重复和错卷不安装', () => {
  const full = pack(contents);
  assert.doesNotThrow(() => validateExamPack(full));
  full.entries.push(full.entries[0]);
  assert.throws(() => validateExamPack(full));
  full.entries.pop();
  full.entries.pop();
  assert.throws(() => validateExamPack(full));
  assert.throws(() => validateExamPack(pack()));
});

test('原卷与补图分别计数，锁定态仅发必要图片元数据，按学档鉴权取图', async () => {
  const manifest = pack(undefined, 12);
  const entry = manifest.entries[0];
  const bytes = png(200);
  const src = 'supplementary/' + sha256(bytes) + '.png';
  manifest.assets[src] = bytes.toString('base64');
  entry.supplementalFigures = [{ src, sha256: sha256(bytes), alt: '合成补图' }];
  const store = createStagedLessonStore(manifest);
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
  const service = () => createPractice([], record, undefined, [], [], undefined, {}, createStagedLessonStore(m)).lessons;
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
    change(e, e.originalExam.images[0], m);
    assert.throws(() => createStagedLessonStore(m), { name: 'LessonImportError' });
  }
  assert.throws(() => createStagedLessonStore(pack(undefined, 13)));
});
