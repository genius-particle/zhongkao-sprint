import { repoRoot, repoPath } from '../../scripts/paths.mjs';
// 自动化测试：D08 内容分离、D09 版本对账。
// 全部使用自编合成样例与临时目录，运行后清理，不触碰仓库数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync,
  writeFileSync, renameSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MANIFEST_FORMAT, ReleaseError, buildRelease, canonicalJson, manifestBinding, collectItems,
  publishRelease, readHistory, readPointer, rollbackPointer, scanStem, sha256,
  separateItem, switchPointer, verifyPointer, verifyRelease,
} from '../../scripts/release/lib.mjs';

const T0 = '2027-01-01T00:00:00.000Z';
const FIGURE_SVG = '<svg viewBox="0 0 10 10"></svg>';

function assertCode(fn, code) {
  assert.throws(fn, error => error instanceof ReleaseError && error.code === code,
    '期望错误码 ' + code);
}

function itemSingle(overrides = {}) {
  return {
    v: 2,
    id: 'demo-single-basic',
    subject: 'math',
    title: '单问合成题',
    source: { exam: '原创', author: '合成样例', license: '本仓测试专用' },
    knowledge_points: [{ id: 'demo_kp_001', why: '合成考点说明' }],
    practice: {
      topic: 'demo_kp_001', skill: '合成技能', difficulty: 'basic',
      purpose: 'practice', order: 1, grading: 'server',
    },
    stem: {
      text: '合成题面，计算 $1+1$。',
      figures: [],
      materials: [{ id: 'tbl', rows: [['甲', '乙'], ['1', '2']] }],
    },
    model: {
      scene: [],
      steps: [{ id: 's1', say: '合成步骤' }],
      answer: { kind: 'value', expr: '2', text: '合成答案' },
    },
    ...overrides,
  };
}

function itemMulti(figure = 'fig-demo.svg') {
  return {
    v: 2,
    id: 'demo-multi-basic',
    subject: 'phys',
    title: '多问合成题',
    source: { exam: '原创', author: '合成样例', license: '本仓测试专用' },
    knowledge_points: [{ id: 'demo_kp_003', why: '合成整题考点' }],
    practice: {
      topic: 'demo_kp_003', skill: '合成技能', difficulty: 'standard',
      purpose: 'practice', order: 2, grading: 'server',
    },
    stem: {
      text: '合成多问题面。',
      figures: [figure],
      materials: [{ id: 'tbl', rows: [['路段', '数值'], ['直道', '3']] }],
      notes: [{ before: 'p2', id: 'hint', label: '提示', ask: '先算第一问。' }],
    },
    shared: { scene: [] },
    parts: [
      {
        id: 'p1',
        label: '第1问',
        ask: '第一问怎么解？',
        knowledge_points: [{ id: 'demo_kp_002', why: 'why-one' }],
        model: {
          steps: [{ id: 's1', say: '步骤一' }],
          answer: {
            kind: 'choice', key: 'A',
            options: [{ key: 'A', text: '甲' }, { key: 'B', text: '乙' }],
          },
          events: ['cw:complete'],
        },
      },
      {
        id: 'p2',
        label: '第2问',
        ask: '第二问怎么解？',
        knowledge_points: [{ id: 'demo_kp_004', why: 'why-two' }],
        model: {
          steps: [{ id: 's1', say: '步骤二' }],
          answer: { kind: 'value', expr: '3', text: '合成第二问答案' },
          events: ['cw:complete'],
        },
      },
    ],
  };
}

const DEMO_MATERIALS = [{ name: 'fig-demo.svg', data: FIGURE_SVG }];

function buildDemo(overrides = {}) {
  return buildRelease({
    releaseId: 'demo-2027a',
    version: '1.0.0',
    items: [itemSingle(), itemMulti()],
    papers: [{ id: 'demo-paper-1', doc: { title: '合成卷', itemIds: ['demo-single-basic', 'demo-multi-basic'] } }],
    materials: DEMO_MATERIALS,
    now: T0,
    ...overrides,
  });
}

