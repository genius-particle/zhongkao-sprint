// 旧 Item v2 解析的共享装载核心：纯数据接口，不读文件系统、不默认读旧库路径、不访问网络。
// 调用方传入原始字节和逐件核准的 SHA-256。已登记的真题包随仓库分发。
// 运行时课片记录不并入原创题库（bank/content-v2/drills），不按题号迁移历史成绩。答案与步骤由服务端解锁后下发。
import { createHash } from 'node:crypto';
import { handlesOf } from '../board.mjs';
import { needsBoard, rendererOf } from '../model.mjs';
import { originalExamIndex } from './original-exam.mjs';
import { validWiring } from './lesson-wiring.mjs';
import { PRIVATE_LESSON_SCOPE, clone, isPlainObject, unitsOf, answerSpecOf, effectiveModel, stepsOf, groupUnits } from './legacy-units.mjs';
import { exactRationalTargetParts } from './legacy-math.mjs';
import { grade } from './legacy-grade.mjs';
import { clientQuestion, publicSource, unitSummary } from './legacy-question.mjs';
import { clientStepFrame, clientStepBoardPreview, clientBoardPreview } from './legacy-boards.mjs';

export { PRIVATE_LESSON_SCOPE, exactRationalTargetParts };
export { EXACT_RATIONAL_BOUND } from './legacy-math.mjs';

// 来源关系与出处标记元数据（来自既有来源核对表）：仅记录替代指向、排除与出处异常标记，
// 只作溯源与展示标识，不表示任何分发许可或授权结论。出处标记可带 slot 约束：默认两原标识
// 固定对应 physics/2026/21 与 physics/2026/22，校订件继承时按 provenanceFlagFor 全等校验题位，
// 不记录任何真实题件摘要、私有版本号或在架派生 ID。
export const LEGACY_LESSON_POLICY = Object.freeze({
  historyOnly: Object.freeze({
    'math-zx24q11-fenshi-fangcheng-v2': 'math-zx24q11-fenshi-fangcheng-jiyan-v2',
    'math-zx24q12-zuobiao-pingyi-v2': 'math-zx24q12-shangyi-pingyi-v2',
    'math-zx24q14-paowuxian-daidaishhu-ab-v2': 'math-zx24q14-paowuxian-xianchang-v2',
    'math-zx24q2-fushu-bidaxiao-haiba-v2': 'math-zx24q2-fushu-haiba-zuocha-v2',
    'math-zx24q3-kexuejishufa-532yi-v2': 'math-zx24q3-kexuejishufa-shuwei-v2',
    'math-zx24q5-zhengshi-bianxi-v2': 'math-zx24q5-mifa-chengfang-v2',
  }),
  excluded: Object.freeze({
    'math-geo-midpoint-rotate': Object.freeze({ code: 'construction-sample', label: '构造样例排除' }),
    'math-zx25q20-area-max': Object.freeze({ code: 'slot-mislabel', label: '错标题排除' }),
  }),
  provenanceFlags: Object.freeze({
    'phys-zx26q21-remin-dianzu-guilv': Object.freeze({ code: 'cross-item-adapted', label: '串题改编', slot: 'physics/2026/21' }),
    'phys-force-buoyancy-fu': Object.freeze({ code: 'material-suspect', label: '材料疑点', slot: 'physics/2026/22' }),
  }),
});

export class LessonImportError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'LessonImportError';
    this.code = code;
  }
}

const SLOT_RULE = /^(math|chemistry|physics)\/\d{4}\/\d+$/;
const SHA_RULE = /^[0-9a-f]{64}$/;
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
const ALWAYS_BANNED_KEYS = new Set([
  'answer', 'model', 'shared', 'accept', 'expr', 'strokes', 'solution', 'explain', 'explanation', 'wiringSolutions',
]);
const STEP_ALLOWED_KEYS = new Set(['index', 'id', 'say']);

const sha256Hex = data => createHash('sha256').update(data).digest('hex');

