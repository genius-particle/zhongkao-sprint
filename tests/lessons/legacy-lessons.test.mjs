import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  importLegacyLessons, LEGACY_LESSON_POLICY, LessonImportError, clientViewHasForbiddenKeys,
  validateAttribution, validAttributionAuthor,
} from '../../shared/lessons/legacy-lessons.mjs';
import { checkItem } from '../../catalog/quality.mjs';
import { collectItems } from '../../scripts/release/lib.mjs';
import { frame } from '../../shared/board.mjs';
import { createLessonRuntime } from '../../shared/lessons/lesson-runtime.mjs';

const sha256 = buf => createHash('sha256').update(buf).digest('hex');
const enc = obj => Buffer.from(JSON.stringify(obj), 'utf8');

function synthItem({ id, title = '合成主题', subject = 'math', parts, model, shared, figures = [], exam = '2025 合成地区中考 第 3 题' }) {
  return {
    v: 2, id, subject, title,
    source: { exam, region: '合成地区', author: '合成作者', license: '合成许可署名原文', books: ['8-down'] },
    knowledge_points: [{ id: 'syn_kp', why: '合成依据' }],
    stem: { text: '合成题干 ' + id, figures },
    ...(shared ? { shared } : {}),
    ...(parts ? { parts } : { model: model ?? { answer: { kind: 'choice', key: 'A', options: [{ key: 'A', text: '甲' }, { key: 'B', text: '乙' }] }, steps: [{ id: 's1', say: '合成解析 ' + id }] } }),
  };
}

const rawOf = items => Object.fromEntries(items.map(it => [it.id, enc(it)]));
const hashesOf = raw => Object.fromEntries(Object.entries(raw).map(([k, b]) => [k, sha256(b)]));
const importSafe = (raw, extra = {}) => importLegacyLessons({ rawById: raw, expectedSha256: hashesOf(raw), ...extra });

test('双开精确值拒绝排版命令隐藏内容，只保留末尾的常用单位', () => {
  const id = 'syn-exact-layout';
  const strict = { exact: true, noDecimalLiterals: true };
  const cases = [
    ['pi/7', strict], ['sqrt(5)', strict], ['3/7', strict], ['42', strict],
    ['42', {}], ['42', { exact: true }], ['42', { noDecimalLiterals: true }],
    ['42', { ...strict, literalReading: true }], ['42', { ...strict, scientificNotation: true }],
  ];
  const parts = cases.map(([expr, input], i) => ({
    id: 'p' + i, label: '分问' + i, ask: '求值',
    model: { answer: { kind: 'value', expr, input }, steps: [{ id: 's', say: '合成步骤' }] },
  }));
  const store = importSafe(rawOf([synthItem({ id, parts })]));
  const grade = (i, given) => store.grade(id, 'p' + i, given);
  for (const [i, given] of [
    [0, 'pi/7\\text{+1}'], [0, 'pi\\mathrm  { x }/7'], [1, 'sqrt(5)\\mathrm{0}'],
    [2, '3/7\\text\t{\\times2}'], [2, '3/7\\te\\leftxt{pi}'], [3, '42\\math\\rightrm{/0}'],
    [3, '4\\text{kg}2'], [3, '42\\text{y}\\mathrm{kg}'], [3, '42\\text{kg+1}'],
    [3, '42\\text{k\\leftg}'], [3, '42\\ma\\rightthrm{kg}'],
    [3, '42\\mathrm{m^3+1}'], [3, '42\\text{\\mathrm{N}}'], [3, '42\\text{   }'],
  ]) assert.deepEqual(grade(i, given), { result: 'unreadable', reason: 'unparsed' }, given);
  for (const given of ['42\\text{N}', '42 \\mathrm { kg } ', '42\\mathrm{m^3}', '\\left(42\\right)\\text{cm^2}']) {
    assert.equal(grade(3, given).result, 'ok', given);
  }
  for (const i of [4, 5, 6]) assert.equal(grade(i, '42\\text{+1}').result, 'ok');
  assert.equal(grade(7, '42\\mathrm{kg}').result, 'unreadable');
  assert.equal(grade(8, '4.2*10^1\\text{N}').result, 'unreadable');
});

test('双开精确值按求值结果拒绝零的零次幂，保留非零底数的零次幂', () => {
  const id = 'syn-exact-zero-power';
  const strict = { exact: true, noDecimalLiterals: true };
  const parts = [strict, {}, { exact: true }, { noDecimalLiterals: true }].map((input, i) => ({
    id: 'p' + i, label: '分问' + i, ask: '求值',
    model: { answer: { kind: 'value', expr: '1', input }, steps: [{ id: 's', say: '合成步骤' }] },
  }));
  const store = importSafe(rawOf([synthItem({ id, parts })]));
  for (const given of [
    '0^0', '(-0)^(+0)', '(1-1)^(3-3)', 'sqrt(0)^(0/7)', '(1/2-2/4)^0',
    '(sqrt(8)-2*sqrt(2))^(sqrt(9)-3)', '1+0*(0^0)', '2^(0^0-1)',
    '2*0^0', '1.0*0^0', '2.00*((pi-pi)^0)', '2*(0.1+0.2-0.3)^(pi-pi)',
    '2+((0/7)^(-0.00))', 'sin(1)+0^0', 'max(2,abs((pi-pi)^(1-1)))',
    '2*(pi+2)*((sqrt(8)-2*sqrt(2))^0)', '3^((0^0)+1)',
    '2*(-(2)+2)^0', '2*0^(-(1)+1)', '2*((pi-pi)^(pi-pi))',
    '2*sqrt(pi-pi)^0', '2*((pi-pi)+0.0)^0', '2*((pi-pi)+pi-pi)^0',
  ]) assert.deepEqual(store.grade(id, 'p0', given), { result: 'unreadable', reason: 'unparsed' }, given);
  for (const given of [
    '2*2^0', '1.0*2^0', '2*sin(1)', '2*(pi+2)^0', '2*(1/10^100)^0',
    '2*(0.1+0.2-0.30000000000000001)^0', '2*0^(pi-pi+1)', '2*sqrt(2)^0',
    '2*0^(1/10^100)', '2*(sin(0))^0', '2*(pi-3141592653589793/10^15)^0',
  ]) assert.equal(store.grade(id, 'p0', given).result, 'wrong', given);
  for (const given of ['(-3)^0', '(1/7)^0', 'sqrt(2)^0', '(sqrt(3)-1)^(2-2)', '1+0^2']) {
    assert.equal(store.grade(id, 'p0', given).result, 'ok', given);
  }
  for (const wrap of [n => '+'.repeat(n) + '2', n => '('.repeat(n) + '2' + ')'.repeat(n)]) {
    const deep = wrap(65);
    for (const given of [deep + '+0^0', '0^0+' + deep, deep + '+1^0', deep + '+1.0^0']) {
      assert.deepEqual(store.grade(id, 'p0', given), { result: 'unreadable', reason: 'unparsed' }, given);
    }
    assert.equal(store.grade(id, 'p0', wrap(64) + '+1^0').result, 'wrong');
    assert.equal(store.grade(id, 'p0', deep + '+1').result, 'wrong');
    for (const key of ['p1', 'p2', 'p3']) assert.equal(store.grade(id, key, deep + '+0^0').result, 'wrong');
  }
  for (const key of ['p1', 'p2', 'p3']) {
    assert.equal(store.grade(id, key, '0^0').result, 'ok');
    assert.equal(store.grade(id, key, '2*0^0').result, 'wrong');
  }
});

test('双开精确值的幂检查按归一后的 1024 字符边界截断', () => {
  const id = 'syn-power-length';
  const parts = [{ exact: true, noDecimalLiterals: true }, {}, { exact: true }, { noDecimalLiterals: true }]
    .map((input, i) => ({
      id: 'p' + i, label: '分问' + i, ask: '求值',
      model: { answer: { kind: 'value', expr: '1', input }, steps: [{ id: 's', say: '合成步骤' }] },
    }));
  const store = importSafe(rawOf([synthItem({ id, parts })]));
  // 每个 √1+ 展开为 sqrt(1)+，127 项共 1016 字符，尾式分别占 8 和 9 字符。
  const prefix = '√1+'.repeat(127);
  assert.equal(store.grade(id, 'p0', prefix + '123456^0').result, 'wrong');
  const over = prefix + '1234567^0';
  for (const given of [over, '√1+'.repeat(128) + '0^0', '0^0+' + prefix + '12345']) {
    assert.deepEqual(store.grade(id, 'p0', given), { result: 'unreadable', reason: 'unparsed' });
  }
  assert.equal(store.grade(id, 'p0', prefix + '123456789').result, 'wrong');
  for (const key of ['p1', 'p2', 'p3']) assert.equal(store.grade(id, key, over).result, 'wrong');
});

test('精确圆周率只扩展双开且目标是非零有理倍数的旧件', () => {
  const id = 'syn-pi-exact';
  const strict = { exact: true, noDecimalLiterals: true };
  const cases = [
    ['4*pi'], ['pi/6'], ['arc'], ['pi-pi'], ['pi+1'], ['sqrt(3)'], ['4'],
    ['4*pi', {}], ['4*pi', { exact: true }], ['4*pi', { noDecimalLiterals: true }],
    ['4*pi', { exact: 'true', noDecimalLiterals: true }],
    ['3.25', { ...strict, literalReading: true }],
    ['4200', { ...strict, scientificNotation: true }],
  ];
  const parts = cases.map(([expr, input = strict], i) => ({
    id: 'p' + i, label: '分问' + i, ask: '求值',
    model: { answer: { kind: 'value', expr, input, tol: 1e-6 }, steps: [{ id: 's', say: '合成步骤' }] },
  }));
  parts.push({
    id: 'text', label: '文字', ask: '填写',
    model: { answer: { kind: 'text', accept: ['4.0'], input: strict }, steps: [{ id: 's', say: '合成步骤' }] },
  });
  const shared = { defs: [{ id: 'arc', expr: '-17*pi/23' }] };
  const store = importSafe(rawOf([synthItem({ id, parts, shared })]));
  const grade = (i, given) => store.grade(id, 'p' + i, given);
  for (const i of [7, 8, 9, 10]) assert.equal(grade(i, String(4 * Math.PI)).result, 'ok');
  assert.equal(grade(11, '3.25').result, 'ok');
  assert.equal(grade(12, '4.2*10^3').result, 'ok');
  assert.equal(store.grade(id, 'text', '4.0').result, 'ok');
  for (const [i, given] of [
    [0, 'pi*4'], [0, '(-pi)*(-8)/2'], [0, '6*pi-(3*pi-pi)'], [0, 'pi/(1/4)'],
    [1, 'pi/2/3'], [1, '(2/12)*pi'], [1, 'pi/3-pi/6'], [2, '-(34*pi)/46'],
    [0, '4\\pi'], [1, '\\frac{\\pi}{6}'], [0, 'abs(-4*pi)'], [0, '(-2)^2*pi'],
    [5, 'sqrt(12)/2'], [6, '8/2'],
  ]) assert.equal(grade(i, given).result, 'ok', given);
  for (const given of ['4.0*pi', '12566370614359173/10^15', '4*pi-pi/10^18']) {
    assert.deepEqual(grade(0, given), { result: 'wrong', reason: 'approx' }, given);
  }
  assert.equal(grade(0, '-4*pi').result, 'wrong');
  for (const [i, given] of [
    [0, '4*pi+1/10^18'], [0, '4*pi+sqrt(3)/10^18'], [0, '4*pi*pi/pi'],
    [0, '4*pi/(2-2)'], [0, '('.repeat(70) + '4*pi' + ')'.repeat(70)],
    [0, '4*pi*((1001/1000)^308)/((1001/1000)^308)'], [0, '4*pi+sin(0)'],
    [0, '4*pi+' + '0'.repeat(1024)], [0, '4*pi*1^999999'],
    [3, '0'], [4, 'pi+1'], [5, 'sqrt(3)+pi-pi'], [6, '4+pi-pi'],
  ]) assert.equal(grade(i, given).result, 'unreadable', given);
});

test('仅显式读数 value 公开布尔标记，不公开判分配置或目标', () => {
  const id = 'syn-reading-view';
  const parts = [
    ['value', true], ['value', 'true'], ['value', false], ['value'], ['symbolic', true], ['text', true],
  ].map(([kind, literalReading], i) => ({
    id: 'p' + i, label: '分问' + i, ask: '填写',
    model: {
      answer: { kind, expr: '375', var: 'x', accept: ['保密文本'], text: '保密答案',
        input: { literalReading, fullwidthNumber: true, tol: 0, placeholder: '请填写', extra: '保密设置' } },
      steps: [{ id: 's', say: '保密讲解' }],
    },
  }));
  const store = importSafe(rawOf([synthItem({ id, parts })]));
  const locked = store.clientQuestion(id);
  assert.equal(locked.parts[0].literalReading, true);
  for (const p of locked.parts.slice(1)) assert.ok(!Object.hasOwn(p, 'literalReading'));
  assert.equal(clientViewHasForbiddenKeys(locked), false);
  assert.doesNotMatch(JSON.stringify(locked.parts), /保密|375|fullwidthNumber|"tol"|"input"/);
});

