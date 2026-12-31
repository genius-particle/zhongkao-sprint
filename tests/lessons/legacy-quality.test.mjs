// legacy-quality.mjs 的合成正反多故障注入测试：全部离线内存样例，不读真题/学档/.local，
// 不联网、不起服务；断言报告只含 ID、题位、字段路径、诊断代码、类别与分段计数，零内容泄漏，
// 路径带数组下标并区分字段，坏条目隔离不毁批次。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { qualityStagedManifest, LEGACY_QUALITY_SCHEMA, APPLICABILITY } from '../../scripts/legacy-quality.mjs';

const sha256 = buf => createHash('sha256').update(buf).digest('hex');
const enc = obj => Buffer.from(JSON.stringify(obj), 'utf8');
const shaOf = obj => sha256(enc(obj));
const STAGE_SCHEMA = 'private-lessons-stage/1';

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('synthetic-body'),
]);
const SUP_SHA = sha256(PNG_BYTES);
const EXAM = '2025 合成地区中考 第 3 题';
const sourceOf = license => ({ exam: EXAM, region: '合成地区', author: '合成作者', license });

function wiringAnswer() {
  return {
    kind: 'text',
    input: {
      wiring: {
        width: 400, height: 300, count: 1, mark: true, figureId: 'fig1',
        terminals: [{ id: 'A', x: 40, y: 40, label: 'A' }, { id: 'B', x: 360, y: 40, label: 'B' },
          { id: 'C', x: 40, y: 260, label: 'C' }, { id: 'D', x: 360, y: 260, label: 'D' }],
        fixed: [{ id: 'f1', label: '甲', path: [[100, 20], [100, 160]] },
          { id: 'f2', label: '乙', path: [[300, 20], [300, 160]] }],
        blocks: [[160, 80, 240, 140]],
      },
    },
    wiringSolutions: [{ cut: 'f1', edges: [['A', 'B']] }],
    text: '参考接法说明',
  };
}

function cleanMultiItem() {
  return {
    v: 2, id: 'syn-qc-multi', subject: 'math',
    title: '一次函数研习（' + EXAM + '）',
    source: sourceOf('仅供本地验证'),
    stem: { text: '合成题干第一行。\n【图示说明】第二行。', figures: [{ id: 'fig1', src: 'figures/one.png', alt: '函数图示' }] },
    parts: [
      { id: 'p1', label: '（1）', ask: '选择正确的一项。', model: {
        answer: { kind: 'choice', key: 'A', text: '参考选项说明', options: [
          { key: 'A', text: '增大' }, { key: 'B', text: '减小', figure: 'fig1' }, { key: 'C', text: '不变' }] },
        steps: [{ id: 's1', say: '先看增减性。' }, { id: 's2', say: '再定选项。' }] } },
      { id: 'p2', label: '（2）', ask: '填写读数。', model: {
        answer: { kind: 'value', expr: '3.5', text: '参考读数说明',
          input: { kind: 'expr', tol: 0, literalReading: true, placeholder: '填写数字' } },
        steps: [{ id: 's1', say: '按刻度读数。' }] } },
      { id: 'p3', label: '（3）', ask: '写出想法。', model: {
        answer: { kind: 'text', input: { manualReview: true }, text: '参考要点句' },
        steps: [{ id: 's1', say: '要点提示。' }] } },
      { id: 'p4', label: '（4）', ask: '完成接线。',
        model: { answer: wiringAnswer(), steps: [{ id: 's1', say: '先认端点。' }] } },
      { id: 'p5', label: '（5）', ask: '回顾思路。', model: {
        answer: { kind: 'text', text: '参考思路句' },
        steps: [{ id: 's1', say: '思路一步。' }, { id: 's2', say: '思路二步。' }] } },
    ],
  };
}

function cleanRootItem() {
  const exam = '2024 合成地区中考 第 20 题';
  return {
    v: 2, id: 'syn-qc-root', subject: 'chem',
    title: '溶液研习（' + exam + '）',
    source: { ...sourceOf('合成许可署名原文'), exam },
    stem: { text: '合成题干第二篇。' },
    shared: {
      board: { range: [[-1, 6], [-2, 4]] },
      points: [{ id: 'P', coord: ['0', '0'] }, { id: 'Q', coord: ['x', '0'] }],
      vars: [{ id: 'x', min: 1, max: 6, init: 2, step: 1, label: '长度甲' }],
      measures: [{ id: 'd1', label: '量值甲', name: '线段甲', kind: 'length', a: 'P', b: 'Q' }],
      scene: [{ id: 'seg1', kind: 'segment', ab: ['P', 'Q'] }],
    },
    model: {
      answer: { kind: 'value', expr: '375', text: '参考数值说明', input: { kind: 'expr', tol: 0 } },
      steps: [{ id: 's1', say: '按定义列式。' }],
    },
  };
}

function cleanStagesItem() {
  const exam = '2025 合成地区中考 第 18 题';
  return {
    v: 2, id: 'syn-qc-stages', subject: 'phys',
    title: '电路研习（' + exam + '）',
    source: { ...sourceOf('仅供本地验证'), exam },
    stem: {
      text: '先猜一猜，再连电路。合成题干第三篇。',
      stages: [{ body: { text: '先猜一猜再动笔。' } }],
      notes: [{ id: 'n1', before: 'p1', label: '提示', ask: '先想一想。' }],
      figures: [],
    },
    parts: [{ id: 'p1', label: '（1）', ask: '哪句话正确？', model: {
      answer: { kind: 'choice', key: 'B', text: '参考选项说明二', options: [
        { key: 'A', text: '说法一' }, { key: 'B', text: '说法二' }] },
      steps: [{ id: 's1', say: '逐项判断。' }] } }],
  };
}

const historyItem = {
  v: 2, id: 'math-zx24q11-fenshi-fangcheng-v2', subject: 'math',
  title: '分式方程旧版（2024 中考 第 11 题）', source: sourceOf('仅供本地验证'),
  stem: { text: '历史件题干。' },
  model: { answer: { kind: 'choice', key: 'A', text: '参考', options: [{ key: 'A', text: '甲' }, { key: 'B', text: '乙' }] },
    steps: [{ id: 's1', say: '历史讲解。' }] },
};

const excludedItem = {
  v: 2, id: 'math-geo-midpoint-rotate', subject: 'math',
  title: '旋转构造样例', source: { ...sourceOf('仅供本地验证'), exam: '构造样例' },
  stem: { text: '排除件题干。' },
  model: { answer: { kind: 'choice', key: 'A', text: '参考', options: [{ key: 'A', text: '甲' }, { key: 'B', text: '乙' }] },
    steps: [{ id: 's1', say: '排除讲解。' }] },
};

function buildManifest(items, { assets = {}, overrides = {}, index } = {}) {
  const rawById = new Map(items.map(it => [it.id, enc(it).toString('utf8')]));
  const entries = items.map(it => {
    const entry = { id: it.id, raw: rawById.get(it.id), sha256: sha256(Buffer.from(rawById.get(it.id), 'utf8')) };
    return { ...entry, ...overrides[it.id] };
  });
  const expectedIndex = index ?? Object.fromEntries(items.map(it => [it.id, sha256(enc(it))]));
  return { manifest: { schema: STAGE_SCHEMA, entries, assets }, expectedIndex };
}

function has(report, { id, path, code, level }) {
  return report.findings.some(f => (id === undefined || f.id === id) && (path === undefined || f.path === path) &&
    f.code === code && (level === undefined || f.level === level));
}

test('干净多模式样例零致命：旧科名词表映射、分段计数、许可待核、路由与适用性齐备，且零内容泄漏', () => {
  const multi = cleanMultiItem();
  const root = cleanRootItem();
  const stages = cleanStagesItem();
  const items = [multi, root, stages, historyItem, excludedItem];
  const digestOf = it => shaOf(it);
  const { manifest, expectedIndex } = buildManifest(items, {
    assets: {
      'figures/one.png': Buffer.from('png-bytes').toString('base64'),
      ['supplementary/' + SUP_SHA + '.png']: PNG_BYTES.toString('base64'),
    },
    overrides: {
      [multi.id]: {
        slot: 'math/2025/3',
        extraConditions: [{ partLabel: '（1）', text: '在图中补一条辅助线。' }],
        supplementalFigures: [{ src: 'supplementary/' + SUP_SHA + '.png', sha256: SUP_SHA, alt: '拆解后的图形' }],
      },
      [root.id]: { slot: 'chemistry/2024/20' },
      [stages.id]: { slot: 'physics/2025/18' },
    },
    index: {
      [multi.id]: { sha256: digestOf(multi), slot: 'math/2025/3', historySha256: null },
      [root.id]: { sha256: digestOf(root), slot: 'chemistry/2024/20', historySha256: null },
      [stages.id]: digestOf(stages),
      [historyItem.id]: { sha256: digestOf(historyItem), slot: null, historySha256: null },
      [excludedItem.id]: { sha256: digestOf(excludedItem), slot: null, historySha256: null },
      'stale-extra-id': 'f'.repeat(64),
    },
  });
  const before = JSON.stringify(manifest);
  const report = qualityStagedManifest(manifest, expectedIndex);

  assert.equal(report.schema, LEGACY_QUALITY_SCHEMA);
  assert.equal(report.ok, true);
  const codes = report.findings.map(f => f.code).sort();
  assert.deepEqual(codes,
    ['OLD-EXCLUDED', 'OLD-HISTORY-ONLY', 'OLD-INDEX-STALE', 'W-LICENSE-PENDING', 'W-STAGE-ABSENT', 'W-STAGE-ABSENT']);
  for (const finding of report.findings) {
    assert.deepEqual(Object.keys(finding), ['id', 'slot', 'path', 'code', 'level']);
    assert.equal(finding.level, 'review');
  }
  assert.equal(report.counts.items, 3);
  assert.equal(report.counts.active, 3);
  assert.equal(report.counts.entries, 5);
  assert.equal(report.counts.historyOnly, 1);
  assert.equal(report.counts.excluded, 1);
  assert.deepEqual(report.counts.byMode, { choice: 2, text: 0, value: 2, draw: 0, wiring: 1, manualReview: 1, explainOnly: 1 });
  assert.equal(report.counts.units, 7);
  assert.equal(report.counts.groups, 7);
  assert.equal(report.counts.steps, 9);
  assert.equal(report.counts.figures, 1);
  assert.equal(report.counts.options, 5);
  assert.equal(report.counts.supplemental, 1);
  assert.equal(report.counts.stages, 1);
  assert.equal(report.counts.licenseLocal, 2);
  assert.equal(report.counts.licensePending, 1);
  assert.deepEqual(report.counts.version, {
    verified: 5, expectedMissing: 0, mismatched: 0, entryConflicts: 0, staleEntries: 1,
    slotMismatches: 0, historyMismatches: 0, indexFormat: 0,
  });
  assert.deepEqual(report.counts.skipped, {
    figuresAbsent: 1, boardAbsent: 6, stagesAbsent: 2, notesAbsent: 2,
    drawSample: 0, wiringSample: 1, manualSample: 1,
  });
  const rec = report.items.find(i => i.id === multi.id);
  assert.equal(rec.slot, 'math/2025/3');
  assert.deepEqual(rec.counts, { units: 5, groups: 5, steps: 7, figures: 1, options: 3, supplemental: 1, stages: 0 });
  assert.equal(rec.fatal, 0);
  assert.equal(rec.review, 1, '读题邀请缺席单列需复核');
  assert.equal(report.applicability, APPLICABILITY);
  assert.ok(APPLICABILITY.sampleGrading.draw.includes('不适用'));
  // 零内容泄漏：报告不含任何题目正文、答案、讲解、资产路径或来源文字。
  const flat = JSON.stringify(report);
  for (const secret of ['合成题干', '增大', '减小', '不变', '先看增减性', '参考要点句', '思路一步', '长度甲',
    '先猜一猜再动笔', '说法一', EXAM, '合成作者', '合成地区', '拆解后的图形', '辅助线', 'figures/one.png',
    'supplementary/', '仅供本地验证', '量值甲']) {
    assert.ok(!flat.includes(secret), '报告泄漏内容：' + secret);
  }
  // 纯度：入参未被修改，重复调用结果一致。
  assert.equal(JSON.stringify(manifest), before);
  assert.equal(JSON.stringify(qualityStagedManifest(manifest, expectedIndex)), flat);
});