// —— 独立原题署名登记的纯校验（装载与质检两层复用）——
// 登记投影仅允许 {slot,id,sha256,author} 四字段，前三项与条目题位、标识、实际摘要逐字绑定，
// 且要求条目题位已存在并符合 SLOT_RULE；author 为去首尾空白后不变的非空短字符串，
// 拒绝 C0/C1 控制字符与行/段分隔符（U+2028/U+2029），剔除零宽等不可见字符后必须仍有可见内容；
// 多余字段（尤其 license）一律拒绝。只在原件缺作者时补充署名，原件已有不同作者按 conflict
// 拒绝，绝不覆盖。返回固定枚举原因，不含任何未信任内容，调用方不得把 author 原文写进
// 错误信息或报告。
export const ATTRIBUTION_AUTHOR_MAX = 64;
const ATTRIBUTION_AUTHOR_BANNED = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

export function validAttributionAuthor(author) {
  if (typeof author !== 'string' || author !== author.trim() || author.trim().length === 0 ||
      author.length > ATTRIBUTION_AUTHOR_MAX || ATTRIBUTION_AUTHOR_BANNED.test(author)) {
    return false;
  }
  // 零宽、BOM 等格式字符与空白全剔除后仍须有可见内容，全不可见的署名不收。
  return author.replace(/[\p{Cf}\p{Zs}]/gu, '').length > 0;
}

export function hasOriginalAuthor(source) {
  return isPlainObject(source) && typeof source.author === 'string' && source.author.trim().length > 0;
}

export function validateAttribution(attribution, binding = {}) {
  if (!isPlainObject(attribution) || Object.keys(attribution).length !== 4 ||
      !['slot', 'id', 'sha256', 'author'].every(k => Object.hasOwn(attribution, k))) {
    return { ok: false, reason: 'field' };
  }
  if (typeof binding.slot !== 'string' || !SLOT_RULE.test(binding.slot) ||
      typeof binding.id !== 'string' || !binding.id ||
      typeof binding.sha256 !== 'string' || !SHA_RULE.test(binding.sha256)) {
    return { ok: false, reason: 'field' };
  }
  if (attribution.slot !== binding.slot || attribution.id !== binding.id ||
      attribution.sha256 !== binding.sha256) {
    return { ok: false, reason: 'field' };
  }
  if (!validAttributionAuthor(attribution.author)) return { ok: false, reason: 'field' };
  if (typeof binding.sourceAuthor === 'string' && binding.sourceAuthor.trim() &&
      binding.sourceAuthor !== attribution.author) {
    return { ok: false, reason: 'conflict' };
  }
  return { ok: true, author: attribution.author };
}

// —— 校订版本号与出处标记解析（装载与质检共用的无副作用纯函数；不改入参、不读外部状态）——
// 版本号：正整数或受限非空版本串（如 chem-figure13-v1）；非法原文不透传。
const VERSION_RULE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const versionOk = v => (Number.isInteger(v) && v >= 1) ||
  (typeof v === 'string' && VERSION_RULE.test(v));

// 学科词表：旧库 subject 实值 math/phys/chem，保留全名 physics/chemistry；
// 映射后与题位首段核对学科（装载与质检共用同一张冻结表，不收运行时改写）。
export const LESSON_SUBJECT_SLOT = Object.freeze({ math: 'math', phys: 'physics', chem: 'chemistry',
  physics: 'physics', chemistry: 'chemistry' });

// 学科合法核（装载与质检共用的无副作用纯函数）：仅接受词表自有键的字符串学科，
// 数组、一般对象、空值、数字与 constructor/toString 等原型键名均非法，
// 不强制转换、不抛错，未识别返回 null。
export function lessonSubjectSlotOf(subject) {
  if (typeof subject !== 'string' || !Object.hasOwn(LESSON_SUBJECT_SLOT, subject)) return null;
  return LESSON_SUBJECT_SLOT[subject];
}