test('仅显式科学记数法 value 公开单布尔标记，与读数同开明确拒绝', () => {
  const id = 'syn-sci-view';
  const parts = [
    ['value', true], ['value', 'true'], ['value', false], ['value'], ['symbolic', true], ['text', true],
  ].map(([kind, scientificNotation], i) => ({
    id: 'p' + i, label: '分问' + i, ask: '填写',
    model: {
      answer: { kind, expr: '56*100', var: 'x', accept: ['保密文本'], text: '保密答案',
        input: { scientificNotation, literalReading: false, tol: 0, placeholder: '请填写', extra: '保密设置' } },
      steps: [{ id: 's', say: '保密讲解' }],
    },
  }));
  const store = importSafe(rawOf([synthItem({ id, parts })]));
  const locked = store.clientQuestion(id);
  assert.equal(locked.parts[0].scientificNotation, true);
  for (const p of locked.parts.slice(1)) assert.ok(!Object.hasOwn(p, 'scientificNotation'));
  assert.equal(clientViewHasForbiddenKeys(locked), false);
  assert.doesNotMatch(JSON.stringify(locked.parts), /保密|5600|56\*100|fullwidthNumber|literalReading|"tol"|"input"/);
  const conflict = synthItem({ id: 'syn-sci-conflict', parts: [{
    id: 'p1', label: '（1）', ask: '填写',
    model: { answer: { kind: 'value', expr: '5600', text: '保密答案',
      input: { scientificNotation: true, literalReading: true } }, steps: [{ id: 's', say: '保密讲解' }] } }] });
  try {
    importSafe(rawOf([conflict]));
    assert.fail('与 literalReading 同开必须明确拒绝');
  } catch (err) {
    assert.ok(err instanceof LessonImportError);
    assert.equal(err.code, 'E_SCI_CONFLICT');
  }
});

test('科学记数法判分：规范形精确比对，原数与未规范系数判错，非法不可读，非正整数目标不判', () => {
  const id = 'syn-sci-grade';
  let sequence = 0;
  const sci = (expr, input = { scientificNotation: true }) => ({
    id: 'q' + sequence++, label: '分问' + sequence, ask: '换算填写',
    model: { answer: { kind: 'value', expr, input: { kind: 'number', tol: 0, ...input } },
      steps: [{ id: 's' + sequence, say: '合成讲解' }] },
  });
  const parts = [
    sci('5600'), sci('mass'), sci('9007199254740991'), sci('5'),
    sci('5.6'), sci('-4'), sci('0'), sci('10^300'),
    sci('5600', { scientificNotation: true, fullwidthNumber: true }),
    sci('5600', { scientificNotation: 'true', fullwidthNumber: true }),
    sci('5600', { scientificNotation: 1 }),
  ];
  const store = importSafe(rawOf([synthItem({ id, parts, shared: { defs: [{ id: 'mass', expr: '56*100' }] } })]));
  const grade = (i, given) => store.grade(id, 'q' + i, given);
  for (const given of ['5.6*10^3', '5.6×10^3', ' 5.6 × 10 ^ 3 ', '\t5.6*10^+3\n', '5.60*10^3',
    '05.6*10^3', '5.6*10^003', '5.600×10^3', '5.6*10^ 3']) {
    assert.deepEqual(grade(0, given), { result: 'ok', reason: 'ok' }, given);
  }
  for (const given of ['5600', '5600.0', '05600', '+5600', '-5600', '56*10^2', '560*10^1', '0.56*10^4',
    '10*10^3', '5.6*10^4', '5.6*10^2', '-5.6*10^3', '0*10^5', '0.0*10^3', '5.6*10^-3', '9.9*10^3',
    '1*10^5600']) {
    assert.equal(grade(0, given).result, 'wrong', given);
  }
  for (const given of ['', '   ', '6*7', '5.6*10^3kg', '42e2', '5.6*10³', '4 2', '56 00',
    '5.6 *10 3', '5.6**10^3', '5,600', '5.6*10^3.5', '(5.6)*10^3', '5.6*10^', '×10^3', '5.6E3',
    '5.6＊10^3', '5.6 x 10^3', '5.6*10^3.']) {
    assert.equal(grade(0, given).result, 'unreadable', given);
  }
  assert.equal(grade(1, '5.6*10^3').result, 'ok', '模型变量目标可判');
  assert.equal(grade(1, '5600').result, 'wrong', '变量目标下原数仍判错');
  assert.equal(grade(1, '5.6*10^4').result, 'wrong');
  assert.equal(grade(1, '6*7').result, 'unreadable');
  for (const given of ['9.007199254740991*10^15', '9.0071992547409910*10^15', '09.007199254740991*10^15']) {
    assert.equal(grade(2, given).result, 'ok', given);
  }
  for (const given of ['9.007199254740990*10^15', '9.007199254740992*10^15', '9.007199254740991*10^16',
    '9007199254740991', '9007199254740991.0', '9.007199254740991*10^999999999999999999999']) {
    assert.equal(grade(2, given).result, 'wrong', given);
  }
  for (const given of ['5*10^0', '5×10^0', '5.0*10^0', '05*10^0', '5*10^00', '5.000*10^0']) {
    assert.equal(grade(3, given).result, 'ok', given);
  }
  for (const given of ['5*10^1', '5*10^-1', '0.5*10^1', '50*10^-1', '5', '-5*10^0', '5.5*10^0']) {
    assert.equal(grade(3, given).result, 'wrong', given);
  }
  assert.equal(grade(4, '5.6*10^0').result, 'unreadable');
  assert.equal(grade(4, '5.6*10^0').reason, 'unsupported-target');
  assert.equal(grade(4, '6*7').reason, 'unparsed');
  for (const [i, given] of [[5, '4*10^0'], [6, '0*10^0'], [7, '1*10^300']]) {
    assert.deepEqual(grade(i, given), { result: 'unreadable', reason: 'unsupported-target' }, given);
  }
  assert.equal(grade(8, '５.６×１０^３').result, 'ok');
  assert.equal(grade(8, '５．６×１０^３').result, 'ok');
  assert.equal(grade(8, '５６００').result, 'wrong');
  assert.equal(grade(8, '４ ２').result, 'unreadable');
  for (const i of [9, 10]) {
    assert.equal(grade(i, '5600').result, 'ok', '伪真标记保持普通判分');
    assert.equal(grade(i, '5.6*10^3').result, 'ok');
    assert.equal(grade(i, '5601').result, 'wrong');
  }
  assert.equal(grade(9, '５．６×１０^３').result, 'ok', '全角旗标独立生效');
});

test('私有 exactRational 仅显式开启：冲突判据与坏目标装载按字段拒绝，合规整数分数放行', () => {
  const id = 'syn-rational-import';
  const spec = (input, expr = '7/8') => synthItem({ id, model: {
    answer: { kind: 'value', expr, input: { kind: 'expr', placeholder: '填写精确值', ...input } },
    steps: [{ id: 's', say: '合成讲解' }] } });
  for (const key of ['exact', 'noDecimalLiterals', 'literalReading', 'scientificNotation']) {
    let err;
    try { importSafe(rawOf([spec({ exactRational: true, [key]: true })])); } catch (e) { err = e; }
    assert.ok(err instanceof LessonImportError, key + ' 同开必须拒绝');
    assert.equal(err.code, 'E_RATIONAL_CONFLICT', key);
  }
  for (const expr of ['8.2', '3+1', '3/0', '0/0', '7', '7/-8', '7 /8', 'pi/2', 'sqrt(4)/2', '']) {
    let err;
    try { importSafe(rawOf([spec({ exactRational: true }, expr)])); } catch (e) { err = e; }
    assert.ok(err instanceof LessonImportError, JSON.stringify(expr) + ' 目标必须拒绝');
    assert.equal(err.code, 'E_RATIONAL_TARGET', expr);
  }
  for (const expr of ['7/8', '-7/8', '+7/8', '4/2', '0/2', '15/3', ' 1/2 ']) {
    assert.ok(importSafe(rawOf([spec({ exactRational: true }, expr)])), expr);
  }
  for (const flag of [false, 1, 'true', undefined]) {
    assert.ok(importSafe(rawOf([spec({ exactRational: flag })])), '非显式 true 不启用：' + String(flag));
  }
});

test('私有 exactRational 按十进制原文与分数精确判分，浮点舍尾判错可订正，拼接排版与超限不计次，字节与视图保全', () => {
  const pow10 = n => '1' + '0'.repeat(n);
  assert.equal(BigInt(pow10(17)), 10n ** 17n, '按指数生成 10 的 17 次方同值');
  const id = 'syn-rational-grade';
  const targets = [['7/8', '0.875'], ['-7/8', '-0.875'], ['4/2', '2.0'], ['0/2', '0.0'], ['15/3', '5.0']];
  const parts = targets.map(([expr], i) => ({
    id: 'p' + i, label: '分问' + i, ask: '用精确值作答',
    model: { answer: { kind: 'value', expr,
      input: { kind: 'expr', placeholder: '填写精确值', exactRational: true } },
      steps: [{ id: 's', say: '合成讲解' }] },
  }));
  const plain = [false, 1, 'true'].map((flag, j) => ({
    id: 'q' + j, label: '对照' + j, ask: '用精确值作答',
    model: { answer: { kind: 'value', expr: '7/8',
      input: { kind: 'expr', placeholder: '填写精确值', exactRational: flag } },
      steps: [{ id: 's', say: '合成讲解' }] },
  }));
  const bytes = enc(synthItem({ id, parts: [...parts, ...plain] }));
  const store = importSafe({ [id]: bytes });
  const grade = (key, given) => store.grade(id, key, given);
  const locked = store.clientQuestion(id);
  assert.ok(!JSON.stringify(locked).includes('exactRational'), '判据不下发');
  assert.equal(clientViewHasForbiddenKeys(locked), false);
  for (const [i, [expr, decimal]] of targets.entries()) {
    const e = '(' + expr + ')';
    for (const value of [expr, e + '*3/3', e + '*13/13', '(' + e + '+1)-1', expr + '+0/123456789',
      decimal, decimal + '000', decimal + '+0.2-0.1-0.1', '(' + decimal + ')/2*2',
      '(' + decimal + ')*0.2/0.2', '(' + decimal + ')/(5/10)*0.5',
      decimal.replace(/^(-?)/, '$100'), e + '+0.00000000000000001-1/' + pow10(17)]) {
      assert.equal(grade('p' + i, value).result, 'ok', expr + ' ← ' + value);
    }
    const [n, d] = expr.split('/').map(BigInt);
    for (const k of [1n, 3n, 10n ** 16n, 10n ** 35n]) {
      assert.equal(grade('p' + i, (n * k).toString() + '/' + (d * k).toString()).result, 'ok', '等值分数');
      assert.equal(grade('p' + i, (n * k + 1n).toString() + '/' + (d * k).toString()).result, 'wrong', '微偏分数');
      assert.equal(grade('p' + i, (n * k - 1n).toString() + '/' + (d * k).toString()).result, 'wrong', '微偏分数');
    }
    for (const value of [decimal + '000000000000000000000001', decimal + '00000000000000001',
      decimal + '+1/10000000', decimal + '+1/1000000000000000000', e + '-1/9007199254740993',
      e + '+0.1+0.2-0.30000000000000001', decimal + '0'.repeat(78) + '1', '(' + decimal + ')+1']) {
      assert.equal(grade('p' + i, value).result, 'wrong', expr + ' ← ' + value);
    }
    for (const value of ['', '   ', '2*/3', '4/0', e + '*0^0', e + '/0.00', e + '+0.0*',
      e + '\\mathrm{+1}', e + '\\te\\leftxt{/0}', e + '+1/(1-1)', e + '+0^0-1',
      e + '+9^9999999', e + '+0/(0.1+0.2-0.3)', 'pi', 'pi*' + expr]) {
      assert.equal(grade('p' + i, value).result, 'unreadable', expr + ' ← ' + value);
    }
  }
  // 非显式 true 不启用严格模式：浮点容差保持既有行为（含被精确模式判错的舍入尾数）。
  for (const key of ['q0', 'q1', 'q2']) {
    assert.equal(grade(key, '0.875000000000000000000001').result, 'ok', '伪真标记保持普通判分');
    assert.equal(grade(key, '0.875+1/10000000').result, 'ok');
    assert.equal(grade(key, '0.876').result, 'wrong');
  }
  assert.equal(store.verifySha(id).ok, true, '判分不改动原件字节');
});