test('出处标记计数：直接命中与校订件合法继承都计入 flagged，破损锚点、错题位与无关替代不计入', () => {
  const shaOk = 'e'.repeat(64);
  const qcItem = over => ({
    v: 2, id: over.id, subject: over.subject ?? 'phys',
    title: '电路研习（2026 合成地区中考 第 21 题）', source: sourceOf('仅供本地验证'),
    stem: { text: '合成校订题干。' },
    parts: [{ id: 'p1', label: '（1）', ask: '哪句话正确？', model: {
      answer: { kind: 'choice', key: 'B', text: '参考选项说明', options: [
        { key: 'A', text: '说法一' }, { key: 'B', text: '说法二' }] },
      steps: [{ id: 's1', say: '逐项判断。' }] } }],
  });
  const direct = qcItem({ id: 'phys-zx26q21-remin-dianzu-guilv' });
  const rev21 = qcItem({ id: 'syn-qc-rev21' });
  const rev22 = qcItem({ id: 'syn-qc-rev22' });
  const broken = qcItem({ id: 'syn-qc-broken-anchor' });
  const wrongSlot = qcItem({ id: 'syn-qc-wrong-slot', subject: 'math' });
  const unrelated = qcItem({ id: 'syn-qc-unrelated' });
  const plain = qcItem({ id: 'syn-qc-plain' });
  const items = [direct, rev21, rev22, broken, wrongSlot, unrelated, plain];
  const { manifest, expectedIndex } = buildManifest(items, {
    overrides: {
      [rev21.id]: { slot: 'physics/2026/21', history: {
        originalId: 'phys-zx26q21-remin-dianzu-guilv', originalSha256: shaOk, version: 2 } },
      [rev22.id]: { slot: 'physics/2026/22', history: {
        originalId: 'phys-force-buoyancy-fu', originalSha256: shaOk, version: 3,
        previousId: 'syn-qc-rev22-mid', previousSha256: shaOk, previousVersion: 2 } },
      [broken.id]: { slot: 'physics/2026/21', history: {
        originalId: 'phys-zx26q21-remin-dianzu-guilv', originalSha256: 'short', version: 0 } },
      [wrongSlot.id]: { slot: 'math/2026/21', history: {
        originalId: 'phys-zx26q21-remin-dianzu-guilv', originalSha256: shaOk, version: 2 } },
      [unrelated.id]: { slot: 'physics/2026/21', history: {
        originalId: 'syn-not-flagged-origin', originalSha256: shaOk, version: 1 } },
      [plain.id]: { slot: 'physics/2026/20' },
    },
  });
  const report = qualityStagedManifest(manifest, expectedIndex);
  assert.equal(report.counts.entries, 7);
  assert.equal(report.counts.active, 7);
  assert.equal(report.counts.items, 7);
  assert.equal(report.counts.flagged, 3, '直接命中 1 + 合法继承 2');
  assert.ok(has(report, { id: broken.id, code: 'E-HISTORY-FIELD', path: 'history.originalSha256', level: 'fatal' }));
  assert.ok(has(report, { id: broken.id, code: 'E-HISTORY-FIELD', path: 'history.version', level: 'fatal' }));
  assert.ok(!has(report, { id: wrongSlot.id, code: 'E-HISTORY-FIELD' }),
    '锚点本身合法但题位不符只是不继承，不额外报历史结构');
  const flat = JSON.stringify(report);
  for (const secret of ['phys-force-buoyancy-fu', 'syn-not-flagged-origin', shaOk]) {
    assert.ok(!flat.includes(secret), '报告不应回显追溯原标识或锚点摘要：' + secret);
  }
  for (const f of report.findings) {
    assert.ok(f.code !== 'phys-zx26q21-remin-dianzu-guilv' && f.path !== 'phys-zx26q21-remin-dianzu-guilv',
      '原标识不应进入诊断代码或路径');
  }
});

test('质检标记计数按清单实际题位与真实学科，索引回填与错科缺科不计入', () => {
  const shaOk = '9'.repeat(64);
  const physItem = (over = {}) => ({
    v: 2, id: over.id, subject: over.subject ?? 'phys',
    title: '电路研习（2026 合成地区中考 第 21 题）', source: sourceOf('仅供本地验证'),
    stem: { text: '合成学科核实题干。' },
    parts: [{ id: 'p1', label: '（1）', ask: '哪句话正确？', model: {
      answer: { kind: 'choice', key: 'B', text: '参考选项说明', options: [
        { key: 'A', text: '说法一' }, { key: 'B', text: '说法二' }] },
      steps: [{ id: 's1', say: '逐项判断。' }] } }],
  });
  const directMath = physItem({ id: 'phys-zx26q21-remin-dianzu-guilv', subject: 'math' });
  const inheritPhys = physItem({ id: 'syn-qc-subj-phys' });
  const crossMath = physItem({ id: 'syn-qc-subj-math', subject: 'math' });
  const absentSubj = physItem({ id: 'syn-qc-subj-absent' });
  delete absentSubj.subject;
  const indexOnlySlot = physItem({ id: 'syn-qc-index-slot' });
  const items = [directMath, inheritPhys, crossMath, absentSubj, indexOnlySlot];
  const anchors = { originalId: 'phys-zx26q21-remin-dianzu-guilv', originalSha256: shaOk, version: 2 };
  const { manifest, expectedIndex } = buildManifest(items, {
    overrides: {
      [inheritPhys.id]: { slot: 'physics/2026/21', history: { ...anchors } },
      [crossMath.id]: { slot: 'physics/2026/21', history: { ...anchors } },
      [absentSubj.id]: { slot: 'physics/2026/21', history: { ...anchors } },
      // entry 无 slot，仅增强索引带 slot：实际题位缺失不得计入继承标记。
      [indexOnlySlot.id]: { history: { ...anchors } },
    },
    index: {
      [directMath.id]: { sha256: shaOf(directMath), slot: null, historySha256: null },
      [inheritPhys.id]: { sha256: shaOf(inheritPhys), slot: 'physics/2026/21', historySha256: null },
      [crossMath.id]: { sha256: shaOf(crossMath), slot: 'physics/2026/21', historySha256: null },
      [absentSubj.id]: { sha256: shaOf(absentSubj), slot: 'physics/2026/21', historySha256: null },
      [indexOnlySlot.id]: { sha256: shaOf(indexOnlySlot), slot: 'physics/2026/21', historySha256: null },
    },
  });
  const report = qualityStagedManifest(manifest, expectedIndex);
  assert.equal(report.counts.active, 5);
  assert.equal(report.counts.flagged, 2, '直接命中 1（不核学科）+ 真实学科合法且实际题位存在的继承 1');
  // 既有质检字段错误不放松：错科、缺科、索引回填题位照旧报出。
  assert.ok(has(report, { id: crossMath.id, code: 'E-SUBJECT-SLOT', level: 'fatal' }));
  assert.ok(has(report, { id: absentSubj.id, code: 'E-SUBJECT', level: 'fatal' }));
  assert.ok(has(report, { id: indexOnlySlot.id, code: 'E-SLOT-MISMATCH', level: 'fatal' }));
});

test('质检排除判定仅查自有键，原型链键名不误判排除', () => {
  const proto = physLike('constructor');
  const { manifest, expectedIndex } = buildManifest([proto]);
  const report = qualityStagedManifest(manifest, expectedIndex);
  assert.equal(report.counts.excluded, 0);
  assert.equal(report.counts.active, 1);
  assert.ok(!has(report, { id: 'constructor', code: 'OLD-EXCLUDED' }));
  assert.ok(report.items.some(i => i.id === 'constructor'));
});

test('质检学科类型核实：数组学科报 E-SUBJECT 且不计继承标记，直接命中不核类型', () => {
  const shaOk = '8'.repeat(64);
  const arrDerived = physLike('syn-qc-arr-derived');
  arrDerived.subject = ['phys'];
  const arrDirect = physLike('phys-zx26q21-remin-dianzu-guilv');
  arrDirect.subject = ['physics'];
  const items = [arrDerived, arrDirect];
  const { manifest, expectedIndex } = buildManifest(items, {
    overrides: {
      [arrDerived.id]: { slot: 'physics/2026/21', history: {
        originalId: 'phys-zx26q21-remin-dianzu-guilv', originalSha256: shaOk, version: 2 } },
    },
    index: {
      [arrDerived.id]: { sha256: shaOf(arrDerived), slot: 'physics/2026/21', historySha256: null },
      [arrDirect.id]: { sha256: shaOf(arrDirect), slot: null, historySha256: null },
    },
  });
  const report = qualityStagedManifest(manifest, expectedIndex);
  // 数组学科不被强转为字符串命中：继承不计入，且 E-SUBJECT 照报不放松。
  assert.equal(report.counts.flagged, 1, '仅直接命中计入，数组学科派生件不继承');
  assert.ok(has(report, { id: arrDerived.id, code: 'E-SUBJECT', level: 'fatal' }));
  assert.ok(has(report, { id: arrDirect.id, code: 'E-SUBJECT', level: 'fatal' }));
});

function physLike(id) {
  return {
    v: 2, id, subject: 'phys',
    title: '电路研习（2026 合成地区中考 第 21 题）', source: sourceOf('仅供本地验证'),
    stem: { text: '合成原型键题干。' },
    parts: [{ id: 'p1', label: '（1）', ask: '哪句话正确？', model: {
      answer: { kind: 'choice', key: 'B', text: '参考选项说明', options: [
        { key: 'A', text: '说法一' }, { key: 'B', text: '说法二' }] },
      steps: [{ id: 's1', say: '逐项判断。' }] } }],
  };
}

test('清单级故障：整体格式、条目字段、重复 id、坏 base64 各自报出且不带资产键名', () => {
  assert.equal(qualityStagedManifest(null, {}).findings[0].code, 'E-MANIFEST-SCHEMA');
  assert.equal(qualityStagedManifest({ schema: 'wrong', entries: [] }, {}).findings[0].path, 'manifest');
  const { manifest, expectedIndex } = buildManifest([cleanMultiItem()]);
  manifest.entries.push({ id: 'syn-qc-no-raw', sha256: '0'.repeat(64) });
  manifest.entries.push({ ...manifest.entries[0], id: undefined });
  manifest.entries.push({ ...manifest.entries[0] });
  manifest.assets['bad.png'] = 'not+base64!!!';
  const report = qualityStagedManifest(manifest, expectedIndex);
  assert.equal(report.ok, false);
  assert.ok(has(report, { id: 'syn-qc-no-raw', code: 'E-ENTRY-FIELDS', path: 'entries' }));
  assert.ok(has(report, { code: 'E-ENTRY-DUP', path: 'entries' }));
  assert.ok(has(report, { id: null, code: 'E-ASSET-BASE64', path: 'assets' }));
  assert.ok(!JSON.stringify(report).includes('bad.png'), '资产键名不应进入报告');
});

test('版本校验：自报摘要冲突时双匹配才计 verified', () => {
  const items = [cleanMultiItem()];
  const { manifest } = buildManifest(items);
  const lying = { ...manifest.entries[0], sha256: 'a'.repeat(64) };
  const report = qualityStagedManifest({ ...manifest, entries: [lying] }, {
    [lying.id]: sha256(Buffer.from(lying.raw, 'utf8')),
  });
  assert.ok(has(report, { code: 'E-SHA-ENTRY-CONFLICT', path: 'entries.sha256' }));
  assert.equal(report.counts.version.entryConflicts, 1);
  assert.equal(report.counts.version.verified, 0);
});

