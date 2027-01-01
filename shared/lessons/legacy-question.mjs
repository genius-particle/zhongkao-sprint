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
  const disputed = r.matchesPublicBinding && r.slot === 'physics/2026/21';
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
    if (disputed) view.disputedCondition = thermistorConditions[u.key];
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