test('私有 exactRational 保留入口安全等价形式，按十进制原文精确求值，不拼合数字空白不吞排版片段', () => {
  const id = 'syn-rational-forms';
  const parts = [true, false, false].map((exactRational, i) => ({
    id: 'p' + i, label: '分问' + i, ask: '用精确值作答',
    model: { answer: { kind: 'value', expr: '1/2',
      input: { kind: 'expr', placeholder: '填写精确值', ...(exactRational ? { exactRational: true } : {}) } },
      steps: [{ id: 's', say: '合成讲解' }] },
  }));
  const store = importSafe(rawOf([synthItem({ id, parts })]));
  const grade = (key, given) => store.grade(id, key, given);
  // 七类入口安全等价形式与既有可用写法：严格模式按原文精确求值。
  for (const given of ['1/2', '1÷2', '0.25×2', '0.25·2', '\\frac{1}{2}', '\\dfrac{1}{2}',
    '(1/4)2', '2(1/4)', '\\left(1/2\\right)', '√4/4', '1/2+0.1-0.1', '1 / 2']) {
    assert.equal(grade('p0', given).result, 'ok', given);
  }
  // 同一入口面下合法但不同的值判错可订正。
  for (const given of ['1÷4', '0.25×3', '0.25·3', '\\frac{1}{3}', '(1/3)2', '2(1/5)', '\\left(1/4\\right)']) {
    assert.equal(grade('p0', given).result, 'wrong', given);
  }
  // 不拼合数字内部空白、不删吞含运算的排版片段、明确不支持形式保守拒绝。
  for (const given of ['1 2/24', '0. 5', '(1/4) 2', '.5', '1/2\\text{+1}', '1/2\\mathrm{/0}',
    '\\frac{1}{}', '1÷0', '1 2']) {
    assert.equal(grade('p0', given).result, 'unreadable', given);
  }
  // 普通题保持共享入口原行为：同批写法照常可判。
  for (const given of ['1÷2', '0.25×2', '\\frac{1}{2}', '(1/4)2', '2(1/4)', '\\left(1/2\\right)',
    '1 2/24', '0. 5', '(1/4) 2']) {
    assert.equal(grade('p1', given).result, 'ok', '普通题 ← ' + given);
  }
});

test('私有 exactRational 目标超 1024 字符或分子分母超精确系数界按字段拒绝，界内放行', () => {
  const spec = expr => synthItem({ id: 'syn-rational-bound', model: {
    answer: { kind: 'value', expr,
      input: { kind: 'expr', placeholder: '填写精确值', exactRational: true } },
    steps: [{ id: 's', say: '合成讲解' }] } });
  const long = '1/' + '0'.repeat(1022) + '2';
  assert.equal(long.length, 1025, '超过 1024 字符');
  assert.equal(long.slice(2).length, 1023, '分母字面量 1023 位');
  assert.equal(BigInt('1' + '0'.repeat(1022)), 10n ** 1022n, '按指数生成同值');
  assert.equal(BigInt('9'.repeat(617)), 10n ** 617n - 1n, '617 个 9 同值断言');
  for (const [expr, why] of [[long, '超长'], ['1/' + '9'.repeat(617), '分母超界'],
    ['1/' + '9'.repeat(620), '分母超界'], ['9'.repeat(617) + '/1', '分子超界'],
    ['-' + '9'.repeat(617) + '/1', '负分子超界']]) {
    let err;
    try { importSafe(rawOf([spec(expr)])); } catch (e) { err = e; }
    assert.ok(err instanceof LessonImportError, why + ' 目标必须拒绝');
    assert.equal(err.code, 'E_RATIONAL_TARGET', why);
  }
  for (const expr of ['1/' + '9'.repeat(616), '1/2', '0/2']) {
    assert.ok(importSafe(rawOf([spec(expr)])), expr.slice(0, 12) + ' 界内放行');
  }
});

test('私有 exactRational 只剥真正成对的定界符，单向与夹在数字中的命令不可读，普通题不受影响', () => {
  const id = 'syn-rational-delimit';
  const parts = [true, false, false].map((exactRational, i) => ({
    id: 'p' + i, label: '分问' + i, ask: '用精确值作答',
    model: { answer: { kind: 'value', expr: '1/2',
      input: { kind: 'expr', placeholder: '填写精确值', ...(exactRational ? { exactRational: true } : {}) } },
      steps: [{ id: 's', say: '合成讲解' }] },
  }));
  const store = importSafe(rawOf([synthItem({ id, parts })]));
  const grade = (key, given) => store.grade(id, key, given);
  // 成对定界：单个、多重、嵌套、与分数/除号组合均按原文精确求值。
  for (const given of ['\\left(1/2\\right)', '\\left(1\\right)÷\\left(2\\right)',
    '\\left(\\frac{1}{2}\\right)', '\\left(\\left(1/2\\right)\\right)',
    '\\left(1/4\\right)2', '2\\left(1/4\\right)']) {
    assert.equal(grade('p0', given).result, 'ok', given);
  }
  // 单向、错配或夹在数字/小数点/算符中的命令原样保留，由求值器按未知词拒绝，不拼合两侧数字。
  for (const given of ['1\\left2/24', '0.\\right5', '0\\left.5', '1\\right2/24', '1\\left/2',
    '1/2\\right', '\\left1/2', '\\frac{1\\left2}{24}', '\\left(1/2\\right', '1/2\\left(',
    '\\right)(1/2)\\left(', '\\left[1/2\\right]', '\\left(1\\right]',
    '\\left((1/2\\right))', '(\\left(1/2)\\right)', '\\left\\left(1/2\\right)']) {
    assert.equal(grade('p0', given).result, 'unreadable', given);
  }
  // 普通题保持共享入口原行为：单向命令照旧剥除。
  for (const given of ['1\\right2/24', '0.\\right5', '\\left1/2']) {
    assert.equal(grade('p1', given).result, 'ok', '普通题 ← ' + given);
  }
});

test('双开精确值同样只认成对定界符：嵌套多重成对判对，单向错配与夹数字命令不可读，单开与普通不受影响', () => {
  const id = 'syn-strict-delimit';
  const both = { exact: true, noDecimalLiterals: true };
  const parts = [
    ['1/2', both], ['21/4', both], ['1/2', { exact: true }], ['1/2', {}],
  ].map(([expr, input], i) => ({
    id: 'p' + i, label: '分问' + i, ask: '用精确值作答',
    model: { answer: { kind: 'value', expr, input }, steps: [{ id: 's', say: '合成讲解' }] },
  }));
  const store = importSafe(rawOf([synthItem({ id, parts })]));
  const grade = (key, given) => store.grade(id, key, given);
  // 成对定界与嵌套、根式、pi、合法末尾单位在双开下照常可判。
  for (const given of ['\\left(1/2\\right)', '(\\left(1/2\\right))', '\\left(\\left(1/2\\right)\\right)',
    '\\left((1/2)\\right)', '\\left(1+2\\right)÷6', '\\left((1/4)2\\right)', '\\left(2(1/4)\\right)',
    '\\left(1 / 2\\right)', '\\left(sqrt(4)/8\\right)*2']) {
    assert.equal(grade('p0', given).result, 'ok', given);
  }
  // 单向、错配或夹在数字中的命令不剥除，直接不可读，与目标值无关。
  for (const given of ['1\\left2/24', '0.\\right5', '0\\left.5', '1\\right2/24', '1\\left/2',
    '1/2\\right', '\\left1/2', '\\left\\right', '\\right\\left', '1\\left\\right/2',
    '\\left(1/2\\right]', '\\left(1/2)', '(1/2\\right)', '\\left((1/2\\right))',
    '(\\left(1/2)\\right)', '\\left(\\left(1/2)\\right)', '\\left(1/2\\left)',
    '\\right(1/2\\left)', '\\left\\left(1/2\\right)']) {
    assert.equal(grade('p1', given).result, 'unreadable', given);
    assert.equal(grade('p0', given).result, 'unreadable', given);
  }
  // 本问目标可判且舍入尾数仍判错可订正；末尾单位与成对定界可并存。
  assert.equal(grade('p1', '\\left(21/4\\right)').result, 'ok');
  assert.equal(grade('p1', '\\left(21/4\\right)\\text{cm^2}').result, 'ok');
  assert.equal(grade('p0', '\\left(1/2\\right)+0.00000000000000001').result, 'wrong');
  // 单开与普通保持共享入口原行为：单向命令照旧剥除。
  for (const [key, given] of [['p2', '1\\left2/24'], ['p2', '0.\\right5'], ['p2', '\\left1/2'],
    ['p3', '1\\left2/24'], ['p3', '0\\left.5']]) {
    assert.equal(grade(key, given).result, 'ok', key + ' ← ' + given);
  }
});

test('两种严格模式相邻因子的括号同型才配对，交叉抵消不可读，单开与普通全判对', () => {
  const id = 'syn-strict-adjacent';
  const parts = [{ exactRational: true }, { exact: true, noDecimalLiterals: true }, {}]
    .map((input, i) => ({ id: 'p' + i, label: '分问' + i, ask: '用精确值作答',
      model: { answer: { kind: 'value', expr: '1/2', input }, steps: [{ id: 's', say: '合成讲解' }] } }));
  const store = importSafe(rawOf([synthItem({ id, parts })]));
  const grade = (key, given) => store.grade(id, key, given);
  const f = (s, l, r) => (l ? '\\left(' : '(') + s + (r ? '\\right)' : ')');
  for (const op of ['*', '×', '·', '']) {
    for (let open1 = 0; open1 <= 1; open1++) for (let close1 = 0; close1 <= 1; close1++)
    for (let open2 = 0; open2 <= 1; open2++) for (let close2 = 0; close2 <= 1; close2++) {
      const data = f('1', open1, close1) + op + f('1/2', open2, close2);
      const good = open1 === close1 && open2 === close2;
      assert.equal(grade('p0', data).result, good ? 'ok' : 'unreadable', data);
      assert.equal(grade('p1', data).result, good ? 'ok' : 'unreadable', data);
      assert.equal(grade('p2', data).result, 'ok', '普通 ← ' + data);
    }
  }
  // 同型包裹与递归包裹保持可判，混合型包裹不可读。
  for (const given of ['(\\left(1/2\\right))', '\\left((1/2)\\right)',
    '\\left(\\left((1/2)\\right)\\right)', '((\\left(1/2\\right)))']) {
    assert.equal(grade('p0', given).result, 'ok', given);
    assert.equal(grade('p1', given).result, 'ok', given);
  }
  for (const given of ['\\left((1/2\\right))', '(\\left(1/2)\\right)',
    '\\left((1/2\\right)', '(\\left(1/2)']) {
    assert.equal(grade('p0', given).result, 'unreadable', given);
    assert.equal(grade('p1', given).result, 'unreadable', given);
  }
});