test('增强索引：slot 与 historySha256 独立核对、各自计数，双匹配才计 verified', () => {
  const item = cleanMultiItem();
  const raw = enc(item).toString('utf8');
  const digest = sha256(Buffer.from(raw, 'utf8'));
  const history = { originalId: 'old-1', originalSha256: 'a'.repeat(64), version: 2 };
  const histSha = sha256(Buffer.from(JSON.stringify(history), 'utf8'));
  const mk = (entryHistory, indexEntry, entrySlot) => qualityStagedManifest({
    schema: STAGE_SCHEMA,
    entries: [{ id: item.id, raw, sha256: digest, ...(entrySlot ? { slot: entrySlot } : {}), ...(entryHistory === undefined ? {} : { history: entryHistory }) }],
    assets: { 'figures/one.png': Buffer.from('png-bytes').toString('base64') },
  }, { [item.id]: indexEntry });

  const good = mk(history, { sha256: digest, slot: null, historySha256: histSha });
  assert.equal(good.counts.version.verified, 1);
  assert.equal(good.findings.filter(f => f.id === item.id && f.code !== 'W-STAGE-ABSENT').length, 0);

  const tampered = mk({ ...history, version: 3 }, { sha256: digest, slot: null, historySha256: histSha });
  assert.ok(has(tampered, { code: 'E-HISTORY-MISMATCH', path: 'history' }));
  assert.equal(tampered.counts.version.historyMismatches, 1);

  const missing = mk(undefined, { sha256: digest, slot: null, historySha256: histSha });
  assert.ok(has(missing, { code: 'E-HISTORY-MISMATCH' }));

  const unexpected = mk(history, { sha256: digest, slot: null, historySha256: null });
  assert.ok(has(unexpected, { code: 'E-HISTORY-MISMATCH' }));

  const flip = mk(undefined, { sha256: digest, slot: 'math/2025/9', historySha256: null }, 'math/2025/8');
  assert.ok(has(flip, { code: 'E-SLOT-MISMATCH', path: 'slot' }));
  assert.equal(flip.counts.version.slotMismatches, 1);
  assert.equal(flip.items[0].slot, 'math/2025/9');

  const badFormat = mk(undefined, { sha256: 'xyz', slot: 'abc', historySha256: null });
  assert.ok(has(badFormat, { code: 'E-INDEX-FORMAT', path: 'expectedIndex.sha256' }));
  assert.ok(has(badFormat, { code: 'E-INDEX-FORMAT', path: 'expectedIndex.slot' }));
  assert.equal(badFormat.counts.version.verified, 0);

  const extraKey = mk(undefined, { sha256: digest, slot: null, historySha256: null, extra: 1 });
  assert.ok(has(extraKey, { code: 'E-INDEX-FORMAT', path: 'expectedIndex' }));

  const wrongString = mk(undefined, 'b'.repeat(64));
  assert.equal(wrongString.counts.version.verified, 0);
  assert.equal(wrongString.counts.version.mismatched, 1);

  const badString = mk(undefined, 'zzz');
  assert.ok(has(badString, { code: 'E-SHA-EXPECTED-MISSING', path: 'expectedIndex' }));
});

test('校订历史逐字段、成对检查；恢复件与普通历史不套校订规则；损坏不阻断教学诊断', () => {
  const base = cleanMultiItem();
  const raw = enc(base).toString('utf8');
  const digest = sha256(Buffer.from(raw, 'utf8'));
  const mk = history => qualityStagedManifest({
    schema: STAGE_SCHEMA,
    entries: [{ id: base.id, raw, sha256: digest, ...(history === undefined ? {} : { history }) }],
    assets: {},
  }, { [base.id]: digest });
  const historyCodes = history => mk(history).findings
    .filter(f => f.id === base.id && f.code.startsWith('E-HISTORY'))
    .map(f => f.path + ':' + f.code);

  assert.deepEqual(historyCodes({ originalId: 'old-1', originalSha256: 'a'.repeat(64), version: 'chem-figure13-v1' }), []);
  assert.deepEqual(historyCodes({ originalId: 'old-1', originalSha256: 'a'.repeat(64), version: 2 }), []);
  assert.ok(historyCodes({ originalId: 'old-1', originalSha256: 'a'.repeat(64), version: 'chem v1' })
    .includes('history.version:E-HISTORY-FIELD'));
  assert.ok(historyCodes({ originalId: 'old-1', originalSha256: 'a'.repeat(64), version: '' })
    .includes('history.version:E-HISTORY-FIELD'));
  assert.ok(historyCodes({ originalId: 'old-1', originalSha256: 'bad', version: 1 })
    .includes('history.originalSha256:E-HISTORY-FIELD'));
  assert.ok(historyCodes({ originalId: '', originalSha256: 'a'.repeat(64), version: 1 })
    .includes('history.originalId:E-HISTORY-FIELD'));
  assert.ok(historyCodes({ originalId: 'o', originalSha256: 'a'.repeat(64), version: true })
    .includes('history.version:E-HISTORY-FIELD'));
  assert.ok(historyCodes({ originalId: 'o', originalSha256: 'a'.repeat(64), version: 1, previousId: 'p' })
    .includes('history.previousId:E-HISTORY-PAIR'));
  assert.ok(historyCodes({ originalId: 'o', originalSha256: 'a'.repeat(64), version: 1, previousSha256: 'zz' })
    .includes('history.previousSha256:E-HISTORY-PAIR'));
  assert.ok(historyCodes({ originalId: 'o', originalSha256: 'a'.repeat(64), version: 1, previousId: 'p', previousSha256: 'zz' })
    .includes('history.previousSha256:E-HISTORY-FIELD'));
  assert.ok(historyCodes({ originalId: 'o', originalSha256: 'a'.repeat(64), version: 1, previousHistory: 'x' })
    .includes('history.previousHistory:E-HISTORY-FIELD'));
  assert.ok(historyCodes({ originalId: 'o', originalSha256: 'a'.repeat(64), version: 'chem-v2',
    previousVersion: 'bad ver' }).includes('history.previousVersion:E-HISTORY-FIELD'));
  assert.ok(historyCodes({ originalId: 'o', originalSha256: 'a'.repeat(64), version: 'chem-v2',
    previousVersion: 'prev-v1' }).includes('history.previousVersion:E-HISTORY-PAIR'),
    'previousVersion 缺前版标识须报不成对');
  assert.deepEqual(historyCodes({ originalId: 'o', originalSha256: 'a'.repeat(64), version: 'chem-v2',
    previousId: 'p', previousSha256: 'b'.repeat(64), previousVersion: 'prev-v1' }), []);
  assert.ok(historyCodes({ originalId: 'o', originalSha256: 'a'.repeat(64), version: 'chem-v2',
    previousHistory: { originalId: 'p', originalSha256: 'b'.repeat(64), version: 'chem-v1' } })
    .includes('history.previousHistory:E-HISTORY-PAIR'),
    'previousHistory 缺前版标识须报不成对');
  assert.deepEqual(historyCodes({ originalId: 'o', originalSha256: 'a'.repeat(64), version: 'chem-v2',
    previousId: 'p', previousSha256: 'b'.repeat(64),
    previousHistory: { originalId: 'p2', originalSha256: 'c'.repeat(64), version: 'chem-v0' } }), []);
  // 嵌套必须是有效前版校订记录：空对象、仅 version、普通历史形态、缺锚点都不放行。
  assert.ok(historyCodes({ originalId: 'o', originalSha256: 'a'.repeat(64), version: 'chem-v2',
    previousId: 'p', previousSha256: 'b'.repeat(64), previousHistory: {} })
    .includes('history.previousHistory:E-HISTORY-FIELD'));
  assert.ok(historyCodes({ originalId: 'o', originalSha256: 'a'.repeat(64), version: 'chem-v2',
    previousId: 'p', previousSha256: 'b'.repeat(64), previousHistory: { version: 'chem-v0' } })
    .includes('history.previousHistory.originalId:E-HISTORY-FIELD'));
  assert.ok(historyCodes({ originalId: 'o', originalSha256: 'a'.repeat(64), version: 'chem-v2',
    previousId: 'p', previousSha256: 'b'.repeat(64), previousHistory: { oldDisplayCount: 1 } })
    .includes('history.previousHistory:E-HISTORY-FIELD'));
  assert.ok(historyCodes({ originalId: 'o', originalSha256: 'a'.repeat(64), version: 'chem-v2',
    previousId: 'p', previousSha256: 'b'.repeat(64),
    previousHistory: { originalId: 'p2', version: 'chem-v0' } })
    .includes('history.previousHistory.originalSha256:E-HISTORY-FIELD'));
  assert.ok(historyCodes({ originalId: 'o', originalSha256: 'a'.repeat(64), version: 'chem-v2',
    previousHistory: { originalId: 'p', originalSha256: 'b'.repeat(64), version: 'x y' } })
    .includes('history.previousHistory.version:E-HISTORY-FIELD'));
  assert.ok(historyCodes({ originalId: 'o', originalSha256: 'a'.repeat(64), version: 'chem-v2',
    previousHistory: 'x' }).includes('history.previousHistory:E-HISTORY-FIELD'));
  // 恢复件：无校订键豁免；同时出现校订键仍逐键核查。
  assert.deepEqual(historyCodes({ sourceFiles: ['a', 'b'] }), []);
  assert.deepEqual(historyCodes({ sourceFiles: ['a'], originalId: 'o', originalSha256: 'bad', version: 'chem-v1' }),
    ['history.originalSha256:E-HISTORY-FIELD']);
  assert.deepEqual(historyCodes({ oldDisplay: 1 }), []);
  // 顶层显式空历史与仅 version：结构不完整，须诊断。
  assert.deepEqual(historyCodes({}), ['history:E-HISTORY-FIELD']);
  assert.deepEqual(historyCodes({ version: 'chem-v1' }),
    ['history.originalId:E-HISTORY-FIELD', 'history.originalSha256:E-HISTORY-FIELD']);
  // 恢复件带触发键：不豁免。
  assert.deepEqual(historyCodes({ sourceFiles: ['a'], version: 'chem-v1' }),
    ['history.originalId:E-HISTORY-FIELD', 'history.originalSha256:E-HISTORY-FIELD']);
  assert.deepEqual(historyCodes({ oldDisplayCount: 3, oldMountCount: 1, retention: true }), []);
  // 多次校订链：三层有效链、八层容量、九层超限与最深层损坏各有独立诊断。
  const chainHistory = layers => {
    let node = { originalId: 'gen-0', originalSha256: 'a'.repeat(64), version: 'chem-v0' };
    for (let i = 1; i <= layers; i++) {
      node = { originalId: 'gen-' + i, originalSha256: 'a'.repeat(64), version: 'chem-v' + i,
        previousId: 'prev-' + i, previousSha256: 'b'.repeat(64), previousHistory: node };
    }
    return node;
  };
  assert.deepEqual(historyCodes(chainHistory(3)), []);
  assert.deepEqual(historyCodes(chainHistory(8)), []);
  const over = historyCodes(chainHistory(9));
  assert.ok(over.includes('history' + '.previousHistory'.repeat(9) + ':E-HISTORY-FIELD'), '九层超限须报');
  assert.ok(over.every(code => !code.startsWith('history' + '.previousHistory'.repeat(9) + '.previousHistory')),
    '超限不越界再递归');
  const deep = JSON.parse(JSON.stringify(chainHistory(3)));
  let cursor = deep;
  while (cursor.previousHistory) cursor = cursor.previousHistory;
  cursor.originalSha256 = 'bad';
  assert.ok(historyCodes(deep)
    .includes('history' + '.previousHistory'.repeat(3) + '.originalSha256:E-HISTORY-FIELD'), '最深层损坏须报');
  const broken = mk('not-object');
  assert.ok(has(broken, { code: 'E-HISTORY-BROKEN', path: 'history' }));
  assert.ok(broken.findings.some(f => f.id === base.id && f.code === 'W-STAGE-ABSENT'), '历史损坏后教学诊断继续');
});

