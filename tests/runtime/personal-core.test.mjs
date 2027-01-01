import assert from 'node:assert/strict';
import test from 'node:test';
import { createPersonalCore, normalizeImageSize, resolvePersonalOwner, resolvePersonalProfile } from '../../shared/runtime/personal-core.mjs';

// 生成黑白 PBM (P1) 点阵，与 tests/runtime/personal-photo.test.mjs 的合成图一致。
function bitmap(expression) {
  const glyphs = {
    1: ['010', '110', '010', '010', '111'],
    2: ['111', '001', '111', '100', '111'],
    9: ['111', '001', '111', '001', '111'],
    '+': ['000', '010', '111', '010', '000'],
    '=': ['000', '111', '000', '111', '000'],
    '?': ['111', '001', '011', '000', '010'],
  };
  const rows = Array.from({ length: 5 }, (_, y) =>
    [...expression].map(c => glyphs[c][y]).join('0').split('').join(' '));
  return Buffer.from(['P1', (expression.length * 4 - 1) + ' 5', ...rows, ''].join('\n'));
}

function app(newId = (() => { let n = 0; return () => 'personal-fixed-' + (++n); })()) {
  return createPersonalCore({
    cloneImage: image => Buffer.from(image),
    newId,
  });
}

test('合成图与误录文本一起校对，修改撤销确认，再次打开只读个人题', () => {
  const core = app();
  const author = core.enter('A');
  const image = bitmap('1+2=?');
  author.start(image, '1+1=?');
  image.fill(0);
  const preview = author.review();
  assert.deepEqual(preview.image, bitmap('1+2=?'));
  assert.equal(preview.text, '1+1=?');
  assert.equal(preview.confirmed, false);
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
  core.leave();
  assert.throws(() => author.open(id), /学档已切换/);

  const reader = core.enter('A');
  assert.deepEqual(reader.list().map(({ id: listId, text }) => ({ listId, text })), [{ listId: id, text: '1 + 2 = ?' }]);
  const view = reader.open(id);
  assert.equal(view.source, 'personal');
  assert.equal(view.stem.text, '1 + 2 = ?');
  assert.deepEqual(view.image, bitmap('1+2=?'));
  assert.equal(view.panels[0].required, false);
  // 读出的图文副本被改写不影响保存值。
  view.image.fill(0);
  view.stem.text = '改写';
  assert.deepEqual(reader.open(id).image, bitmap('1+2=?'));
  assert.equal(reader.open(id).stem.text, '1 + 2 = ?');

  // 修改已保存题面：重开草稿需重新确认，保存产生新记录而不是覆盖。
  reader.start(bitmap('2+2=?'), '2+2=?');
  reader.confirm();
  assert.equal(reader.save(), 'personal-fixed-2');
  assert.equal(reader.list().length, 2);
  assert.equal(reader.remove('personal-fixed-2'), true);
  assert.equal(reader.list().length, 1);
});

test('同号个人题按学档隔离，换档撤销旧草稿与操作，删档重建不恢复旧图文', () => {
  const core = app(() => 'personal-same');
  const a = core.enter('A');
  a.start(bitmap('1+2=?'), '1+2=?');
  a.confirm();
  const id = a.save();
  a.start(bitmap('2+2=?'), '2+2=?');
  a.confirm();
  const b = core.enter('B');
  assert.equal(b.review(), undefined);
  assert.equal(b.open(id), null);
  assert.throws(() => a.save(), /学档已切换/);
  assert.throws(() => a.review(), /学档已切换/);
  assert.throws(() => a.eraseProfile(), /学档已切换/);
  b.start(bitmap('1+1=?'), '1+1=?');
  b.confirm();
  assert.equal(b.save(), id);
  const back = core.enter('A');
  assert.throws(() => a.open(id), /学档已切换/);
  assert.equal(back.review(), undefined);
  assert.equal(back.open(id).stem.text, '1+2=?');
  assert.deepEqual(back.open(id).image, bitmap('1+2=?'));

  // 清空本档：只清 A，B 保持完整。
  back.clearProfile();
  assert.deepEqual(back.list(), []);
  const otherB = core.enter('B');
  assert.equal(otherB.open(id).stem.text, '1+1=?');

  // 删档重建：A 的旧题号不再恢复，B 不受影响。
  const againA = core.enter('A');
  assert.throws(() => back.open(id), /学档已切换/);
  assert.throws(() => otherB.open(id), /学档已切换/);
  againA.eraseProfile();
  assert.equal(core.enter('A').open(id), null);
  const other = core.enter('B').open(id);
  assert.equal(other.stem.text, '1+1=?');
  assert.deepEqual(other.image, bitmap('1+1=?'));
});