test('接线只发中性几何，按原线身份、无向端点、折线和元件区域判分', () => {
  const id = 'syn-wiring';
  const wiring = {
    width: 400, height: 300, count: 1, mark: true, figureId: 'fig',
    terminals: [['A', 40, 40], ['B', 360, 40], ['C', 40, 260], ['D', 360, 260]]
      .map(([id, x, y]) => ({ id, x, y, label: id })),
    fixed: [{ id: 'f1', label: '甲', path: [[100, 20], [100, 160]] },
      { id: 'f2', label: '乙', path: [[300, 20], [300, 160]] }],
    blocks: [[160, 80, 240, 140]],
  };
  const solutions = [{ cut: 'f1', edges: [['A', 'B']] }, { cut: 'f2', edges: [['C', 'D']] }];
  const src = 'figures/synthetic.png';
  const make = (board, plans = solutions) => importSafe(rawOf([synthItem({ id, figures: [{ id: 'fig', src }],
    model: { answer: { kind: 'text', input: { wiring: board }, wiringSolutions: plans,
      accept: ['已作答'], text: '保密参考' }, steps: [{ id: 's', say: '保密讲解' }] } })]), { assets: { [src]: Buffer.from('png') } });
  const store = make(wiring);
  const locked = store.clientQuestion(id);
  assert.equal(locked.parts[0].mode, 'wiring');
  assert.equal(locked.parts[0].wiring.assetRef, locked.stem.figures[0].assetRef);
  assert.equal(clientViewHasForbiddenKeys(locked), false);
  assert.doesNotMatch(JSON.stringify(locked), /保密|已作答|wiringSolutions|edges|synthetic.png/);
  const grade = (wires, cut = 'f1', extra = {}) => store.grade(id, 'p1', JSON.stringify({ wires, cut, ...extra })).result;
  const route = ['B', 'A', [340, 180], [260, 180], [260, 40]];
  assert.equal(grade([route]), 'ok');
  assert.equal(grade([['D', 'C']], 'f2'), 'ok');
  assert.equal(grade([['D', 'C']]), 'wrong');
  assert.equal(grade([['A', 'B']]), 'wrong'); // 保留线
  assert.equal(grade([['A', 'B', [200, 90], [320, 180]]]), 'wrong');
  assert.equal(grade([['D', 'C', [150, 180], [250, 180]]], 'f2'), 'wrong'); // 自交
  for (const wires of [[], [route, route], [['A', 'A']], [['A', 'Z']], [['A', 'B', [-1, 4]]],
    [['A', 'B', [401, 4]]], [['A', 'B', [40, 40]]], [['A', 'B', ...Array(13).fill([30, 50])]]]) {
    assert.equal(grade(wires), 'unreadable');
  }
  for (const cut of ['', 'unknown', null]) assert.equal(grade([route], cut), 'unreadable');
  assert.equal(grade([route], 'f1', { result: 'ok' }), 'unreadable');
  for (const given of ['已作答', '', 'null', '{}', '[]']) assert.equal(store.grade(id, 'p1', given).result, 'unreadable');
  for (const bad of [{ count: 0 }, { figureId: 'missing' }, { answer: 'leak' }, { blocks: [[9, 1, 4, 6]] },
    { terminals: [...wiring.terminals, wiring.terminals[0]] }]) assert.throws(() => make({ ...wiring, ...bad }), LessonImportError);
  assert.throws(() => make(wiring, [{ cut: 'f1', edges: [['A', 'Z']] }]), LessonImportError);
  const plain = make({ ...wiring, mark: false }, [{ edges: [['C', 'D']] }]);
  assert.equal(plain.grade(id, 'p1', '{"wires":[["D","C"]]}').result, 'ok');
  assert.equal(plain.grade(id, 'p1', '{"wires":[["D","C"]],"cut":"f1"}').result, 'unreadable');
  const shared = make({ ...wiring, mark: false, fixed: [{ id: 'conn', label: '丙', path: [[40,40],[40,260]] }] },
    [{ edges: [['C','D']] }]);
  const result = wire => shared.grade(id, 'p1', JSON.stringify({ wires: [wire] })).result;
  assert.equal(result(['C','A',[10,120]]), 'unreadable'); // 同一对端点已预接
  assert.equal(result(['C','D']), 'ok'); // 共用端点
  assert.equal(result(['C','D',[40,180]]), 'wrong'); // 与原线重叠
  assert.equal(result(['C','D',[160,140]]), 'wrong'); // 触碰禁区
  assert.equal(result(['C','D',[200,260],[150,260]]), 'wrong'); // 沿原路折返
  assert.equal(result(['C','D',[360,40]]), 'wrong'); // 途经第三柱
});

test('参考文本只下发可用性，空白、缺失和非字符串不构成可解锁参考', () => {
  const texts = [undefined, '', ' \n　\t', null, 42, '私有参考'];
  const store = importSafe(rawOf(texts.map((text, i) => synthItem({
    id: 'syn-ref-' + i, model: { answer: { kind: 'text', input: { manualReview: i === 2 }, text, accept: ['私有判据'] },
      steps: [{ id: 's', say: '私有步骤' }] },
  }))));
  for (const [i, text] of texts.entries()) {
    const id = 'syn-ref-' + i, locked = store.clientQuestion(id);
    assert.equal(locked.parts[0].hasReferenceAnswer, text === '私有参考');
    assert.doesNotMatch(JSON.stringify(locked), /私有参考|私有判据|私有步骤/);
    const shown = store.clientQuestion(id, { revealAnswers: ['p1'] }).parts[0];
    assert.equal(shown.referenceAnswer, text === '私有参考' ? text : undefined);
    assert.equal(shown.steps, undefined);
  }
});

test('开放作答仅限显式标记的文字题，不调用旧接受项或透露示例', () => {
  const item = (id, input, answer = { kind: 'text', accept: ['已作答', '加盖'] }) => synthItem({
    id, model: { answer: { ...answer, text: '合成参考例', input }, steps: [{ id: 's1', say: '合成私有提示' }] },
  });
  const store = importSafe(rawOf([
    item('syn-open', { manualReview: true, placeholder: '已作答' }),
    item('syn-auto', {}), item('syn-bool', { manualReview: 'true' }),
    item('syn-number', { manualReview: true }, { kind: 'value', expr: '7' }),
    item('syn-no-key', { manualReview: true }, { kind: 'text' }),
  ]));
  const grade = given => store.grade('syn-open', 'p1', given).result;
  assert.equal(grade('已作答'), 'unreadable');
  for (const given of [' ', '……！', '✅', '已 写。', '写好了', '我已经写完了', '已完成', '已作答！', '已答题',
    '作答完毕', '已经提交', '已\u200b作\n答', '已写，已完成', '已填写', '已做完', '写完了',
    '我已经在纸上写好了。', '已完成本题', '已写好建议', '已作答已完成', 'a'.repeat(1025), 1,
    '我已经写在纸上了', '已作答完了', '已写在草稿纸上', '我把答案写在答题卡上了。',
    '在答题纸上已写完', '建议已经写到草稿纸上了', '本人已在答题卡作答完毕', '我写好了，在纸上。',
    '我已完成本题了', '我写完建议了', '已填写了答案啦', '建议我已经写好了呀！', '我把建议写完了哦',
    '本人 已经 将 答案 写在 答题卡 上 了啊', '我 已 完 成\n本 题 啦。', '已写好想法了，已完成任务了。']) {
    assert.equal(grade(given), 'unreadable', String(given));
  }
  for (const given of ['加盖', '停', '已完成的部分加上标记。', '调低温度\n再观察', '长'.repeat(1024),
    '把提醒写在纸上，贴在门口。', '我已经写在答题卡上了：增加照明。', '写在纸上提醒大家节水',
    '我已完成本题了。停', '我写完建议了：分批放行。', '建议我已经写好了呀！\n加盖。', '给已完成任务的人发提示']) {
    assert.equal(grade(given), 'pending');
  }
  const locked = store.clientQuestion('syn-open');
  assert.equal(locked.parts[0].mode, 'manual-review');
  assert.equal(locked.parts[0].answerable, true);
  assert.equal(locked.parts[0].required, false);
  assert.doesNotMatch(JSON.stringify(locked), /已作答|加盖|合成参考例|合成私有提示|accept/);
  assert.equal(store.grade('syn-no-key', 'p1', '隔热').result, 'pending');
  for (const id of ['syn-auto', 'syn-bool']) {
    assert.equal(store.clientQuestion(id).parts[0].mode, 'text');
    assert.equal(store.grade(id, 'p1', '已作答').result, 'ok');
    assert.equal(store.grade(id, 'p1', '隔热').result, 'wrong');
  }
  assert.equal(store.grade('syn-number', 'p1', '7').result, 'ok');
});

function choicePart(id, label, marker, opts = ['增', '减'], key = 'B', extra = {}) {
  return {
    id, label, ask: '合成设问 ' + label,
    model: {
      answer: { kind: 'choice', key, text: '选 ' + key, options: opts.map((t, i) => ({ key: i ? 'B' : 'A', text: t })), input: { placeholder: '选字母' } },
      steps: [{ id: 's1', say: marker + '-一步', bind: { x: 2 } }, { id: 's2', say: marker + '-二步', bind: { x: 4 } }],
      ...extra,
    },
  };
}

const sharedGeom = {
  board: { range: [[-1, 6], [-2, 4]] },
  points: [{ id: 'P', coord: ['0', '0'] }, { id: 'Q', coord: ['x', '0'] }],
  vars: [{ id: 'x', min: 1, max: 6, init: 2, step: 1 }],
  scene: [{ id: 'seg1', kind: 'segment', ab: ['P', 'Q'] }],
};

function radiusLesson(edit = () => {}) {
  const id = 'syn-radius';
  const part = choicePart('p', '（1）', '合成', undefined, undefined, {
    board: { range: [[-6, 8], [-6, 8]] },
    vars: [{ id: 'r', min: 4.2, max: 4.9, step: 0.05, init: 4.3, slider: false },
      { id: 'k', min: 0, max: 2, step: 1, init: 1, slider: false }],
    points: [{ id: 'O', coord: ['k', '1'] }, { id: 'P', coord: ['k+r', '1'] }],
    scene: [{ id: 'c', kind: 'circle', center: 'O', r: 'r' },
      { id: 'dot', kind: 'point', point: 'P', drag: 'radius', center: 'O', var: 'r', label: 'P' }],
    measures: [{ id: 'diam', expr: '2*r' }],
    steps: [{ id: 'a', say: '观察', interactive: true, show: ['c'] },
      { id: 'b', say: '调整', interactive: true, show: ['c', 'dot'], bind: { r: 4.431 } }],
  });
  edit(part.model);
  const lessons = importSafe(rawOf([synthItem({ id, parts: [part] })]));
  const records = new Map();
  const rt = createLessonRuntime({ lessons, store: records });
  const preview = (changes = {}, step = 1, user = 'a') => rt.preview(user, id, 'p', { step, changes });
  const unlock = () => rt.help('a', id, { partKey: 'p', mode: 'step' });
  assert.equal(preview({ r: 4.5 }), null);
  unlock();
  assert.equal(preview({ r: 4.5 }), null);
  assert.equal(preview({ r: 4.5 }, 0), null);
  unlock();
  return { preview, initial: rt.stepFrame('a', id, 'p', 1), records };
}

test('半径拖点只开放本步显示的变量，15 档、复位、图和读数同源且不写学档', () => {
  const { preview, initial, records } = radiusLesson();
  const before = structuredClone(records);
  const reset = preview();
  assert.deepEqual(reset.vars, []);
  assert.deepEqual(reset.radiusHandles, [{ id: 'r', label: 'P', x: 5.45, y: 1, cx: 1, cy: 1,
    min: 4.2, max: 4.9, step: 0.05, value: 4.45 }]);
  assert.deepEqual(initial.interactive.radiusHandles, reset.radiusHandles);
  assert.deepEqual(initial.nodes, reset.nodes);
  assert.equal(preview().nodes[0].attrs.r, 4.45);
  for (let i = 0; i <= 14; i++) {
    const r = (420 + i * 5) / 100;
    const moved = preview({ r: r + 0.01 });
    assert.equal(moved.nodes[0].attrs.r, r);
    assert.equal(moved.measures[0].value, 2 * r);
    assert.equal(moved.radiusHandles[0].value, r);
    assert.equal(moved.radiusHandles[0].x, 1 + r);
  }
  assert.equal(preview({ r: -99 }).radiusHandles[0].value, 4.2);
  assert.equal(preview({ r: 99 }).radiusHandles[0].value, 4.9);
  for (const changes of [{ r: NaN }, { r: '4.5' }, { k: 1 }, { r: 4.6, other: 1 }]) assert.equal(preview(changes), null);
  assert.equal(preview({ r: 4.6 }, 1, 'b'), null);
  assert.equal(preview({}, 0).radiusHandles, undefined);
  assert.deepEqual(preview(), reset);
  assert.deepEqual(records, before);
  const clipped = radiusLesson(m => { m.steps[1].bind.r = 5; });
  assert.equal(clipped.initial.interactive.radiusHandles[0].value, 4.9);
  assert.deepEqual(clipped.preview().nodes, clipped.initial.nodes);
});

test('半径拖点不能把同变量的另一个定点换进本步', () => {
  const { initial, preview } = radiusLesson(m => {
    m.steps[1].bind.r = 4.5;
    m.points[1].coord[0] = 'k+4.5';
    m.points.push({ id: 'B', coord: ['k+4.6', '1'] });
    m.scene.push({ ...m.scene[1], id: 'second', point: 'B', label: '隐藏标记' });
    m.steps[1].show.push('second');
  });
  assert.deepEqual(initial.interactive.radiusHandles.map(h => h.label), ['P']);
  assert.deepEqual(Object.keys(preview().radiusHandles[0]).sort(),
    ['cx', 'cy', 'id', 'label', 'max', 'min', 'step', 'value', 'x', 'y']);
  assert.equal(preview({ r: 4.6 }), null);
});