function faultOne() {
  return {
    v: 2, id: 'syn-qc-f1', subject: 'math',
    title: '原创精选闯关',
    source: { exam: '原创' },
    stem: { text: '第一关 $x + √2 甲·乙\nnext 看说明.md 最后收口\t附' },
    parts: [
      { id: 'p0', label: '（1）', ask: '', model: {
        answer: { kind: 'choice', key: 'A', options: [
          { key: 'A', text: '闯关奖励' }, { key: 'A', text: '重复键' }, { key: 'B', text: '丙图', figure: 'ghost-fig' }] },
        steps: [] } },
      { id: 'p1', ask: '求解。', model: {
        answer: { kind: 'value', expr: '1/', text: '参考值说明',
          input: { kind: 'expr', tol: -1, literalReading: true } },
        steps: [] } },
      { id: 'p2', label: '（3）', ask: '填写。', model: {
        answer: { kind: 'value', expr: '7', text: '参考', input: { manualReview: true, kind: 'expr', tol: 0 } },
        steps: [{ id: 's1', say: '一步。' }] } },
      { id: 'p3', label: '（4）', ask: '作答。', model: {
        answer: { kind: 'text', input: { kind: 'text', placeholder: '填写关卡号' }, text: '参考句', accept: ['好的回答', 42] },
        steps: [{ id: 's1', say: '先看关卡提示。' }] } },
    ],
  };
}

function faultTwo() {
  return {
    v: 2, id: 'syn-qc-f2', subject: 'biology',
    title: '生物研习（2024 合成地区中考 第 8 题）',
    source: sourceOf('仅供本地验证'),
    stem: {
      text: '合成第二篇题干。',
      figures: [{ id: 'f1', src: 'figures/missing.png', alt: '' }],
      notes: [{ id: 'n1', before: 'ghost', label: '提示', ask: '先想一想。' }],
    },
    model: {
      answer: { kind: 'choice', key: 'A', text: '参考二', input: { placeholder: '查看关卡' },
        options: [{ key: 'A', text: '甲说' }, { key: 'B', text: '乙说' }] },
      steps: [{ id: 's1', say: '一步。' }, { id: 's1', say: '两步。' }],
    },
  };
}

function faultThree() {
  return {
    v: 2, id: 'syn-qc-f3', subject: 'math',
    title: '探究研习（2025 合成地区中考 第 5 题）', source: sourceOf('仅供本地验证'),
    stem: { text: '合成第三篇题干。' },
    parts: [{ id: 'p1', label: '（1）', ask: '想一想。', model: {
      answer: { kind: 'text', text: '参考思路二' },
      steps: [{ id: 's1', say: '讲解一步。' }] } }],
  };
}

function faultFive() {
  return {
    v: 2, id: 'syn-qc-f5', subject: 'math',
    title: '几何研习（2025 合成地区中考 第 7 题）', source: sourceOf('仅供本地验证'),
    stem: { text: '合成第五篇题干。' },
    shared: {
      board: { range: [[-1, 6], [-2, 4]] },
      vars: [{ id: 'X', label: '' }],
      points: [{ id: 'P', coord: ['0', '0'] }, { id: 'P', coord: ['1', '0'] }],
      scene: [{ id: 'sc1', kind: 'switch', of: 'switch' }],
    },
    model: { answer: { kind: 'choice', key: 'A', text: '参考五', options: [{ key: 'A', text: '甲项' }, { key: 'B', text: '乙项' }] },
      steps: [{ id: 's1', say: '一步。' }] },
  };
}

function faultSix() {
  return {
    v: 2, id: 'syn-qc-f6', subject: 'math',
    title: '作图研习（2025 合成地区中考 第 9 题）', source: sourceOf('仅供本地验证'),
    stem: { text: '合成第六篇题干。' },
    parts: [{ id: 'p1', label: '（1）', ask: '作答。', model: {
      answer: { kind: 'choice', key: 'A', text: '参考六', options: [{ key: 'A', text: '甲项' }, { key: 'B', text: '乙项' }] },
      steps: [{ id: 's1', say: '一步。' }] } }],
  };
}

function faultEight() {
  return {
    v: 2, id: 'syn-qc-f8', subject: 'math',
    title: '探究讲解（2025 合成地区中考 第 21 题）', source: sourceOf('仅供本地验证'),
    stem: { text: '合成第八篇题干。' },
    parts: [
      { id: 'p1', label: '（1）', ask: '回顾思路。', model: {
        answer: { kind: 'value', expr: '7', text: '参考思路句', tol: 0.5 },
        steps: [{ id: 's1', say: '讲解一步。\n讲解二行。' }] } },
      { id: 'p2', label: '（2）', ask: '选择。', model: {
        answer: { kind: 'choice', key: 'A', text: '参考八', options: [{ key: 'A', text: '甲项' }, { key: 'B', text: '乙项' }] },
        steps: [{ id: 's1', say: '一步。' }] } },
    ],
  };
}

function faultNine() {
  return {
    v: 2, id: 'syn-qc-f9', subject: 'math',
    title: '变式研习（2025 合成地区中考 第 22 题）', source: sourceOf('仅供本地验证'),
    stem: { text: '合成第九篇题干。' },
    parts: [
      { id: 'p1', label: '（1）', ask: '回顾。', model: {
        answer: { kind: 'value', expr: '1/', text: '参考句', tol: -1 },
        steps: [{ id: 's1', say: '坏\t步。' }] } },
      { id: 'p2', label: '（2）', ask: '思考。', model: {
        answer: { kind: 'quiz', text: '参考句' },
        steps: [{ id: 's1', say: '一步。' }] } },
      { id: 'p3', label: '（3）', ask: '作答。', model: {
        answer: { kind: 'poll', text: '参考句', input: {} },
        steps: [{ id: 's1', say: '一步。' }] } },
      { id: 'p4', label: '（4）', ask: '选择。', model: {
        answer: { kind: 'choice', key: 'A', text: '参考九', options: [{ key: 'A', text: '甲项' }, { key: 'B', text: '乙项' }] },
        steps: [{ id: 's1', say: '一步。' }] } },
    ],
  };
}

function faultCross() {
  return {
    v: 2, id: 'syn-qc-fx', subject: 'phys',
    title: '跨界研习（2025 合成地区中考 第 24 题）', source: sourceOf('仅供本地验证'),
    stem: { text: '合成第十一篇题干。' },
    model: { answer: { kind: 'choice', key: 'A', text: '参考十一', options: [{ key: 'A', text: '甲项' }, { key: 'B', text: '乙项' }] },
      steps: [{ id: 's1', say: '一步。' }] },
  };
}