test('换图与缺图都要求重新确认，时间戳可注入', () => {
  const core = createPersonalCore({
    cloneImage: image => Buffer.from(image),
    now: () => '2027-03-01T08:00:00.000Z',
    newId: () => 'personal-now',
  });
  const session = core.enter('A');
  assert.throws(() => session.edit('x'), /请先选择图片/);
  assert.throws(() => session.replaceImage(bitmap('1+1=?')), /请先选择图片/);
  assert.throws(() => session.start(null, 'x'), /请先选择图片/);
  session.start(bitmap('1+2=?'), '1+2=?');
  session.confirm();
  session.replaceImage(bitmap('9+9=?'));
  assert.equal(session.review().confirmed, false);
  assert.throws(() => session.save(), /校对确认/);
  session.confirm();
  assert.equal(session.save(), 'personal-now');
  assert.deepEqual(session.list(), [{ id: 'personal-now', text: '1+2=?', createdAt: '2027-03-01T08:00:00.000Z', updatedAt: '2027-03-01T08:00:00.000Z' }]);
  assert.equal(session.remove('missing'), false);
  // enter 失败同样撤销旧会话。
  assert.throws(() => core.enter(''), /缺少学档标识/);
  assert.throws(() => session.remove('personal-now'), /学档已切换/);
});