test('半径拖点越界时滑杆仍可独立往返，不能提交失效的半径', () => {
  const { preview } = radiusLesson(m => {
    m.board.range[0][1] = 6;
    m.vars[1].slider = true;
  });
  const outside = preview({ k: 2 });
  assert.equal(outside.vars[0].value, 2);
  assert.equal(outside.nodes[0].attrs.cx, 2);
  assert.equal(outside.radiusHandles, undefined);
  assert.equal(preview({ k: 2, r: 4.5 }), null);
  assert.equal(preview({ k: 1 }).radiusHandles[0].x, 5.45);
  const dotOnly = radiusLesson(m => {
    m.steps[1].show = ['dot'];
    m.board.range[0][1] = 6;
    m.vars[1].slider = true;
  });
  assert.deepEqual(dotOnly.preview({ k: 2 }).nodes, []);
  assert.equal(dotOnly.preview({ k: 2 }).vars[0].value, 2);
  assert.equal(dotOnly.preview({ k: 1 }).radiusHandles[0].x, 5.45);
});

test('半径拖点初值归整后已越界，不能通过变值直接授权', () => {
  const { initial, preview } = radiusLesson(m => { m.board.range[0][1] = 5.44; });
  assert.equal(initial.interactive.radiusHandles, undefined);
  assert.equal(preview({ r: 4.3 }), null);
});

test('半径拖点十进制单档跨度有效，所有半档向上归整', () => {
  const single = radiusLesson(m => {
    Object.assign(m.vars[0], { max: 4.3, step: 0.1 });
    m.steps[1].bind.r = 4.2;
  });
  assert.equal(single.preview({ r: 4.25 })?.radiusHandles[0].value, 4.3);
  assert.equal(single.preview({ r: 4.3 }).radiusHandles[0].value, 4.3);
  const { preview } = radiusLesson();
  for (let i = 0; i < 14; i++) {
    const half = (4225 + 50 * i) / 1000;
    assert.equal(preview({ r: half }).radiusHandles[0].value, (425 + 5 * i) / 100);
    assert.equal(preview({ r: half - 1e-8 }).radiusHandles[0].value, (420 + 5 * i) / 100);
  }
});

test('半径拖点与滑杆混合重算，笔点、隐藏、错误声明不授权', () => {
  const { preview } = radiusLesson(m => { m.vars[1].slider = true; });
  const moved = preview({ k: 2, r: 4.71 });
  assert.deepEqual(moved.vars.map(v => v.id), ['k']);
  assert.equal(moved.radiusHandles[0].cx, 2);
  assert.equal(moved.radiusHandles[0].x, 6.7);
  const fixed = radiusLesson(m => {
    m.steps[1].bind.r = 4.5;
    m.points[1].coord[0] = 'k+4.5';
  });
  assert.equal(fixed.initial.interactive.radiusHandles[0].value, 4.5);
  assert.equal(fixed.preview({ r: 4.6 }), null);
  for (const edit of [
    m => { m.steps[1].hide = ['P']; }, m => { m.steps[1].hide = ['dot']; },
    m => { m.scene[1].pen = true; }, m => { m.scene[1].min = 4.1; },
    m => { m.scene[1].center = 'unknown'; }, m => { m.vars[0].step = 0; },
    m => { m.points[1].coord[0] = 'k+r+0.01'; },
    m => { m.points[1].coord[0] = '1/0'; }, m => { m.points[0].coord[1] = '0/0'; },
    m => { m.vars[0].min = '4.2'; }, m => { m.vars[0].max = 4; },
    m => { m.scene[1].var = 'missing'; }, m => { m.scene[1].max = 5; },
    m => { delete m.vars[0].step; }, m => { m.scene[1].step = 1; },
    m => { m.steps[1].set = { dot: { var: 'k' } }; },
    m => { m.steps[1].interactive = false; }, m => { m.scene[1].drag = 'xy'; },
    m => { m.handles = [{ mode: 'radius', point: 'P', center: 'O', var: 'r' }]; delete m.scene[1].drag; },
  ]) {
    const bad = radiusLesson(edit);
    assert.equal(bad.initial?.interactive?.radiusHandles, undefined, String(edit));
    assert.equal(bad.preview({ r: 4.6 }), null, String(edit));
  }
});

function axisLesson(board, { scene = sharedGeom.scene, interactive = false } = {}) {
  const id = 'syn-axis';
  const shared = { ...sharedGeom, board, scene };
  const part = choicePart('p', '（1）', '私有推导');
  if (interactive) part.model.steps[1].interactive = true;
  part.model.steps.push({ id: 'empty', say: '空板', show: [] });
  const item = synthItem({ id, shared, parts: [part], figures: [{ id: 'fig', scene }] });
  const lessons = importSafe(rawOf([item]));
  const step = index => lessons.clientStepFrame(id, 'p', index, { unlocked: ['p'] });
  return { id, lessons, step, model: { ...shared, ...part.model } };
}

test('讲解坐标轴按可见范围铺在原图下方，保留比例、字母与答前图', () => {
  const scene = [...sharedGeom.scene, { id: 'o', kind: 'point', point: 'P', label: 'O' }];
  for (const [range, lines] of [
    [[[-2, 10], [-1, 5]], [[-2, 0, 10, 0], [0, 1, 0, -5]]],
    [[[1, 4], [-2, 0]], [[1, 0, 4, 0]]],
    [[[0, 5], [-9, -2]], [[0, 9, 0, 2]]],
    [[[-6, -1], [2, 4]], []],
  ]) {
    const { id, lessons, step, model } = axisLesson({ axis: true, range }, { scene });
    const original = frame(model, 0);
    const result = step(0);
    assert.deepEqual(result.bounds, original.bounds);
    assert.equal(result.nodes.length, original.nodes.length + lines.length);
    assert.deepEqual(result.nodes.slice(lines.length), original.nodes);
    assert.deepEqual(result.nodes.slice(0, lines.length), lines.map(([x1, y1, x2, y2]) => ({
      tag: 'line', attrs: { x1, y1, x2, y2, stroke: '#64748b', strokeWidth: 1.5 * original.bounds.unit },
    })));
    assert.deepEqual(lessons.clientQuestion(id).stem.figures[0].frame.nodes, original.nodes);
    assert.deepEqual(lessons.clientBoardPreview(id, 'p').nodes, original.nodes);
    assert.deepEqual(step(2).nodes, []);
  }
});

test('讲解坐标轴跳过非真标记、无效范围和设备图', () => {
  const { range } = sharedGeom.board;
  for (const axis of [undefined, false, 1, 'true', null]) {
    const { step, model } = axisLesson({ axis, range });
    assert.deepEqual(step(0).nodes, frame(model, 0).nodes);
  }
  const device = axisLesson({ axis: true, range }, { scene: [{ id: 'w', kind: 'wire', via: ['P', 'Q'] }] });
  assert.equal(device.step(0).renderer, 'device');
  assert.deepEqual(device.step(0).nodes, frame(device.model, 0).nodes);
  const overflow = axisLesson({ axis: true, range: [[-1e308, 1e308], [-1, 1]] });
  assert.deepEqual(overflow.step(0).nodes, frame(overflow.model, 0).nodes);
  assert.equal(axisLesson({ axis: true, range: [[1, 1], [-1, 1]] }).step(0), null);
});

test('讲解坐标轴随互动步解锁，重算与复位不改其他帧、用户权限或学档', () => {
  const { id, lessons } = axisLesson({ axis: true, range: sharedGeom.board.range }, { interactive: true });
  const records = new Map();
  let writes = 0;
  const runtime = createLessonRuntime({ lessons, store: {
    get: key => records.get(key),
    set(key, value) { writes++; records.set(key, value); },
  } });
  const preview = (user, changes = {}) => runtime.preview(user, id, 'p', { step: 1, changes });
  assert.equal(runtime.stepFrame('a', id, 'p', 0), null);
  assert.equal(preview('a'), null);
  assert.deepEqual(runtime.preview('a', id, 'p'), { hasBoard: false, nodes: [] });
  assert.equal(writes, 0);
  const { view } = runtime.help('a', id, { partKey: 'p', mode: 'step' });
  assert.equal(view.parts[0].steps.length, 1);
  assert.equal('referenceAnswer' in view.parts[0], false);
  assert.equal(preview('a'), null);
  const first = runtime.stepFrame('a', id, 'p', 0);
  assert.equal('interactive' in first, false);
  assert.equal(runtime.preview('a', id, 'p', { step: 0 }), null);
  runtime.help('a', id, { partKey: 'p', mode: 'step' });
  const saved = structuredClone(records);
  const initial = runtime.stepFrame('a', id, 'p', 1);
  const moved = preview('a', { x: 5 });
  assert.deepEqual(Object.keys(moved).sort(), ['bounds', 'hasBoard', 'measures', 'nodes', 'renderer', 'vars']);
  assert.deepEqual(moved.bounds, initial.bounds);
  assert.equal(moved.nodes.length, 3);
  assert.deepEqual(moved.nodes.slice(0, 2), initial.nodes.slice(0, 2));
  assert.equal(initial.nodes[2].attrs.x2, 4);
  assert.equal(moved.nodes[2].attrs.x2, 5);
  assert.equal(moved.vars[0].value, 5);
  assert.equal(preview('b'), null);
  assert.equal(runtime.stepFrame('b', id, 'p', 1), null);
  assert.deepEqual(preview('a').nodes, initial.nodes);
  assert.deepEqual(runtime.stepFrame('a', id, 'p', 0), first);
  assert.deepEqual(records, saved);
  assert.equal(writes, 2);
});

test('显式离线字节导入强制校验期望 SHA、缺 model/坏 JSON 拒绝', () => {
  const multi = synthItem({ id: 'syn-multi', shared: sharedGeom, parts: [choicePart('p1', '（1）', '机密讲解甲'), choicePart('p2', '（2）①', '机密讲解乙')] });
  const raw = rawOf([multi]);
  assert.throws(() => importLegacyLessons({ rawById: raw }), err => err instanceof LessonImportError && err.code === 'E_SHA_MISSING');
  assert.throws(() => importLegacyLessons({ rawById: raw, expectedSha256: {} }), err => err.code === 'E_SHA_MISSING');
  assert.throws(() => importLegacyLessons({ rawById: raw, expectedSha256: { 'syn-multi': '0'.repeat(64) } }), err => err.code === 'E_SHA_MISMATCH');

  const noModel = synthItem({ id: 'syn-no-model', parts: [{ id: 'p1', label: '（1）', ask: '缺模型', model: undefined }] });
  const rNoM = rawOf([noModel]);
  assert.throws(() => importSafe(rNoM), err => err.code === 'E_SCHEMA');

  const badJsonRaw = { 'syn-bad': Buffer.from('{broken-json', 'utf8') };
  assert.throws(() => importLegacyLessons({ rawById: badJsonRaw, expectedSha256: { 'syn-bad': sha256(badJsonRaw['syn-bad']) } }),
    err => err.code === 'E_JSON');
});

test('分问步骤保全、stepLimits 部分解锁、未解锁客户端零泄漏、严格 allowSteps 守卫与分组标签', () => {
  const multi = synthItem({ id: 'syn-multi', title: '一次函数合成讲解（2025 合成地区中考 第 3 题）', shared: sharedGeom,
    parts: [choicePart('p1', '（2）①', '机密讲解甲'), choicePart('p2', '（2）②', '机密讲解乙'), choicePart('p3', '（3）', '机密讲解丙')] });
  const raw = rawOf([multi]);
  const store = importSafe(raw, { slotById: { 'syn-multi': 'math/2025/3' }, historyById: { 'syn-multi': { oldDisplay: 2 } } });

  assert.equal(store.verifySha('syn-multi').ok, true);
  assert.deepEqual(store.lookupSlot('math/2025/3').items.map(i => i.id), ['syn-multi']);

  const locked = store.clientQuestion('syn-multi');
  assert.equal(locked.isSingle, false);
  assert.equal(locked.parts[0].required, true);
  assert.equal('steps' in locked.parts[0], false);
  assert.equal(clientViewHasForbiddenKeys(locked), false);
  // 分组：前两项归入（2）主问，（2）①/② 是组内小步而非原卷第 2、3 大问，（3）是独立主问。
  assert.deepEqual(locked.groups.map(g => g.main), ['（2）', '（3）']);
  assert.equal(locked.groups[0].items.length, 2);
  assert.equal(locked.groups[0].items[0].stepLabel, '练习步 1/3');

  const onlyP1OneStep = store.clientQuestion('syn-multi', { unlocked: ['p1'], stepLimits: { p1: 1 } });
  assert.equal(onlyP1OneStep.parts[0].steps.length, 1);
  assert.equal(onlyP1OneStep.parts[0].totalSteps, 2);
  assert.equal('steps' in onlyP1OneStep.parts[1], false);
  assert.equal('steps' in onlyP1OneStep.parts[2], false);
  assert.equal(clientViewHasForbiddenKeys(onlyP1OneStep), true); // 有 steps 时不允许按未解锁口径过
  assert.equal(clientViewHasForbiddenKeys(onlyP1OneStep, true), false);

  // allowSteps=true 仍拒绝 accept/expr/strokes，且 steps 外位置出现 say 也拒绝
  assert.equal(clientViewHasForbiddenKeys({ parts: [{ steps: [{ index: 0, id: 's1', say: 'ok' }], accept: ['x'] }] }, true), true);
  assert.equal(clientViewHasForbiddenKeys({ parts: [{ steps: [{ index: 0, id: 's1', say: 'ok' }], expr: '1' }] }, true), true);
  assert.equal(clientViewHasForbiddenKeys({ parts: [{ steps: [{ index: 0, id: 's1', say: 'ok' }], strokes: [] }] }, true), true);
  assert.equal(clientViewHasForbiddenKeys({ parts: [{ say: 'outside' }] }, true), true);
  assert.equal(clientViewHasForbiddenKeys({ parts: [{ steps: [{ index: 0, id: 's1', say: 'ok', extra: 1 }] }] }, true), true);
  assert.equal(clientViewHasForbiddenKeys({ answer: {} }, true), true);

  assert.equal(store.clientStepFrame('syn-multi', 'p2', 0, { unlocked: ['p1'], stepLimits: { p1: 1 } }), null);
  assert.equal(store.clientStepFrame('syn-multi', 'p1', 1, { unlocked: ['p1'], stepLimits: { p1: 1 } }), null);
  const f = store.clientStepFrame('syn-multi', 'p1', 1, { unlocked: ['p1'], stepLimits: { p1: 2 } });
  assert.equal(f.step.say, '机密讲解甲-二步');

  const revealed = store.clientQuestion('syn-multi', { unlocked: ['p1'], revealAnswers: ['p1'] });
  assert.equal(typeof revealed.parts[0].referenceAnswer, 'string');
  assert.equal(clientViewHasForbiddenKeys(revealed, true), false);

  const prev = store.clientBoardPreview('syn-multi', 'p1', { changes: {} });
  assert.equal(prev.hasBoard, true);
  assert.ok(prev.nodes.length > 0 && !('step' in prev));
});