function publishDemo(root, overrides = {}) {
  return publishRelease({
    releasesDir: join(root, 'releases'),
    releaseId: 'demo-2027a',
    version: '1.0.0',
    items: [itemSingle(), itemMulti()],
    papers: [{ id: 'demo-paper-1', doc: { title: '合成卷' } }],
    materials: DEMO_MATERIALS,
    now: T0,
    ...overrides,
  });
}

function withTemp(fn) {
  const root = mkdtemp();
  try {
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function mkdtemp() {
  return mkdtempSync(join(tmpdir(), 'wb-release-'));
}

test('canonicalJson 键序无关且摘要稳定', () => {
  const a = canonicalJson({ b: 1, a: [2, { d: 3, c: 4 }] });
  const b = canonicalJson({ a: [2, { c: 4, d: 3 }], b: 1 });
  assert.equal(a, b);
  assert.equal(a, '{"a":[2,{"c":4,"d":3}],"b":1}');
  assert.equal(sha256('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('D08 内容分离：题面无答案步骤与 why，四类载荷各自独立', () => {
  const { payloads } = buildDemo();
  assert.equal(payloads.length, 10);
  const data = new Map(payloads.map(p => [p.path, p.data]));
  const stemMulti = JSON.parse(data.get('items/demo-multi-basic.stem.json'));
  assert.deepEqual(stemMulti.parts.map(part => part.ask), ['第一问怎么解？', '第二问怎么解？']);
  assert.deepEqual(stemMulti.parts.map(part => Object.keys(part)), [['ask', 'id', 'label', 'options'], ['ask', 'id', 'label']]);
  assert.deepEqual(stemMulti.parts[0].options, [{ key: 'A', text: '甲' }, { key: 'B', text: '乙' }]);
  assert.ok(!('practice' in stemMulti) || !('purpose' in stemMulti.practice));
  const stemText = data.get('items/demo-single-basic.stem.json');
  assert.ok(!stemText.includes('合成答案'));
  assert.ok(!stemText.includes('合成考点说明'));
  assert.ok(!stemText.includes('合成步骤'));
  const answerMulti = JSON.parse(data.get('items/demo-multi-basic.answer.json'));
  assert.equal(answerMulti.parts[0].answer.key, 'A');
  const stepsMulti = JSON.parse(data.get('items/demo-multi-basic.steps.json'));
  assert.equal(stepsMulti.parts[1].steps[0].say, '步骤二');
  const pointsMulti = JSON.parse(data.get('items/demo-multi-basic.points.json'));
  assert.equal(pointsMulti.parts[0].points[0].why, 'why-one');
  const pointsSingle = JSON.parse(data.get('items/demo-single-basic.points.json'));
  assert.equal(pointsSingle.points[0].why, '合成考点说明');
  const stemSingle = JSON.parse(stemText);
  assert.deepEqual(stemSingle.source.license, '本仓测试专用');
  assert.ok(!('answer' in stemSingle));
  scanStem(stemSingle);
  assertCode(() => scanStem({ ...stemSingle, formulas: [{ text: '答案', html: '<b>答案</b>' }] }), 'E_STEM_LEAK');
});

test('D08 单问和分问保留作答所需的选项和输入提示，隔离正确项及批注', () => {
  const stemFor = item => JSON.parse(separateItem(item).payloads[0].data);
  const item = itemMulti();
  const option = { key: 'A', text: '甲', figure: 'gas' };
  item.parts[0].model.answer = {
    kind: 'choice', key: 'A', options: [{ ...option, correct: true, why: '私有批注' }],
  };
  const stem = stemFor(item);
  assert.deepEqual(stem.parts[0].options, [option]);
  assert.ok(!('key' in stem.parts[0]));
  assertCode(() => scanStem({ ...stem, options: [{ ...option, correct: true }] }), 'E_STEM_LEAK');
  const single = itemSingle();
  single.model.answer = { kind: 'text', input: { placeholder: '填化学式' }, accept: ['H₂O'] };
  assert.equal(stemFor(single).placeholder, '填化学式');
  assert.equal(stemFor(single).textInput, true);
  assert.ok(!JSON.stringify(stemFor(single)).includes('H₂O'));
});

test('D08 扫描兜底：题面混入私有字段即阻断', () => {
  assertCode(() => scanStem({
    v: 2, id: 'x', subject: 'math', title: '题',
    practice: {},
    stem: { text: '面', figures: [], materials: [],
      notes: [{ before: 'p1', id: 'n', label: '提示', why: '私有解释' }] },
  }), 'E_STEM_LEAK');
  assertCode(() => scanStem({
    v: 2, id: 'x', subject: 'math', title: '题',
    practice: {},
    stem: { text: '面', figures: [], materials: [], answer: { expr: '9' } },
  }), 'E_STEM_LEAK');
  assertCode(() => scanStem({
    v: 2, id: 'x', subject: 'math', title: '题',
    practice: { topic: 't', skill: 's', difficulty: 'basic', grading: 'server' },
    stem: { text: '面', figures: [], materials: [] },
  }), 'E_STEM_LEAK');
});

test('D08 输入白名单：未知顶层字段与非 v2 拒绝', () => {
  assertCode(() => buildDemo({ items: [{ ...itemSingle(), bonus: 'x' }] }), 'E_WHITELIST');
  assertCode(() => buildDemo({ items: [{ ...itemSingle(), v: 1 }] }), 'E_WHITELIST');
  assertCode(() => buildDemo({ releaseId: '../escape' }), 'E_WHITELIST');
  assertCode(() => buildDemo({ version: 'bad version!' }), 'E_WHITELIST');
});

test('D08 题图必须绑定素材', () => {
  const missing = itemMulti('fig-missing.svg');
  assertCode(() => buildDemo({ items: [missing] }), 'E_WHITELIST');
  const bound = buildDemo({ items: [missing],
    materials: [{ name: 'fig-missing.svg', data: FIGURE_SVG }] });
  assert.equal(bound.payloads.length, 6);
  assert.equal(bound.payloads.find(row => row.path === 'materials/fig-missing.svg').data, FIGURE_SVG);
  assertCode(() => buildDemo({
    materials: [{ name: 'bad name.txt', data: 'x' }] }), 'E_WHITELIST');
});

test('D09 发布、核对、指针切换与幂等', () => {
  withTemp(root => {
    const releasesDir = join(root, 'releases');
    const info = publishDemo(root);
    assert.equal(info.files, 10);
    assert.ok(/^[0-9a-f]{64}$/.test(info.manifestSha256));
    assert.deepEqual(readdirSync(releasesDir), ['demo-2027a']);
    const verified = verifyRelease(join(releasesDir, 'demo-2027a'));
    assert.equal(verified.id, 'demo-2027a');
    assert.equal(verified.version, '1.0.0');
    assert.equal(verified.files, 10);
    const first = switchPointer(releasesDir, 'demo-2027a', { now: T0 });
    assert.ok(first.switched);
    assert.equal(first.previous, null);
    const again = switchPointer(releasesDir, 'demo-2027a', { now: T0 });
    assert.equal(again.switched, false);
    assert.equal(readHistory(releasesDir).length, 1);
    const { pointer, release } = verifyPointer(releasesDir);
    assert.equal(pointer.release.version, '1.0.0');
    assert.equal(release.manifestSha256, info.manifestSha256);
    assert.equal(readPointer(releasesDir).release.id, 'demo-2027a');
  });
});

test('D09 发布 ID 不可覆盖，失败发布不留暂存', () => {
  withTemp(root => {
    const releasesDir = join(root, 'releases');
    publishDemo(root);
    const dir = join(releasesDir, 'demo-2027a');
    const before = readFileSync(join(dir, 'release.json'), 'utf8');
    assertCode(() => publishDemo(root), 'E_IMMUTABLE');
    assertCode(() => publishDemo(root, { version: '2.0.0' }), 'E_IMMUTABLE');
    assert.equal(readFileSync(join(dir, 'release.json'), 'utf8'), before);
    const names = readdirSync(releasesDir).filter(name => !name.startsWith('.stage-'));
    assert.deepEqual(names, ['demo-2027a']);
  });
});

test('D09 缺少与多余清单文件均阻断', () => {
  withTemp(root => {
    const dir = join(root, 'releases', 'demo-2027a');
    publishDemo(root);
    const gone = join(dir, 'items', 'demo-single-basic.stem.json');
    rmSync(gone);
    assertCode(() => verifyRelease(dir), 'E_MISSING');
    publishDemo(root, { releaseId: 'demo-extra', version: '1.0.1' });
    const dir2 = join(root, 'releases', 'demo-extra');
    writeFileSync(join(dir2, 'items', 'demo-single-basic.extra.json'), '{}');
    assertCode(() => verifyRelease(dir2), 'E_EXTRA');
    rmSync(join(dir2, 'items', 'demo-single-basic.extra.json'));
    mkdirSync(join(dir2, 'items', 'nested'));
    assertCode(() => verifyRelease(dir2), 'E_EXTRA');
  });
});

test('D09 大小不符与等长哈希不符均阻断', () => {
  withTemp(root => {
    publishDemo(root);
    const dir = join(root, 'releases', 'demo-2027a');
    const sized = join(dir, 'items', 'demo-single-basic.stem.json');
    writeFileSync(sized, readFileSync(sized, 'utf8') + 'x');
    assertCode(() => verifyRelease(dir), 'E_SIZE');
    publishDemo(root, { releaseId: 'demo-hash', version: '1.0.2' });
    const dir2 = join(root, 'releases', 'demo-hash');
    const hashed = join(dir2, 'items', 'demo-single-basic.points.json');
    const content = readFileSync(hashed, 'utf8');
    assert.ok(content.includes('"demo_kp_001"'));
    writeFileSync(hashed, content.replace('"demo_kp_001"', '"demo_kp_002"'));
    assertCode(() => verifyRelease(dir2), 'E_HASH');
  });
});

test('D09 清单路径越界与白名单外路径阻断', () => {
  withTemp(root => {
    publishDemo(root);
    const dir = join(root, 'releases', 'demo-2027a');
    tamperManifest(dir, manifest => {
      manifest.files.push({ path: 'items/../../escape.txt', bytes: 3, sha256: sha256('abc') });
    });
    assertCode(() => verifyRelease(dir), 'E_TRAVERSAL');
    publishDemo(root, { releaseId: 'demo-rules', version: '1.0.3' });
    const dir2 = join(root, 'releases', 'demo-rules');
    tamperManifest(dir2, manifest => {
      manifest.files.push({ path: 'items\\bad.stem.json', bytes: 1, sha256: sha256('x') });
    });
    assertCode(() => verifyRelease(dir2), 'E_TRAVERSAL');
    publishDemo(root, { releaseId: 'demo-ext', version: '1.0.4' });
    const dir3 = join(root, 'releases', 'demo-ext');
    tamperManifest(dir3, manifest => {
      manifest.files.push({ path: 'items/evil.sh', bytes: 1, sha256: sha256('x') });
    });
    assertCode(() => verifyRelease(dir3), 'E_WHITELIST');
  });
});

test('D09 软链阻断', async () => {
  withTemp(root => {
    publishDemo(root);
    const dir = join(root, 'releases', 'demo-2027a');
    const outside = join(root, 'outside-secret.txt');
    writeFileSync(outside, '机密');
    let linked = true;
    try {
      symlinkSync(outside, join(dir, 'items', 'link.json'));
    } catch {
      linked = false;
    }
    if (!linked) {
      // Windows 无文件符号链接权限时，用目录联接验证相同的目录边界。
      if (process.platform !== 'win32') throw new Error('无法建立测试软链');
      const target = join(root, 'outside');
      mkdirSync(target);
      symlinkSync(target, join(dir, 'items', 'outside'), 'junction');
      assertCode(() => verifyRelease(dir), 'E_SYMLINK');
      return;
    }
    assertCode(() => verifyRelease(dir), 'E_SYMLINK');
    unlinkSync(join(dir, 'items', 'link.json'));
    const listed = join(dir, 'items', 'demo-single-basic.stem.json');
    rmSync(listed);
    symlinkSync(outside, listed);
    assertCode(() => verifyRelease(dir), 'E_SYMLINK');
  });
});

test('全量原创内容按版本拆分，内置坐标图随题面保留', () => {
  const source = collectItems(repoRoot);
  const all = [...source.items, ...source.topics];
  assert.equal(all.length, 231);
  const { payloads } = buildRelease({ ...source, releaseId: 'original', version: '1' });
  const records = new Map(payloads.map(row => [row.path, JSON.parse(row.data)]));
  assert.equal(records.size, 231 * 4);
  for (const [prefix, group] of [['items', source.items], ['topics', source.topics]]) {
    for (const item of group) {
      const read = kind => records.get(prefix + '/' + item.id + '.' + kind + '.json');
      const stem = read('stem');
      const { formulas } = stem;
      scanStem(stem);
      if (formulas) assert.ok(formulas.every(row => row.html.includes('katex')));
      assert.deepEqual(stem.stem.figures, item.stem.figures);
      const questions = item.parts ?? [item];
      questions.forEach((question, index) => {
        const block = kind => item.parts ? read(kind).parts[index] : read(kind);
        assert.equal(block('answer').id, question.id);
        assert.deepEqual(block('answer').answer, question.model.answer);
        assert.deepEqual(block('steps').steps, question.model.steps);
        assert.deepEqual(block('points').points, question.knowledge_points);
      });
    }
  }
});

test('版本目录改名、历史越界和指针越界均阻断，出错不切换', () => {
  withTemp(root => {
    const dir = join(root, 'releases');
    publishDemo(root);
    publishDemo(root, { releaseId: 'second', version: '2.0' });
    switchPointer(dir, 'demo-2027a');
    const before = readPointer(dir);
    renameSync(join(dir, 'second'), join(dir, 'renamed'));
    assertCode(() => switchPointer(dir, 'renamed'), 'E_BINDING');
    assert.deepEqual(readPointer(dir), before);
    renameSync(join(dir, 'renamed'), join(dir, 'second'));
    writeFileSync(join(dir, 'history.json'), '[{');
    assertCode(() => switchPointer(dir, 'second'), 'E_POINTER');
    assert.deepEqual(readPointer(dir), before);
    const invalid = { ...before, release: { ...before.release, id: '../outside' } };
    writeFileSync(join(dir, 'current.json'), canonicalJson(invalid));
    assertCode(() => verifyPointer(dir), 'E_WHITELIST');
  });
});

test('D09 清单与版本绑定不可错配', () => {
  withTemp(root => {
    publishDemo(root);
    const dir = join(root, 'releases', 'demo-2027a');
    const manifestFile = join(dir, 'manifest.json');
    writeFileSync(manifestFile, readFileSync(manifestFile, 'utf8') + ' ');
    assertCode(() => verifyRelease(dir), 'E_BINDING');
    publishDemo(root, { releaseId: 'demo-bind', version: '1.0.5' });
    const dir2 = join(root, 'releases', 'demo-bind');
    const releaseFile = join(dir2, 'release.json');
    const releaseJson = JSON.parse(readFileSync(releaseFile, 'utf8'));
    releaseJson.release.version = '9.9.9';
    writeFileSync(releaseFile, canonicalJson(releaseJson));
    assertCode(() => verifyRelease(dir2), 'E_BINDING');
    publishDemo(root, { releaseId: 'demo-ghost-check', version: '1.0.6' });
    assertCode(() => switchPointer(join(root, 'releases'), 'no-such-release'), 'E_MISSING');
  });
});

test('D09 指针与发布一致性核验', () => {
  withTemp(root => {
    const releasesDir = join(root, 'releases');
    publishDemo(root);
    switchPointer(releasesDir, 'demo-2027a', { now: T0 });
    const pointerFile = join(releasesDir, 'current.json');
    const pointer = JSON.parse(readFileSync(pointerFile, 'utf8'));
    pointer.release.version = '9.9.9';
    writeFileSync(pointerFile, canonicalJson(pointer));
    assertCode(() => verifyPointer(releasesDir), 'E_POINTER');
    assertCode(() => rollbackPointer(releasesDir), 'E_POINTER');
  });
});

test('D09 回退只改本地指针，发布目录不动', () => {
  withTemp(root => {
    const releasesDir = join(root, 'releases');
    publishDemo(root);
    publishDemo(root, {
      releaseId: 'demo-2027b', version: '2.0.0',
      items: [itemMulti()], papers: [], materials: DEMO_MATERIALS,
    });
    switchPointer(releasesDir, 'demo-2027a', { now: T0 });
    switchPointer(releasesDir, 'demo-2027b', { now: T0 });
    const digestBefore = verifyRelease(join(releasesDir, 'demo-2027b')).manifestSha256;
    const result = rollbackPointer(releasesDir, { now: T0 });
    assert.ok(result.rolledBack);
    assert.equal(result.from.id, 'demo-2027b');
    assert.equal(result.to.id, 'demo-2027a');
    const pointer = readPointer(releasesDir);
    assert.equal(pointer.release.id, 'demo-2027a');
    assert.ok(pointer.rolledBack);
    verifyPointer(releasesDir);
    assert.equal(verifyRelease(join(releasesDir, 'demo-2027b')).manifestSha256, digestBefore);
    assert.equal(readHistory(releasesDir).length, 2);
    assertCode(() => rollbackPointer(releasesDir), 'E_POINTER');
  });
});

test('D09 没有历史时回退被阻断', () => {
  withTemp(root => {
    const releasesDir = join(root, 'releases');
    mkdirSync(releasesDir, { recursive: true });
    const pointer = {
      format: MANIFEST_FORMAT,
      release: { id: 'demo-2027a', version: '1.0.0' },
      manifest: { sha256: '0'.repeat(64) },
      switchedUtc: T0,
    };
    writeFileSync(join(releasesDir, 'current.json'), canonicalJson(pointer));
    assertCode(() => rollbackPointer(releasesDir), 'E_POINTER');
  });
});

test('CLI 串起构建、核对、切换与回退', () => {
  withTemp(root => {
    const cli = repoPath('scripts/release/cli.mjs');
    const source = join(root, 'src');
    mkdirSync(join(source, 'bank'), { recursive: true });
    mkdirSync(join(source, 'drills'), { recursive: true });
    writeFileSync(join(source, 'bank', 'demo-single-basic.json'),
      JSON.stringify(itemSingle()));
    writeFileSync(join(source, 'drills', 'demo-multi-basic.json'),
      JSON.stringify(itemMulti('fig-cli.svg')));
    const papers = join(root, 'papers');
    mkdirSync(papers);
    writeFileSync(join(papers, 'demo-paper-1.json'), JSON.stringify({ title: '合成卷' }));
    const materials = join(root, 'materials');
    mkdirSync(materials);
    writeFileSync(join(materials, 'fig-cli.svg'), FIGURE_SVG);
    const releasesDir = join(root, 'rel');
    const run = (args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    const built = run(['build', '--id', 'cli-a', '--version', '1.0.0', '--dir', releasesDir,
      '--source', source, '--papers', papers, '--materials', materials]);
    assert.equal(built.status, 0, built.stderr);
    assert.ok(built.stdout.includes('cli-a'));
    const switched = run(['switch', '--id', 'cli-a', '--dir', releasesDir]);
    assert.equal(switched.status, 0, switched.stderr);
    const verified = run(['verify', '--dir', releasesDir]);
    assert.equal(verified.status, 0, verified.stderr);
    assert.ok(verified.stdout.includes('cli-a'));
    const bad = run(['verify', '--id', 'ghost', '--dir', releasesDir]);
    assert.equal(bad.status, 1);
    assert.ok(bad.stderr.includes('E_MISSING'));
    const built2 = run(['build', '--id', 'cli-b', '--version', '2.0.0', '--dir', releasesDir,
      '--source', source, '--papers', papers, '--materials', materials]);
    assert.equal(built2.status, 0, built2.stderr);
    const switched2 = run(['switch', '--id', 'cli-b', '--dir', releasesDir]);
    assert.equal(switched2.status, 0, switched2.stderr);
    const rolled = run(['rollback', '--dir', releasesDir]);
    assert.equal(rolled.status, 0, rolled.stderr);
    assert.ok(rolled.stdout.includes('仅回退本地指针'));
    const current = run(['current', '--dir', releasesDir]);
    assert.equal(current.status, 0, current.stderr);
    assert.ok(current.stdout.includes('"cli-a"'));
    const dup = run(['build', '--id', 'cli-a', '--version', '1.0.0', '--dir', releasesDir,
      '--source', source]);
    assert.equal(dup.status, 1);
    assert.ok(dup.stderr.includes('E_IMMUTABLE'));
  });
});

function errorCode(code) {
  const error = new Error('注入故障：' + code);
  error.code = code;
  return error;
}

test('D09 rename 短暂占用 EPERM/EACCES/EBUSY 重试后成功，已有发布不被覆盖', () => {
  withTemp(root => {
    const dir = join(root, 'releases');
    for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
      const id = 'demo-retry-' + code.toLowerCase();
      let calls = 0;
      const info = publishDemo(root, {
        releaseId: id,
        renameImpl: (from, to) => {
          calls++;
          if (calls <= 2) throw errorCode(code);
          renameSync(from, to);
        },
      });
      assert.equal(calls, 3, code);
      assert.equal(info.files, 10);
      assert.equal(verifyRelease(join(dir, id)).id, id);
    }
  });
});

test('D09 重试耗尽或永久故障保留原始错误码，失败清理暂存且目标不被破坏', () => {
  withTemp(root => {
    const dir = join(root, 'releases');
    // 占用错误重试耗尽且目标未出现：保留原始 EBUSY
    let attempts = 0;
    assert.throws(() => publishDemo(root, {
      releaseId: 'demo-busy', version: '1.0.0',
      renameImpl: () => { attempts++; throw errorCode('EBUSY'); },
    }), { code: 'EBUSY' });
    assert.equal(attempts, 6);
    // 非占用错误（如 EISDIR）不重试，立即抛原始错误码
    let once = 0;
    assert.throws(() => publishDemo(root, {
      releaseId: 'demo-perm', version: '1.0.0',
      renameImpl: () => { once++; throw errorCode('EISDIR'); },
    }), { code: 'EISDIR' });
    assert.equal(once, 1);
    // 目标在重试期间被他人建出：报 E_IMMUTABLE，且已有目录原样保留
    const existing = join(dir, 'demo-raced');
    let race = 0;
    assertCode(() => publishDemo(root, {
      releaseId: 'demo-raced', version: '1.0.0',
      renameImpl: (_from, to) => {
        race++;
        mkdirSync(to);
        writeFileSync(join(to, 'release.json'), '{"marker":true}');
        throw errorCode('EPERM');
      },
    }), 'E_IMMUTABLE');
    assert.equal(race, 1);
    assert.equal(readFileSync(join(existing, 'release.json'), 'utf8'), '{"marker":true}');
    assert.deepEqual(readdirSync(dir).filter(n => n.startsWith('.stage-')), []);
  });
});

test('D09 并发同名发布互不覆盖，失败方报 E_IMMUTABLE 且成品通过核对', async () => {
  const root = mkdtemp();
  try {
    const cli = repoPath('scripts/release/cli.mjs');
    const source = join(root, 'src');
    mkdirSync(join(source, 'bank'), { recursive: true });
    writeFileSync(join(source, 'bank', 'demo-single-basic.json'), JSON.stringify(itemSingle()));
    const materials = join(root, 'materials');
    mkdirSync(materials);
    writeFileSync(join(materials, 'fig-cli.svg'), FIGURE_SVG);
    const releasesDir = join(root, 'rel');
    const args = ['build', '--id', 'cli-race', '--version', '1.0.0', '--dir', releasesDir,
      '--source', source, '--materials', materials];
    const runOnce = () => new Promise((done, reject) => {
      const child = spawn(process.execPath, [cli, ...args], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
      child.once('error', reject);
      let stderr = '';
      child.stderr.on('data', chunk => { stderr += chunk; });
      child.on('close', code => done({ code, stderr }));
    });
    const results = await Promise.all([runOnce(), runOnce()]);
    const ok = results.filter(r => r.code === 0);
    const lost = results.filter(r => r.code !== 0);
    assert.equal(ok.length, 1, JSON.stringify(results.map(r => r.stderr)));
    assert.equal(lost.length, 1);
    assert.ok(lost[0].stderr.includes('E_IMMUTABLE'), lost[0].stderr);
    assert.deepEqual(readdirSync(releasesDir).filter(n => n.startsWith('.stage-')), []);
    const verified = verifyRelease(join(releasesDir, 'cli-race'));
    assert.equal(verified.id, 'cli-race');
    assert.equal(verified.version, '1.0.0');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function tamperManifest(dir, mutate) {
  const manifestFile = join(dir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  mutate(manifest);
  const text = canonicalJson(manifest);
  writeFileSync(manifestFile, text);
  const releaseFile = join(dir, 'release.json');
  const releaseJson = JSON.parse(readFileSync(releaseFile, 'utf8'));
  releaseJson.manifest = manifestBinding(manifest);
  writeFileSync(releaseFile, canonicalJson(releaseJson));
}

test('历史与指针原子替换对短暂占用有界重试并写入真实文件', () => {
  withTemp(root => {
    const dir = join(root, 'releases');
    publishDemo(root);
    publishDemo(root, { releaseId: 'demo-next', version: '2.0.0' });
    switchPointer(dir, 'demo-2027a', { now: T0 });

    for (const [code, suffix] of [['EPERM', 'history.json'], ['EACCES', 'current.json'], ['EBUSY', 'history.json']]) {
      let injected = 0;
      const result = switchPointer(dir, 'demo-next', {
        now: T0,
        renameImpl: (from, to) => {
          if (injected < 2 && to.endsWith(suffix)) {
            injected++;
            throw errorCode(code);
          }
          renameSync(from, to);
        },
      });
      assert.equal(result.switched, true, code);
      assert.equal(injected, 2, code);
      assert.equal(verifyPointer(dir).release.id, 'demo-next');
      assert.equal(readPointer(dir).release.id, 'demo-next');
      const historyOnDisk = JSON.parse(readFileSync(join(dir, 'history.json'), 'utf8'));
      const pointerOnDisk = JSON.parse(readFileSync(join(dir, 'current.json'), 'utf8'));
      assert.equal(historyOnDisk.at(-1).to.id, 'demo-next');
      assert.equal(pointerOnDisk.release.id, 'demo-next');
      assert.deepEqual(readdirSync(dir).filter(name => name.includes('.tmp-')), []);
      switchPointer(dir, 'demo-2027a', { now: T0 });
    }
  });
});

test('历史与指针原子替换持续占用或不可重试失败时保留原文件并清理本次临时文件', () => {
  withTemp(root => {
    const dir = join(root, 'releases');
    publishDemo(root);
    publishDemo(root, { releaseId: 'demo-next', version: '2.0.0' });
    switchPointer(dir, 'demo-2027a', { now: T0 });
    switchPointer(dir, 'demo-next', { now: T0 });
    const historyBefore = readFileSync(join(dir, 'history.json'), 'utf8');
    const pointerBefore = readFileSync(join(dir, 'current.json'), 'utf8');

    for (const [code, suffix] of [['EBUSY', 'history.json'], ['EPERM', 'current.json'], ['EIO', 'current.json']]) {
      let calls = 0;
      assert.throws(() => switchPointer(dir, 'demo-2027a', {
        now: T0,
        renameImpl: (from, to) => {
          if (to.endsWith(suffix)) {
            calls++;
            throw errorCode(code);
          }
          renameSync(from, to);
        },
      }), { code });
      assert.equal(calls, code === 'EIO' ? 1 : 6);
      assert.equal(readFileSync(join(dir, 'current.json'), 'utf8'), pointerBefore);
      if (suffix === 'history.json') {
        assert.equal(readFileSync(join(dir, 'history.json'), 'utf8'), historyBefore);
      }
      assert.ok(Array.isArray(JSON.parse(readFileSync(join(dir, 'history.json'), 'utf8'))));
      assert.deepEqual(readdirSync(dir).filter(name => name.includes('.tmp-')), []);
      assert.equal(verifyPointer(dir).release.id, 'demo-next');
    }

    let rollbackCalls = 0;
    rollbackPointer(dir, {
      now: T0,
      renameImpl: (from, to) => {
        if (to.endsWith('current.json') && rollbackCalls < 2) {
          rollbackCalls++;
          throw errorCode('EACCES');
        }
        renameSync(from, to);
      },
    });
    assert.equal(rollbackCalls, 2);
    assert.equal(verifyPointer(dir).release.id, 'demo-2027a');
    assert.equal(JSON.parse(readFileSync(join(dir, 'current.json'), 'utf8')).rolledBack, true);
    assert.deepEqual(readdirSync(dir).filter(name => name.includes('.tmp-')), []);
  });
});
