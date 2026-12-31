import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { repoPath } from '../../scripts/paths.mjs';
import { createPractice } from '../../shared/runtime/practice.mjs';
import { handleRequest } from '../../shared/runtime/http.mjs';

function session() {
  const user = randomUUID();
  const store = new Map();
  const load = name => JSON.parse(readFileSync(repoPath(name + '.json')));
  const bank = ['basic', 'retest', 'next'].map(s => load('bank/phys-motion-' + s));
  const drill = load('drills/math-mt8b-ch23-002-slope-start');
  const first = bank[0];
  first.source.year = 2026;
  first.parts.splice(1, 0, { id: 'note', label: '说明', ask: '请看全程。',
    model: { answer: { kind: 'text', text: '内部说明' }, steps: [] } });
  const open = () => createPractice([], store, undefined, [], [...bank, drill]);
  const send = async (path, input, status = 200, student = user) => {
    const request = new Request('http://localhost/api/' + path, {
      method: input ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(student && { 'x-study': student }) },
      body: JSON.stringify(input),
    });
    const response = await handleRequest(request, open());
    assert.equal(response.status, status, path + ' ' + JSON.stringify(input));
    return response.json();
  };
  const item = 'me/items/' + first.id;
  return { send, item, drill, first, grade: (partId, given) => send('grade', { id: first.id, partId, given }) };
}

test('只读说明不计入必答问，位置、步骤与求助分开记录，读题不能提交判分', async () => {
  const { send, item, first, grade } = session();
  await send(item, undefined, 401, '');
  await send('me/items/phys-motion-next', undefined, 404);
  await send('me/items/phys-motion-next/progress', undefined, 404);
  const info = await send(item);
  assert.equal(info.version, 2);
  assert.match(info.provenance, /2026 年/);
  assert.doesNotMatch(JSON.stringify(info), /内部说明|60÷20|2\.4米/);
  assert.deepEqual(info.progress.ids, ['p1', 'p2']);
  assert.ok(info.panels.some(p => p.id === 'note'));
  const progress = () => send(item + '/progress');
  const event = (kind, part_id, step_no, status) => send(item + '/events', { kind, part_id, step_no }, status);
  await event('start', 'note');
  await send('grade', { id: first.id, partId: 'note', given: '3' }, 400);
  await event('step', 'p2', 2, 400);
  await event('answer', 'p2', undefined, 400);
  await event('attempt', 'p1', undefined, 400);
  assert.equal((await send('study')).archive.attempts, 0);
  await event('hint', 'p2');
  await grade('p2', '1');
  await event('answer', 'p2', undefined, 400);
  await grade('p1', '3');
  assert.deepEqual((await progress()).states, ['ok', 'wrong']);
  assert.equal((await send('study')).archive.todayCompleted, 0);
  await send('help', { id: first.id, partId: 'p2', kind: 'step' });
  await event('step', 'p2', 2);
  await send('position', { id: first.id, partId: 'p2', step: 2 });
  await event('step', 'p2', 4, 400);
  await grade('p2', '2.4');
  await send('position', { id: 'phys-motion-retest', partId: 'p1' });
  const p = await progress();
  assert.deepEqual(p.resume, { part_id: 'p2', step: 2 });
  assert.deepEqual(p.states, ['ok', 'ok']);
  assert.equal(p.attempts.length, 3);
  assert.equal(p.events.filter(e => e.kind === 'step' && e.step_no === 2).length, 1);
  assert.equal((await send(item + '/progress', undefined, 200, randomUUID())).resume, undefined);
  const state = await send('study');
  assert.equal(state.archive.todayCompleted, 1);
  assert.equal(state.review.parts.completed, 1);
  assert.equal(state.archive.independent, 0);
  assert.equal(state.archive.helped, 2);
  await send('reset', {});
  assert.equal((await progress()).resume, undefined);
});

test('专项必须先答，错误后才允许提示和答案，订正不计独立', async () => {
  const { send, drill: { id } } = session();
  const path = 'me/items/' + id;
  assert.doesNotMatch(JSON.stringify(await send(path)), /减少量为/);
  await send('help', { id, kind: 'answer' }, 400);
  await send('explain', { id, mode: 'hint' }, 400);
  await send(path + '/events', { kind: 'hint' }, 400);
  await send('grade', { id, given: '8' });
  await send(path + '/events', { kind: 'hint' });
  assert.doesNotMatch(JSON.stringify(await send(path)), /减少量为/);
  await send(path + '/events', { kind: 'answer' });
  assert.match(JSON.stringify(await send(path)), /减少量为/);
  await send('grade', { id, given: '9' });
  assert.equal((await send('study')).archive.independent, 0);
});