// 当前 id 直接命中保持优先（不核题位与学科）；未命中时仅依可信清单传入 history 的合法
// 原始锚点三字段（非空 originalId、合法 originalSha256、versionOk 的 version）按原标识
// 追溯一次，不从题文、条目自报、id 前缀、题位或 previousId 推断；两级查找均仅限自有键。
// 标记声明 slot 约束（默认两原标识分别固定对应 physics/2026/21 与 physics/2026/22）时，
// 继承须同时满足：传入题位与之全等，且真实 item.subject 经 lessonSubjectSlotOf 核实
//（字符串自有键，phys 与 physics 均过）后与题位首段一致；数组、对象、空值等强制转换
// 一律不发生，错科或缺科一律不继承，避免串题；
// 未声明 slot 约束的标记按传入策略原样生效，自定义策略与空策略整体替换默认值。
export function provenanceFlagFor({ id, slot = null, subject = null, history = null,
  provenanceFlags = LEGACY_LESSON_POLICY.provenanceFlags } = {}) {
  if (!isPlainObject(provenanceFlags)) return null;
  const hitOf = key => (typeof key === 'string' && Object.hasOwn(provenanceFlags, key))
    ? provenanceFlags[key] : null;
  const direct = hitOf(id);
  if (direct) return direct;
  if (!isPlainObject(history)) return null;
  const originalId = history.originalId;
  if (typeof originalId !== 'string' || !originalId.trim()) return null;
  if (typeof history.originalSha256 !== 'string' || !SHA_RULE.test(history.originalSha256)) return null;
  if (!versionOk(history.version)) return null;
  const inherited = hitOf(originalId);
  if (!inherited) return null;
  if (isPlainObject(inherited) && typeof inherited.slot === 'string' && inherited.slot) {
    if (inherited.slot !== slot) return null;
    if (lessonSubjectSlotOf(subject) !== inherited.slot.split('/')[0]) return null;
  }
  return inherited;
}

function deepFreeze(node) {
  if (node && typeof node === 'object' && !Object.isFrozen(node)) {
    for (const value of Object.values(node)) deepFreeze(value);
    Object.freeze(node);
  }
  return node;
}

function toBytes(raw) {
  if (typeof raw === 'string') return Buffer.from(raw, 'utf8');
  if (raw instanceof Uint8Array) return Buffer.from(raw);
  throw new LessonImportError('E_INPUT', '原始输入必须是 UTF-8 字符串或字节数组');
}

function slotOf(slotById, id) {
  // 仅查自有键：原型链键名不作题位线索。
  if (!isPlainObject(slotById) || !Object.hasOwn(slotById, id)) return null;
  const raw = slotById[id];
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string' || !SLOT_RULE.test(raw)) {
    throw new LessonImportError('E_SLOT', '非法题位线索：' + id);
  }
  return raw;
}

// 严格客户端载荷检查：answer/model/shared/accept/expr/strokes 等一律禁止；
// 即使 allowSteps 为 true，也只允许合法 steps 数组元素里的 say，其它位置出现 say/steps 仍拒绝。
export function clientViewHasForbiddenKeys(view, allowSteps = false) {
  const walk = (node, insideStep = false) => {
    if (!node || typeof node !== 'object') return false;
    if (Array.isArray(node)) return node.some(child => walk(child, insideStep));
    if (insideStep) {
      for (const key of Object.keys(node)) if (!STEP_ALLOWED_KEYS.has(key)) return true;
      if (typeof node.say !== 'string') return true;
      return false;
    }
    for (const [key, value] of Object.entries(node)) {
      if (ALWAYS_BANNED_KEYS.has(key)) return true;
      if (key === 'say') return true;
      if (key === 'steps') {
        if (!allowSteps || !Array.isArray(value)) return true;
        if (!value.every(stepObj => isPlainObject(stepObj) && !walk(stepObj, true))) return true;
        continue;
      }
      if (walk(value, false)) return true;
    }
    return false;
  };
  return walk(view, false);
}