test('实例校准层级：2025数20只有2主问，2026化13为6主问且（3）子项用局部①②③而非累计第③⑤空', () => {
  const m20 = synthItem({ id: 'syn-cal-m20', parts: [
    { id: 'a', label: '（1）', ask: '（1）第一问', model: { answer: { kind: 'value', expr: '1', input: {} }, steps: [{ id: 's1', say: '步甲' }] } },
    { id: 'b', label: '（2）①', ask: '（2）①求参', model: { answer: { kind: 'value', expr: '2', input: {} }, steps: [{ id: 's1', say: '步乙' }] } },
    { id: 'c', label: '（2）②', ask: '（2）②最大值', model: { answer: { kind: 'value', expr: '3', input: {} }, steps: [{ id: 's1', say: '步丙' }] } },
  ] });
  const chemLabels = ['第①空', '第②空', '第③空', '第④空', '第⑤空', '第⑥空', '第⑦空', '第⑧空', '第⑨空'];
  const chemAskPrefix = ['（1）', '（2）', '（3）①', '（3）②', '（3）③', '（4）①', '（4）②', '（5）', '（6）'];
  const c13 = synthItem({ id: 'syn-cal-c13', subject: 'chem', parts: chemLabels.map((label, i) => ({
    id: 'q' + i, label, ask: chemAskPrefix[i] + '合成小问内容',
    model: { answer: { kind: 'text', accept: ['甲'], input: {} }, steps: [{ id: 's1', say: '步骤内容' + i }] },
  })) });
  const store = importSafe(rawOf([m20, c13]));
  const v20 = store.clientQuestion('syn-cal-m20');
  assert.deepEqual(v20.groups.map(g => g.main), ['（1）', '（2）']);
  assert.deepEqual(v20.groups[1].items.map(it => it.sub), ['①', '②']);
  assert.equal(v20.parts[2].stepLabel, '练习步 3/3');
  assert.ok(!JSON.stringify(v20.parts.map(p => p.stepLabel)).includes('第3问'));

  const vc = store.clientQuestion('syn-cal-c13');
  assert.equal(vc.groups.length, 6);
  assert.deepEqual(vc.groups.map(g => g.main), ['（1）', '（2）', '（3）', '（4）', '（5）', '（6）']);
  assert.deepEqual(vc.groups[2].items.map(it => it.sub), ['①', '②', '③']);
  assert.deepEqual(vc.groups[2].items.map(it => it.chip), ['①', '②', '③']);
});

test('化学 第①空 层级按 ask 前缀归主问，非必答 value（无 input）判为讲解单元不强制提交', () => {
  const parts = [0, 1, 2].map((n) => ({
    id: 'p' + n, label: '第' + '①②③'[n] + '空', ask: `（3）合成空（${n + 1}）`,
    model: { answer: { kind: 'value', expr: String(n + 1) }, steps: [{ id: 's1', say: '合成讲解步骤 ' + n }] },
  }));
  parts.push({ id: 'p3', label: '（4）', ask: '合成（4）', model: { answer: { kind: 'value', expr: '4', input: {} }, steps: [{ id: 's1', say: '另一讲解' }] } });
  const it = synthItem({ id: 'syn-hier', parts });
  const store = importSafe(rawOf([it]));
  const view = store.clientQuestion('syn-hier');
  assert.deepEqual(view.parts.map(p => p.answerable), [false, false, false, true]);
  assert.deepEqual(view.groups.map(g => g.main), ['（3）', '（4）']);
  assert.equal(view.groups[0].items.length, 3);
  assert.equal(store.grade('syn-hier', 'p0', '1'), null); // 非提交单元判分接口拒绝
  assert.equal(view.parts[3].mode, 'value');
});

test('非原创限定质检不拦私有原解析回放，单题输入与作图判分可用，样例隔离', () => {
  const textItem = synthItem({ id: 'syn-text', model: { answer: { kind: 'text', accept: ['惯性'], input: {} }, steps: [{ id: 'a', say: '合成文字解析甲' }] } });
  const drawItem = synthItem({ id: 'syn-draw', model: {
    board: { range: [[-5, 5], [-5, 5]] },
    points: [{ id: 'O', coord: ['0', '0'] }, { id: 'T', coord: ['0', '1'] }],
    scene: [{ id: 'penT', kind: 'point', point: 'T', drag: 'xy', pen: true }],
    steps: [{ id: 'd1', say: '合成作图步骤甲' }],
    answer: { kind: 'draw', input: { kind: 'draw' }, strokes: [{ id: 'st', mode: 'dir', points: ['O', 'T'], angle: '90', angleTol: 5, minLen: 1 }] },
  } });
  const single = synthItem({ id: 'syn-single' });
  for (const it of [textItem, drawItem, single]) assert.throws(() => checkItem(it, new Set()));
  const store = importSafe(rawOf([textItem, drawItem, single]));
  assert.equal(store.grade('syn-text', 'p1', '惯性').result, 'ok');
  assert.equal(store.clientQuestion('syn-text').parts[0].required, true);
  assert.equal(store.grade('syn-draw', 'p1', JSON.stringify({ T: [0, 2] })).result, 'ok');
  assert.equal(store.grade('syn-draw', 'p1', 'not-json').result, 'unreadable');
  assert.equal(store.clientQuestion('syn-single').parts[0].required, true);
  assert.equal(store.clientQuestion('syn-single').isSingle, true);
});

test('默认策略：历史版本只留离线记录、排除样例与错标、保留指定版、缺题不造、出处标记保全', () => {
  const sixIds = Object.keys(LEGACY_LESSON_POLICY.historyOnly);
  const specialIds = [...sixIds, 'math-geo-midpoint-rotate', 'math-zx25q20-area-max',
    'math-zx25q20-zhouduicheng-mianji-zuida-liao2025', 'phys-zx26q21-remin-dianzu-guilv', 'phys-force-buoyancy-fu',
    'syn-generic-sample', 'syn-dup-slot-a', 'syn-dup-slot-b'];
  const items = specialIds.map(id => synthItem({
    id,
    title: '合成条目 ' + id,
    ...(id === 'syn-generic-sample' ? { exam: '构造样例' } : {}),
  }));
  const raw = rawOf(items);
  const slotById = {
    'math-zx25q20-area-max': 'math/2025/20',
    'math-zx25q20-zhouduicheng-mianji-zuida-liao2025': 'math/2025/20',
    'phys-zx26q21-remin-dianzu-guilv': 'physics/2026/21',
    'phys-force-buoyancy-fu': 'physics/2026/22',
    'syn-dup-slot-a': 'math/2024/9',
    'syn-dup-slot-b': 'math/2024/9',
  };
  const store = importSafe(raw, { slotById, historyById: { [sixIds[0]]: { oldDisplay: 3 } } });

  assert.deepEqual([store.stats().activeCount, store.stats().historyOnlyCount, store.stats().excludedCount], [5, 6, 3]);
  for (const id of sixIds) {
    assert.equal(store.clientQuestion(id), null);
    const rec = store.getHistoryRecord(id);
    assert.equal(rec.status, 'history-only');
    assert.equal(rec.supersededBy, LEGACY_LESSON_POLICY.historyOnly[id]);
    assert.equal(store.getHistoryOnlyItem(id).stem.text, items.find(i => i.id === id).stem.text);
  }
  assert.equal(store.getHistoryRecord('math-zx25q20-area-max').reasonCode, 'slot-mislabel');
  assert.equal(store.getHistoryRecord('syn-generic-sample').reasonCode, 'construction-sample');
  assert.deepEqual(store.lookupSlot('math/2025/20').items.map(i => i.id), ['math-zx25q20-zhouduicheng-mianji-zuida-liao2025']);
  assert.equal(store.lookupSlot('math/2024/8').status, 'empty');
  assert.deepEqual(store.lookupSlot('math/2024/9').items.map(i => i.id), ['syn-dup-slot-a', 'syn-dup-slot-b']);
  assert.deepEqual(store.lookupSlot('physics/2026/21').items[0].flagLabels, ['串题改编']);
  assert.equal(store.clientQuestion('phys-force-buoyancy-fu').exactTranscript, false);
  assert.equal(store.summaryById('math-zx25q20-zhouduicheng-mianji-zuida-liao2025').sourceShort, '真题');
});

test('出处标记继承：校订件按可信 history 原始锚点追溯，非前缀新标识与多级链均可继承，当前命中优先', () => {
  const shaA = 'a'.repeat(64);
  const shaB = 'b'.repeat(64);
  const revised21 = synthItem({ id: 'syn-phys-21-rev-2026r2', subject: 'physics', title: '合成校订件甲' });
  const revised22 = synthItem({ id: 'syn-phys-22-rev-x9', subject: 'physics', title: '合成校订件乙' });
  const direct21 = synthItem({ id: 'phys-zx26q21-remin-dianzu-guilv', subject: 'physics', title: '合成在架原标识甲' });
  const direct22 = synthItem({ id: 'phys-force-buoyancy-fu', subject: 'physics', title: '合成在架原标识乙' });
  const slotById = {
    'syn-phys-21-rev-2026r2': 'physics/2026/21',
    'syn-phys-22-rev-x9': 'physics/2026/22',
    'phys-zx26q21-remin-dianzu-guilv': 'physics/2026/21',
    'phys-force-buoyancy-fu': 'physics/2026/22',
  };
  const historyById = {
    'syn-phys-21-rev-2026r2': { originalId: 'phys-zx26q21-remin-dianzu-guilv', originalSha256: shaA, version: 2 },
    // 多级校订链：顶层原始锚点仍指向根原版，previous* 只是前版链，不参与追溯。
    'syn-phys-22-rev-x9': {
      originalId: 'phys-force-buoyancy-fu', originalSha256: shaB, version: 3,
      previousId: 'syn-phys-22-rev-mid', previousSha256: shaB, previousVersion: 2,
      previousHistory: { originalId: 'phys-force-buoyancy-fu', originalSha256: shaB, version: 2 },
    },
    // 在架原标识乙自身被校订过，其 history 指向串题改编原标识：当前命中优先，不合并。
    'phys-force-buoyancy-fu': { originalId: 'phys-zx26q21-remin-dianzu-guilv', originalSha256: shaA, version: 9 },
  };
  const store = importSafe(rawOf([revised21, revised22, direct21, direct22]), { slotById, historyById });

  const v21 = store.clientQuestion('syn-phys-21-rev-2026r2');
  assert.deepEqual(v21.flags, ['cross-item-adapted']);
  assert.deepEqual(v21.flagLabels, ['串题改编']);
  assert.equal(v21.exactTranscript, false);
  assert.equal(store.summaryById('syn-phys-21-rev-2026r2').sourceShort, '真题改编');
  assert.deepEqual(store.lookupSlot('physics/2026/21').items.map(i => i.flagLabels), [['串题改编'], ['串题改编']]);
  const v22 = store.clientQuestion('syn-phys-22-rev-x9');
  assert.deepEqual(v22.flagLabels, ['材料疑点']);
  assert.equal(v22.exactTranscript, false);
  assert.equal(store.summaryById('syn-phys-22-rev-x9').sourceShort, '真题');
  assert.deepEqual(store.clientQuestion('phys-force-buoyancy-fu').flags, ['material-suspect']);
  assert.deepEqual(store.clientQuestion('phys-zx26q21-remin-dianzu-guilv').flagLabels, ['串题改编']);
  assert.equal(store.stats().exactTranscriptFlaggedCount, 4);
});