test('多故障注入：同字段多规则、数组下标路径、只讲解单元复核、跨学科与题位重复全量收集', () => {
  const f1 = faultOne();
  const f2 = faultTwo();
  const f3 = faultThree();
  const f5 = faultFive();
  const f6 = faultSix();
  const f8 = faultEight();
  const f9 = faultNine();
  const fx = faultCross();
  const items = [f1, f2, f3, f5, f6, f8, f9, fx,
    { v: 2, id: 'syn-qc-f4a', subject: 'math', title: '缺失索引（2025 合成地区中考 第 1 题）',
      source: sourceOf('仅供本地验证'), stem: { text: '合成第四篇题干。' },
      model: { answer: { kind: 'choice', key: 'A', text: '参考四', options: [{ key: 'A', text: '甲项' }, { key: 'B', text: '乙项' }] },
        steps: [{ id: 's1', say: '一步。' }] } }];
  const { manifest } = buildManifest(items, {
    assets: { 'figures/one.png': Buffer.from('png-bytes').toString('base64'), 'bad.png': 'not+base64!!!' },
    overrides: {
      'syn-qc-f1': {
        slot: 'math/2025/3', sha256: 'a'.repeat(64),
        extraConditions: Array.from({ length: 33 }, () => ({ partLabel: '（1）', text: '条件。' })),
      },
      'syn-qc-f2': {
        slot: 'math/25/3', history: 'broken',
        supplementalFigures: [
          { src: 'supplementary/zz.png', sha256: 'short', alt: '<x>' },
          { src: 'supplementary/' + 'a'.repeat(64) + '.png', sha256: 'a'.repeat(64), alt: '补充' },
        ],
      },
      'syn-qc-f3': { slot: 'math/2025/30' },
      'syn-qc-f6': {
        slot: 'math/2025/30',
        extraConditions: [
          { partLabel: '不存在', text: '条件一。' },
          { partLabel: '（1）', text: '   ' },
          { partLabel: '（1）', text: '坏\u0007字符。' },
          'not-object',
          { partLabel: '（1）', text: '条件五。', extra: 1 },
        ],
      },
      'syn-qc-fx': { slot: 'chemistry/2025/1' },
    },
  });
  manifest.entries.push({ id: 'syn-qc-f4b', raw: '{broken', sha256: sha256(Buffer.from('{broken', 'utf8')) });
  manifest.entries.push({ id: 'syn-qc-no-raw', sha256: '0'.repeat(64) });
  manifest.entries.push({ ...manifest.entries[0] });
  const expectedIndex = Object.fromEntries(manifest.entries
    .filter(e => e && e.id !== 'syn-qc-f4a')
    .map(e => [e.id, sha256(Buffer.from(String(e.raw), 'utf8'))]));

  const report = qualityStagedManifest(manifest, expectedIndex);
  assert.equal(report.ok, false);
  assert.ok(report.counts.fatal >= 30, '致命诊断应全量收集，实际 ' + report.counts.fatal);

  // 清单与版本层。
  assert.ok(has(report, { id: null, code: 'E-ASSET-BASE64', path: 'assets' }));
  assert.ok(has(report, { id: 'syn-qc-no-raw', code: 'E-ENTRY-FIELDS', path: 'entries' }));
  assert.ok(has(report, { id: 'syn-qc-f1', code: 'E-ENTRY-DUP', path: 'entries' }));
  assert.ok(has(report, { id: 'syn-qc-f1', code: 'E-SHA-ENTRY-CONFLICT', path: 'entries.sha256' }));
  assert.ok(has(report, { id: 'syn-qc-f4a', code: 'E-SHA-EXPECTED-MISSING', path: 'expectedIndex' }));
  assert.equal(report.findings.filter(f => f.id === 'syn-qc-f4a' && f.level === 'fatal').length, 1, '缺索引只此一条致命');
  assert.ok(has(report, { id: 'syn-qc-f4a', code: 'W-STAGE-ABSENT', level: 'review' }), '缺索引件教学诊断仍继续');
  assert.ok(has(report, { id: 'syn-qc-f4b', code: 'E-JSON', path: 'raw' }));

  // F1 标题与来源：伪造原创、题型词、游戏术语、来源逐字段缺失、许可缺失计入待核。
  assert.ok(has(report, { id: 'syn-qc-f1', code: 'E-PROSE-GAME', path: 'title' }));
  assert.ok(has(report, { id: 'syn-qc-f1', code: 'E-TITLE-ORIGINAL-CLAIM', path: 'title' }));
  assert.ok(has(report, { id: 'syn-qc-f1', code: 'E-TITLE-EXAM-TYPE', path: 'title' }));
  assert.ok(has(report, { id: 'syn-qc-f1', code: 'E-SOURCE-ORIGINAL', path: 'source.exam' }));
  assert.ok(has(report, { id: 'syn-qc-f1', code: 'E-SOURCE-FIELD', path: 'source.region' }));
  assert.ok(has(report, { id: 'syn-qc-f1', code: 'E-SOURCE-FIELD', path: 'source.author' }));
  assert.ok(has(report, { id: 'syn-qc-f1', code: 'E-LICENSE-MISSING', path: 'source.license' }));
  assert.ok(report.counts.licensePending >= 1, '缺许可亦计入待核');

  // F1 题干同一字段八类问题独立报出（不只报首错）。
  for (const code of ['E-PROSE-GAME', 'E-PROSE-DOLLAR', 'W-BARE-FORMULA', 'E-PROSE-DOT',
    'E-LINEBREAK', 'E-PROSE-DOC', 'E-PROSE-METAPHOR', 'E-CTRL-CHAR']) {
    assert.ok(has(report, { id: 'syn-qc-f1', path: 'stem.text', code }), '题干应报出 ' + code);
  }
  assert.ok(has(report, { id: 'syn-qc-f1', code: 'W-STAGE-ABSENT', path: 'stem.stages', level: 'review' }),
    '读题邀请缺席单列需复核');

  // F1 分问：逐问可作答性、无步骤、缺参考、读数、选项索引带下标。
  assert.ok(has(report, { id: 'syn-qc-f1', path: 'parts[0].ask', code: 'E-PROSE-EMPTY' }));
  assert.ok(has(report, { id: 'syn-qc-f1', path: 'parts[0].model.answer.options[0].text', code: 'E-PROSE-GAME' }));
  assert.ok(has(report, { id: 'syn-qc-f1', path: 'parts[0].model.answer.options[1].key', code: 'E-CHOICE-KEY' }));
  assert.ok(has(report, { id: 'syn-qc-f1', path: 'parts[0].model.answer.options[2].figure', code: 'E-OPTION-FIGURE' }));
  assert.ok(has(report, { id: 'syn-qc-f1', path: 'parts[0].model.steps', code: 'E-STEPS-EMPTY' }));
  assert.ok(has(report, { id: 'syn-qc-f1', path: 'parts[0].model.answer.text', code: 'E-ANSWER-TEXT' }));
  assert.ok(has(report, { id: 'syn-qc-f1', path: 'parts[1].label', code: 'OLD-LABEL-ABSENT', level: 'review' }));
  assert.ok(has(report, { id: 'syn-qc-f1', path: 'parts[1].model.answer.expr', code: 'E-READING-EXPR' }));
  assert.ok(has(report, { id: 'syn-qc-f1', path: 'parts[1].model.answer.expr', code: 'E-VALUE-EXPR' }));
  assert.ok(has(report, { id: 'syn-qc-f1', path: 'parts[1].model.steps', code: 'E-STEPS-EMPTY' }));
  assert.ok(has(report, { id: 'syn-qc-f1', path: 'parts[2].model.answer.input.manualReview', code: 'OLD-MANUAL-IGNORED', level: 'review' }));
  assert.ok(has(report, { id: 'syn-qc-f1', path: 'parts[3].model.answer.input.placeholder', code: 'E-PROSE-GAME' }));
  assert.ok(has(report, { id: 'syn-qc-f1', path: 'parts[3].model.steps[0].say', code: 'E-PROSE-GAME' }));
  assert.ok(has(report, { id: 'syn-qc-f1', path: 'parts[3].model.answer.accept', code: 'E-TEXT-ACCEPT' }));
  assert.ok(has(report, { id: 'syn-qc-f1', path: 'parts[3].model.answer.accept[0]', code: 'E-GRADE-SAMPLE' }));

  // F2：学科词表、题位格式、修订追溯、题图资产与空图注带下标、步骤 id 带下标、悬空便签、补图规则、占位符术语。
  assert.ok(has(report, { id: 'syn-qc-f2', code: 'E-SUBJECT', path: 'subject' }));
  assert.ok(has(report, { id: 'syn-qc-f2', code: 'E-SLOT', path: 'slot' }));
  assert.ok(has(report, { id: 'syn-qc-f2', code: 'E-HISTORY-BROKEN', path: 'history' }));
  assert.ok(has(report, { id: 'syn-qc-f2', code: 'OLD-ALT-ABSENT', path: 'stem.figures[0].alt', level: 'review' }));
  assert.ok(has(report, { id: 'syn-qc-f2', path: 'stem.figures[0]', code: 'E-FIGURE-ASSET-MISSING' }));
  assert.ok(has(report, { id: 'syn-qc-f2', path: 'model.steps[1].id', code: 'E-STEP-ID' }));
  assert.ok(has(report, { id: 'syn-qc-f2', code: 'OLD-NOTES-BROKEN', path: 'stem.notes', level: 'review' }));
  assert.ok(has(report, { id: 'syn-qc-f2', path: 'supplementalFigures[0]', code: 'E-SUPPLEMENT-FORMAT' }));
  assert.ok(has(report, { id: 'syn-qc-f2', path: 'supplementalFigures[1]', code: 'E-SUPPLEMENT-ASSET' }));
  assert.ok(has(report, { id: 'syn-qc-f2', path: 'model.answer.input.placeholder', code: 'E-PROSE-GAME' }));

  // F3/F6 同题位重复、整题无可提交问、F5 板书路径带下标且区分字段、变量标签回退。
  assert.ok(has(report, { id: null, slot: 'math/2025/30', code: 'W-SLOT-DUP', path: 'slot', level: 'review' }));
  assert.ok(has(report, { id: 'syn-qc-f3', code: 'E-NONE-ANSWERABLE', path: 'answer.input' }));
  assert.ok(has(report, { id: 'syn-qc-f5', path: 'model.vars[0].id', code: 'E-BOARD-ID' }));
  assert.ok(has(report, { id: 'syn-qc-f5', path: 'model.vars[0].label', code: 'W-VAR-LABEL-FALLBACK', level: 'review' }));
  assert.ok(!has(report, { id: 'syn-qc-f5', path: 'model.vars[0].label', code: 'E-PROSE-EMPTY' }),
    '有 id 回退时不报渲染为空');
  assert.ok(has(report, { id: 'syn-qc-f5', path: 'model.points[1].id', code: 'E-BOARD-POINT' }));
  assert.ok(has(report, { id: 'syn-qc-f5', path: 'model.scene[0].open', code: 'E-BOARD-SCENE' }));

  // F6 补充条件；跨学科与题位错配计数。
  assert.ok(has(report, { id: 'syn-qc-f6', path: 'extraConditions[0].partLabel', code: 'E-CONDITION-TARGET' }));
  assert.ok(has(report, { id: 'syn-qc-f6', path: 'extraConditions[1]', code: 'E-CONDITION-FIELD' }));
  assert.ok(has(report, { id: 'syn-qc-f6', path: 'extraConditions[2].text', code: 'E-CONDITION-CTRL' }));
  assert.ok(has(report, { id: 'syn-qc-f6', path: 'extraConditions[3]', code: 'E-CONDITION-FIELD' }));
  assert.ok(has(report, { id: 'syn-qc-f6', path: 'extraConditions[4]', code: 'E-CONDITION-FIELD' }));
  assert.ok(has(report, { id: 'syn-qc-f1', path: 'extraConditions', code: 'E-CONDITION-SHAPE' }));
  assert.ok(has(report, { id: 'syn-qc-fx', code: 'E-SUBJECT-SLOT', path: 'subject' }));
  assert.ok(!has(report, { id: 'syn-qc-fx', code: 'E-SUBJECT' }), 'phys 在词表内不误报');

  // F8 刻意只讲解 value 单元：专列复核、计入 explainOnly、LF 分行单列、不致命。
  assert.ok(has(report, { id: 'syn-qc-f8', path: 'parts[0].model.answer.input', code: 'OLD-EXPLAIN-VALUE', level: 'review' }));
  assert.ok(!has(report, { id: 'syn-qc-f8', path: 'parts[0].model.answer.input', code: 'E-ANSWERABLE' }));
  assert.ok(!has(report, { id: 'syn-qc-f8', code: 'E-NONE-ANSWERABLE' }), '同件另有可提交单元不拦');
  assert.ok(has(report, { id: 'syn-qc-f8', path: 'parts[0].model.steps[0].say', code: 'W-SAY-LINEBREAK', level: 'review' }));
  assert.ok(!has(report, { id: 'syn-qc-f8', path: 'parts[0].model.steps[0].say', code: 'E-CTRL-CHAR' }),
    'LF 分行不算非法控制字符');
  assert.ok(report.counts.byMode.explainOnly >= 2, '只讲解单元计入 explainOnly');

  // F9 只讲解变体、显式损坏、未知模式。
  assert.ok(has(report, { id: 'syn-qc-f9', path: 'parts[0].model.answer.input', code: 'OLD-EXPLAIN-VALUE', level: 'review' }));
  assert.ok(has(report, { id: 'syn-qc-f9', path: 'parts[0].model.answer.expr', code: 'E-VALUE-EXPR' }));
  assert.ok(has(report, { id: 'syn-qc-f9', path: 'parts[0].model.steps[0].say', code: 'E-CTRL-CHAR' }), '制表符仍致命');
  assert.ok(has(report, { id: 'syn-qc-f9', path: 'parts[1].model.answer.kind', code: 'E-ANSWERABLE' }));
  assert.ok(has(report, { id: 'syn-qc-f9', path: 'parts[2].model.answer.kind', code: 'E-KIND-UNKNOWN' }));
  assert.equal(report.counts.version.entryConflicts, 1);
  assert.equal(report.counts.version.expectedMissing, 1);

  // 故障报告同样零内容泄漏，坏条目不毁批次。
  const flat = JSON.stringify(report);
  for (const secret of ['闯关奖励', '第一关', 'ghost-fig', '好的回答', '看说明.md', '最后收口', '重复键',
    '参考值说明', '查看关卡', '先看关卡提示', 'figures/missing.png']) {
    assert.ok(!flat.includes(secret), '故障报告泄漏内容：' + secret);
  }
  for (const finding of report.findings) {
    assert.deepEqual(Object.keys(finding), ['id', 'slot', 'path', 'code', 'level']);
  }
});

test('卫生与隔离：非法 ID、恶意字段名、坏资产键不进报告，坏条目逐条隔离', () => {
  const good = cleanMultiItem();
  const nasty = {
    v: 2, id: 'syn-qc-hyg', subject: 'math',
    title: '卫生研习（2025 合成地区中考 第 23 题）', source: sourceOf('仅供本地验证'),
    stem: { text: '合成第十篇题干。', figures: 'bad' },
    ['坏\u0007键']: 'a\tb',
    model: { answer: { kind: 'choice', key: 'A', text: '参考十', options: [{ key: 'A', text: '甲项' }, { key: 'B', text: '乙项' }] },
      steps: [{ id: 's1', say: '一步。' }] },
  };
  const rawNasty = enc(nasty).toString('utf8');
  const rawGood = enc(good).toString('utf8');
  const report = qualityStagedManifest({
    schema: STAGE_SCHEMA,
    entries: [
      { id: 'syn-qc-hyg', raw: rawNasty, sha256: sha256(Buffer.from(rawNasty, 'utf8')) },
      { id: 'bad id!', raw: rawGood, sha256: sha256(Buffer.from(rawGood, 'utf8')) },
      null,
    ],
    assets: { 'x\ny.png': '!!!' },
  }, { 'syn-qc-hyg': sha256(Buffer.from(rawNasty, 'utf8')) });
  assert.ok(has(report, { id: 'syn-qc-hyg', path: 'stem.figures', code: 'E-SCHEMA' }), '非数组题图按结构致命且不抛');
  assert.ok(has(report, { id: 'syn-qc-hyg', path: '[field]', code: 'E-CTRL-CHAR' }), '非法字段名以占位报出');
  assert.equal(report.findings.filter(f => f.code === 'E-ENTRY-FIELDS').length, 2);
  assert.ok(has(report, { id: null, path: 'assets', code: 'E-ASSET-BASE64' }));
  const flat = JSON.stringify(report);
  for (const secret of ['bad id!', 'x\ny.png', '坏\u0007键', 'a\tb']) {
    assert.ok(!flat.includes(secret), '卫生报告泄漏：' + JSON.stringify(secret));
  }
  assert.ok(report.items.some(i => i.id === 'syn-qc-hyg'), '坏条目隔离后其余件继续');
});

