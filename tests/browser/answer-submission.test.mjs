import assert from 'node:assert/strict';
import test from 'node:test';
import { createAnswerSubmission } from '../../src/answerSubmission.ts';

test('同一原答在回包丢失后复用编号，确认后再次作答独立记账', async () => {
  for (const given of ['BA', '3.00', 'A']) {
    const form = createAnswerSubmission();
    const ledger = new Set();
    let lost = true;
    const post = async id => {
      assert.match(id, /^[a-f0-9-]{36}$/);
      ledger.add(id);
      if (lost) throw new TypeError('offline');
      return { result: 'wrong' };
    };
    await assert.rejects(form.submit(given, post), /offline/);
    assert.equal(form.needsRefresh, false);
    lost = false;
    assert.equal(await form.submit(given, post), 'wrong');
    assert.equal(ledger.size, 1);
    await form.submit(given, post);
    assert.equal(ledger.size, 2);
  }
});

test('冲突原样抛出，原答重试沿用编号，改答及切回旧答均换号', async () => {
  const form = createAnswerSubmission();
  const conflict = new Response(null, { status: 409 });
  const ids = [];
  const post = async id => { ids.push(id); throw conflict; };
  for (const given of ['BA', 'BA', 'AB', 'BA']) {
    await assert.rejects(form.submit(given, post), error => error === conflict);
  }
  assert.equal(ids[0], ids[1]);
  assert.equal(new Set(ids).size, 3);
});

test('不同表单的同一答案独立重试，旧表单的确认不会清掉新表单编号', async () => {
  const oldForm = createAnswerSubmission();
  const newForm = createAnswerSubmission();
  const ids = [];
  const post = async id => {
    ids.push(id);
    if (ids.length <= 2) throw new Error('lost');
    return { result: 'missing' };
  };
  await assert.rejects(oldForm.submit('A', post), /lost/);
  await assert.rejects(newForm.submit('A', post), /lost/);
  assert.notEqual(ids[0], ids[1]);
  assert.equal(await oldForm.submit('A', post), 'missing');
  assert.equal(await newForm.submit('A', post), 'missing');
  assert.deepEqual(ids.slice(2), ids.slice(0, 2));
});

test('判分未确认不读进度，确认后连续读取失败只重读，恢复后可主动订正', async () => {
  const form = createAnswerSubmission();
  const ids = [];
  let reads = 0;
  const post = async id => {
    ids.push(id);
    if (ids.length === 1) throw new Error('grade');
    return { result: 'wrong' };
  };
  const refresh = async () => {
    if (++reads <= 2) throw new Error('study');
  };
  await assert.rejects(form.submit('42', post, refresh), /grade/);
  assert.equal(reads, 0);
  for (let i = 0; i < 2; i++) {
    await assert.rejects(form.submit('42', post, refresh), /study/);
    assert.equal(form.needsRefresh, true);
  }
  assert.equal(await form.submit('42', post, refresh), 'wrong');
  assert.equal(form.needsRefresh, false);
  assert.equal(reads, 3);
  assert.deepEqual(ids, [ids[0], ids[0]]);
  await form.submit('42', post, refresh);
  assert.notEqual(ids[2], ids[0]);
  assert.equal(reads, 4);
});

test('新作用域和改答不沿用旧的只读状态，格式错误不读进度也不保留编号', async () => {
  const form = createAnswerSubmission();
  const ids = [];
  const post = async id => {
    ids.push(id);
    return { result: ids.length === 1 ? 'wrong' : 'unreadable' };
  };
  const refresh = async () => { throw new Error('study'); };
  await assert.rejects(form.submit('1', post, refresh), /study/);
  assert.equal(await createAnswerSubmission().submit('1', post, refresh), 'unreadable');
  assert.equal(await form.submit('1.0', post, refresh), 'unreadable');
  assert.equal(await form.submit('1.0', post, refresh), 'unreadable');
  assert.equal(new Set(ids).size, 4);
});
