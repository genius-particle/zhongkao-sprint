import { frame } from '../board.mjs';
import { needsBoard } from '../model.mjs';
import { publicInput } from '../runtime/player.mjs';
import { PRIVATE_LESSON_SCOPE, clone, isPlainObject, unitsOf, answerSpecOf, isManualReview,
  isAnswerableUnit, effectiveModel, stepsOf, groupUnits } from './legacy-units.mjs';

function figureModelOf(item, fig) {
  const shared = item.shared || {};
  return {
    board: fig.board || shared.board || { range: [[-1, 11], [-1, 9]] },
    points: shared.points || [],
    vars: shared.vars || [],
    defs: shared.defs || [],
    measures: shared.measures || [],
    scene: fig.scene || [],
    steps: [{ id: 'fig', say: '' }],
    events: [],
  };
}

function cleanBoardFrame(boardModel, index) {
  const f = frame(boardModel, index);
  if (!f) return null;
  return { index, renderer: f.renderer, bounds: f.bounds, nodes: f.nodes };
}

// 来源公开视图：仅字符串化的既有字段；登记补充的原题署名以 author 返回并带单一布尔标记
// attributionAuthor，供展示注明「原题署名」而非改编者/讲解作者/权利人，其余登记信息不外传。
export function publicSource(source = {}, attributionAuthor) {
  const out = {};
  for (const key of ['exam', 'region', 'author', 'license']) {
    if (typeof source[key] === 'string') out[key] = source[key];
  }
  if (attributionAuthor !== undefined) {
    out.author = attributionAuthor;
    out.attributionAuthor = true;
  }
  return out;
}

// 原卷绑定已校验题位、题件和裁图。提示随分问返回，不改原件和学档键。
const thermistorConditions = {
  p1: '原图第（1）问混入了木板和测力传感器实验。本练习按配套作图板做电路纠错，假定只有一处接线错误。',
  p2: '原图第（1）问混入木板实验，接线说明不完整。本问按配套练习中改正后的电路，判断闭合开关前滑片的位置。',
  p3: '原图电阻箱量程为 0～999.9 Ω，本练习设为 0～9999.9 Ω。图（c）倍率重复，旋钮数字不清，无法从图中唯一读数。本问按配套解析的参考读数判分，可直接查看解析。',
  p4: '按题干，只闭合 S 和 S₁ 时接入的是热敏电阻，电阻箱不参与测量。本问根据 10 ℃ 时移动滑片前后指针的表现判断，不用图（c）的争议读数或表中温度变化趋势。',
  p5: '配套解析采用的 10 ℃ 读数与题干所述变化趋势不符。本问按图（d）、表中已给数据和题干所述趋势判断，不代入前面的电阻箱读数。',
  p6: '配套解析采用的 10 ℃ 读数与题干所述变化趋势不符。本问假定温度降低时仍遵循表中已给数据的变化趋势，按图（d）分析。',
};

// #15 六题：原题已知条件与练习补设的差异逐分问登记。文本只说明条件来源，不含答案、
// 计算结论或解法；命中的分问在学档中不计独立掌握（见 lesson-runtime）。
const buoyancyBlockNote = '原卷称「铝块」漂浮，本练习改称「物块」。是否空心原卷未说明。各问按题给数据和漂浮条件判分。';
const disputedConditions = {
  'physics/2026/21': thermistorConditions,
  'physics/2026/18': {
    p3: '原表第 3 min 一格与图（c）读数及解析转述的参考值存在分歧。图（c）须按等距刻度读。本问依图（c）作答判分，不代表实验当时的实际水温。',
  },
  'physics/2026/22': { p1: buoyancyBlockNote, p2: buoyancyBlockNote, p3: buoyancyBlockNote },
  'physics/2026/24': {
    p2: '原表头文字无法辨认，左列残留单位与风速量纲不符。本练习假定左列为风速（m/s），右列为该风速的累计时长（h）。本问按此假定和图（a）判分。',
    p6: '解析转述的参考值与按题面数据的推算存在差异。本练习假定替代前后 IT 设备年耗电量相同。本问按题面数据判分，结果仅供教学复核。',
  },
  'physics/2024/9': {
    p1: '原表只给四组离散数据。本练习补设灯丝电阻随电流连续且严格递增。本问按练习假定判分，分歧见讲解。',
  },
  'math/2025/16': {
    p2: '原卷扫描第一、二项之间是加号。本问练习采用除号（旧练习版本），幂次待核。本问按练习除式判分，化简结果不能用于原图加式。',
  },
  'math/2025/18': {
    p4: '原卷年级总人数缺损。本练习补设 320 人（未经原卷核实）。估算依赖这一补设条件，按补设人数判分。',
  },
};

// #15 物理 2026/22 p3：题件占位「可用 1e-4 记法」与判分器实际接受写法不符。
// 投影层仅对登记题包改写输入提示，题件数据、绑定、摘要与判分器不变。
const inputHintFixes = {
  'physics/2026/22': { p3: '填小数或用 a*10^n 表示，单位 m³' },
};