test('题干作者换行边界放行而正文中段换行拒绝，讲解步 LF 单列、制表仍致命', () => {
  const good = cleanStagesItem();
  good.stem.text = '第一行结尾。\n【图示】第二行开始。先猜一猜再连电路。合成题干第三篇。';
  const a = buildManifest([good]);
  const fine = qualityStagedManifest(a.manifest, a.expectedIndex);
  assert.equal(fine.findings.filter(f => f.id === good.id && (f.code === 'E-LINEBREAK' || f.code === 'E-CTRL-CHAR')).length, 0);
  const bad = cleanStagesItem();
  bad.stem.text = '第一行结尾。\nsecond line ascii 先猜一猜再连电路。';
  const b = buildManifest([bad]);
  const report = qualityStagedManifest(b.manifest, b.expectedIndex);
  assert.ok(has(report, { id: bad.id, path: 'stem.text', code: 'E-LINEBREAK', level: 'fatal' }));

  const sayItem = cleanStagesItem();
  sayItem.parts[0].model.steps[0].say = '讲解一行。\n讲解二行。';
  const c = buildManifest([sayItem]);
  const sayReport = qualityStagedManifest(c.manifest, c.expectedIndex);
  assert.ok(has(sayReport, { id: sayItem.id, path: 'parts[0].model.steps[0].say', code: 'W-SAY-LINEBREAK', level: 'review' }));
  assert.ok(!has(sayReport, { id: sayItem.id, path: 'parts[0].model.steps[0].say', code: 'E-CTRL-CHAR' }));
  const tabItem = cleanStagesItem();
  tabItem.parts[0].model.steps[0].say = '讲解一行。\t继续。';
  const d = buildManifest([tabItem]);
  const tabReport = qualityStagedManifest(d.manifest, d.expectedIndex);
  assert.ok(has(tabReport, { id: tabItem.id, path: 'parts[0].model.steps[0].say', code: 'E-CTRL-CHAR', level: 'fatal' }));
  assert.ok(!has(tabReport, { id: tabItem.id, path: 'parts[0].model.steps[0].say', code: 'W-SAY-LINEBREAK' }));
});

function cleanStageBase() {
  const exam = '2025 合成地区中考 第 26 题';
  return {
    v: 2, id: 'syn-qc-stage2', subject: 'math',
    title: '数轴研习（' + exam + '）',
    source: { ...sourceOf('仅供本地验证'), exam },
    stem: { text: '先猜一猜，再看数轴。合成题干第四篇。' },
    model: {
      answer: { kind: 'value', expr: '2', text: '参考数值二', input: { kind: 'expr', tol: 0 } },
      steps: [{ id: 's1', say: '按数轴读数。' }],
    },
  };
}

const goodStage = [{ body: { text: '先试一试再读数。' } }];
const answerStage = [{ body: { text: '读完对答案。' } }];

test('一级 stages 与嵌套 stem.stages 独立核验：双写不遮蔽、路径区分、计数相加、缺省只报一次', () => {
  const run = mutate => {
    const item = cleanStageBase();
    mutate(item);
    const built = buildManifest([item]);
    const report = qualityStagedManifest(built.manifest, built.expectedIndex);
    return { report, item, rec: report.items.find(i => i.id === item.id) };
  };
  const stageFindings = (report, id) => report.findings.filter(f => f.id === id &&
    (f.path.startsWith('stages') || f.path.startsWith('stem.stages') || f.code === 'W-STAGE-ABSENT'));

  // 仅一级：清白无诊断、不报缺席、计一段。
  const onlyTop = run(it => { it.stages = structuredClone(goodStage); });
  assert.deepEqual(stageFindings(onlyTop.report, onlyTop.item.id), []);
  assert.equal(onlyTop.rec.counts.stages, 1);
  assert.equal(onlyTop.report.counts.stages, 1);
  assert.equal(onlyTop.report.counts.skipped.stagesAbsent, 0);

  // 仅嵌套：路径全部落在 stem.stages 前缀，一级 stages[0] 不误报。
  const onlyStem = run(it => { it.stem.stages = structuredClone(goodStage); });
  assert.deepEqual(stageFindings(onlyStem.report, onlyStem.item.id), []);
  assert.equal(onlyStem.rec.counts.stages, 1);

  // 双写清白：两键相加计两段，不报缺席。
  const both = run(it => {
    it.stages = structuredClone(goodStage);
    it.stem.stages = structuredClone(goodStage);
  });
  assert.deepEqual(stageFindings(both.report, both.item.id), []);
  assert.equal(both.rec.counts.stages, 2);
  assert.equal(both.report.counts.stages, 2);

  // 双写一坏一好：坏键不被好键遮蔽，好键不误报；对答案各归各路径。
  const topBad = run(it => {
    it.stages = structuredClone(answerStage);
    it.stem.stages = structuredClone(goodStage);
  });
  assert.ok(has(topBad.report, { id: topBad.item.id, path: 'stages[0]', code: 'E-STAGE-ANSWER', level: 'fatal' }));
  assert.ok(!has(topBad.report, { id: topBad.item.id, path: 'stem.stages[0]', code: 'E-STAGE-ANSWER' }));
  assert.ok(!has(topBad.report, { id: topBad.item.id, path: 'stem.stages[0]', code: 'W-STAGE-INVITATION' }));
  assert.equal(topBad.rec.counts.stages, 2);
  const stemBad = run(it => {
    it.stages = structuredClone(goodStage);
    it.stem.stages = structuredClone(answerStage);
  });
  assert.ok(has(stemBad.report, { id: stemBad.item.id, path: 'stem.stages[0]', code: 'E-STAGE-ANSWER', level: 'fatal' }));
  assert.ok(!has(stemBad.report, { id: stemBad.item.id, path: 'stages[0]', code: 'E-STAGE-ANSWER' }));

  // 两键同坏：各自独立报出，互不吞没。
  const bothBad = run(it => {
    it.stages = structuredClone(answerStage);
    it.stem.stages = structuredClone(answerStage);
  });
  assert.ok(has(bothBad.report, { id: bothBad.item.id, path: 'stages[0]', code: 'E-STAGE-ANSWER' }));
  assert.ok(has(bothBad.report, { id: bothBad.item.id, path: 'stem.stages[0]', code: 'E-STAGE-ANSWER' }));

  // 非数组按具体路径报 E-SCHEMA，键间互不影响，且任一键在场不报缺席。
  const shapes = run(it => {
    it.stages = null;
    it.stem.stages = 'bad';
  });
  assert.ok(has(shapes.report, { id: shapes.item.id, path: 'stages', code: 'E-SCHEMA', level: 'fatal' }));
  assert.ok(has(shapes.report, { id: shapes.item.id, path: 'stem.stages', code: 'E-SCHEMA', level: 'fatal' }));
  assert.ok(!has(shapes.report, { id: shapes.item.id, code: 'W-STAGE-ABSENT' }));
  assert.equal(shapes.rec.counts.stages, 0);
  // 空数组按对应键路径报 E-PROSE-EMPTY，另一键正常不误报。
  const emptyTop = run(it => {
    it.stages = [];
    it.stem.stages = structuredClone(goodStage);
  });
  assert.ok(has(emptyTop.report, { id: emptyTop.item.id, path: 'stages[0].body.text', code: 'E-PROSE-EMPTY', level: 'fatal' }));
  assert.ok(!has(emptyTop.report, { id: emptyTop.item.id, path: 'stem.stages[0].body.text', code: 'E-PROSE-EMPTY' }));
  assert.equal(emptyTop.rec.counts.stages, 1);
  const emptyStem = run(it => {
    it.stages = structuredClone(goodStage);
    it.stem.stages = [];
  });
  assert.ok(has(emptyStem.report, { id: emptyStem.item.id, path: 'stem.stages[0].body.text', code: 'E-PROSE-EMPTY', level: 'fatal' }));
  assert.ok(!has(emptyStem.report, { id: emptyStem.item.id, path: 'stages[0].body.text', code: 'E-PROSE-EMPTY' }));

  // 首段无邀请句：邀请句需复核按所在键路径单列，不串位（题干本身不含邀请词以隔离来源）。
  const noInvite = run(it => {
    it.stem.text = '看数轴填数。合成题干第四篇。';
    it.stages = [{ body: { text: '直接填数。' } }];
  });
  assert.ok(has(noInvite.report, { id: noInvite.item.id, path: 'stages[0]', code: 'W-STAGE-INVITATION', level: 'review' }));
  assert.ok(!has(noInvite.report, { id: noInvite.item.id, path: 'stem.stages[0]', code: 'W-STAGE-INVITATION' }));

  // 两键均缺省：恰好一条 W-STAGE-ABSENT、skipped.stagesAbsent 恰加一次。
  const absent = run(() => {});
  const absentHits = absent.report.findings.filter(f => f.id === absent.item.id && f.code === 'W-STAGE-ABSENT');
  assert.equal(absentHits.length, 1);
  assert.equal(absentHits[0].path, 'stem.stages');
  assert.equal(absentHits[0].level, 'review');
  assert.equal(absent.report.counts.skipped.stagesAbsent, 1);
  assert.equal(absent.rec.counts.stages, 0);
});

test('标题来源标签连续子串回归：完整与前后附注放行、断开与缺失需复核、题型词致命、来源内含真题不放宽', () => {
  const exam = '2025 合成地区中考真题 第 6 题';
  const runTitle = (title, examLabel = exam) => {
    const item = cleanStageBase();
    item.id = 'syn-qc-title';
    item.title = title;
    item.source = { ...sourceOf('仅供本地验证'), exam: examLabel };
    const built = buildManifest([item]);
    return qualityStagedManifest(built.manifest, built.expectedIndex)
      .findings.filter(f => f.id === item.id && (f.code === 'W-TITLE-SOURCE' || f.code === 'E-TITLE-EXAM-TYPE'));
  };

  // 完整连续子串：来源内含「真题」字样不触发，且标题词表沿用旧件口径不拦真题（与原创库差别）。
  assert.deepEqual(runTitle('数轴研习（' + exam + '）'), []);
  // 前后附注：标签被前后文夹持仍为连续子串，放行。
  assert.deepEqual(runTitle('中考演练：数轴研习（' + exam + '）课后回看'), []);
  // 断开：来源标签被拆断即报需复核。
  assert.ok(runTitle('数轴研习（2025 合成地区真题 第 6 题）').some(f => f.code === 'W-TITLE-SOURCE' && f.level === 'review'));
  // 缺失：标题不含来源标签报需复核。
  assert.ok(runTitle('数轴研习').some(f => f.code === 'W-TITLE-SOURCE' && f.level === 'review'));
  // 题型词：按致命报出，且不因标签在场而豁免。
  const examType = runTitle('选择题研习（' + exam + '）');
  assert.ok(examType.some(f => f.code === 'E-TITLE-EXAM-TYPE' && f.level === 'fatal'));
  assert.ok(!examType.some(f => f.code === 'W-TITLE-SOURCE'));
  // 题型词致命不改变来源标签复核的独立判定：标签缺失时两条并存。
  const bothTitle = runTitle('选择题研习');
  assert.ok(bothTitle.some(f => f.code === 'E-TITLE-EXAM-TYPE'));
  assert.ok(bothTitle.some(f => f.code === 'W-TITLE-SOURCE'));
  // 主题词表不含题型词时不误报（题型词表沿用旧件口径）。
  assert.ok(runTitle('数轴研习（合成测试）', '合成测试').every(f => f.code !== 'E-TITLE-EXAM-TYPE'));
});

// —— 独立原题署名登记（合成正反样例；不涉任何真实署名）——

function noAuthorItem(id, exam) {
  const examLabel = exam ?? '2025 合成地区中考 第 27 题';
  return {
    v: 2, id: id ?? 'syn-qc-attr', subject: 'math',
    title: '署名研习（' + examLabel + '）',
    source: { exam: examLabel, region: '合成地区', license: '仅供本地验证' },
    stem: { text: '合成署名题干。' },
    model: { answer: { kind: 'choice', key: 'A', text: '参考署名', options: [{ key: 'A', text: '甲项' }, { key: 'B', text: '乙项' }] },
      steps: [{ id: 's1', say: '一步。' }] },
  };
}

// 单件质检场景：条目带 slot 与可选 overrides，独立索引默认增强形式。
function attrRun(item, { slot: slotValue, entryExtra = {}, indexEntry, indexSlot } = {}) {
  const raw = enc(item).toString('utf8');
  const digest = sha256(Buffer.from(raw, 'utf8'));
  const slot = slotValue ?? 'math/2025/27';
  const index = indexEntry ?? { sha256: digest, slot: indexSlot ?? slot, historySha256: null };
  return qualityStagedManifest({
    schema: STAGE_SCHEMA,
    entries: [{ id: item.id, raw, sha256: digest, slot, ...entryExtra }],
    assets: {},
  }, { [item.id]: index });
}