test('保存记录已处理的图片宽高并在重开时使用，旧记录无尺寸仍可按 0 兼容读取', () => {
  assert.deepEqual(normalizeImageSize(480, 360), { width: 480, height: 360 });
  assert.deepEqual(normalizeImageSize(2400.4, 1600.6), { width: 2400, height: 1601 });
  for (const [width, height] of [[undefined, undefined], [0, 360], [-1, 200], [Infinity, 100], ['480', 360]]) {
    assert.deepEqual(normalizeImageSize(width, height), { width: 0, height: 0 }, String(width) + 'x' + String(height));
  }

  const core = createPersonalCore({
    cloneImage: image => Buffer.from(image),
    now: () => '2027-03-01T08:00:00.000Z',
    newId: (() => { let n = 0; return () => 'personal-size-' + (++n); })(),
  });
  const session = core.enter('A');
  session.start(bitmap('1+2=?'), '1+2=?', { width: 480, height: 360 });
  session.confirm();
  const first = session.save();
  assert.deepEqual(session.list(), [{
    id: first, text: '1+2=?', createdAt: '2027-03-01T08:00:00.000Z', updatedAt: '2027-03-01T08:00:00.000Z',
    width: 480, height: 360,
  }]);

  // 换图后记录替换后的有效宽高；重开读取同一数值。
  session.start(bitmap('2+2=?'), '2+2=?', { width: 640, height: 480 });
  session.confirm();
  session.replaceImage(bitmap('9+9=?'), { width: 1200.2, height: 900.7 });
  session.confirm();
  const second = session.save();
  core.leave();
  const reopened = core.enter('A');
  assert.deepEqual(
    { width: reopened.open(first).width, height: reopened.open(first).height },
    { width: 480, height: 360 },
  );
  assert.deepEqual(
    { width: reopened.open(second).width, height: reopened.open(second).height },
    { width: 1200, height: 901 },
  );

  // 已有记录不含尺寸或尺寸非法：不修改旧记录，打开时按 0 返回，供界面省略宽高属性。
  const legacyCore = createPersonalCore({
    cloneImage: image => Buffer.from(image),
    retainImages: false,
    recordsFor: () => [
      ['personal-legacy', { id: 'personal-legacy', text: '旧题', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }],
      ['personal-bad', { id: 'personal-bad', text: '坏尺寸', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', width: -1, height: 0 }],
    ],
  });
  const legacy = legacyCore.enter('A');
  for (const id of ['personal-legacy', 'personal-bad']) {
    const old = legacy.open(id);
    assert.equal(old.width, 0);
    assert.equal(old.height, 0);
    assert.deepEqual(legacy.list().find(row => row.id === id), {
      id, text: id === 'personal-legacy' ? '旧题' : '坏尺寸',
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
      ...(id === 'personal-bad' ? { width: -1, height: 0 } : {}),
    });
  }
});

test('归属裁决不让 out 回落到演示档，成员档未核实不拿可读 key', async () => {
  assert.deepEqual(resolvePersonalOwner('out'), { kind: 'out', slot: 'out' });
  assert.deepEqual(resolvePersonalOwner('member-abc'), { kind: 'member', slot: 'member-abc' });
  assert.deepEqual(resolvePersonalOwner('2'), { kind: 'demo', slot: '2' });
  assert.deepEqual(resolvePersonalOwner('1'), { kind: 'demo', slot: '1' });
  assert.deepEqual(resolvePersonalOwner(null), { kind: 'demo', slot: '1' });

  // 退出学档：不调用核实与演示键生成，不读取任何 key。
  let touched = 0;
  const out = await resolvePersonalProfile('out', {
    verify: () => { touched++; return { id: 'member-abc' }; },
    demoKey: () => { touched++; return 'demo-id'; },
  });
  assert.deepEqual(out, { state: 'out' });
  assert.equal(touched, 0);

  // 演示档离线重开：不联网核实，直接用本机演示键。
  let verified = 0;
  const demo = await resolvePersonalProfile('2', {
    verify: () => { verified++; return { id: 'member-never' }; },
    demoKey: slot => 'demo-key-' + slot,
  });
  assert.deepEqual(demo, {
    state: 'ready',
    profile: { kind: 'demo', slot: '2', key: 'demo-key-2', label: '本机演示学档 2' },
  });
  assert.equal(verified, 0);

  // 邀请档：核实失败（如离线）时不返回 profile/key；返回的账号不一致同样拒绝。
  let checked = '';
  const offlineCause = new TypeError('network down');
  const offline = await resolvePersonalProfile('member-abc', {
    verify: async slot => { checked = slot; throw offlineCause; },
    demoKey: () => 'demo',
  });
  assert.equal(checked, 'member-abc');
  assert.deepEqual(offline, { state: 'unverified', cause: offlineCause });
  assert.equal(Object.hasOwn(offline, 'profile'), false);

  const mismatch = await resolvePersonalProfile('member-abc', {
    verify: async () => ({ id: 'member-other' }),
    demoKey: () => 'demo',
  });
  assert.equal(mismatch.state, 'unverified');
  assert.equal(Object.hasOwn(mismatch, 'profile'), false);

  const verifiedResult = await resolvePersonalProfile('member-abc', {
    verify: async slot => ({ id: slot }),
    demoKey: () => 'demo',
  });
  assert.deepEqual(verifiedResult, {
    state: 'ready',
    profile: { kind: 'member', slot: 'member-abc', key: 'member-abc', label: '邀请学档' },
  });

  // 核实期间换档或退出：迟到结果返回 stale，绝不在新会话下给出旧档 key。
  let current = true;
  const stale = await resolvePersonalProfile('member-abc', {
    current: () => current,
    verify: async () => {
      current = false;
      return { id: 'member-abc' };
    },
    demoKey: () => 'demo',
  });
  assert.deepEqual(stale, { state: 'stale' });
  assert.equal(Object.hasOwn(stale, 'profile'), false);
});