// 通用受控附加条件：只挂在指定原 label（或组内局部 sub）唯一匹配的分问上，内容原样校验与存放，
// 不改动原 item 字节/ID/sourceSha256；progressKey 由 sourceSha256 + 规范化条件文本摘要共同决定。
function attachExtraConditions(units, rawConditions, id, sha256) {
  if (rawConditions === undefined) return { byPart: new Map(), progressKey: sha256Hex(Buffer.from(sha256 + '|none', 'utf8')) };
  if (!Array.isArray(rawConditions) || rawConditions.length > 32) {
    throw new LessonImportError('E_CONDITION', '附加条件必须为不超过 32 项的数组：' + id);
  }
  const groupInfo = new Map(groupUnits(units).flatMap(g => g.items.map(it => [it.partKey, it])));
  const byPart = new Map();
  for (const c of rawConditions) {
    if (!isPlainObject(c) || Object.keys(c).some(k => k !== 'partLabel' && k !== 'text')) {
      throw new LessonImportError('E_CONDITION', '附加条件项只允许 partLabel/text 字段：' + id);
    }
    if (typeof c.partLabel !== 'string' || !c.partLabel.length || c.partLabel.length > 24 ||
        typeof c.text !== 'string' || !c.text.trim() || c.text.length > 600 ||
        /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(c.text)) {
      throw new LessonImportError('E_CONDITION', '附加条件文本或标签不合法：' + id);
    }
    const labelHit = units.filter(u => u.label === c.partLabel);
    const subHit = labelHit.length ? [] : units.filter(u => groupInfo.get(u.key)?.sub === c.partLabel);
    const hit = labelHit.length ? labelHit : subHit;
    if (hit.length !== 1) {
      throw new LessonImportError('E_CONDITION', '附加条件目标分问未唯一匹配：' + id);
    }
    const key = hit[0].key;
    byPart.set(key, [...(byPart.get(key) ?? []), c.text.trim()]);
  }
  const sortedLists = new Map([...byPart.entries()].map(([k, arr]) => [k, Object.freeze([...new Set(arr)].sort())]));
  const canonical = units.map(u => [u.key, [...(sortedLists.get(u.key) ?? [])]]);
  const progressKey = sha256Hex(Buffer.from(sha256 + '|' + JSON.stringify(canonical), 'utf8'));
  return { byPart: sortedLists, progressKey };
}

const PNG_SIGNATURE = '89504e470d0a1a0a';