test('出处标记禁继承：缺史、普通史、锚点三字段任一破损、缺题位或错题位、无关替代、previousId 与条目自报及 id 前缀均不推断', () => {
  const shaOk = 'c'.repeat(64);
  const anchorsOf = over => ({ originalId: 'phys-zx26q21-remin-dianzu-guilv', originalSha256: shaOk, version: 2, ...over });
  const mk = (suffix, { history, slot = 'physics/2026/21' } = {}) => {
    const id = 'syn-guard-' + suffix;
    const store = importSafe(rawOf([synthItem({ id, subject: 'physics' })]), {
      slotById: slot ? { [id]: slot } : {},
      ...(history === undefined ? {} : { historyById: { [id]: history } }),
    });
    return store.clientQuestion(id);
  };
  const noFlag = v => {
    assert.deepEqual(v.flags, []);
    assert.deepEqual(v.flagLabels, []);
    assert.equal(v.exactTranscript, null);
  };
  noFlag(mk('no-history'));
  noFlag(mk('plain-history', { history: { note: '普通历史无锚点' } }));
  noFlag(mk('empty-original', { history: anchorsOf({ originalId: '' }) }));
  noFlag(mk('blank-original', { history: anchorsOf({ originalId: '   ' }) }));
  noFlag(mk('nonstring-original', { history: anchorsOf({ originalId: 7 }) }));
  noFlag(mk('short-sha', { history: anchorsOf({ originalSha256: 'ZZ' }) }));
  noFlag(mk('upper-sha', { history: anchorsOf({ originalSha256: shaOk.toUpperCase() }) }));
  noFlag(mk('zero-version', { history: anchorsOf({ version: 0 }) }));
  noFlag(mk('void-version', { history: anchorsOf({ version: undefined }) }));
  noFlag(mk('bad-version', { history: anchorsOf({ version: '带/斜杠' }) }));
  noFlag(mk('no-slot', { slot: null }));
  noFlag(mk('wrong-slot', { slot: 'physics/2026/22' }));
  noFlag(mk('other-subject', { slot: 'math/2026/21' }));
  noFlag(mk('unrelated', { history: { originalId: 'syn-not-flagged-origin', originalSha256: shaOk, version: 1 } }));
  noFlag(mk('prev-infer', { history: {
    originalId: 'syn-not-flagged-origin', originalSha256: shaOk, version: 1,
    previousId: 'phys-zx26q21-remin-dianzu-guilv', previousSha256: shaOk, previousVersion: 1,
  } }));
  // 条目内自报（题文 JSON 自带 history 字段）与 id 前缀相似均不采信。
  const selfItem = synthItem({ id: 'phys-zx26q21-remin-dianzu-guilv-fake', subject: 'physics' });
  selfItem.history = anchorsOf();
  const selfStore = importSafe(rawOf([selfItem]), { slotById: { [selfItem.id]: 'physics/2026/21' } });
  noFlag(selfStore.clientQuestion(selfItem.id));
  // 仅查自有键：原型链键名既不作直接键也不作追溯键。
  const protoStore = importSafe(rawOf([synthItem({ id: 'syn-guard-proto', subject: 'physics' })]), {
    slotById: { 'syn-guard-proto': 'physics/2026/21' },
    historyById: { 'syn-guard-proto': anchorsOf({ originalId: 'constructor' }) },
  });
  noFlag(protoStore.clientQuestion('syn-guard-proto'));
  noFlag(importSafe(rawOf([synthItem({ id: 'toString', subject: 'physics' })])).clientQuestion('toString'));
});

test('出处标记自定义与空策略：自定义原标识按其题位约束继承，空策略全不出标记', () => {
  const shaOk = 'd'.repeat(64);
  const origA = synthItem({ id: 'syn-custom-origin-a', title: '合成自定义原版甲' });
  const revA = synthItem({ id: 'syn-custom-rev-1', title: '合成自定义校订甲' });
  const origB = synthItem({ id: 'syn-custom-origin-b', title: '合成自定义原版乙' });
  const revB = synthItem({ id: 'syn-custom-rev-2', title: '合成自定义校订乙' });
  const direct = synthItem({ id: 'phys-force-buoyancy-fu', subject: 'physics' });
  const slotById = { [revA.id]: 'math/2024/9', [revB.id]: 'math/2024/9' };
  const historyById = {
    [revA.id]: { originalId: 'syn-custom-origin-a', originalSha256: shaOk, version: 2 },
    [revB.id]: { originalId: 'syn-custom-origin-b', originalSha256: shaOk, version: 2 },
  };
  const flagsOf = policy => importSafe(rawOf([origA, revA, origB, revB, direct]), { slotById, historyById, policy });
  const custom = flagsOf({ provenanceFlags: {
    'syn-custom-origin-a': { code: 'custom-free', label: '自定义无约束' },
    'syn-custom-origin-b': { code: 'custom-slot', label: '自定义题位约束', slot: 'math/2024/9' },
  } });
  assert.deepEqual(custom.clientQuestion(revA.id).flagLabels, ['自定义无约束']);
  assert.deepEqual(custom.clientQuestion(revB.id).flagLabels, ['自定义题位约束']);
  assert.deepEqual(custom.clientQuestion(origA.id).flags, ['custom-free'],
    '自定义策略下原标识件当前命中直接生效，与默认策略直接命中同语义');
  assert.deepEqual(custom.clientQuestion(direct.id).flags, [], '自定义策略整体替换默认两标记');
  // 带题位约束的自定义标记在缺题位时不继承。
  const constrained = importSafe(rawOf([origB, revB]), {
    historyById, policy: { provenanceFlags: {
      'syn-custom-origin-b': { code: 'custom-slot', label: '自定义题位约束', slot: 'math/2024/9' },
    } },
  });
  assert.deepEqual(constrained.clientQuestion(revB.id).flags, []);
  const empty = importSafe(rawOf([direct]), { policy: { provenanceFlags: {} } });
  assert.deepEqual(empty.clientQuestion(direct.id).flags, []);
  assert.equal(empty.clientQuestion(direct.id).exactTranscript, null);
  assert.equal(empty.summaryById(direct.id).sourceShort, '真题');
});

test('出处标记学科核实：真实 subject 过词表才继承，错科缺科不继承，直接命中与无约束自定义语义保留', () => {
  const shaOk = '1'.repeat(64);
  const anchors = { originalId: 'phys-zx26q21-remin-dianzu-guilv', originalSha256: shaOk, version: 2 };
  const mk = (suffix, subject) => {
    const id = 'syn-subj-' + suffix;
    const item = synthItem({ id });
    if (subject === undefined) delete item.subject; else item.subject = subject;
    const store = importSafe(rawOf([item]), {
      slotById: { [id]: 'physics/2026/21' },
      historyById: { [id]: anchors },
    });
    return store.clientQuestion(id);
  };
  // 真实学科与题位首段一致：简写与全名均过。
  assert.deepEqual(mk('phys', 'phys').flagLabels, ['串题改编']);
  assert.deepEqual(mk('physics', 'physics').flagLabels, ['串题改编']);
  // 错科与缺科不继承。
  assert.deepEqual(mk('math', 'math').flags, []);
  assert.deepEqual(mk('chem', 'chem').flags, []);
  assert.deepEqual(mk('unknown', 'unknown').flags, []);
  assert.deepEqual(mk('absent', undefined).flags, []);
  // 直接命中不核学科：错科的原标识件仍按当前标识标记。
  const directMath = synthItem({ id: 'phys-force-buoyancy-fu', subject: 'math' });
  const directStore = importSafe(rawOf([directMath]), {
    slotById: { [directMath.id]: 'physics/2026/22' },
  });
  assert.deepEqual(directStore.clientQuestion(directMath.id).flags, ['material-suspect']);
  // 无题位约束的自定义策略不受学科核实限制。
  const origC = synthItem({ id: 'syn-custom-origin-c' });
  const revC = synthItem({ id: 'syn-custom-rev-c', subject: 'chem' });
  const customStore = importSafe(rawOf([origC, revC]), {
    slotById: { [revC.id]: 'chemistry/2026/9' },
    historyById: { [revC.id]: { originalId: 'syn-custom-origin-c', originalSha256: shaOk, version: 1 } },
    policy: { provenanceFlags: {
      'syn-custom-origin-c': { code: 'custom-free', label: '自定义无约束' } } },
  });
  assert.deepEqual(customStore.clientQuestion(revC.id).flagLabels, ['自定义无约束']);
});

test('出处标记学科类型核实：数组对象空值与原型键名均非法不强制转换，直接命中与无约束自定义保留', () => {
  const shaOk = '2'.repeat(64);
  const anchors = { originalId: 'phys-zx26q21-remin-dianzu-guilv', originalSha256: shaOk, version: 2 };
  const mk = (suffix, subject) => {
    const id = 'syn-subjtype-' + suffix;
    const item = synthItem({ id });
    item.subject = subject;
    const store = importSafe(rawOf([item]), {
      slotById: { [id]: 'physics/2026/21' },
      historyById: { [id]: anchors },
    });
    return store.clientQuestion(id);
  };
  const noFlag = v => assert.deepEqual(v.flags, []);
  // 数组被 JS 强转字符串而错误继承是本轮回归：简写与全名数组均不得命中。
  noFlag(mk('arr-shorthand', ['phys']));
  noFlag(mk('arr-fullname', ['physics']));
  noFlag(mk('arr-empty', []));
  // 一般对象、空值、数字与原型键名均非合法学科，不强制转换、不抛错。
  noFlag(mk('plain-object', { from: 'phys' }));
  noFlag(mk('null-subject', null));
  noFlag(mk('number-subject', 42));
  noFlag(mk('proto-constructor', 'constructor'));
  noFlag(mk('proto-toString', 'toString'));
  // 合法字符串学科不受影响。
  assert.deepEqual(mk('ok-shorthand', 'phys').flagLabels, ['串题改编']);
  assert.deepEqual(mk('ok-fullname', 'physics').flagLabels, ['串题改编']);
  // 直接命中不核学科类型：数组学科的原标识件仍按当前标识标记。
  const directArr = synthItem({ id: 'phys-force-buoyancy-fu' });
  directArr.subject = ['phys'];
  const directStore = importSafe(rawOf([directArr]), {
    slotById: { [directArr.id]: 'physics/2026/22' },
  });
  assert.deepEqual(directStore.clientQuestion(directArr.id).flags, ['material-suspect']);
  // 无题位约束的自定义策略不受学科类型核实限制。
  const origD = synthItem({ id: 'syn-custom-origin-d' });
  const revD = synthItem({ id: 'syn-custom-rev-d' });
  revD.subject = ['chem'];
  const customStore = importSafe(rawOf([origD, revD]), {
    slotById: { [revD.id]: 'chemistry/2026/9' },
    historyById: { [revD.id]: { originalId: 'syn-custom-origin-d', originalSha256: shaOk, version: 1 } },
    policy: { provenanceFlags: {
      'syn-custom-origin-d': { code: 'custom-free', label: '自定义无约束' } } },
  });
  assert.deepEqual(customStore.clientQuestion(revD.id).flagLabels, ['自定义无约束']);
});

