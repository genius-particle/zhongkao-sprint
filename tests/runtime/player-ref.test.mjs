import assert from 'node:assert/strict';
import test from 'node:test';
import { lessonHelpActions, parseQuestionRef, personalParts, refSourceLabel, stageLine } from '../../shared/runtime/player-ref.mjs';
import { panelsFor } from '../../shared/runtime/player.mjs';

test('四类来源解析为统一 Ref，未知标识拒绝', () => {
  assert.deepEqual(parseQuestionRef('phys-motion-basic'), { source: 'item', id: 'phys-motion-basic' });
  assert.deepEqual(parseQuestionRef('lesson-235cd23a'), { source: 'lesson', id: '235cd23a' });
  assert.deepEqual(parseQuestionRef('paper-physics-2024-14'),
    { source: 'sample', subject: 'physics', year: 2024, number: 14, entry: 'solve' });
  assert.deepEqual(parseQuestionRef('paper-chemistry-2025-8'),
    { source: 'sample', subject: 'chemistry', year: 2025, number: 8, entry: 'solve' });
  assert.deepEqual(parseQuestionRef('personal-abc-1'), { source: 'personal', id: 'personal-abc-1' });
  // 形近但不成立的标识按 /item/$id 的既有行为落入原创题分支，不算解析失败。
  assert.deepEqual(parseQuestionRef('lesson-'), { source: 'item', id: 'lesson-' });
  assert.deepEqual(parseQuestionRef('paper-physics-24-1'), { source: 'item', id: 'paper-physics-24-1' });
  for (const bad of ['Lesson-x', '上标', '', null, undefined]) {
    assert.equal(parseQuestionRef(bad), undefined, bad);
  }
});

test('来源标签按来源与预览/作答入口区分', () => {
  assert.equal(refSourceLabel(parseQuestionRef('phys-motion-basic')), '原创练习');
  assert.equal(refSourceLabel(parseQuestionRef('lesson-235cd23a')), '真题分问');
  assert.equal(refSourceLabel({ source: 'sample', subject: 'math', year: 2024, number: 19, entry: 'solve' }), '数学样例作答');
  assert.equal(refSourceLabel({ source: 'sample', subject: 'physics', year: 2024, number: 14, entry: 'solve' }), '物理样例作答');
  assert.equal(refSourceLabel({ source: 'sample', subject: 'math', entry: 'preview' }), '数学样例预览');
  assert.equal(refSourceLabel(parseQuestionRef('personal-abc')), '个人拍照题');
  assert.equal(refSourceLabel(null), '');
});

test('舞台提示区分预览、作答与回看，并按来源拒绝不存在的动作', () => {
  const item = parseQuestionRef('phys-motion-basic');
  assert.deepEqual(stageLine(item, 'answer', { submit: 'grade', help: true }), {
    source: 'item', mode: 'answer', answerable: true, label: '原创练习',
    note: '可作答 · 提交判分 · 可求助',
  });
  // 原创题只有提交判分，不接受自评动作。
  assert.equal(stageLine(item, 'answer', { submit: 'self', help: false }).note, '可作答');
  // 回看与预览都不显示提交；预览中真实存在的求助（如推导讲解步骤）仍可提示。
  assert.equal(stageLine(item, 'review', { submit: 'grade', help: true }).note, '回看复习 · 可求助');
  assert.equal(stageLine(item, 'preview', { submit: 'grade', help: false }).note, '仅预览 · 不可提交');
  assert.equal(stageLine(item, 'preview', { submit: 'grade', help: true }).note, '仅预览 · 不可提交 · 可求助');
  assert.equal(stageLine(item, 'preview', { submit: 'grade' }).answerable, false);

  const lesson = parseQuestionRef('lesson-235cd23a');
  assert.equal(stageLine(lesson, 'answer', { submit: 'grade', help: true }).note, '可作答 · 提交判分 · 可求助');
  assert.equal(stageLine(lesson, 'answer', { submit: 'self', help: true }).note, '可作答 · 对照自评 · 可求助');
  assert.equal(stageLine(lesson, 'preview', { help: true }).note, '仅预览 · 不可提交 · 可求助');

  const math = { source: 'sample', subject: 'math', year: 2024, number: 19, entry: 'solve' };
  const science = parseQuestionRef('paper-physics-2024-14');
  // 样例有判分或自评，没有求助入口；未知来源不渲染舞台。
  assert.equal(stageLine(math, 'answer', { submit: 'grade', help: true }).note, '可作答 · 提交判分');
  assert.equal(stageLine(science, 'answer', { submit: 'self', help: true }).note, '可作答 · 对照自评');
  assert.equal(stageLine({ ...science, entry: 'preview' }, 'preview').label, '物理样例预览');
  assert.equal(stageLine({ ...science, entry: 'preview' }, 'preview').note, '仅预览 · 不可提交');

  const personal = parseQuestionRef('personal-abc');
  assert.deepEqual(stageLine(personal, 'review', { submit: 'grade', help: true }), {
    source: 'personal', mode: 'review', answerable: false, label: '个人拍照题',
    note: '图文复习 · 仅本机保存',
  });
  assert.equal(stageLine(personal, 'answer', { submit: 'grade', help: true }).answerable, false);
  assert.equal(stageLine(personal, 'answer', { submit: 'grade', help: true }).note, '图文复习 · 仅本机保存');
  // 样例没有求助入口，即使调用方传入也不显示可求助。
  assert.equal(stageLine(math, 'preview', { help: true }).note, '仅预览 · 不可提交');

  assert.equal(stageLine(null, 'answer'), undefined);
  assert.equal(stageLine(item, 'solve'), undefined);
  assert.equal(stageLine({ source: 'unknown' }, 'answer'), undefined);
});