// 补图只引用独立的 PNG 资产，不读取讲解步骤或改写原件。
function attachSupplementalFigures(item, units, entries, assetRefsByKey, assetsByRef, progressKey) {
  const invalid = reason => { throw new LessonImportError('E_SUPPLEMENTAL_FIGURE', reason + '：' + item.id); };
  if (!Array.isArray(entries) || entries.length > 6) invalid('补图须为不超过 6 项的数组');
  const figures = [];
  if (!entries.length) return { figures, progressKey };
  const usedIds = new Set();
  const seen = new Set();
  for (const fig of item.stem.figures ?? []) {
    usedIds.add(fig.id);
    seen.add(assetRefsByKey.get(fig.src)?.sha256);
  }
  for (const unit of units) {
    const answer = answerSpecOf(unit);
    if (answer?.kind === 'choice') for (const option of answer.options ?? []) usedIds.add(option.figure);
  }
  let next = 1;
  const metadata = [];
  for (const entry of entries) {
    if (!isPlainObject(entry) || Object.keys(entry).length !== 3 ||
        !['src', 'sha256', 'alt'].every(k => Object.hasOwn(entry, k))) invalid('补图只允许 src、sha256 和 alt');
    const { src, sha256, alt } = entry;
    if (typeof sha256 !== 'string' || !SHA_RULE.test(sha256) || src !== 'supplementary/' + sha256 + '.png') {
      invalid('补图路径与摘要不符');
    }
    if (typeof alt !== 'string' || !alt.trim() || alt.length > 120 ||
        /[\p{Cc}\p{Cf}<>\u2028\u2029]|\]\(|supplementary\/|:\/\//u.test(alt)) invalid('补图须提供简短纯文本图注');
    const info = assetRefsByKey.get(src);
    const asset = info && assetsByRef.get(info.assetRef);
    if (!asset || !info.canonicalKey || info.sha256 !== sha256 || asset.sha256 !== sha256 || asset.mime !== 'image/png' ||
        asset.bytes.subarray(0, 8).toString('hex') !== PNG_SIGNATURE) invalid('补图缺失、摘要错误或非 PNG');
    if (seen.has(sha256)) invalid('同题图片重复');
    seen.add(sha256);
    while (usedIds.has('supplemental-' + next)) next++;
    figures.push({ id: 'supplemental-' + next++, alt, kind: 'asset', assetRef: info.assetRef, mime: info.mime });
    metadata.push([sha256, alt]); // src 由摘要唯一确定，顺序和图注均影响进度。
  }
  return { figures, progressKey: sha256Hex(progressKey + '|supplementalFigures|' + JSON.stringify(metadata)) };
}

export function importLegacyLessons({ rawById = {}, expectedSha256 = {}, slotById = {}, historyById = {}, extraConditionsById = {}, supplementalFiguresById = {}, originalExamById = {}, assets = {}, attributionById = {}, policy = {} } = {}, examBindings) {
  if (!isPlainObject(expectedSha256)) throw new LessonImportError('E_SHA_MISSING', '缺少期望 SHA 映射');
  if (!isPlainObject(supplementalFiguresById) || Object.keys(supplementalFiguresById).some(id => !Object.hasOwn(rawById, id))) {
    throw new LessonImportError('E_SUPPLEMENTAL_FIGURE', '补图映射或目标题目无效');
  }
  if (!isPlainObject(attributionById)) throw new LessonImportError('E_ATTRIBUTION', '署名登记映射无效');
  const pol = {
    historyOnly: { ...(policy.historyOnly ?? LEGACY_LESSON_POLICY.historyOnly) },
    excluded: { ...(policy.excluded ?? LEGACY_LESSON_POLICY.excluded) },
    provenanceFlags: { ...(policy.provenanceFlags ?? LEGACY_LESSON_POLICY.provenanceFlags) },
  };
  for (const [id, hash] of Object.entries(expectedSha256)) {
    if (typeof hash !== 'string' || !SHA_RULE.test(hash)) throw new LessonImportError('E_SHA_FORMAT', '期望摘要格式错误：' + id);
  }

  const rawStore = new Map();
  const lessons = new Map();
  const historyOnlyMap = new Map();
  const excludedMap = new Map();
  const slotIndex = new Map();
  const assetRefsByKey = new Map();
  const assetsByRef = new Map();

  function registerAsset(key, bytes, src) {
    if (assetRefsByKey.has(key)) return assetRefsByKey.get(key);
    const sha256 = sha256Hex(bytes);
    const assetRef = 'ra-' + sha256.slice(0, 24);
    const ext = String(src || key).split('.').pop().toLowerCase();
    const info = { assetRef, mime: MIME[ext] || 'application/octet-stream', sha256, byteLength: bytes.length, canonicalKey: key === src };
    assetRefsByKey.set(key, info);
    if (!assetsByRef.has(assetRef)) assetsByRef.set(assetRef, { bytes, ...info });
    return info;
  }

  const fail = () => { throw new LessonImportError('E_ORIGINAL_EXAM', '原卷题面、图片或题位绑定无效'); };
  if (!isPlainObject(originalExamById)) fail();
  const exams = originalExamIndex({ originals: originalExamById, assets: assets ?? {}, assetsByRef, sha256Hex, fail }, examBindings);
  for (const [rawKey, rawBytes] of Object.entries(assets || {})) {
    const cleanKey = rawKey.replace(/^\.\//, '');
    if (cleanKey.startsWith('content/assets/exam-')) continue;
    const buf = toBytes(rawBytes);
    registerAsset(cleanKey, buf, rawKey);
  }

  const inputIds = Object.keys(rawById);
  for (const id of inputIds) {
    const expected = expectedSha256[id];
    if (typeof expected !== 'string' || !SHA_RULE.test(expected)) {
      throw new LessonImportError('E_SHA_MISSING', '原件缺少可信期望摘要：' + id);
    }
    const raw = toBytes(rawById[id]);
    const sha256 = sha256Hex(raw);
    if (expected !== sha256) throw new LessonImportError('E_SHA_MISMATCH', '原始字节摘要不一致：' + id);
    let item;
    try { item = JSON.parse(raw.toString('utf8')); }
    catch { throw new LessonImportError('E_JSON', '原件不是合法 JSON：' + id); }
    if (!isPlainObject(item) || item.v !== 2 || item.id !== id ||
        typeof item.stem?.text !== 'string' || !isPlainObject(item.source)) {
      throw new LessonImportError('E_SCHEMA', '非标准 Item v2 或标识不符：' + id);
    }
    if (item.parts !== undefined && !Array.isArray(item.parts)) {
      throw new LessonImportError('E_SCHEMA', 'parts 不是数组：' + id);
    }
    const units = unitsOf(item);
    if (units.some(u => typeof u.key !== 'string' || !u.key.trim()) || new Set(units.map(u => u.key)).size !== units.length) {
      throw new LessonImportError('E_PART_ID', '分问标识必须为非空且唯一的字符串');
    }
    if (units.some(u => !isPlainObject(u.model) || !isPlainObject(u.model.answer))) {
      throw new LessonImportError('E_SCHEMA', '分问或整题缺少有效 model/answer：' + id);
    }
    const slot = slotOf(slotById, id);
    if (item.stem.figures?.some?.(fig => typeof fig?.src === 'string' && fig.src.startsWith('content/assets/exam-'))) fail();
    // 独立署名登记：声明在场的条目逐字绑定校验；仅在原件缺作者时补充署名并带标记，
    // 错配或损坏的显式值在此拒绝，错误信息为固定文案不回显未信任内容。
    let attributionAuthor;
    if (Object.hasOwn(attributionById, id)) {
      const verdict = validateAttribution(attributionById[id], {
        slot, id, sha256, sourceAuthor: item.source?.author,
      });
      if (!verdict.ok) {
        throw new LessonImportError('E_ATTRIBUTION', '独立署名登记声明无效、与条目绑定不符或与原件作者冲突');
      }
      if (!hasOriginalAuthor(item.source)) attributionAuthor = verdict.author;
    }
    const history = isPlainObject(historyById?.[id]) ? deepFreeze(clone(historyById[id])) : null;
    const supplements = Object.hasOwn(supplementalFiguresById, id) ? supplementalFiguresById[id] : [];
    if (Object.hasOwn(originalExamById, id) && (typeof item.source.exam !== 'string'
        || !item.source.exam.trim() || /^(原创|构造样例|自编样例)$/.test(item.source.exam.trim()))) fail();
    const excludedMeta = Object.hasOwn(pol.excluded, id) ? pol.excluded[id] : null;
    if ((!Array.isArray(supplements) || supplements.length) &&
        (excludedMeta || item.source.exam === '构造样例' || Object.hasOwn(pol.historyOnly, id))) {
      throw new LessonImportError('E_SUPPLEMENTAL_FIGURE', '补图仅可用于在用题目：' + id);
    }

    // 构造样例与原题严格隔离：显式排除 ID 或 exam 标为构造样例者一律只记排除元数据，不入原解析库。
    if (excludedMeta || item.source?.exam === '构造样例') {
      const meta = excludedMeta ?? { code: 'construction-sample', label: '构造样例排除' };
      excludedMap.set(id, Object.freeze({ id, sha256, status: 'excluded', reasonCode: meta.code, reasonLabel: meta.label }));
      continue;
    }

    if (Object.hasOwn(pol.historyOnly, id)) {
      const frozenItem = deepFreeze(clone(item));
      historyOnlyMap.set(id, Object.freeze({
        id, sha256, status: 'history-only', slot, supersededBy: pol.historyOnly[id] || null,
        title: item.title, item: frozenItem, history,
        ...(attributionAuthor !== undefined ? { attributionAuthor } : {}),
      }));
      rawStore.set(id, { raw, sha256 });
      continue;
    }

    const frozenItem = deepFreeze(clone(item));
    const flag = provenanceFlagFor({ id, slot, subject: item.subject, history, provenanceFlags: pol.provenanceFlags });
    const extra = attachExtraConditions(
      units, Object.hasOwn(extraConditionsById, id) ? extraConditionsById[id] : undefined, id, sha256);
    const supplemental = attachSupplementalFigures(item, units, supplements, assetRefsByKey, assetsByRef, extra.progressKey);
    const wiring = new Map();
    for (const unit of units) {
      const ans = answerSpecOf(unit);
      if (ans?.kind === 'value' && ans?.input?.scientificNotation === true
        && ans.input.literalReading === true) {
        throw new LessonImportError('E_SCI_CONFLICT', '科学记数法与读数模式不可同开：' + id);
      }
      if (ans?.kind === 'value' && ans?.input?.exactRational === true) {
        if (['exact', 'noDecimalLiterals', 'literalReading', 'scientificNotation']
          .some(key => ans.input[key] === true)) {
          throw new LessonImportError('E_RATIONAL_CONFLICT', '严格有理数与其他精确判据不可同开：' + id);
        }
        if (!exactRationalTargetParts(ans.expr)) {
          throw new LessonImportError('E_RATIONAL_TARGET', '严格有理数目标须为非零分母的整数分数且在可判范围内：' + id);
        }
      }
    }
    for (const unit of units) {
      const ans = answerSpecOf(unit);
      if (ans?.input?.wiring === undefined && ans?.wiringSolutions === undefined) continue;
      if (!ans.input || !validWiring(ans)) throw new LessonImportError('E_WIRING', '接线配置错误：' + id);
      const { figureId, ...board } = ans.input.wiring;
      if (figureId) {
        const matches = [...(item.stem.figures ?? []), ...supplemental.figures].filter(f => f.id === figureId);
        const fig = matches[0];
        const info = fig?.src ? assetRefsByKey.get(fig.src) : supplemental.figures.find(f => f.id === figureId);
        if (matches.length !== 1 || !info?.mime?.startsWith('image/')) throw new LessonImportError('E_WIRING', '接线底图错误：' + id);
        board.assetRef = info.assetRef;
      }
      wiring.set(unit.key, board);
    }
    const record = Object.freeze({
      wiring,
      id, sha256, ...exams.attach(id, slot, lessonSubjectSlotOf(item.subject), supplemental.progressKey, history?.originalId, sha256),
      condByPart: extra.byPart, supplementalFigures: supplemental.figures,
      status: 'active', slot, subject: item.subject, title: item.title,
      flags: Object.freeze(flag ? [flag.code] : []),
      flagLabels: Object.freeze(flag ? [flag.label] : []),
      exactTranscript: flag ? false : null,
      item: frozenItem, history,
      ...(attributionAuthor !== undefined ? { attributionAuthor } : {}),
    });
    rawStore.set(id, { raw, sha256 });
    lessons.set(id, record);
    if (slot) {
      if (!slotIndex.has(slot)) slotIndex.set(slot, []);
      slotIndex.get(slot).push(id);
    }
  }
  exams.finish(lessons, slotIndex);
  for (const ids of slotIndex.values()) ids.sort();

  function summaryOf(r) {
    return {
      id: r.id, title: r.title, subject: r.subject, slot: r.slot, status: 'active',
      flags: [...r.flags], flagLabels: [...r.flagLabels], exactTranscript: r.exactTranscript,
      ...(r.originalExam ? { originalExam: true } : {}),
      sourceSha256: r.sha256,
      sourceShort: r.flags.includes('cross-item-adapted') ? '真题改编' : '真题',
      scope: PRIVATE_LESSON_SCOPE, exportable: false,
    };
  }

  function verifySha(id) {
    const entry = rawStore.get(id);
    if (!entry) return null;
    const digest = sha256Hex(entry.raw);
    return { id, sha256: digest, ok: digest === entry.sha256 };
  }

  function getHistoryRecord(id) {
    const h = historyOnlyMap.get(id);
    if (h) {
      return { id: h.id, status: h.status, sha256: h.sha256, slot: h.slot, supersededBy: h.supersededBy,
        title: h.title, source: publicSource(h.item.source, h.attributionAuthor), history: h.history };
    }
    const ex = excludedMap.get(id);
    if (ex) return { ...ex };
    return null;
  }

  function stats() {
    const activeBySubject = {}, activeUnitModes = {};
    let stepCount = 0, boardModelCount = 0, geometryBoardCount = 0, deviceBoardCount = 0, handleCount = 0, missingAssetCount = 0;
    for (const r of lessons.values()) {
      activeBySubject[r.subject] = (activeBySubject[r.subject] || 0) + 1;
      for (const f of r.item.stem?.figures ?? []) {
        if (typeof f.src === 'string' && !assetRefsByKey.has(f.src)) missingAssetCount++;
      }
      for (const u of unitsOf(r.item)) {
        const m = effectiveModel(r.item, u);
        const kind = answerSpecOf(u)?.kind ?? 'unknown';
        activeUnitModes[kind] = (activeUnitModes[kind] || 0) + 1;
        stepCount += stepsOf(m).length;
        try { handleCount += handlesOf(m).length; } catch { /* 坏手柄不计入可用统计 */ }
        if (needsBoard(m)) {
          try {
            const rr = rendererOf(m);
            boardModelCount++;
            if (rr === 'device') deviceBoardCount++; else geometryBoardCount++;
          } catch { /* 渲染器混用不计入可用板书 */ }
        }
      }
    }
    return {
      inputCount: inputIds.length, activeCount: lessons.size,
      historyOnlyCount: historyOnlyMap.size, excludedCount: excludedMap.size,
      activeBySubject, activeUnitModes, stepCount, boardModelCount, geometryBoardCount, deviceBoardCount,
      handleCount, missingAssetCount, slotIndexedCount: [...slotIndex.values()].reduce((n, a) => n + a.length, 0),
      distinctSlots: slotIndex.size,
      multiActiveSlotCount: [...slotIndex.values()].filter(a => a.length > 1).length,
      exactTranscriptFlaggedCount: [...lessons.values()].filter(r => r.exactTranscript === false).length,
      publicExportAllowed: false, scoreMigrationBySlot: false,
    };
  }

  return Object.freeze({
    scope: PRIVATE_LESSON_SCOPE,
    exportable: false,
    scoreMigrationBySlot: false,
    stats,
    summaryById: id => (lessons.has(id) ? summaryOf(lessons.get(id)) : null),
    examShape(id) {
      const r = lessons.get(id);
      if (!r?.originalExam || slotIndex.get(r.slot)?.[0] !== id) return null;
      return { slot: r.slot, progressKey: r.progressKey || r.sha256, parts: unitsOf(r.item).map(unitSummary) };
    },
    clientQuestion: (id, options = {}) => clientQuestion(lessons.get(id), assetRefsByKey, options),
    clientStepFrame: (id, partKey, stepIndex, options = {}) => clientStepFrame(lessons.get(id), partKey, stepIndex, options),
    clientStepBoardPreview: (id, partKey, stepIndex, options = {}) => clientStepBoardPreview(lessons.get(id), partKey, stepIndex, options),
    clientBoardPreview: (id, partKey, options = {}) => clientBoardPreview(lessons.get(id), partKey, options),
    grade: (id, partKey, given) => grade(lessons.get(id), partKey, given),
    verifySha,
    getHistoryRecord,
    getHistoryOnlyItem: id => historyOnlyMap.get(id)?.item ?? null,
    listExclusions: () => [...excludedMap.values()].map(r => ({ ...r })),
    listActiveSummaries: () => [...lessons.values()].map(summaryOf),
    hasActive: id => lessons.has(id),
    lookupSlot(slot) {
      if (typeof slot !== 'string' || !SLOT_RULE.test(slot)) return { slot: String(slot), status: 'invalid-slot', items: [] };
      const items = (slotIndex.get(slot) ?? []).map(id => summaryOf(lessons.get(id)));
      return { slot, status: items.length ? 'found' : 'empty', items,
        note: '题位仅作检索线索，不作旧成绩迁移依据，不证明内容等价' };
    },
    getAssetByRef(assetRef) {
      const a = assetsByRef.get(assetRef);
      return a ? { bytes: a.bytes, mime: a.mime, sha256: a.sha256, byteLength: a.byteLength } : null;
    },
  });
}
