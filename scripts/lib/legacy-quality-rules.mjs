import { expectedOf, gradeItemAnswer } from '../../shared/grade.mjs';
import { exactRationalTargetParts } from '../../shared/lessons/legacy-lessons.mjs';
import { validWiring } from '../../shared/lessons/lesson-wiring.mjs';

const MAIN_LABEL = /^[（(](\d+)[）)]/;
const SINGLE_PART_ID = 'p1';
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
// 报告路径中的字段名约束：非法字段名一律以 [field] 占位，不透传原文。
const PATH_KEY_RULE = /^[A-Za-z0-9_$]{1,64}$/;

export const isPlainObject = v => !!v && typeof v === 'object' && !Array.isArray(v);

// —— 展示文案规则（逐条保留 checkItem 默认口径，逐规则独立报出，不只报首错）——
const GAMING_RULE = /滑块|主读数|副读数|画布|本课件|用户|待机|关卡|闯关|通关|一关一问|可动量|总览|第\s*[一二三四五六七八九十百\d]+\s*关|(?<![开有相把])关\s*\d|[一二三四五六七八九十两几]\s*关/;
const DOT_RULE = /•|(?<![a-zA-Z0-9)²³])·|·(?![a-zA-Z0-9(])/;
const MULT_RULE = /[a-zA-Z0-9²³]　[a-zA-Z0-9]/;
const DOC_RULE = /[\u4e00-\u9fffA-Za-z0-9·_\-]{2,60}\.md/;
const METAPHOR_RULE = /收出|收口|送到|接力|带出|登场|口诀命中|对接|落定|基本盘|用足|预防针|先认动作|先认全|路线全通|得解|一条主线|收笔|白捡|漏送|各拿一份|先认出/;
const INVITATION_RULE = /先猜|先试|先自己想|先别算|先估|猜一猜|试一试/;
const SAY_PATH_RULE = /(^|\.)steps\[\d+\]\.say$/;

export function proseFindings(value, path, emit) {
  if (typeof value !== 'string' || !value.trim()) {
    emit('E-PROSE-EMPTY', path, 'fatal');
    return;
  }
  const plain = value.replace(/\$\$[^$]+\$\$|\$[^$]+\$/g, ' ').replace(/《[^》]+》/g, ' ');
  const unitsRemoved = plain.replace(/(?<![a-zA-Z])(?:km|dm|cm|mm|m)[²³]/g, '');
  if (plain.includes('$')) emit('E-PROSE-DOLLAR', path, 'fatal');
  if (value.includes('√') || /[²³π∛≤≥]/.test(unitsRemoved)) emit('W-BARE-FORMULA', path, 'review');
  if (DOT_RULE.test(plain)) emit('E-PROSE-DOT', path, 'fatal');
  if (MULT_RULE.test(plain)) emit('E-PROSE-MULT', path, 'fatal');
  const language = plain.replace(/^(?:滑块|主读数|副读数|画布|本课件)：/, '');
  if (GAMING_RULE.test(language)) emit('E-PROSE-GAME', path, 'fatal');
  if (DOC_RULE.test(value)) emit('E-PROSE-DOC', path, 'fatal');
  // 标题与题干按语境放行接力赛、接力运送与完成接力（checkItem 口径）。
  const conclusions = path === 'title' || path === 'stem.text'
    ? plain.replace(/接力[赛运搬传棒完]|(?<=完成)接力/g, ' ') : plain;
  if (METAPHOR_RULE.test(conclusions)) emit('E-PROSE-METAPHOR', path, 'fatal');
}

// 控制字符全件检查（checkItem 口径）：
// 题干剔除作者换行边界（\n 后紧跟中文或【）后，残留换行/回车按换行边界报出，其余控制字符
// 另报；讲解步 say 以 .ll-say pre-line 渲染，旧规范 LF 分行单列需复核（W-SAY-LINEBREAK），
// 制表符、回车与其他控制字符仍按致命拦截，不忽略；其余字段一律禁止控制字符。
export function controlsFindings(node, path, emit) {
  if (typeof node === 'string') {
    if (path === 'stem.text') {
      const text = node.replace(/\n(?=[一-鿿【])/g, '');
      if (/[\n\r]/.test(text)) emit('E-LINEBREAK', path, 'fatal');
      if (/[\x00-\x1f\x7f]/.test(text.replace(/[\n\r]/g, ''))) emit('E-CTRL-CHAR', path, 'fatal');
    } else if (SAY_PATH_RULE.test(path)) {
      if (/\n/.test(node)) emit('W-SAY-LINEBREAK', path, 'review');
      if (/[\x00-\x09\x0B-\x1f\x7f]/.test(node)) emit('E-CTRL-CHAR', path, 'fatal');
    } else if (/[\x00-\x1f\x7f]/.test(node)) {
      emit('E-CTRL-CHAR', path, 'fatal');
    }
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((child, i) => { controlsFindings(child, path ? path + '[' + i + ']' : String(i), emit); });
    return;
  }
  if (isPlainObject(node)) {
    for (const [key, child] of Object.entries(node)) {
      const seg = PATH_KEY_RULE.test(key) ? key : '[field]';
      controlsFindings(child, path ? path + '.' + seg : seg, emit);
    }
  }
}

// —— 结构镜像（legacy-lessons.mjs 口径；坏分问隔离为占位，不抛错）——
export function unitsOf(item) {
  if (Array.isArray(item.parts) && item.parts.length) {
    return item.parts.map((p, idx) => {
      const safe = isPlainObject(p) ? p : {};
      const hasLabel = typeof safe.label === 'string' && safe.label.trim().length > 0;
      return {
        key: safe.id, hasLabel, label: hasLabel ? safe.label : '练习步 ' + (idx + 1),
        ask: typeof safe.ask === 'string' ? safe.ask : '', part: isPlainObject(p) ? p : null,
      };
    });
  }
  return [{ key: SINGLE_PART_ID, hasLabel: true, label: '整题作答', ask: '', part: null }];
}

function answerSpecOf(item, unit) {
  return unit.part?.interaction ?? (unit.part ? unit.part.model?.answer : item.model?.answer);
}

function effectiveModel(item, unit) {
  const base = { ...(item.shared ?? {}), ...(unit.part ? unit.part.model : item.model) };
  const ans = answerSpecOf(item, unit);
  return isPlainObject(ans) ? { ...base, answer: ans } : base;
}

function isManualReviewAnswer(ans) {
  return ans?.kind === 'text' && ans.input?.manualReview === true;
}

// 与 legacy-lessons.mjs isAnswerableUnit 同口径：有选项的选择，或声明了非数组对象 input。
function isAnswerableAns(ans) {
  if (!isPlainObject(ans)) return false;
  if (ans.kind === 'choice') return Array.isArray(ans.options) && ans.options.length > 0;
  return isPlainObject(ans.input);
}

// 与 legacy-lessons.mjs unitModeOf 同口径：先判可作答，再定模式。
function unitModeOf(ans) {
  if (!isAnswerableAns(ans)) return 'explain-only';
  if (isManualReviewAnswer(ans)) return 'manual-review';
  if (ans.input?.wiring) return 'wiring';
  const kind = ans.kind;
  return kind === 'draw' ? 'draw' : kind === 'choice' ? 'choice' : kind === 'text' ? 'text' : 'value';
}

// 分组主问镜像（groupUnits 口径），仅用于分段计数与补充条件目标匹配。
export function groupInfoOf(item) {
  const units = unitsOf(item);
  const byPart = new Map();
  const mains = [];
  units.forEach((u, idx) => {
    const label = u.label;
    const m = u.hasLabel ? label.match(MAIN_LABEL) : null;
    let main = !u.hasLabel ? '练习步 ' + (idx + 1) : (m ? `（${m[1]}）` : label);
    let sub = m ? label.slice(m[0].length).trim() : '';
    if (u.hasLabel && !m && /^第.*空$/.test(label)) {
      const am = String(u.ask ?? '').match(/^[（(](\d+)[）)]\s*([①-⑩])?/);
      if (am) {
        main = `（${am[1]}）`;
        sub = am[2] || '';
      }
    }
    byPart.set(u.key, { label: u.hasLabel ? u.label : null, sub });
    if (!mains.includes(main)) mains.push(main);
  });
  return { byPart, groupCount: mains.length };
}

// —— 资产解析（实际 figures 可取性；与导入同口径按规范键精确匹配）——
export function figureAssetFindings(src, path, assets, emit) {
  const info = assets.get(src) ?? null;
  if (!info) {
    emit('E-FIGURE-ASSET-MISSING', path, 'fatal');
    return null;
  }
  const ext = String(src).split('.').pop().toLowerCase();
  if (!MIME[ext]) {
    emit('E-FIGURE-ASSET-MIME', path, 'fatal');
    return null;
  }
  if (!info.length) {
    emit('E-FIGURE-ASSET-EMPTY', path, 'fatal');
    return null;
  }
  return { ...info, mime: MIME[ext] };
}

// 补图编号分配（导入同口径）：usedIds 含题图 id 与全部选项 figure 引用。
export function supplementalIdsOf(item, count) {
  const usedIds = new Set();
  const stemList = Array.isArray(item.stem?.figures) ? item.stem.figures : [];
  for (const fig of stemList) usedIds.add(fig?.id);
  for (const unit of unitsOf(item)) {
    const ans = answerSpecOf(item, unit);
    if (isPlainObject(ans) && ans.kind === 'choice' && Array.isArray(ans.options)) {
      for (const option of ans.options) usedIds.add(option?.figure);
    }
  }
  const ids = [];
  let next = 1;
  for (let i = 0; i < count; i++) {
    while (usedIds.has('supplemental-' + next)) next++;
    ids.push('supplemental-' + next++);
  }
  return ids;
}

// 播放器可见标签（safeAdjustableVars/safeReadouts 的 displayName 口径）：
// label 可用则全查 label；label 缺失时回退 name 或 id 渲染不为空，不再报空文案，
// 单列 W-VAR-LABEL-FALLBACK 需复核；回退到 name 时对 name 全查展示文案规则。
function displayLabelFindings(v, prefix, emit) {
  if (typeof v?.label === 'string' && v.label.trim()) {
    proseFindings(v.label, prefix + '.label', emit);
    return;
  }
  emit('W-VAR-LABEL-FALLBACK', prefix + '.label', 'review');
  if (typeof v?.name === 'string' && v.name.trim()) {
    proseFindings(v.name, prefix + '.name', emit);
  }
}

// —— 板书模型（声明才查，checkBoard 口径保留；路径区分字段并带数组下标）——
export function boardFindings(model, prefix, emit) {
  const declared = ['board', 'vars', 'defs', 'points', 'scene', 'measures'].some(k => model[k] !== undefined);
  if (!declared) return false;
  const { vars, defs, points, scene, measures } = model;
  const lists = { vars, defs, points, scene, measures };
  for (const [name, list] of Object.entries(lists)) {
    if (list !== undefined && !Array.isArray(list)) emit('E-BOARD-SHAPE', prefix + 'model.' + name, 'fatal');
  }
  if (![vars, defs, points, scene, measures].every(v => v === undefined || Array.isArray(v))) return true;
  const safe = list => (Array.isArray(list) ? list : []);
  safe(vars).forEach((v, i) => {
    if (typeof v?.id !== 'string' || !/^[a-z][a-z0-9_]*$/.test(v.id)) {
      emit('E-BOARD-ID', prefix + 'model.vars[' + i + '].id', 'fatal');
    }
    displayLabelFindings(v, prefix + 'model.vars[' + i + ']', emit);
  });
  safe(defs).forEach((d, i) => {
    if (typeof d?.id !== 'string' || !/^[a-z][a-z0-9_]*$/.test(d.id)) {
      emit('E-BOARD-ID', prefix + 'model.defs[' + i + '].id', 'fatal');
    }
  });
  safe(measures).forEach((m, i) => {
    // 读数 measures：safeReadouts 公开 id 与 label/name 回退显示名。
    if (typeof m?.id !== 'string' || !m.id.trim()) {
      emit('E-BOARD-ID', prefix + 'model.measures[' + i + '].id', 'fatal');
    }
    displayLabelFindings(m, prefix + 'model.measures[' + i + ']', emit);
  });
  const pointIds = new Set();
  safe(points).forEach((p, i) => {
    if (typeof p?.id !== 'string' || !p.id.trim() || pointIds.has(p.id)) {
      emit('E-BOARD-POINT', prefix + 'model.points[' + i + '].id', 'fatal');
    }
    pointIds.add(p?.id);
    if (p && 'cut' in p && !/^(near|far):[A-Z][A-Za-z0-9']*$/.test(p.cut?.pick)) {
      emit('E-BOARD-POINT', prefix + 'model.points[' + i + '].cut.pick', 'fatal');
    }
    if (p && 'meet' in p && !['left', 'right'].includes(p.meet?.pick)) {
      emit('E-BOARD-POINT', prefix + 'model.points[' + i + '].meet.pick', 'fatal');
    }
  });
  safe(scene).forEach((element, i) => {
    const seg = prefix + 'model.scene[' + i + ']';
    if (element?.of === 'switch' && typeof element.open !== 'boolean') emit('E-BOARD-SCENE', seg + '.open', 'fatal');
    if (element?.of === 'mirror' && ![1, -1].includes(element.back)) emit('E-BOARD-SCENE', seg + '.back', 'fatal');
    for (const key of ['text', 'label']) {
      if (typeof element?.[key] === 'string') proseFindings(element[key].replace(/[²³]/g, ''), seg + '.' + key, emit);
    }
  });
  return true;
}

const MODE_COUNT_KEY = { 'manual-review': 'manualReview', 'explain-only': 'explainOnly' };
const VALUE_KINDS = ['value', 'symbolic', 'extremum'];

// —— 单元级检查（逐问可作答性、无步骤、缺参考、读数、判分自证）——
export function unitFindings(item, unit, index, multipart, unitsCount, ctx) {
  const { emit, counts } = ctx;
  const prefix = multipart ? 'parts[' + index + '].' : '';
  const model = effectiveModel(item, unit);
  const ans = model.answer;
  const mode = unitModeOf(ans);
  const modeKey = MODE_COUNT_KEY[mode] ?? mode;
  counts.byMode[modeKey] = (counts.byMode[modeKey] ?? 0) + 1;

  // 手动待核标记挂在不支持类型上：解析按非开放作答处理，属旧结构特征，报需复核。
  if (ans?.input?.manualReview === true && ans?.kind !== 'text') {
    emit('OLD-MANUAL-IGNORED', prefix + 'model.answer.input.manualReview', 'review');
  }

  if (multipart) {
    if (unit.hasLabel) proseFindings(unit.part.label, prefix + 'label', emit);
    else emit('OLD-LABEL-ABSENT', prefix + 'label', 'review');
    const askExempt = unit.ask === '' && unitsCount === 1 && ans?.kind === 'choice';
    if (!askExempt) proseFindings(unit.ask, prefix + 'ask', emit);
  }

  // 参考答案（缺参考）：所有单元都要求非空文本，解锁后播放器展示参考例/参考答案。
  if (typeof ans?.text !== 'string' || !ans.text.trim()) {
    emit('E-ANSWER-TEXT', prefix + 'model.answer.text', 'fatal');
  } else {
    proseFindings(ans.text, prefix + 'model.answer.text', emit);
  }

  // 讲解步骤（无步骤）：每个单元都必须有步骤；解锁后逐步展示 say。
  const steps = Array.isArray(model.steps) ? model.steps : [];
  if (!steps.length) {
    emit('E-STEPS-EMPTY', prefix + 'model.steps', 'fatal');
  } else {
    const ids = new Set();
    steps.forEach((step, j) => {
      const sid = step?.id;
      if (typeof sid !== 'string' || !sid.trim() || ids.has(sid)) {
        emit('E-STEP-ID', prefix + 'model.steps[' + j + '].id', 'fatal');
      }
      ids.add(sid);
      proseFindings(step?.say, prefix + 'model.steps[' + j + '].say', emit);
    });
  }

  // 板书模型：声明才查（旧结构多数单元无板书）。
  if (!boardFindings(model, prefix, emit)) counts.skipped.boardAbsent++;

  // 逐问可作答性 + 各模式契约。
  const kind = ans?.kind;
  if (!isPlainObject(ans)) {
    emit('E-ANSWERABLE', prefix + 'model.answer', 'fatal');
  } else if (mode === 'explain-only') {
    if (kind === 'choice') {
      emit('E-ANSWERABLE', prefix + 'model.answer.options', 'fatal');
    } else if (kind === 'text') {
      if ('accept' in ans || 'value' in ans) emit('E-TEXT-INPUT', prefix + 'model.answer.input', 'fatal');
      else if (ans.input !== undefined && !isPlainObject(ans.input)) emit('E-ANSWERABLE', prefix + 'model.answer.input', 'fatal');
    } else if (VALUE_KINDS.includes(kind) && ans.input === undefined) {
      // 刻意只讲解的 value 族形态（无 input）：仍核表达式内容、可求助与说明，
      // 专列 OLD-EXPLAIN-VALUE 需复核并计入 explainOnly，不作致命拦截。
      emit('OLD-EXPLAIN-VALUE', prefix + 'model.answer.input', 'review');
      try {
        const expected = expectedOf(model);
        if (kind === 'value' &&
            (!Number.isFinite(expected.value) || !Number.isFinite(expected.tol) || expected.tol < 0)) {
          emit('E-VALUE-EXPR', prefix + 'model.answer.expr', 'fatal');
        }
        if (kind === 'value' && ans.tol !== undefined && (!Number.isFinite(ans.tol) || ans.tol < 0)) {
          emit('E-VALUE-EXPR', prefix + 'model.answer.tol', 'fatal');
        }
      } catch {
        emit('E-VALUE-EXPR', prefix + 'model.answer.expr', 'fatal');
      }
    } else if (ans.input !== undefined && !isPlainObject(ans.input)) {
      // 显式 input 损坏：声明不可用，仍按致命拦截。
      emit('E-ANSWERABLE', prefix + 'model.answer.input', 'fatal');
    } else {
      // 未知模式：既不可作答也不属已知只讲解形态。
      emit('E-ANSWERABLE', prefix + 'model.answer.kind', 'fatal');
    }
  } else if (mode === 'choice') {
    if (!Array.isArray(ans.options) || !ans.options.length) {
      emit('E-ANSWERABLE', prefix + 'model.answer.options', 'fatal');
    } else {
      const ids = new Set();
      for (const [k, option] of ans.options.entries()) {
        const key = option?.key;
        if (typeof key !== 'string' || !key.trim() || ids.has(key)) {
          emit('E-CHOICE-KEY', prefix + 'model.answer.options[' + k + '].key', 'fatal');
        }
        ids.add(key);
      }
      if (ids.size < 2 || typeof ans.key !== 'string' || ![...ans.key].every(k => ids.has(k))) {
        emit('E-CHOICE-KEY', prefix + 'model.answer.key', 'fatal');
      }
      for (const [k, option] of ans.options.entries()) {
        proseFindings(option?.text, prefix + 'model.answer.options[' + k + '].text', emit);
        counts.options++;
        if (option?.figure !== undefined && !ctx.figureIds.has(option.figure)) {
          emit('E-OPTION-FIGURE', prefix + 'model.answer.options[' + k + '].figure', 'fatal');
        }
      }
    }
  } else if (mode === 'manual-review') {
    if (kind !== 'text' || ans.input?.manualReview !== true) {
      emit('E-ANSWERABLE', prefix + 'model.answer.input', 'fatal');
    }
    counts.skipped.manualSample++;
  } else if (mode === 'wiring') {
    let wiringOk = false;
    try {
      wiringOk = isPlainObject(ans.input) && validWiring(ans);
    } catch {
      wiringOk = false;
    }
    if (!wiringOk) emit('E-WIRING', prefix + 'model.answer.input.wiring', 'fatal');
    const figureId = ans.input?.wiring?.figureId;
    if (figureId !== undefined && !ctx.figureIds.has(figureId)) {
      emit('E-WIRING-FIGURE', prefix + 'model.answer.input.wiring.figureId', 'fatal');
    }
    counts.skipped.wiringSample++;
    const wiring = ans.input?.wiring;
    safeList(wiring?.terminals).forEach((t, i) => {
      proseFindings(t?.label, prefix + 'model.answer.input.wiring.terminals[' + i + '].label', emit);
    });
    safeList(wiring?.fixed).forEach((f, i) => {
      proseFindings(f?.label, prefix + 'model.answer.input.wiring.fixed[' + i + '].label', emit);
    });
    if (typeof wiring?.textLabel === 'string') {
      proseFindings(wiring.textLabel, prefix + 'model.answer.input.wiring.textLabel', emit);
    }
  } else if (mode === 'draw') {
    if (!isPlainObject(ans.input)) emit('E-ANSWERABLE', prefix + 'model.answer.input', 'fatal');
    counts.skipped.drawSample++;
  } else if (mode === 'text') {
    // 可作答文字段（checkItem 口径）：input.kind=text 且 accept 为非空字符串清单。
    if (ans.input?.kind !== 'text') emit('E-TEXT-INPUT', prefix + 'model.answer.input', 'fatal');
    if (!Array.isArray(ans.accept) || !ans.accept.length ||
        !ans.accept.every(s => typeof s === 'string' && s.trim())) {
      emit('E-TEXT-ACCEPT', prefix + 'model.answer.accept', 'fatal');
    }
  } else {
    // value / symbolic / extremum（按 value 模式展示）；未知作答模式按致命拦截。
    if (!VALUE_KINDS.includes(kind)) {
      emit('E-KIND-UNKNOWN', prefix + 'model.answer.kind', 'fatal');
    }
    if (!isPlainObject(ans.input)) {
      emit('E-ANSWERABLE', prefix + 'model.answer.input', 'fatal');
    } else if (kind === 'value') {
      if (!['expr', 'number'].includes(ans.input.kind)) {
        emit('E-VALUE-INPUT', prefix + 'model.answer.input', 'fatal');
      }
      if (ans.input.literalReading === true && !/^[0-9]+(?:\.[0-9]+)?$/.test(String(ans.expr))) {
        emit('E-READING-EXPR', prefix + 'model.answer.expr', 'fatal');
      }
      if (ans.input.scientificNotation === true && ans.input.literalReading === true) {
        emit('E-SCI-CONFLICT', prefix + 'model.answer.input.scientificNotation', 'fatal');
      }
      // 严格有理数：目标坏形归字段 answer.expr，判据互斥归新开关字段 input.exactRational。
      if (ans.input.exactRational === true) {
        if (['exact', 'noDecimalLiterals', 'literalReading', 'scientificNotation']
          .some(key => ans.input[key] === true)) {
          emit('E-RATIONAL-CONFLICT', prefix + 'model.answer.input.exactRational', 'fatal');
        }
        if (!exactRationalTargetParts(ans.expr)) {
          emit('E-RATIONAL-TARGET', prefix + 'model.answer.expr', 'fatal');
        }
      }
    }
    try {
      const expected = expectedOf(model);
      if (kind === 'value' &&
          (!Number.isFinite(expected.value) || !Number.isFinite(expected.tol) || expected.tol < 0)) {
        emit('E-VALUE-EXPR', prefix + 'model.answer.expr', 'fatal');
      }
      // 科学记数法判分只用有限正安全整数作精确基准，其余目标配置按致命拦截。
      if (kind === 'value' && ans.input?.scientificNotation === true &&
          !(Number.isSafeInteger(expected.value) && expected.value > 0)) {
        emit('E-SCI-TARGET', prefix + 'model.answer.expr', 'fatal');
      }
      if (kind === 'value' && Object.hasOwn(ans, 'value') &&
          (!Number.isFinite(ans.value) || Math.abs(expected.value - ans.value) > expected.tol)) {
        emit('E-VALUE-TOL', prefix + 'model.answer.value', 'fatal');
      }
    } catch {
      emit('E-VALUE-EXPR', prefix + 'model.answer.expr', 'fatal');
    }
  }

  // 判分自证（checkItem 口径）：choice 用标答键、text 用 accept 每项、value 族用 value ?? expr；
  // draw/wiring/manual-review/explain-only 无通用标答判分，按适用性跳过并计数。
  if (mode === 'choice' && Array.isArray(ans?.options) && typeof ans.key === 'string') {
    if (gradeItemAnswer(model, ans.key).result !== 'ok') {
      emit('E-GRADE-SAMPLE', prefix + 'model.answer', 'fatal');
    }
  } else if (mode === 'text' && !isManualReviewAnswer(ans) && Array.isArray(ans?.accept)) {
    for (const [k, given] of ans.accept.entries()) {
      if (typeof given === 'string' && gradeItemAnswer(model, given).result !== 'ok') {
        emit('E-GRADE-SAMPLE', prefix + 'model.answer.accept[' + k + ']', 'fatal');
      }
    }
  } else if (mode === 'value' && ans) {
    const sample = ans.value ?? ans.expr;
    if (sample !== undefined && gradeItemAnswer(model, sample).result !== 'ok') {
      emit('E-GRADE-SAMPLE', prefix + 'model.answer', 'fatal');
    }
  }

  if (ans?.input?.placeholder !== undefined) {
    proseFindings(ans.input.placeholder, prefix + 'model.answer.input.placeholder', emit);
  }
  if (ans?.input?.approxHint !== undefined) {
    proseFindings(ans.input.approxHint, prefix + 'model.answer.input.approxHint', emit);
  }
  counts.steps += steps.length;
  counts.units++;
  return mode;
}

// —— 读题阶段（catalog/quality.mjs checkStem 口径作用于一份 stages 清单；旧件存在一级
// item.stages 与嵌套 item.stem.stages 双写，两键各自独立全查、路径区分、计数相加，
// 双写不得互相遮蔽；任一键非数组按具体路径报 E-SCHEMA；空数组或首段正文无效报
// 对应路径 E-PROSE-EMPTY 等；两键均缺省才由调用方报一次 W-STAGE-ABSENT）——
export function stageListFindings(stages, prefix, stemText, emit) {
  if (!Array.isArray(stages)) {
    emit('E-SCHEMA', prefix, 'fatal');
    return 0;
  }
  const invitation = stages[0]?.body?.text;
  proseFindings(invitation, prefix + '[0].body.text', emit);
  if (typeof invitation === 'string' && invitation.includes('对答案')) {
    emit('E-STAGE-ANSWER', prefix + '[0]', 'fatal');
  }
  if (typeof invitation === 'string' && !INVITATION_RULE.test(stemText + '\n' + invitation)) {
    emit('W-STAGE-INVITATION', prefix + '[0]', 'review');
  }
  return stages.length;
}

const safeList = v => (Array.isArray(v) ? v : []);