test('作答前补图仅接受本题唯一、摘要与 PNG 签名均正确的受控资产', () => {
  const id = 'syn-extra-image';
  const raw = rawOf([synthItem({ id })]);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64');
  const figure = bytes => ({ src: 'supplementary/' + sha256(bytes) + '.png', sha256: sha256(bytes), alt: '合成示意图' });
  const fig = figure(png);
  const load = (figures, assets = { [fig.src]: png }) =>
    importSafe(raw, { assets, supplementalFiguresById: { [id]: figures } });
  const rejects = fn => assert.throws(fn, e => e instanceof LessonImportError && e.code === 'E_SUPPLEMENTAL_FIGURE');
  for (const bad of [
    null, {}, [null], [{}], [{ ...fig, id: 'foreign' }], [{ ...fig, frame: {} }],
    [fig, { ...fig, alt: '换注仍重复' }],
    ...['', '  ', 1, '甲'.repeat(121), '图\n注', '<img>', '![图](file.png)', fig.src].map(alt => [{ ...fig, alt }]),
    ...['../' + fig.src, './' + fig.src, fig.src + '?a', fig.src.replace('.png', '.jpg'),
      fig.src.replace('supplementary/', 'assets/'), fig.src.toUpperCase()].map(src => [{ ...fig, src }]),
    [{ ...fig, sha256: '0'.repeat(64) }], [{ ...fig, sha256: fig.sha256.toUpperCase() }],
  ]) rejects(() => load(bad));
  rejects(() => load([fig], {}));
  rejects(() => load([fig], { ['./' + fig.src]: png }));
  rejects(() => load([fig], { [fig.src]: Buffer.concat([png, Buffer.from([0])]) }));
  const invalid = Buffer.from(png);
  invalid[7] = 0;
  rejects(() => load([figure(invalid)], { [figure(invalid).src]: invalid }));
  rejects(() => importSafe(raw, { supplementalFiguresById: { unknown: [fig] }, assets: { [fig.src]: png } }));
  rejects(() => importSafe(raw, { supplementalFiguresById: { [id]: [fig] }, assets: { [fig.src]: png },
    policy: { historyOnly: { [id]: 'syn-active' } } }));
  rejects(() => importSafe(rawOf([synthItem({ id, figures: [{ id: 'old', src: 'old.png' }] })]), {
    supplementalFiguresById: { [id]: [fig] }, assets: { 'old.png': png, [fig.src]: png },
  }));
  const store = load([fig]);
  assert.equal(store.clientQuestion(id).stem.figures.length, 1);
  assert.equal(store.exportable, false);
  assert.equal(store.stats().publicExportAllowed, false);
  const prefix = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNg';
  const images = [png, ...['BAAAAwACS/Xd6g', 'AgAABAAD7+QY5A', 'BgAABQAE69OlZg', 'AQAABgAFg5cbEQ', 'BQAABwAGgM1iig', 'AwAACAAHKs/2PA']
    .map(data => Buffer.from(prefix + data + 'AAAABJRU5ErkJggg==', 'base64'))];
  const assets = Object.fromEntries(images.map(bytes => [figure(bytes).src, bytes]));
  assert.equal(load(images.slice(0, 6).map(figure), assets).clientQuestion(id).stem.figures.length, 6);
  rejects(() => load(images.map(figure), assets));
});

test('题图原始字节保全与 assetRef 取回，客户端不暴露资产路径', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const fig = { id: 'f1', src: 'content/assets/syn-fig/fig.png', alt: '合成图注' };
  const it = synthItem({ id: 'syn-fig', figures: [fig] });
  const store = importSafe(rawOf([it]), { assets: { [fig.src]: png } });
  const view = store.clientQuestion('syn-fig');
  const fv = view.stem.figures[0];
  assert.equal(fv.mime, 'image/png');
  assert.equal(store.getAssetByRef(fv.assetRef).bytes.equals(png), true);
  assert.ok(!JSON.stringify(view).includes('content/assets'));
  assert.equal(store.stats().missingAssetCount, 0);
});

test('公开导出收集只读既有目录，不读私有库，合成数据不进发布源', () => {
  const dir = mkdtempSync(join(tmpdir(), 'll-isolate-'));
  try {
    mkdirSync(join(dir, 'bank'));
    mkdirSync(join(dir, 'content-v2'));
    mkdirSync(join(dir, 'drills'));
    const publicItem = synthItem({ id: 'syn-public-only', exam: '原创', title: '合成原创题（原创）' });
    publicItem.practice = { topic: 't', difficulty: 'basic', purpose: 'practice' };
    writeFileSync(join(dir, 'content-v2', publicItem.id + '.json'), JSON.stringify(publicItem));
    const beforeFiles = readdirSync(join(dir, 'content-v2'));

    const privateItem = synthItem({ id: 'syn-private-only' });
    const store = importSafe(rawOf([privateItem]), { slotById: { 'syn-private-only': 'math/2025/3' } });
    store.clientQuestion('syn-private-only', { unlocked: ['p1'] });
    store.lookupSlot('math/2025/3');
    store.grade('syn-private-only', 'p1', 'A');

    assert.deepEqual(readdirSync(join(dir, 'content-v2')), beforeFiles);
    assert.deepEqual(collectItems(dir).items.map(i => i.id), ['syn-public-only']);
    assert.equal(store.exportable, false);
    assert.throws(() => importSafe(rawOf([privateItem]), { slotById: { 'syn-private-only': 'math/2025-3' } }), err => err.code === 'E_SLOT');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// —— 独立原题署名登记（合成正反样例；不涉任何真实署名）——

test('署名纯校验：题位须存在且符合 SLOT_RULE，C0/C1、行段分隔符与全不可见署名拒绝，可见署名放行', () => {
  const ok = { slot: 'math/2025/3', id: 'syn-x', sha256: 'a'.repeat(64), author: '署名甲' };
  const binding = { slot: 'math/2025/3', id: 'syn-x', sha256: 'a'.repeat(64) };
  assert.deepEqual(validateAttribution(ok, binding), { ok: true, author: '署名甲' });
  const fieldCases = [
    [ok, { ...binding, slot: null }],
    [ok, { ...binding, slot: 'math/2025-3' }],
    [ok, {}],
    [{ ...ok, slot: null }, binding],
    [{ ...ok, slot: 'math/2025/4' }, binding],
    [{ ...ok, id: 'syn-y' }, binding],
    [{ ...ok, sha256: 'b'.repeat(64) }, binding],
    [{ ...ok, license: '多余字段' }, binding],
    [{ slot: 'math/2025/3', id: 'syn-x', sha256: 'a'.repeat(64) }, binding],
    [{ ...ok, author: '署名甲 ' }, binding],
    [{ ...ok, author: '' }, binding],
    [{ ...ok, author: 42 }, binding],
    [{ ...ok, author: '坏\u0007甲' }, binding],
    [{ ...ok, author: '坏\u0085甲' }, binding],
    [{ ...ok, author: '行\u2028隔' }, binding],
    [{ ...ok, author: '段\u2029隔' }, binding],
    [{ ...ok, author: '\u200B\u200B' }, binding],
    [{ ...ok, author: '\uFEFF' }, binding],
    [{ ...ok, author: '长'.repeat(65) }, binding],
    ['not-object', binding],
    [null, binding],
  ];
  for (const [attr, b] of fieldCases) {
    assert.deepEqual(validateAttribution(attr, b), { ok: false, reason: 'field' },
      JSON.stringify([attr, b].map(x => (x && typeof x === 'object') ? Object.keys(x) : typeof x)));
  }
  assert.deepEqual(validateAttribution({ ...ok, author: '署名乙' }, { ...binding, sourceAuthor: '署名丙' }),
    { ok: false, reason: 'conflict' }, '原件已有不同作者按冲突拒绝');
  assert.deepEqual(validateAttribution({ ...ok, author: '署名丙' }, { ...binding, sourceAuthor: '署名丙' }),
    { ok: true, author: '署名丙' }, '原件作者与登记一致放行不覆盖');
  assert.deepEqual(validateAttribution(ok, { ...binding, sourceAuthor: ' ' }),
    { ok: true, author: '署名甲' }, '原件作者为空白视同缺作者');
  assert.equal(validAttributionAuthor('署名\u200B甲'), true, '内嵌零宽不整段拒绝');
  assert.equal(validAttributionAuthor('署名甲'), true);
});

test('装载层署名登记：仅原件缺作者时补充署名并带原题署名标记，绑定标识与进度键不变', () => {
  const base = synthItem({ id: 'syn-attr-a' });
  delete base.source.author;
  const raw = enc(base).toString('utf8');
  const sha = sha256(Buffer.from(raw, 'utf8'));
  const slot = 'math/2025/9';
  const load = attributionById => importLegacyLessons({
    rawById: { 'syn-attr-a': raw }, expectedSha256: { 'syn-attr-a': sha },
    slotById: { 'syn-attr-a': slot }, attributionById,
  });
  // 无署名旧件：完全旧行为，无 author、无标记。
  const plain = load({}).clientQuestion('syn-attr-a');
  assert.ok(!('author' in plain.source));
  assert.ok(!('attributionAuthor' in plain.source));

  const attribution = { slot, id: 'syn-attr-a', sha256: sha, author: '登记作者甲' };
  const store = load({ 'syn-attr-a': attribution });
  const view = store.clientQuestion('syn-attr-a');
  assert.equal(view.source.author, '登记作者甲');
  assert.equal(view.source.attributionAuthor, true);
  assert.equal(clientViewHasForbiddenKeys(view), false);
  assert.equal(view.sourceSha256, sha);
  assert.equal(view.progressKey, plain.progressKey);
  assert.equal(store.verifySha('syn-attr-a').ok, true);
  assert.deepEqual(Object.keys(view.source), ['exam', 'region', 'license', 'author', 'attributionAuthor']);

  // 每个绑定字段错配、字段缺失/多余、author 规则非法均拒绝，错误信息为固定文案不回显署名。
  const bad = [
    { ...attribution, slot: 'math/2025/8' }, { ...attribution, id: 'syn-other' },
    { ...attribution, sha256: '0'.repeat(64) }, { ...attribution, license: '多余字段' },
    { slot, id: 'syn-attr-a', sha256: sha }, { ...attribution, author: ' 空白前后' },
    { ...attribution, author: '' }, { ...attribution, author: 42 },
    { ...attribution, author: '坏\u0007甲' }, { ...attribution, author: '坏\u0085甲' },
    { ...attribution, author: '行\u2028隔' }, { ...attribution, author: '\u200B\u200B' },
    { ...attribution, author: '长'.repeat(65) }, 'not-object', null,
  ];
  const messages = new Set();
  for (const badAttr of bad) {
    try {
      load({ 'syn-attr-a': badAttr });
      assert.fail('应拒绝非法署名登记');
    } catch (err) {
      assert.ok(err instanceof LessonImportError && err.code === 'E_ATTRIBUTION');
      messages.add(err.message);
    }
  }
  assert.equal(messages.size, 1, '拒绝原因固定，不回显未信任内容');

  // 显式署名要求题位已存在且合法：条目缺题位时声明在场即拒绝。
  assert.throws(() => importLegacyLessons({
    rawById: { 'syn-attr-a': raw }, expectedSha256: { 'syn-attr-a': sha },
    attributionById: { 'syn-attr-a': attribution },
  }), err => err.code === 'E_ATTRIBUTION');
});

test('装载层署名登记：原件已有作者相同放行不覆盖、不同冲突拒绝，仅历史件补充展示且原件不改', () => {
  const mkStore = (item, author) => {
    const raw = enc(item).toString('utf8');
    const sha = sha256(Buffer.from(raw, 'utf8'));
    const slot = 'math/2025/10';
    return importLegacyLessons({
      rawById: { [item.id]: raw }, expectedSha256: { [item.id]: sha }, slotById: { [item.id]: slot },
      attributionById: { [item.id]: { slot, id: item.id, sha256: sha, author } },
    });
  };
  const sameView = mkStore(synthItem({ id: 'syn-attr-same' }), '合成作者').clientQuestion('syn-attr-same');
  assert.equal(sameView.source.author, '合成作者', '一致时保留原件署名');
  assert.ok(!('attributionAuthor' in sameView.source), '一致时不加原题署名标记');
  assert.throws(() => mkStore(synthItem({ id: 'syn-attr-diff' }), '登记作者乙'),
    err => err instanceof LessonImportError && err.code === 'E_ATTRIBUTION', '不同作者拒绝覆盖');

  const hid = Object.keys(LEGACY_LESSON_POLICY.historyOnly)[0];
  const hItem = synthItem({ id: hid, title: '合成历史件' });
  delete hItem.source.author;
  const hraw = enc(hItem).toString('utf8');
  const hsha = sha256(Buffer.from(hraw, 'utf8'));
  const hslot = 'math/2024/11';
  const store = importLegacyLessons({
    rawById: { [hid]: hraw }, expectedSha256: { [hid]: hsha }, slotById: { [hid]: hslot },
    attributionById: { [hid]: { slot: hslot, id: hid, sha256: hsha, author: '登记作者丙' } },
  });
  const rec = store.getHistoryRecord(hid);
  assert.equal(rec.source.author, '登记作者丙');
  assert.equal(rec.source.attributionAuthor, true);
  assert.equal(rec.sha256, hsha, '历史标识不变');
  assert.ok(!('author' in store.getHistoryOnlyItem(hid).source), '原件字节与来源不改');
  assert.throws(() => importLegacyLessons({
    rawById: { [hid]: hraw }, expectedSha256: { [hid]: hsha }, slotById: { [hid]: hslot },
    attributionById: { [hid]: { slot: hslot, id: hid, sha256: hsha, author: ' 空白署名' } },
  }), err => err.code === 'E_ATTRIBUTION', '仅历史件错绑同样拒绝');
});