test('增强索引可选 author：声明与预期有效配对且题位、内部 ID、摘要均无误时才补缺失作者', () => {
  const item = noAuthorItem();
  const digest = sha256(enc(item));
  const slot = 'math/2025/27';
  const attribution = { slot, id: item.id, sha256: digest, author: '登记署名戊' };
  const good = attrRun(item, { entryExtra: { attribution },
    indexEntry: { sha256: digest, slot, historySha256: null, author: '登记署名戊' } });
  assert.ok(!has(good, { id: item.id, code: 'E-SOURCE-FIELD', path: 'source.author' }), '配对核符后补缺失作者');
  assert.ok(!good.findings.some(f => f.id === item.id &&
    (f.code === 'E-ATTRIBUTION-FIELD' || f.code === 'E-ATTRIBUTION-PAIR' ||
      f.code === 'E-ATTRIBUTION-CONFLICT' || f.code === 'E-INDEX-FORMAT' || f.code === 'E-SLOT-MISMATCH')));
  assert.ok(!JSON.stringify(good).includes('登记署名戊'), '报告不含署名原文');

  // 无署名旧件与简略索引：照常核查，不补作者，保留原件缺作者诊断。
  const legacy = attrRun(item, { indexEntry: digest });
  assert.ok(has(legacy, { id: item.id, code: 'E-SOURCE-FIELD', path: 'source.author', level: 'fatal' }));
  assert.ok(!legacy.findings.some(f => f.id === item.id && f.code.startsWith('E-ATTRIBUTION')));

  // 简略索引无法核署名：声明在场即缺配对致命，且不补作者。
  const simple = attrRun(item, { entryExtra: { attribution }, indexEntry: digest });
  assert.ok(has(simple, { id: item.id, code: 'E-ATTRIBUTION-PAIR', path: 'expectedIndex.author', level: 'fatal' }));
  assert.ok(has(simple, { id: item.id, code: 'E-SOURCE-FIELD', path: 'source.author' }));

  // 增强索引缺 author：缺配对。
  const noExpect = attrRun(item, { entryExtra: { attribution },
    indexEntry: { sha256: digest, slot, historySha256: null } });
  assert.ok(has(noExpect, { id: item.id, code: 'E-ATTRIBUTION-PAIR', path: 'expectedIndex.author' }));
  assert.ok(has(noExpect, { id: item.id, code: 'E-SOURCE-FIELD', path: 'source.author' }));

  // 预期在场而声明缺失：缺配对。
  const noDecl = attrRun(item, { indexEntry: { sha256: digest, slot, historySha256: null, author: '登记署名戊' } });
  assert.ok(has(noDecl, { id: item.id, code: 'E-ATTRIBUTION-PAIR', path: 'attribution' }));
  assert.ok(has(noDecl, { id: item.id, code: 'E-SOURCE-FIELD', path: 'source.author' }));

  // 两侧署名值不一致：缺配对。
  const mismatch = attrRun(item, { entryExtra: { attribution },
    indexEntry: { sha256: digest, slot, historySha256: null, author: '登记署名己' } });
  assert.ok(has(mismatch, { id: item.id, code: 'E-ATTRIBUTION-PAIR', path: 'expectedIndex.author' }));
  assert.ok(has(mismatch, { id: item.id, code: 'E-SOURCE-FIELD', path: 'source.author' }));

  // 索引 author 值非法：E-INDEX-FORMAT 单列。
  const badIndexAuthor = attrRun(item, {
    indexEntry: { sha256: digest, slot, historySha256: null, author: '\u200B\u200B' } });
  assert.ok(has(badIndexAuthor, { id: item.id, code: 'E-INDEX-FORMAT', path: 'expectedIndex.author' }));
});

test('署名配对要求独立预期题位有效非空且与实际题位相同：null、非法或错位均致命且不补作者', () => {
  const item = noAuthorItem();
  const digest = sha256(enc(item));
  const slot = 'math/2025/27';
  const attribution = { slot, id: item.id, sha256: digest, author: '登记署名庚' };
  const indexAuthor = '登记署名庚';

  // 预期索引 slot 为 null：此前无任何错配诊断仍补署名，现按缺配对致命报出。
  const nullSlot = attrRun(item, { entryExtra: { attribution },
    indexEntry: { sha256: digest, slot: null, historySha256: null, author: indexAuthor } });
  assert.ok(has(nullSlot, { id: item.id, code: 'E-ATTRIBUTION-PAIR', path: 'expectedIndex.slot', level: 'fatal' }));
  assert.ok(has(nullSlot, { id: item.id, code: 'E-SOURCE-FIELD', path: 'source.author' }), '预期题位缺失不补作者');
  assert.ok(!nullSlot.findings.some(f => f.id === item.id && f.code === 'E-SLOT-MISMATCH'));

  // 预期索引 slot 非法：索引格式致命之外，署名配对同样阻断。
  const badSlot = attrRun(item, { entryExtra: { attribution },
    indexEntry: { sha256: digest, slot: 'abc', historySha256: null, author: indexAuthor } });
  assert.ok(has(badSlot, { id: item.id, code: 'E-INDEX-FORMAT', path: 'expectedIndex.slot' }));
  assert.ok(has(badSlot, { id: item.id, code: 'E-ATTRIBUTION-PAIR', path: 'expectedIndex.slot' }));
  assert.ok(has(badSlot, { id: item.id, code: 'E-SOURCE-FIELD', path: 'source.author' }));

  // 预期索引 slot 与实际题位不同：既有 E-SLOT-MISMATCH 致命并阻断补作者。
  const diffSlot = attrRun(item, { entryExtra: { attribution },
    indexEntry: { sha256: digest, slot: 'math/2025/26', historySha256: null, author: indexAuthor } });
  assert.ok(has(diffSlot, { id: item.id, code: 'E-SLOT-MISMATCH', path: 'slot', level: 'fatal' }));
  assert.ok(has(diffSlot, { id: item.id, code: 'E-SOURCE-FIELD', path: 'source.author' }));
  assert.ok(!diffSlot.findings.some(f => f.id === item.id && f.code === 'E-ATTRIBUTION-PAIR'), '题位错配不级联缺配对');

  // 无署名旧索引（slot 为 null）兼容保持：不报任何署名配对诊断。
  const legacyNull = attrRun(item, { indexEntry: { sha256: digest, slot: null, historySha256: null } });
  assert.ok(!legacyNull.findings.some(f => f.id === item.id && f.code.startsWith('E-ATTRIBUTION')));
});

test('署名声明损坏逐字绑定：题位/标识/摘要错配、字段缺失或多余、author 非法与全不可见均致命且不补作者', () => {
  const item = noAuthorItem();
  const digest = sha256(enc(item));
  const slot = 'math/2025/27';
  const attribution = { slot, id: item.id, sha256: digest, author: '登记署名辛' };
  const cases = [
    { ...attribution, slot: 'math/2025/26' },
    { ...attribution, id: 'syn-other' },
    { ...attribution, sha256: 'a'.repeat(64) },
    { ...attribution, license: '多余字段' },
    { slot, id: item.id, sha256: digest },
    { ...attribution, author: ' 空白前导' },
    { ...attribution, author: '' },
    { ...attribution, author: 42 },
    { ...attribution, author: '坏\u0007甲' },
    { ...attribution, author: '坏\u0085甲' },
    { ...attribution, author: '行\u2028隔' },
    { ...attribution, author: '\u200B\u200B' },
    { ...attribution, author: '长'.repeat(65) },
    'not-object',
  ];
  for (const [i, bad] of cases.entries()) {
    const report = attrRun(item, { entryExtra: { attribution: bad },
      indexEntry: { sha256: digest, slot, historySha256: null, author: '登记署名辛' } });
    assert.ok(has(report, { id: item.id, code: 'E-ATTRIBUTION-FIELD', path: 'attribution', level: 'fatal' }), '用例 ' + i);
    assert.ok(has(report, { id: item.id, code: 'E-SOURCE-FIELD', path: 'source.author' }), '声明损坏不补作者 ' + i);
    assert.ok(!report.findings.some(f => f.id === item.id && f.code === 'E-ATTRIBUTION-PAIR'), '损坏不级联缺配对 ' + i);
    assert.ok(!JSON.stringify(report).includes('登记署名辛'), '报告不写署名原文 ' + i);
  }
});

test('原件作者冲突拒绝覆盖；摘要或题位错配与内部 id 不一致阻断补作者；缺许可仍报待核', () => {
  const withAuthor = noAuthorItem('syn-qc-attr-own');
  withAuthor.source.author = '原件作者';
  const digest = sha256(enc(withAuthor));
  const slot = 'math/2025/28';
  const run = (entryExtra, indexEntry) => attrRun(withAuthor, {
    slot, entryExtra, indexEntry: indexEntry ?? { sha256: digest, slot, historySha256: null, author: '原件作者' } });

  // 原件作者与登记一致：放行、不覆盖、无缺作者与署名诊断。
  const same = run({ attribution: { slot, id: withAuthor.id, sha256: digest, author: '原件作者' } });
  assert.ok(!same.findings.some(f => f.id === withAuthor.id &&
    (f.code.startsWith('E-ATTRIBUTION') || f.path === 'source.author')));
  // 原件作者与登记不同：冲突致命，不覆盖，保留原件作者在场口径。
  const diff = run({ attribution: { slot, id: withAuthor.id, sha256: digest, author: '登记作者壬' } },
    { sha256: digest, slot, historySha256: null, author: '登记作者壬' });
  assert.ok(has(diff, { id: withAuthor.id, code: 'E-ATTRIBUTION-CONFLICT', path: 'attribution', level: 'fatal' }));
  assert.ok(!has(diff, { id: withAuthor.id, code: 'E-SOURCE-FIELD', path: 'source.author' }), '原件作者在场不报缺失');

  // 摘要错配：声明绑定按实际摘要仍有效，但摘要未核符则不补作者、无署名配对诊断。
  const plain = noAuthorItem('syn-qc-attr-sha');
  const rawPlain = enc(plain).toString('utf8');
  const digestPlain = sha256(Buffer.from(rawPlain, 'utf8'));
  const shaMismatch = qualityStagedManifest({
    schema: STAGE_SCHEMA,
    entries: [{ id: plain.id, raw: rawPlain, sha256: digestPlain, slot: 'math/2025/29',
      attribution: { slot: 'math/2025/29', id: plain.id, sha256: digestPlain, author: '登记作者癸' } }],
    assets: {},
  }, { [plain.id]: { sha256: 'b'.repeat(64), slot: 'math/2025/29', historySha256: null, author: '登记作者癸' } });
  assert.ok(has(shaMismatch, { id: plain.id, code: 'E-SHA-MISMATCH', level: 'fatal' }));
  assert.ok(!shaMismatch.findings.some(f => f.id === plain.id && f.code.startsWith('E-ATTRIBUTION')));
  assert.ok(has(shaMismatch, { id: plain.id, code: 'E-SOURCE-FIELD', path: 'source.author' }), '摘要错配不补作者');

  // 内部 id 与条目标识不同：按旧规则只报 E-SCHEMA 并跳过，署名补缺额外限定内部 id 匹配。
  const foreignBody = { ...noAuthorItem('syn-qc-attr-real'), id: 'syn-qc-attr-real-inner' };
  const foreignRaw = enc(foreignBody).toString('utf8');
  const foreignDigest = sha256(Buffer.from(foreignRaw, 'utf8'));
  const foreignSlot = 'math/2025/31';
  const foreign = qualityStagedManifest({
    schema: STAGE_SCHEMA,
    entries: [{ id: 'syn-qc-attr-real', raw: foreignRaw, sha256: foreignDigest, slot: foreignSlot,
      attribution: { slot: foreignSlot, id: 'syn-qc-attr-real', sha256: foreignDigest, author: '登记作者丑' } }],
    assets: {},
  }, { 'syn-qc-attr-real': { sha256: foreignDigest, slot: foreignSlot, historySha256: null, author: '登记作者丑' } });
  assert.ok(has(foreign, { id: 'syn-qc-attr-real', code: 'E-SCHEMA', path: 'v/id', level: 'fatal' }), '旧 E-SCHEMA 跳过规则不变');
  assert.ok(!foreign.findings.some(f => f.id === 'syn-qc-attr-real' && f.code.startsWith('E-ATTRIBUTION')), '内部 id 不一致不报署名错配');
  assert.ok(!has(foreign, { id: 'syn-qc-attr-real', code: 'E-SOURCE-FIELD', path: 'source.author' }), '跳过件不进入来源检查');

  // 缺许可仍报 E-LICENSE-MISSING 且待核，署名补充不改变许可口径。
  const noLicense = noAuthorItem('syn-qc-attr-lic');
  delete noLicense.source.license;
  const rawL = enc(noLicense).toString('utf8');
  const digestL = sha256(Buffer.from(rawL, 'utf8'));
  const licSlot = 'math/2025/30';
  const licReport = qualityStagedManifest({
    schema: STAGE_SCHEMA,
    entries: [{ id: noLicense.id, raw: rawL, sha256: digestL, slot: licSlot,
      attribution: { slot: licSlot, id: noLicense.id, sha256: digestL, author: '登记作者子' } }],
    assets: {},
  }, { [noLicense.id]: { sha256: digestL, slot: licSlot, historySha256: null, author: '登记作者子' } });
  assert.ok(has(licReport, { id: noLicense.id, code: 'E-LICENSE-MISSING', path: 'source.license', level: 'fatal' }));
  assert.ok(licReport.counts.licensePending >= 1, '缺许可亦计入待核');
  assert.ok(!has(licReport, { id: noLicense.id, code: 'E-SOURCE-FIELD', path: 'source.author' }), '署名补充独立于许可');
});