function unitModeOf(unit) {
  if (!isAnswerableUnit(unit)) return 'explain-only';
  if (isManualReview(answerSpecOf(unit))) return 'manual-review';
  if (answerSpecOf(unit).input?.wiring) return 'wiring';
  const kind = answerSpecOf(unit).kind;
  return kind === 'draw' ? 'draw' : kind === 'choice' ? 'choice' : kind === 'text' ? 'text' : 'value';
}

export function unitSummary(unit) {
  const mode = unitModeOf(unit);
  const answerable = mode !== 'explain-only';
  return { id: unit.key, label: unit.label, mode, answerable, required: answerable && mode !== 'manual-review' };
}

export function clientQuestion(r, assetRefsByKey, { unlocked = [], stepLimits = null, revealAnswers = [] } = {}) {
  if (!r) return null;
  const open = new Set(unlocked);
  const reveal = new Set(revealAnswers);
  const missingAssets = [];
  const figures = (r.item.stem?.figures ?? []).map(fig => {
    if (typeof fig.src === 'string') {
      const refInfo = assetRefsByKey.get(fig.src) ?? null;
      if (!refInfo) missingAssets.push(fig.id ?? 'fig');
      return { id: fig.id, alt: typeof fig.alt === 'string' ? fig.alt : '', kind: 'asset',
        assetRef: refInfo?.assetRef ?? null, mime: refInfo?.mime ?? null };
    }
    const built = cleanBoardFrame(figureModelOf(r.item, fig), 0);
    return { id: fig.id, alt: typeof fig.alt === 'string' ? fig.alt : '', kind: 'scene',
      frame: built ? { renderer: built.renderer, bounds: built.bounds, nodes: built.nodes } : null };
  });
  figures.push(...r.supplementalFigures.map(fig => ({ ...fig })));
  const units = unitsOf(r.item);
  // 精确题包绑定：仅当本机题件与裁图摘要和公开登记一致时挂待核提示，另行修订不继承。
  const disputedByPart = r.matchesPublicBinding ? disputedConditions[r.slot] : null;
  const hintFixes = r.matchesPublicBinding ? inputHintFixes[r.slot] : null;
  const unitDisplay = new Map(groupUnits(units).flatMap(g => g.items.map(it => [it.partKey, it])));
  const parts = units.map(u => {
    const model = effectiveModel(r.item, u);
    const steps = stepsOf(model);
    const limit = isPlainObject(stepLimits) && Number.isInteger(stepLimits[u.key]) ? stepLimits[u.key] : steps.length;
    const allowed = open.has(u.key) ? Math.max(0, Math.min(steps.length, limit)) : 0;
    const ans = answerSpecOf(u);
    const summary = unitSummary(u);
    const { mode } = summary;
    const view = {
      ...summary, unitLabel: unitDisplay.get(u.key)?.sub || u.label,
      stepLabel: unitDisplay.get(u.key)?.stepLabel || '整题作答', ask: u.ask,
      hasReferenceAnswer: typeof ans?.text === 'string' && ans.text.trim().length > 0,
      hasBoard: needsBoard(model), totalSteps: steps.length, stepsUnlocked: allowed > 0,
      ...(mode === 'wiring' ? { wiring: clone(r.wiring.get(u.key)) }
        : mode === 'manual-review' ? { textInput: true } : publicInput({ answer: isPlainObject(ans) ? ans : undefined })),
      ...(mode === 'value' && ans?.kind === 'value' && ans.input?.literalReading === true ? { literalReading: true } : {}),
      ...(mode === 'value' && ans?.kind === 'value' && ans.input?.scientificNotation === true ? { scientificNotation: true } : {}),
    };
    if (isPlainObject(ans) && ans.kind === 'choice') {
      view.multi = typeof ans.key === 'string' && ans.key.replace(/\s+/g, '').length > 1;
    }
    if (allowed > 0) view.steps = steps.slice(0, allowed).map((s, index) => ({ index, id: s.id, say: s.say }));
    if (reveal.has(u.key) && view.hasReferenceAnswer) view.referenceAnswer = ans.text;
    if (r.condByPart.has(u.key)) view.extraConditions = [...r.condByPart.get(u.key)];
    const disputedNote = disputedByPart?.[u.key];
    if (disputedNote) view.disputedCondition = disputedNote;
    const hintFix = hintFixes?.[u.key];
    if (hintFix) view.placeholder = hintFix;
    return view;
  });
  return {
    ...(r.originalExam ? { originalExam: clone(r.originalExam), score: r.score } : {}),
    v: 2, id: r.id, subject: r.subject, title: r.title, slot: r.slot, progressKey: r.progressKey,
    scope: PRIVATE_LESSON_SCOPE, exportable: false, isSingle: parts.length === 1,
    groups: groupUnits(units),
    flags: [...r.flags], flagLabels: [...r.flagLabels], exactTranscript: r.exactTranscript,
    source: publicSource(r.item.source, r.attributionAuthor), sourceSha256: r.sha256, history: r.history,
    stem: { text: r.item.stem.text, figures }, parts,
    scoreMigrationBySlot: false, masteryCounted: false,
  };
}
