import { lessonSubjectSlotOf } from '../../shared/lessons/legacy-lessons.mjs';
import { isPlainObject, proseFindings, controlsFindings, unitsOf, groupInfoOf, figureAssetFindings,
  supplementalIdsOf, boardFindings, unitFindings, stageListFindings } from './legacy-quality-rules.mjs';

export const SHA_RULE = /^[0-9a-f]{64}$/;
export const ID_RULE = /^[a-zA-Z0-9_-]+$/;
const PNG_HEX_HEAD = '89504e470d0a1a0a';

// —— 逐件教学质检（可复用入口：解析后的 Item v2 + 逐件上下文 → 结构化诊断与分段计数）——
// context: { id, slot, assets(Map: 规范键→{head,length,sha256,canonical}), extraConditions,
//            supplementalFigures, emit(code, path, level), counts(全局累计) }
export function qualityItem(item, context) {
  const { id, slot, assets, extraConditions, supplementalFigures, emit, counts } = context;
  const seg = { units: 0, groups: 0, steps: 0, figures: 0, options: 0, supplemental: 0, stages: 0 };
  let answerableUnits = 0;
  const ctx = { emit, counts, assets, figureIds: new Set() };

  if (item?.v !== 2 || typeof item.id !== 'string' || !ID_RULE.test(item.id) || item.id !== id) {
    emit('E-SCHEMA', 'v/id', 'fatal');
    return seg;
  }
  controlsFindings(item, '', emit);
  if (typeof item.stem?.text !== 'string' || !isPlainObject(item.source)) {
    emit('E-SCHEMA', 'stem.text/source', 'fatal');
    return seg;
  }
  if (item.parts !== undefined && !Array.isArray(item.parts)) {
    emit('E-SCHEMA', 'parts', 'fatal');
    return seg;
  }
  const validUnits = new Set();
  if (Array.isArray(item.parts)) {
    const partIds = new Set();
    let partsOk = true;
    for (const [i, part] of item.parts.entries()) {
      if (!isPlainObject(part) || typeof part.id !== 'string' || !part.id.trim() || partIds.has(part.id)) {
        emit('E-PART-ID', 'parts[' + i + '].id', 'fatal');
        partsOk = false;
      }
      partIds.add(part?.id);
      if (isPlainObject(part) && isPlainObject(part.model) && isPlainObject(part.model.answer)) {
        validUnits.add(i);
      } else {
        emit('E-SCHEMA', 'parts[' + i + '].model.answer', 'fatal');
      }
    }
    if (!partsOk) emit('E-PART-ID', 'parts.id', 'fatal');
  } else if (!isPlainObject(item.model) || !isPlainObject(item.model.answer)) {
    emit('E-SCHEMA', 'model.answer', 'fatal');
    return seg;
  } else {
    validUnits.add(-1);
  }
  // 学科词表：旧库实值 math/phys/chem，保留全名；映射后与题位首段核对跨学科。
  // 旧库 subject 实值 math/phys/chem，slot 首段为 math/physics/chemistry；保留全名并严格映射。
  // 学科词表与装载层共用同一张冻结表，查找经 lessonSubjectSlotOf（从 legacy-lessons.mjs 导入）
  // 核实字符串自有键，不强制转换。
  const mappedSubject = lessonSubjectSlotOf(item.subject);
  if (!mappedSubject) emit('E-SUBJECT', 'subject', 'fatal');
  else if (typeof slot === 'string' && slot.split('/')[0] !== mappedSubject) {
    emit('E-SUBJECT-SLOT', 'subject', 'fatal');
  }

  // —— 标题与来源标签（原始追溯；不伪造原创；逐字段核实，互不吞没）——
  proseFindings(item.title, 'title', emit);
  const title = String(item.title ?? '');
  const theme = title.replace(/（原创(?:先修检查|进阶变式|基础诊断|保留复测|标准练习)?）$/, '').trim();
  if (/（原创.+）$/.test(title) || /原创|自编/.test(title)) emit('E-TITLE-ORIGINAL-CLAIM', 'title', 'fatal');
  if (!theme || /选择题|填空题|解答题|计算题|判断题|综合题|原创/.test(theme)) {
    emit('E-TITLE-EXAM-TYPE', 'title', 'fatal');
  }
  if (item.source.exam === '原创') emit('E-SOURCE-ORIGINAL', 'source.exam', 'fatal');
  for (const key of ['exam', 'region', 'author']) {
    if (typeof item.source[key] !== 'string' || !item.source[key].trim()) {
      emit('E-SOURCE-FIELD', 'source.' + key, 'fatal');
    }
  }
  if (typeof item.source.license !== 'string' || !item.source.license.trim()) {
    // 缺许可亦计待核：未授权阻断，区别于教学判定与本机可运行性。
    emit('E-LICENSE-MISSING', 'source.license', 'fatal');
    counts.licensePending++;
  } else if (item.source.license !== '仅供本地验证') {
    emit('W-LICENSE-PENDING', 'source.license', 'review');
    counts.licensePending++;
  } else {
    counts.licenseLocal++;
  }
  if (typeof item.source.exam === 'string' && item.source.exam.trim() && !title.includes(item.source.exam)) {
    emit('W-TITLE-SOURCE', 'title', 'review');
  }

  // —— 题面 ——
  proseFindings(item.stem.text, 'stem.text', emit);
  if (item.stem.note !== undefined) proseFindings(item.stem.note, 'stem.note', emit);

  // —— 题图（索引 + 实际可取；路径带下标）——
  const stemFigures = item.stem.figures;
  const figureRecords = [];
  if (stemFigures === undefined) {
    counts.skipped.figuresAbsent++;
  } else if (!Array.isArray(stemFigures)) {
    emit('E-SCHEMA', 'stem.figures', 'fatal');
  } else {
    const ids = new Set();
    stemFigures.forEach((fig, i) => {
      const fid = fig?.id;
      if (typeof fid !== 'string' || !fid.trim() || ids.has(fid)) {
        emit('E-FIGURE-ID', 'stem.figures[' + i + '].id', 'fatal');
      }
      ids.add(fid);
      if (typeof fig?.alt !== 'string' || !fig.alt.trim()) {
        emit('OLD-ALT-ABSENT', 'stem.figures[' + i + '].alt', 'review');
      } else {
        proseFindings(fig.alt, 'stem.figures[' + i + '].alt', emit);
      }
      if (fig?.src !== undefined && typeof fig.src !== 'string') {
        emit('E-SCHEMA', 'stem.figures[' + i + '].src', 'fatal');
        return;
      }
      if (typeof fig?.src === 'string') {
        const info = figureAssetFindings(fig.src, 'stem.figures[' + i + ']', assets, emit);
        figureRecords.push({ id: fig.id, ok: !!info, sha: info?.sha256 ?? null });
      } else {
        // 场景题图：按 figureModelOf 口径构造板书模型核查。
        const shared = item.shared ?? {};
        boardFindings({
          board: fig?.board ?? shared.board ?? { range: [[-1, 11], [-1, 9]] },
          points: shared.points ?? [],
          vars: shared.vars ?? [],
          defs: shared.defs ?? [],
          measures: shared.measures ?? [],
          scene: fig?.scene ?? [],
        }, 'stem.figures[' + i + '].', emit);
        figureRecords.push({ id: fig?.id, ok: true, sha: null });
      }
    });
  }
  for (const rec of figureRecords) {
    if (rec.id !== undefined && rec.id !== null && rec.ok) ctx.figureIds.add(rec.id);
  }
  seg.figures = figureRecords.length;

  // —— 补图（导入同口径：字段、路径摘要、图注、资产 PNG、重复、仅限在用件）——
  const sups = supplementalFigures;
  if (sups !== undefined && sups !== null) {
    if (!Array.isArray(sups) || sups.length > 6) {
      emit('E-SUPPLEMENT-COUNT', 'supplementalFigures', 'fatal');
    } else {
      const allocated = supplementalIdsOf(item, sups.length);
      const seenSha = new Set(figureRecords.map(rec => rec.sha).filter(Boolean));
      sups.forEach((entry, i) => {
        const path = 'supplementalFigures[' + i + ']';
        if (!isPlainObject(entry) || Object.keys(entry).length !== 3 ||
            !['src', 'sha256', 'alt'].every(k => Object.hasOwn(entry, k))) {
          emit('E-SUPPLEMENT-FIELD', path, 'fatal');
          return;
        }
        if (typeof entry.sha256 !== 'string' || !SHA_RULE.test(entry.sha256) ||
            entry.src !== 'supplementary/' + entry.sha256 + '.png') {
          emit('E-SUPPLEMENT-FORMAT', path, 'fatal');
          return;
        }
        if (typeof entry.alt !== 'string' || !entry.alt.trim() || entry.alt.length > 120 ||
            /[\p{Cc}\p{Cf}<>\u2028\u2029]|\]\(|supplementary\/|:\/\//u.test(entry.alt)) {
          emit('E-SUPPLEMENT-ALT', path + '.alt', 'fatal');
        } else {
          proseFindings(entry.alt, path + '.alt', emit);
        }
        const asset = assets.get(entry.src);
        if (!asset || !asset.canonical || asset.sha256 !== entry.sha256 || !asset.length ||
            asset.head !== PNG_HEX_HEAD) {
          emit('E-SUPPLEMENT-ASSET', path, 'fatal');
        } else if (seenSha.has(asset.sha256)) {
          emit('E-SUPPLEMENT-DUP', path, 'fatal');
        } else {
          seenSha.add(asset.sha256);
          ctx.figureIds.add(allocated[i]);
        }
        seg.supplemental++;
      });
    }
  }
  counts.supplemental += seg.supplemental;

  // —— 读题阶段（一级 stages 与嵌套 stem.stages 各自独立检查，双写不遮蔽，路径区分、
  // 计数相加；两键均缺省才报一次 W-STAGE-ABSENT 并加一次 skipped.stagesAbsent，保留兼容）——
  const hasTopStages = item.stages !== undefined;
  const hasStemStages = item.stem.stages !== undefined;
  if (!hasTopStages && !hasStemStages) {
    emit('W-STAGE-ABSENT', 'stem.stages', 'review');
    counts.skipped.stagesAbsent++;
  }
  const topStages = hasTopStages ? stageListFindings(item.stages, 'stages', item.stem.text, emit) : 0;
  const stemStages = hasStemStages ? stageListFindings(item.stem.stages, 'stem.stages', item.stem.text, emit) : 0;
  seg.stages = topStages + stemStages;
  counts.stages += seg.stages;

  // —— 补充便签（播放器不展示：只查结构，损坏报需复核）——
  if (item.stem.notes !== undefined) {
    if (!Array.isArray(item.stem.notes)) {
      emit('OLD-NOTES-BROKEN', 'stem.notes', 'review');
    } else {
      const partIds = new Set((Array.isArray(item.parts) ? item.parts : []).map(p => p?.id));
      const noteIds = new Set();
      let broken = false;
      for (const note of item.stem.notes) {
        if (!isPlainObject(note) || typeof note.id !== 'string' || !note.id.trim() ||
            noteIds.has(note.id) || !partIds.has(note.before) || noteIds.has(note.before)) {
          broken = true;
        }
        noteIds.add(note?.id);
      }
      if (broken) emit('OLD-NOTES-BROKEN', 'stem.notes', 'review');
    }
  } else {
    counts.skipped.notesAbsent++;
  }

  // —— 分问逐一检查（多错全量收集）——
  const units = unitsOf(item);
  const groups = groupInfoOf(item);
  const stepsBefore = counts.steps;
  const optionsBefore = counts.options;
  for (const [i, unit] of units.entries()) {
    const partIndex = unit.part ? i : -1;
    if (unit.part && !validUnits.has(partIndex)) continue;
    const mode = unitFindings(item, unit, i, Array.isArray(item.parts), units.length, ctx);
    if (mode !== 'explain-only') answerableUnits++;
  }
  if (!answerableUnits) emit('E-NONE-ANSWERABLE', 'answer.input', 'fatal');
  seg.units = units.length;
  seg.groups = groups.groupCount;
  seg.steps = counts.steps - stepsBefore;
  seg.options = counts.options - optionsBefore;
  counts.groups += groups.groupCount;
  counts.figures += figureRecords.length;

  // —— 补充条件（导入同口径 + 展示文案规则）——
  const conds = extraConditions;
  if (conds !== undefined && conds !== null) {
    if (!Array.isArray(conds) || conds.length > 32) {
      emit('E-CONDITION-SHAPE', 'extraConditions', 'fatal');
    } else {
      conds.forEach((cond, i) => {
        const path = 'extraConditions[' + i + ']';
        if (!isPlainObject(cond) || Object.keys(cond).some(k => k !== 'partLabel' && k !== 'text')) {
          emit('E-CONDITION-FIELD', path, 'fatal');
          return;
        }
        if (typeof cond.partLabel !== 'string' || !cond.partLabel.length || cond.partLabel.length > 24 ||
            typeof cond.text !== 'string' || !cond.text.trim() || cond.text.length > 600) {
          emit('E-CONDITION-FIELD', path, 'fatal');
        } else if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(cond.text)) {
          emit('E-CONDITION-CTRL', path + '.text', 'fatal');
        } else {
          proseFindings(cond.text, path, emit);
        }
        const labelHit = units.filter(u => u.label === cond.partLabel);
        const subHit = labelHit.length ? [] : units.filter(u => groups.byPart.get(u.key)?.sub === cond.partLabel);
        const hit = labelHit.length ? labelHit : subHit;
        if (hit.length !== 1) emit('E-CONDITION-TARGET', path + '.partLabel', 'fatal');
      });
    }
  }

  return seg;
}
