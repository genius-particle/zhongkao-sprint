import assert from 'node:assert/strict';
import test from 'node:test';
import { panelsFor } from '../../shared/runtime/player.mjs';

// 生成黑白 PBM (P1) 点阵。每个字形 3×5，字间留一列白色。
function bitmap(expression) {
  const glyphs = {
    1: ['010', '110', '010', '010', '111'],
    2: ['111', '001', '111', '100', '111'],
    '+': ['000', '010', '111', '010', '000'],
    '=': ['000', '111', '000', '111', '000'],
    '?': ['111', '001', '011', '000', '010'],
  };
  const rows = Array.from({ length: 5 }, (_, y) =>
    [...expression].map(c => glyphs[c][y]).join('0').split('').join(' '));
  return Buffer.from(['P1', (expression.length * 4 - 1) + ' 5', ...rows, ''].join('\n'));
}

// 仅模拟本次进程内的离线工作区。切换、退出和删档都撤销旧操作及未保存的校对。
function workspace() {
  const profiles = new Map();
  let active;
  let draft;

  function leave() {
    active = undefined;
    draft = undefined;
  }

  function enter(profile) {
    leave();
    if (!profiles.has(profile)) profiles.set(profile, new Map());
    const session = Symbol();
    active = session;
    function current() {
      if (active !== session) throw new Error('学档已切换');
      return profiles.get(profile);
    }
    return {
      start(image, transcription) {
        current();
        draft = { image: Buffer.from(image), text: transcription, confirmed: false };
      },
      review() {
        current();
        return draft && { ...draft, image: Buffer.from(draft.image) };
      },
      edit(text) {
        current();
        draft.text = text.trim();
        draft.confirmed = false;
      },
      confirm() {
        current();
        if (!draft?.text.trim()) throw new Error('题面为空');
        draft.confirmed = true;
      },
      save() {
        const records = current();
        if (!draft?.confirmed) throw new Error('请先校对确认');
        const id = 'personal-' + (records.size + 1);
        records.set(id, { text: draft.text, image: draft.image });
        draft = undefined;
        return id;
      },
      open(id) {
        const record = current().get(id);
        if (!record) return null;
        const stem = { text: record.text };
        const parts = [{ id: 'p1', label: '个人题', ask: '对照原图复习' }];
        return {
          source: 'personal', id, stem, image: Buffer.from(record.image),
          panels: panelsFor({ stem, parts }), actions: [],
        };
      },
      eraseProfile() {
        current();
        profiles.delete(profile);
        leave();
      },
    };
  }
  return { enter, leave };
}

test('合成图与误录文本一起校对，修改撤销确认，再次打开只读个人题', () => {
  const app = workspace();
  const author = app.enter('A');
  const image = bitmap('1+2=?');
  author.start(image, '1+1=?');
  image.fill(0);
  const preview = author.review();
  assert.deepEqual(preview.image, bitmap('1+2=?'));
  assert.equal(preview.text, '1+1=?');
  preview.image.fill(0);
  assert.throws(() => author.save(), /校对确认/);
  author.edit('  ');
  assert.throws(() => author.confirm(), /题面为空/);
  author.edit('1+2=?');
  author.confirm();
  author.edit('1 + 2 = ?');
  assert.throws(() => author.save(), /校对确认/);
  author.confirm();
  const id = author.save();
  assert.equal(author.review(), undefined);
  assert.throws(() => author.save(), /校对确认/);
  app.leave();
  assert.throws(() => author.open(id), /学档已切换/);
  const reader = app.enter('A');
  const view = reader.open(id);
  assert.equal(view.source, 'personal');
  assert.equal(view.stem.text, '1 + 2 = ?');
  assert.deepEqual(view.image, bitmap('1+2=?'));
  assert.deepEqual(view.actions, []);
  assert.equal(view.panels[0].required, false);
  view.image.fill(0);
  view.stem.text = '改写';
  assert.deepEqual(reader.open(id).image, bitmap('1+2=?'));
  assert.equal(reader.open(id).stem.text, '1 + 2 = ?');
});

test('同号个人题按学档隔离，换档撤销旧草稿与操作，删档重建不恢复旧图文', () => {
  const app = workspace();
  const a = app.enter('A');
  a.start(bitmap('1+2=?'), '1+2=?');
  a.confirm();
  const id = a.save();
  a.start(bitmap('2+2=?'), '2+2=?');
  a.confirm();
  const b = app.enter('B');
  assert.equal(b.review(), undefined);
  assert.equal(b.open(id), null);
  assert.throws(() => a.save(), /学档已切换/);
  assert.throws(() => a.review(), /学档已切换/);
  assert.throws(() => a.eraseProfile(), /学档已切换/);
  b.start(bitmap('1+1=?'), '1+1=?');
  b.confirm();
  assert.equal(b.save(), id);
  const back = app.enter('A');
  assert.throws(() => a.open(id), /学档已切换/);
  assert.equal(back.review(), undefined);
  assert.equal(back.open(id).stem.text, '1+2=?');
  assert.deepEqual(back.open(id).image, bitmap('1+2=?'));
  back.eraseProfile();
  assert.throws(() => back.open(id), /学档已切换/);
  assert.equal(app.enter('A').open(id), null);
  const other = app.enter('B').open(id);
  assert.equal(other.stem.text, '1+1=?');
  assert.deepEqual(other.image, bitmap('1+1=?'));
});