test('课件求助提示与可见求助按钮共用同一判据', () => {
  const base = {
    mode: 'choice', answerable: true, exam: false, solvedView: false, explaining: false,
    lastResult: null, hasSteps: false, canRequestReference: false, stepsUnlocked: 0, totalSteps: 0,
  };

  // 非考试、未答错：即使有步骤或参考答案请求权限，答题表单也不渲染求助按钮。
  assert.equal(lessonHelpActions({ ...base, canRequestReference: true }).any, false);
  assert.equal(lessonHelpActions({ ...base, hasSteps: true, totalSteps: 2, canRequestReference: true }).any, false);
  // 答错后原有按钮才出现：有步骤给关键步骤与完整过程，无步骤有参考时给参考答案。
  assert.deepEqual(
    (({ keySteps, answerSteps, answerReference, any }) => ({ keySteps, answerSteps, answerReference, any }))
      (lessonHelpActions({ ...base, lastResult: 'wrong', hasSteps: true, totalSteps: 2, canRequestReference: true })),
    { keySteps: true, answerSteps: true, answerReference: true, any: true },
  );
  assert.equal(lessonHelpActions({ ...base, lastResult: 'wrong', canRequestReference: true }).answerReference, true);
  assert.equal(lessonHelpActions({ ...base, lastResult: 'wrong' }).any, false);

  // 考试题首屏即可展开完整过程或参考答案；展开讲解后按钮移入讲解区仍算可求助。
  assert.equal(lessonHelpActions({ ...base, exam: true, hasSteps: true, totalSteps: 2 }).answerSteps, true);
  assert.equal(lessonHelpActions({ ...base, exam: true, canRequestReference: true }).answerReference, true);
  assert.equal(lessonHelpActions({ ...base, exam: true, canRequestReference: true }).any, true);
  assert.deepEqual(
    (({ answerSteps, answerReference, explainingSteps, explainingReference, any }) =>
      ({ answerSteps, answerReference, explainingSteps, explainingReference, any }))
      (lessonHelpActions({ ...base, exam: true, explaining: true, canRequestReference: true })),
    { answerSteps: false, answerReference: false, explainingSteps: false, explainingReference: true, any: true },
  );
  assert.equal(lessonHelpActions({ ...base, exam: true, explaining: true, totalSteps: 2, stepsUnlocked: 1 }).explainingSteps, true);

  // 推导讲解单元：有步骤可逐步看解析；无步骤且非考试时仍可请求参考答案。
  const explain = { ...base, mode: 'explain-only', answerable: false };
  assert.equal(lessonHelpActions({ ...explain, hasSteps: true, totalSteps: 2 }).any, true);
  assert.equal(lessonHelpActions({ ...explain, canRequestReference: true }).explainReference, true);
  assert.equal(lessonHelpActions(explain).any, false);
  // 开放作答：未解锁完可继续看步骤，参考例未展开可请求，全部用尽且无参考则不再提示。
  const manual = { ...base, mode: 'manual-review', totalSteps: 2 };
  assert.equal(lessonHelpActions(manual).manualSteps, true);
  assert.equal(lessonHelpActions({ ...manual, stepsUnlocked: 2 }).manualSteps, false);
  assert.equal(lessonHelpActions({ ...manual, stepsUnlocked: 2, canRequestReference: true }).manualReference, true);
  assert.equal(lessonHelpActions({ ...manual, stepsUnlocked: 2 }).any, false);
  // 答对回看且未展开讲解时没有求助按钮；展开讲解后若还有未解锁步骤才提示。
  const solved = { ...base, solvedView: true, exam: true, totalSteps: 2, stepsUnlocked: 1 };
  assert.equal(lessonHelpActions(solved).any, false);
  assert.equal(lessonHelpActions({ ...solved, explaining: true }).explainingSteps, true);
});

test('个人题分问按共用面板契约生成，只读无必答', () => {
  const stem = { text: '1 + 2 = ?' };
  const panels = panelsFor({ stem, parts: personalParts });
  assert.equal(panels.length, 1);
  assert.equal(panels[0].id, 'p1');
  assert.equal(panels[0].required, false);
  assert.equal(panels[0].ask, '对照原图复习');
});