test('署名声明损坏隔离：非法对象不破坏其余件检查，入参清单不被修改', () => {
  const good = cleanMultiItem();
  const bad = noAuthorItem('syn-qc-attr-iso');
  const rawGood = enc(good).toString('utf8');
  const rawBad = enc(bad).toString('utf8');
  const goodDigest = sha256(Buffer.from(rawGood, 'utf8'));
  const badDigest = sha256(Buffer.from(rawBad, 'utf8'));
  const manifest = {
    schema: STAGE_SCHEMA,
    entries: [
      { id: bad.id, raw: rawBad, sha256: badDigest, slot: 'math/2025/32',
        attribution: { slot: 'math/2025/32', id: bad.id, sha256: badDigest, author: ' 损坏署名' } },
      { id: good.id, raw: rawGood, sha256: goodDigest, slot: 'math/2025/3' },
    ],
    assets: { 'figures/one.png': Buffer.from('png-bytes').toString('base64') },
  };
  const before = JSON.stringify(manifest);
  const report = qualityStagedManifest(manifest, {
    [bad.id]: { sha256: badDigest, slot: 'math/2025/32', historySha256: null, author: '登记署名丑' },
    [good.id]: goodDigest,
  });
  assert.ok(has(report, { id: bad.id, code: 'E-ATTRIBUTION-FIELD', path: 'attribution', level: 'fatal' }));
  const goodRec = report.items.find(i => i.id === good.id);
  assert.ok(goodRec, '其余件照常检查');
  assert.equal(goodRec.fatal, 0);
  assert.equal(JSON.stringify(manifest), before, '入参清单不被修改');
  const flat = JSON.stringify(report);
  assert.ok(!flat.includes('登记署名丑') && !flat.includes('损坏署名'), '报告不含署名原文');
});

test('科学记数法模式质检：目标非正安全整数与同开读数按致命报出，规范件不误报', () => {
  const sci = (expr, input, id) => ({
    v: 2, id, subject: 'math', title: '科学记数法研习（' + EXAM + '）',
    source: sourceOf('仅供本地验证'),
    stem: { text: '合成科学记数法题干。' },
    parts: [{ id: 'p1', label: '（1）', ask: '换算填写。', model: {
      answer: { kind: 'value', expr, text: '参考数值说明',
        input: { kind: 'expr', tol: 0, ...input } },
      steps: [{ id: 's1', say: '按科学记数法填写。' }] } }],
  });
  const items = [
    sci('5600', { scientificNotation: true }, 'syn-qc-sci-ok'),
    sci('5.6', { scientificNotation: true }, 'syn-qc-sci-frac'),
    sci('-4', { scientificNotation: true }, 'syn-qc-sci-neg'),
    sci('0', { scientificNotation: true }, 'syn-qc-sci-zero'),
    sci('10^300', { scientificNotation: true }, 'syn-qc-sci-huge'),
    sci('5600', { scientificNotation: true, literalReading: true }, 'syn-qc-sci-both'),
    sci('3.5', { literalReading: true }, 'syn-qc-sci-literal'),
    sci('5600', { scientificNotation: 'true' }, 'syn-qc-sci-fake'),
  ];
  const { manifest, expectedIndex } = buildManifest(items);
  const report = qualityStagedManifest(manifest, expectedIndex);
  assert.ok(has(report, { id: 'syn-qc-sci-frac', path: 'parts[0].model.answer.expr', code: 'E-SCI-TARGET', level: 'fatal' }));
  assert.ok(has(report, { id: 'syn-qc-sci-neg', code: 'E-SCI-TARGET', level: 'fatal' }));
  assert.ok(has(report, { id: 'syn-qc-sci-zero', code: 'E-SCI-TARGET', level: 'fatal' }));
  assert.ok(has(report, { id: 'syn-qc-sci-huge', code: 'E-SCI-TARGET', level: 'fatal' }));
  assert.ok(has(report, { id: 'syn-qc-sci-both', path: 'parts[0].model.answer.input.scientificNotation',
    code: 'E-SCI-CONFLICT', level: 'fatal' }));
  assert.ok(!has(report, { id: 'syn-qc-sci-literal', code: 'E-SCI-CONFLICT' }), '未开启科学记数法不报冲突');
  assert.ok(!has(report, { id: 'syn-qc-sci-fake', code: 'E-SCI-TARGET' })
    && !has(report, { id: 'syn-qc-sci-fake', code: 'E-SCI-CONFLICT' }), '伪真标记不启用模式');
  for (const id of ['syn-qc-sci-ok', 'syn-qc-sci-literal']) {
    const rec = report.items.find(i => i.id === id);
    assert.ok(rec, '规范件照常检查');
    assert.equal(rec.fatal, 0, id + ' 不误报致命');
  }
  assert.ok(!report.findings.some(f => ['syn-qc-sci-ok', 'syn-qc-sci-literal'].includes(f.id)
    && f.code.startsWith('E-SCI')), '规范件不报科学记数法诊断');
  assert.ok(JSON.stringify(APPLICABILITY.scientificNotation).includes('literalReading'), '适用性说明随报告返回');
});

test('exactRational 模式质检：坏目标与判据同开按字段致命报出，规范件不误报', () => {
  const rat = (expr, input, id) => ({
    v: 2, id, subject: 'math', title: '有理数研习（' + EXAM + '）',
    source: sourceOf('仅供本地验证'),
    stem: { text: '合成有理数题干。' },
    parts: [{ id: 'p1', label: '（1）', ask: '用精确值作答。', model: {
      answer: { kind: 'value', expr, text: '参考数值说明',
        input: { kind: 'expr', tol: 0, placeholder: '填写精确值', ...input } },
      steps: [{ id: 's1', say: '按精确值作答。' }] } }],
  });
  const items = [
    rat('7/8', { exactRational: true }, 'syn-qc-rat-ok'),
    rat('-7/8', { exactRational: true }, 'syn-qc-rat-neg'),
    rat('4/2', { exactRational: true }, 'syn-qc-rat-unreduced'),
    rat('8.2', { exactRational: true }, 'syn-qc-rat-decimal'),
    rat('3+1', { exactRational: true }, 'syn-qc-rat-sum'),
    rat('3/0', { exactRational: true }, 'syn-qc-rat-zerodiv'),
    rat('7/8', { exactRational: true, literalReading: true }, 'syn-qc-rat-literal'),
    rat('7/8', { exactRational: true, exact: true }, 'syn-qc-rat-exact'),
    rat('7/8', { exactRational: true, noDecimalLiterals: true }, 'syn-qc-rat-nodec'),
    rat('7/8', { exactRational: true, scientificNotation: true }, 'syn-qc-rat-sci'),
    rat('7/8', { exactRational: 'true' }, 'syn-qc-rat-fake'),
  ];
  const { manifest, expectedIndex } = buildManifest(items);
  const report = qualityStagedManifest(manifest, expectedIndex);
  for (const id of ['syn-qc-rat-decimal', 'syn-qc-rat-sum', 'syn-qc-rat-zerodiv']) {
    assert.ok(has(report, { id, path: 'parts[0].model.answer.expr', code: 'E-RATIONAL-TARGET', level: 'fatal' }), id);
  }
  for (const id of ['syn-qc-rat-literal', 'syn-qc-rat-exact', 'syn-qc-rat-nodec', 'syn-qc-rat-sci']) {
    assert.ok(has(report, { id, path: 'parts[0].model.answer.input.exactRational', code: 'E-RATIONAL-CONFLICT', level: 'fatal' }), id);
  }
  assert.ok(!has(report, { id: 'syn-qc-rat-fake', code: 'E-RATIONAL-TARGET' })
    && !has(report, { id: 'syn-qc-rat-fake', code: 'E-RATIONAL-CONFLICT' }), '伪真标记不启用模式');
  for (const id of ['syn-qc-rat-ok', 'syn-qc-rat-neg', 'syn-qc-rat-unreduced']) {
    const rec = report.items.find(i => i.id === id);
    assert.ok(rec, '规范件照常检查');
    assert.equal(rec.fatal, 0, id + ' 不误报致命');
  }
  assert.ok(!report.findings.some(f => ['syn-qc-rat-ok', 'syn-qc-rat-neg', 'syn-qc-rat-unreduced'].includes(f.id)
    && f.code.startsWith('E-RATIONAL')), '规范件不报 exactRational 诊断');
  assert.ok(JSON.stringify(APPLICABILITY.exactRational).includes('literalReading'), '适用性说明随报告返回');
});

test('exactRational 超 1024 字符或系数界目标质检按 expr 字段致命，界内不误报', () => {
  const rat = (expr, id) => ({
    v: 2, id, subject: 'math', title: '有理数研习（' + EXAM + '）',
    source: sourceOf('仅供本地验证'),
    stem: { text: '合成有理数题干。' },
    parts: [{ id: 'p1', label: '（1）', ask: '用精确值作答。', model: {
      answer: { kind: 'value', expr, text: '参考数值说明',
        input: { kind: 'expr', tol: 0, placeholder: '填写精确值', exactRational: true } },
      steps: [{ id: 's1', say: '按精确值作答。' }] } }],
  });
  const long = '1/' + '0'.repeat(1022) + '2';
  assert.equal(long.length, 1025);
  assert.equal(BigInt('9'.repeat(617)), 10n ** 617n - 1n);
  const items = [
    rat('1/' + '9'.repeat(616), 'syn-qc-rat-edge-ok'),
    rat('1/2', 'syn-qc-rat-plain-ok'),
    rat(long, 'syn-qc-rat-long'),
    rat('1/' + '9'.repeat(617), 'syn-qc-rat-den-big'),
    rat('1/' + '9'.repeat(620), 'syn-qc-rat-den-bigger'),
    rat('9'.repeat(617) + '/1', 'syn-qc-rat-num-big'),
  ];
  const { manifest, expectedIndex } = buildManifest(items);
  const report = qualityStagedManifest(manifest, expectedIndex);
  for (const id of ['syn-qc-rat-long', 'syn-qc-rat-den-big', 'syn-qc-rat-den-bigger', 'syn-qc-rat-num-big']) {
    assert.ok(has(report, { id, path: 'parts[0].model.answer.expr', code: 'E-RATIONAL-TARGET', level: 'fatal' }), id);
  }
  for (const id of ['syn-qc-rat-edge-ok', 'syn-qc-rat-plain-ok']) {
    assert.ok(!has(report, { id, code: 'E-RATIONAL-TARGET' }), id + ' 界内不误报');
  }
});
