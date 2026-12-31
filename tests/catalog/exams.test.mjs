import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalog, source } from '../../catalog/catalog.mjs';
import { questionHits, scoreSummary, selfTestSlots } from '../../catalog/exams.mjs';
import { handleRequest } from '../../shared/runtime/http.mjs';
import { createPractice } from '../../shared/runtime/practice.mjs';

const { papers } = buildCatalog({
  ...source, mounts: source.mounts.map(m => ({ ...m, items: [] })),
  manifest: { published: [], replacements: [], unmounted: [] },
}, []);

test('九张卷按学科匹配考点，概率按题位挂载，不把整章都算成命中', () => {
  for (const [subject, expected] of Object.entries({
    math: [123, 410, 32, 33], physics: [46, 186, 24, 0], chemistry: [13, 74, 5, 0],
  })) {
    const years = papers[subject];
    const rows = source.topics.filter(t => t.subject === subject).map(t => questionHits(years, t.id));
    assert.deepEqual([rows.filter(h => h.length).length, rows.flat().length, rows.filter(h => h.length > 3).length,
      years.flatMap(p => p.slots).filter(q => q.figDefaultOpen).length], expected);
  }
  const locate = id => questionHits(papers.math, id).map(q => [q.year, q.number]);
  assert.deepEqual(locate('mt_9a_ch25_001'), [[2024, 6]]);
  assert.deepEqual(locate('mt_9a_ch25_002'), [[2024, 6], [2025, 5], [2026, 13]]);
  assert.deepEqual(locate('mt_9a_ch25_003'), []);
  assert.deepEqual(locate('pt_9_ch17_002'), []);
});

test('自测按参考课件取近年首题，独立于关键词考情，只开放对应考点有自编题的题位', () => {
  const latest = selfTestSlots(source.mounts, [...source.contents].reverse());
  let separate = 0;
  for (const [subject, count] of Object.entries({ math: 66, physics: 64, chemistry: 53 })) {
    const points = source.topics.filter(p => p.subject === subject);
    const slots = points.filter(p => latest.has(p.id));
    assert.equal(slots.length, count);
    for (const { id } of slots) {
      const hits = questionHits(papers[subject], id);
      if (!hits.some(q => latest.get(id) === [subject, q.year, q.number].join('/'))) separate++;
    }
    const approved = source.examTags[subject].selfTests;
    for (const [id, key] of Object.entries(approved)) {
      assert.equal(latest.get(id), subject + '/' + key);
      const [year, number] = key.split('/').map(Number);
      const q = papers[subject].find(p => p.year === year).slots.find(s => s.number === number);
      assert.ok(q.sample && q.selfTests.includes(id));
    }
    assert.equal(papers[subject].flatMap(p => p.slots.flatMap(q => q.selfTests)).length, Object.keys(approved).length);
  }
  assert.equal(separate, 133);
  assert.equal(latest.get('pt_9_ch17_002'), 'physics/2026/7');
  assert.equal(latest.get('ct_9a_ch5_001'), 'chemistry/2026/12');
  assert.equal(latest.get('mt_8b_ch23_002'), 'math/2026/9');
});

test('卷面已知分相加，保留约数和未单列题数，全部未知不显示零分', () => {
  assert.deepEqual(scoreSummary([{ score: null }]), { score: null, unknown: 1 });
  assert.deepEqual(scoreSummary([{ score: '3' }, { score: '约 9' }, { score: null }]), { score: '约 12', unknown: 1 });
  assert.deepEqual(scoreSummary([{ score: '3' }, { score: '3' }]), { score: '6', unknown: 0 });
  const hit = questionHits(papers.physics, 'pt_9_ch17_002').find(q => q.year === 2024 && q.number === 19);
  assert.equal(hit.score, null);
});

test('自编练习只随题位按需读取，题面不带答案，单独查看讲解不写学档', async () => {
  const user = crypto.randomUUID();
  const practice = createPractice([]);
  function get(slot, signed = true) {
    return handleRequest(new Request('http://localhost/api/me/papers/' + slot, {
      headers: signed ? { 'X-Study': user } : {},
    }), practice, { papers });
  }
  assert.equal((await get('math/2024/1', false)).status, 401);
  for (const path of ['math/2024/24', 'physics/2022/11', 'chemistry/2025/1', 'math/2025/11/extra']) {
    assert.equal((await get(path)).status, 404);
  }
  for (const [subject, count] of [['math', 69], ['physics', 24], ['chemistry', 11]]) {
    let total = 0;
    for (const { year, slots } of papers[subject]) for (const q of slots) {
      if (!q.sample) {
        assert.deepEqual(q.topics, []);
        continue;
      }
      const path = [subject, year, q.number].join('/');
      const prompt = await (await get(path)).json();
      assert.equal(prompt.title, q.sample);
      assert.ok(prompt.stem);
      assert.ok(!('answer' in prompt) && !('explain' in prompt));
      if (q.figDefaultOpen) assert.ok(prompt.figure?.path);
      if (prompt.solve) {
        assert.equal((await get(path + '/solution')).status, 403);
        const url = '/api/me' + prompt.solve;
        if (prompt.options) {
          assert.equal(practice.mathPaper({ papers }, user, 'POST', url + '/answer', { given: 'A' }).data.result, 'missing');
          assert.equal((await get(path + '/solution')).status, 403);
          practice.mathPaper({ papers }, user, 'POST', url + '/answer', { given: 'DCA' });
        } else {
          for (const part of [1, 2]) {
            assert.equal((await get(path + '/solution')).status, 403);
            const graded = practice.mathPaper({ papers }, user, 'POST', url + '/self', { part, ok: false });
            assert.ok(graded.data.explain);
          }
        }
      }
      const reveal = await get(path + '/solution');
      assert.equal(reveal.headers.get('cache-control'), 'no-store');
      const { answer, explain } = await reveal.json();
      assert.ok(answer && explain);
      if (prompt.options) {
        assert.equal(new Set(prompt.options).size, 4);
        assert.match(answer, /^[A-D]+$/);
      }
      total++;
    }
    assert.equal(total, count);
  }
});
