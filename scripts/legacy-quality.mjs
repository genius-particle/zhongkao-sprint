// 私有研习（旧 Item v2 暂存材料）的可复用分段教学质检。
// 独立于 catalog/quality.mjs 的原创 checkItem：不调用、不修改其行为，也不改任何运行时模块；
// 面向播放器（LegacyLessonView）实际展示的字段（锁定/解锁载荷、题面、提示、选项、图注、
// 补充条件、手动待核、接线标记、公式、逐步讲解、参考答案、读数），逐条保留 checkItem
// 的默认规则口径，并按旧解析结构（legacy-lessons.mjs 口径）区分「旧结构特征」（OLD-/W- 前缀
// 需复核类）与「真实教学缺陷」（E- 前缀致命类）。
// 输入：内存中的 staged manifest（与 staged-lessons.mjs 同构的对象：schema/entries/assets，
// 条目上可带 slot/history/extraConditions/supplementalFigures/attribution）与独立传入的预期版本索引。
// 预期版本索引兼容两种形式：id → 可信期望 SHA-256 字符串；或增强形式
// {sha256, slot, historySha256, author?}（historySha256 为独立基线中 JSON.stringify(entry.history)
// 的 UTF8 SHA256，历史未提供记 null；slot 为预期题位或 null；author 为可选独立预期署名，
// 仅当条目声明有效 attribution 且两者署名一致、独立预期题位有效非空并与条目实际题位相同、
// 内部 id 与条目标识一致、实际原始摘要核符时，才在质检副本补缺失的 source.author）。条目可带独立原题署名登记投影 attribution={slot,id,sha256,author}，
// 与装载层共用同一纯校验函数逐字绑定：显式声明损坏、声明与预期缺配对（含简略索引无法核署名）、
// 原件已有不同作者均按致命报出；补作者只发生在质检副本，不改清单与原件。自报摘要与来源只作交叉
// 核对，不作信任依据：摘要按原始字节现算并与独立索引比对，来源逐字段核实；许可一律
// 保留「待核」口径，不自标原创（自标原创按致命报出）。同一字段多条规则独立报出，
// 多件多错全量收集，不只报首错；可继续的件在版本或题位、历史错配后仍继续诊断。
// 本模块纯函数：不读文件系统、不联网、不调用模型或外部服务、不写任何文件、不自动公开、
// 不改变运行时行为。结果只含 ID、题位、字段路径、诊断代码、致命（fatal）/需复核（review）
// 类别与分段计数，不含任何题目内容或正文；路径与 ID 受约束，未知资产键、非法字段名与
// 非法 ID 原文不进报告；坏条目逐条隔离，不使整批抛错。
//
// 诊断代码表——致命（fatal，数据、判分或展示阻断）：
//   E-MANIFEST-SCHEMA        暂存清单整体格式不符
//   E-ENTRY-FIELDS           清单条目缺 id/raw/sha256、类型不符或 ID 非法
//   E-ENTRY-DUP              条目 id 重复
//   E-ASSET-BASE64           资产 base64 非法（路径不含资产键名）
//   E-SHA-EXPECTED-MISSING   预期版本索引缺少该件或摘要串格式非法
//   E-SHA-MISMATCH           原始字节摘要与预期版本索引不一致（原始内容不符）
//   E-SHA-ENTRY-CONFLICT     条目自报 sha256 与实际字节不一致
//   E-INDEX-FORMAT           预期索引格式无效（增强形式字段缺失/非法、陈旧键非法、
//                            可选 author 值非法）
//   E-ATTRIBUTION-FIELD      独立署名声明损坏：非对象、字段缺失或多余（含 license）、
//                            slot/id/sha256 与条目逐字绑定不符、author 规则非法
//                            （须带符合 SLOT_RULE 的题位，拒绝 C0/C1、行段分隔符与
//                            全不可见内容）
//   E-ATTRIBUTION-PAIR       声明与独立预期缺配对（仅一方在场、简略索引无法核署名）
//                            或两侧署名值不一致；署名配对在途时独立预期题位缺失/非法
//                            （须有效非空且与条目实际题位相同）同按此报
//   E-ATTRIBUTION-CONFLICT   原件已有与登记不同的作者（拒绝覆盖）
//   E-JSON                   原件不是合法 JSON
//   E-SCHEMA                 非标准 Item v2（v/id/stem.text/source/parts/model.answer/
//                            stages/stem.stages 等）
//   E-PART-ID                分问 id 缺失或重复
//   E-SUBJECT                学科不在 math/phys/chem/physics/chemistry 词表
//   E-SUBJECT-SLOT           学科与题位首段跨学科错配
//   E-SLOT                   题位线索给出但格式非法
//   E-SLOT-MISMATCH          增强索引预期题位与条目题位不一致（以独立索引为准继续）
//   E-HISTORY-BROKEN         修订记录不是对象
//   E-HISTORY-MISMATCH       历史与独立基线 historySha256 不符（历史错配）
//   E-HISTORY-FIELD          校订历史结构不完整或字段非法（显式空历史、仅 version 无原始锚、
//                            originalId/originalSha256/version/previousId/previousSha256/
//                            previousVersion 非空、类型、版本格式或摘要违规；嵌套 previousHistory
//                            须为有效前版校订记录，空对象或普通历史形态冒充按此报）
//   E-HISTORY-PAIR           校订前版字段不成对：previousId/previousSha256 缺一，
//                            或 previousVersion/previousHistory 缺少前版标识
//   E-LICENSE-MISSING        来源许可缺失（未授权阻断，同时计入待核）
//   E-SOURCE-FIELD           来源 exam/region/author 逐字段缺失（原始追溯断裂）
//   E-SOURCE-ORIGINAL        来源自标原创（伪造原创）
//   E-CTRL-CHAR              字段含制表符、回车等非法控制字符（题干作者换行边界剔除后核查）
//   E-LINEBREAK              题干换行不在作者换行边界（换行后须紧跟中文或【）
//   W-SAY-LINEBREAK          讲解步以旧规范 LF 分行（.ll-say 以 pre-line 显示，单列需复核）
//   E-PROSE-EMPTY            展示文案缺失或空白
//   E-PROSE-DOLLAR           公式标记未闭合
//   E-PROSE-DOT              分隔点排版违规
//   E-PROSE-MULT             疑似漏写乘号（字母数字间全角空格）
//   E-PROSE-GAME             界面或游戏术语
//   E-PROSE-DOC              内部文档名
//   E-PROSE-METAPHOR         过程比喻或教师结论词
//   E-TITLE-ORIGINAL-CLAIM   标题自称原创或自编（伪造原创）
//   E-TITLE-EXAM-TYPE        标题主题含题型词或原创字样
//   E-STAGE-ANSWER           读题阶段（一级或嵌套）含对答案表述
//   E-FIGURE-ID              题图 id 缺失或重复（带下标）
//   E-FIGURE-ASSET-MISSING   题图资产缺失（实际 figures 不可取）
//   E-FIGURE-ASSET-MIME      题图资产扩展名不是受支持图片
//   E-FIGURE-ASSET-EMPTY     题图资产为空字节
//   E-OPTION-FIGURE          选项图片索引悬空（不在题图或补图中）
//   E-WIRING                 接线配置或标答无效（与导入 validWiring 同口径）
//   E-WIRING-FIGURE          接线底图引用错误
//   E-CONDITION-SHAPE        补充条件不是不超过 32 项的数组
//   E-CONDITION-FIELD        补充条件字段或长度非法
//   E-CONDITION-CTRL         补充条件文本含禁用控制字符
//   E-CONDITION-TARGET       补充条件目标分问未唯一匹配
//   E-SUPPLEMENT-COUNT       补图超过 6 项
//   E-SUPPLEMENT-FIELD       补图条目字段不符（仅 src/sha256/alt）
//   E-SUPPLEMENT-FORMAT      补图路径与摘要不符
//   E-SUPPLEMENT-ALT         补图图注非法
//   E-SUPPLEMENT-ASSET       补图资产缺失、摘要不符、非规范键或非 PNG
//   E-SUPPLEMENT-DUP         补图摘要与题图或其他补图重复
//   E-POLICY-SUPPLEMENT      补图挂在仅历史或排除件上
//   E-STEPS-EMPTY            分问无讲解步骤（无步骤）
//   E-STEP-ID                讲解步 id 缺失或重复（带下标）
//   E-ANSWER-TEXT            缺参考答案文本（缺参考）
//   E-CHOICE-KEY             选择题选项键或标答键无效（带下标）
//   E-TEXT-INPUT             文字段 input/accept 结构无效
//   E-TEXT-ACCEPT            文字段 accept 清单无效
//   E-VALUE-INPUT            数值段 input.kind 不是 expr/number
//   E-VALUE-EXPR             数值表达式求值失败或容差非法
//   E-VALUE-TOL              标称 value 与模型不符
//   E-READING-EXPR           读数题表达式不是纯十进制字面量
//   E-ANSWERABLE             声明了作答类型但逐问不可作答（缺模型、显式 input 损坏、未知模式）
//   E-KIND-UNKNOWN           可作答单元的 answer.kind 不在已知词表
//   E-NONE-ANSWERABLE        整题无一问可提交作答
//   E-GRADE-SAMPLE           判分器不接受标答
//   E-BOARD-SHAPE            板书声明不完整（vars/defs/points/scene/measures 非全数组）
//   E-BOARD-ID               板书 vars/defs id 不合规范、读数 measures id 缺失（带下标）
//   E-BOARD-POINT            板书点 id 缺失重复或 cut/meet 非法（带下标）
//   E-BOARD-SCENE            板书场景开关/镜像/文字违规（带下标）
// 需复核（review，教学或追溯疑点，不阻断）：
//   W-BARE-FORMULA           裸公式符号未用公式标记（checkItem 警告口径）
//   W-LICENSE-PENDING        来源许可待核（非「仅供本地验证」或缺许可一律计入待核）
//   W-TITLE-SOURCE           标题未含来源标签（标题来源标签需人工核对）
//   W-STAGE-ABSENT           一级 stages 与嵌套 stem.stages 均缺省（旧结构常态，单列需复核，
//                            不静默算成功；任一键存在即不报）
//   W-STAGE-INVITATION       有读题阶段但缺邀请句
//   W-VAR-LABEL-FALLBACK     变量/读数缺 label，渲染回退 name 或 id（需复核显示标识）
//   W-SLOT-DUP               多个在用件共用同一题位线索
//   OLD-HISTORY-ONLY         仅历史件（不参与练习）
//   OLD-EXCLUDED             排除件（构造样例、错标题等）
//   OLD-LABEL-ABSENT         分问缺 label（旧结构由练习步序号兜底）
//   OLD-ALT-ABSENT           题图缺图注（旧结构容忍空图注）
//   OLD-MANUAL-IGNORED       手动待核标记挂在不支持类型上（解析忽略）
//   OLD-EXPLAIN-VALUE        刻意只讲解的 value 族单元（无 input，有步骤与参考，专列复核）
//   OLD-NOTES-BROKEN         stem.notes 结构损坏（播放器不展示，仅提示核对）
//   OLD-INDEX-STALE          预期版本索引含未暂存条目
import { createHash } from 'node:crypto';
import { LEGACY_LESSON_POLICY, validateAttribution, validAttributionAuthor, hasOriginalAuthor,
  provenanceFlagFor, versionOk } from '../shared/lessons/legacy-lessons.mjs';
import { isPlainObject } from './lib/legacy-quality-rules.mjs';
import { qualityItem, SHA_RULE, ID_RULE } from './lib/legacy-quality-item.mjs';

export { qualityItem };
export const LEGACY_QUALITY_SCHEMA = 'legacy-quality-report/1';

// —— 与 legacy-lessons.mjs 解析口径对齐的本地常量（只读复用，不改运行时）——
const STAGE_SCHEMA = 'private-lessons-stage/1';
const SLOT_RULE = /^(math|chemistry|physics)\/\d{4}\/\d+$/;
const ID_MAX = 100;
const toBytes = raw => (typeof raw === 'string' ? Buffer.from(raw, 'utf8') : Buffer.from(raw));
const sha256Hex = data => createHash('sha256').update(data).digest('hex');
const idQualified = id => typeof id === 'string' && id.length <= ID_MAX && ID_RULE.test(id);

// 按模式说明适用性（静态说明随报告返回；计数器记录逐件实际跳过）。
export const APPLICABILITY = Object.freeze({
  controls: { fields: '全部字段', note: '题干允许作者换行边界：换行后紧跟中文或【；讲解步旧规范 LF 分行单列需复核，制表与异常控制字符仍致命' },
  bareFormula: { modes: '全部模式', fields: ['title', 'stem.text', 'ask', 'option.text', 'step.say',
    'answer.text', 'figure.alt', 'extraCondition', 'placeholder', 'approxHint', 'scene.text',
    'vars.label', 'vars.name', 'measures.label', 'measures.name', 'wiring.label'] },
  separatorAndTerms: { modes: '全部模式', note: '分隔点、漏乘号、游戏术语、内部文档名、比喻结论词，作用于全部展示文案' },
  figureIndex: { modes: '全部模式', note: '题图 id 唯一索引；选项图片与接线底图须在实际 figures（题图+补图）可取' },
  subject: { modes: '全部在用件', note: 'subject 词表 math/phys/chem 与全名 physics/chemistry，映射后与 slot 首段核对跨学科；同题位多在用件单列需复核' },
  answerability: { modes: {
    choice: '选项键≥2 且标答键都在选项内',
    text: 'input.kind=text 且 accept 非空（manual-review 只需 input.manualReview=true）',
    value: 'input.kind=expr/number 且表达式可求值、容差合法',
    symbolic: '表达式可求值（按 value 模式展示）',
    extremum: '表达式可求值（按 value 模式展示）',
    draw: '需 input 对象',
    wiring: '需 input.wiring 且过导入同口径校验',
    'manual-review': '仅限 kind=text 且 input.manualReview=true',
    'explain-only': 'text 无 input 为旧结构常态；value 族无 input 为刻意只讲解形态，专列 OLD-EXPLAIN-VALUE 需复核，仍核表达式、步骤与参考',
  } },
  stepsAndReference: { modes: '全部单元', note: '无步骤或缺参考答案文本按致命报出' },
  sampleGrading: {
    choice: 'answer.key', text: 'accept 每项', value: 'answer.value ?? answer.expr',
    symbolic: 'answer.expr', extremum: 'answer.expr',
    draw: '不适用（作图判分需画板序列化输入，跳过并计数）',
    wiring: '不适用（接线判分由导入校验覆盖，跳过并计数）',
    'manual-review': '不适用（开放作答无标答，跳过并计数）',
    'explain-only': '不适用（无作答，不跑判分自证）',
  },
  readingLiteral: { modes: ['value'], when: 'answer.input.literalReading === true',
    rule: '表达式须为纯十进制字面量，否则判分不可读' },
  scientificNotation: { modes: ['value'], when: 'answer.input.scientificNotation === true',
    rule: '目标值须为 expectedOf 可得的有限正安全整数，且不得与 literalReading 同开' },
  exactRational: { modes: ['value'], when: 'answer.input.exactRational === true',
    rule: '目标须为非零分母的整数分数，且不得与 exact、noDecimalLiterals、literalReading、scientificNotation 同开' },
  invitation: { when: '全部在用件', note: '一级 stages 与嵌套 stem.stages 独立按 checkItem 口径查邀请句与对答案，路径分别 stages[0] 与 stem.stages[0]，双写不互相遮蔽且分段计数相加；两键均缺省才单列一次 W-STAGE-ABSENT 需复核，不静默算成功' },
  titleSourceLabel: { when: '全部在用件',
    note: '标题须含 source.exam 来源标签的连续子串（缺失或被前后文断开报需复核）；自标原创或题型词按致命报出；标题题型词表沿用旧件口径，与原创库（catalog/quality.mjs）存在差别：不拦「真题」，也不含考点分册与 source.books 规则' },
  board: { when: 'model 声明 board/vars/defs/points/scene/measures 之一',
    note: '未声明按旧结构跳过并计数；声明则按 checkItem 板书规则全查；变量与读数按播放器 displayName 口径回退 name/id，回退单列需复核' },
  notes: { when: 'stem.notes 存在', note: '播放器不展示补充便签：仅查结构完整性，损坏报需复核' },
  legacyUnused: { fields: ['knowledge_points', 'practice', 'source.books', 'stem.materials'],
    note: '旧结构字段，播放器与判分不使用，不套用原创 checkItem 的考点/分册/教材规则' },
  history: { when: 'entry.history 存在', note: '显式空历史报结构不完整，缺省不报；普通历史只验证对象；任一校订触发键出现即查完整锚点与成套前版字段，version 单独出现也诊断；previousVersion/previousHistory 须与 previousId/previousSha256 成套，嵌套 previousHistory 须为有效前版校订记录且递归深度上界八层；含 sourceFiles 的恢复件仅在不带触发键时豁免；增强索引 historySha256 独立核对整对象；出处标记计数与装载同款纯解析：当前 id 直接命中优先，校订件仅依合法原始锚点三字段按原标识追溯，带题位约束的标记须题位全等才继承' },
  attribution: { when: '条目声明 attribution 或增强索引带 author',
    note: '独立原题署名登记与装载层共用同一纯校验：仅接受 {slot,id,sha256,author} 四字段且与条目题位（须符合 SLOT_RULE）、标识、实际摘要逐字绑定；声明损坏、声明与预期缺配对（含简略索引无法核署名）、原件已有不同作者按致命报出；全部核符且原件缺作者时才在质检副本补 source.author；报告不含署名原文' },
});

// 校订版本号与出处标记追溯共用装载层同一判据（versionOk/provenanceFlagFor 从 legacy-lessons.mjs 导入），
// 装载与质检两阶段口径一致。
// previousHistory 递归深度上界：容纳至少八次合法多次校订，同时保留有界防御。
const MAX_HISTORY_DEPTH = 8;
// 修订触发键：任一出现即按校订结构核查；version 单独出现同样诊断（顶层仅 version 无 originalId 等）。
const REVISION_TRIGGERS = ['originalId', 'originalSha256', 'version', 'previousId', 'previousSha256', 'previousVersion', 'previousHistory'];

// —— 校订历史结构检查（递归核嵌套 previousHistory，深度上界 MAX_HISTORY_DEPTH 以内
// 容纳多次合法校订；嵌套必须是有效前版记录，空对象、仅 version 或普通历史形态不能冒充；
// previousVersion/previousHistory 须与 previousId/previousSha256 成套，缺对按
// E-HISTORY-PAIR 诊断；顶层显式空历史报结构不完整；sourceFiles 恢复件仅在不带
// 触发键时豁免，同时出现触发键仍逐键核查；缺省与普通历史不套校订规则）——
function historyStructureFindings(history, { depth = 0, path = 'history', requireRevision = false } = {}) {
  if (history === undefined) return [];
  if (!isPlainObject(history)) return [{ code: 'E-HISTORY-BROKEN', path }];
  // 显式空历史：任意层级都按结构不完整报出，不静默放过。
  if (!Object.keys(history).length) return [{ code: 'E-HISTORY-FIELD', path }];
  const revision = REVISION_TRIGGERS.some(k => Object.hasOwn(history, k));
  if (!revision) {
    // 普通历史形态放行；嵌套位要求必须是有效前版校订记录。
    return requireRevision ? [{ code: 'E-HISTORY-FIELD', path }] : [];
  }
  const out = [];
  if (typeof history.originalId !== 'string' || !history.originalId.trim()) {
    out.push({ code: 'E-HISTORY-FIELD', path: path + '.originalId' });
  }
  if (typeof history.originalSha256 !== 'string' || !SHA_RULE.test(history.originalSha256)) {
    out.push({ code: 'E-HISTORY-FIELD', path: path + '.originalSha256' });
  }
  if (!versionOk(history.version)) out.push({ code: 'E-HISTORY-FIELD', path: path + '.version' });
  const hasPrevId = Object.hasOwn(history, 'previousId');
  const hasPrevSha = Object.hasOwn(history, 'previousSha256');
  const hasPrevVersion = Object.hasOwn(history, 'previousVersion');
  const hasPrevHistory = Object.hasOwn(history, 'previousHistory');
  if (hasPrevId !== hasPrevSha) {
    out.push({ code: 'E-HISTORY-PAIR', path: hasPrevId ? path + '.previousId' : path + '.previousSha256' });
  } else if (hasPrevId) {
    if (typeof history.previousId !== 'string' || !history.previousId.trim()) {
      out.push({ code: 'E-HISTORY-FIELD', path: path + '.previousId' });
    }
    if (typeof history.previousSha256 !== 'string' || !SHA_RULE.test(history.previousSha256)) {
      out.push({ code: 'E-HISTORY-FIELD', path: path + '.previousSha256' });
    }
  }
  if ((hasPrevVersion || hasPrevHistory) && (!hasPrevId || !hasPrevSha)) {
    if (hasPrevVersion) out.push({ code: 'E-HISTORY-PAIR', path: path + '.previousVersion' });
    if (hasPrevHistory) out.push({ code: 'E-HISTORY-PAIR', path: path + '.previousHistory' });
  }
  if (hasPrevVersion && !versionOk(history.previousVersion)) {
    out.push({ code: 'E-HISTORY-FIELD', path: path + '.previousVersion' });
  }
  if (hasPrevHistory) {
    if (!isPlainObject(history.previousHistory) || depth >= MAX_HISTORY_DEPTH) {
      out.push({ code: 'E-HISTORY-FIELD', path: path + '.previousHistory' });
    } else {
      for (const sub of historyStructureFindings(history.previousHistory, {
        depth: depth + 1, path: path + '.previousHistory', requireRevision: true,
      })) {
        out.push(sub.code === 'E-HISTORY-BROKEN'
          ? { code: 'E-HISTORY-FIELD', path: path + '.previousHistory' } : sub);
      }
    }
  }
  return out;
}

function zeroCounts() {
  return {
    entries: 0, items: 0, active: 0, historyOnly: 0, excluded: 0, flagged: 0,
    units: 0, groups: 0, steps: 0, figures: 0, options: 0, supplemental: 0, stages: 0,
    byMode: { choice: 0, text: 0, value: 0, draw: 0, wiring: 0, manualReview: 0, explainOnly: 0 },
    fatal: 0, review: 0, licenseLocal: 0, licensePending: 0,
    version: {
      verified: 0, expectedMissing: 0, mismatched: 0, entryConflicts: 0, staleEntries: 0,
      slotMismatches: 0, historyMismatches: 0, indexFormat: 0,
    },
    skipped: {
      figuresAbsent: 0, boardAbsent: 0, stagesAbsent: 0, notesAbsent: 0,
      drawSample: 0, wiringSample: 0, manualSample: 0,
    },
  };
}

// —— 可复用入口：内存 staged manifest + 独立预期版本索引 → 结构化诊断报告 ——
// manifest 与 staged-lessons.mjs 的输入同构（schema/entries/assets，条目上可带
// slot/history/extraConditions/supplementalFigures）；expectedIndex 支持 id → 摘要串
// 兼容形式与 id → {sha256, slot, historySha256} 增强形式，独立于清单自报字段。
// 坏条目逐条隔离；版本、题位、历史错配各自计数，可继续的件继续诊断。不修改任何入参。
export function qualityStagedManifest(manifest, expectedIndex) {
  const counts = zeroCounts();
  const findings = [];
  const items = [];
  const emit = (id, slot, code, path, level) => {
    findings.push({ id, slot, path, code, level });
    counts[level === 'fatal' ? 'fatal' : 'review']++;
  };
  const finish = () => Object.freeze({
    schema: LEGACY_QUALITY_SCHEMA,
    ok: counts.fatal === 0,
    counts: Object.freeze({
      ...counts,
      byMode: Object.freeze({ ...counts.byMode }),
      version: Object.freeze({ ...counts.version }),
      skipped: Object.freeze({ ...counts.skipped }),
    }),
    items: Object.freeze(items.map(rec => Object.freeze({
      id: rec.id, slot: rec.slot, counts: Object.freeze({ ...rec.counts }),
      fatal: rec.fatal, review: rec.review,
    }))),
    findings: Object.freeze(findings.map(f => Object.freeze({ ...f }))),
    applicability: APPLICABILITY,
  });

  if (!isPlainObject(manifest) || manifest.schema !== STAGE_SCHEMA || !Array.isArray(manifest.entries)) {
    counts.fatal = 1;
    findings.push({ id: null, slot: null, path: 'manifest', code: 'E-MANIFEST-SCHEMA', level: 'fatal' });
    return finish();
  }
  const index = isPlainObject(expectedIndex) ? expectedIndex : {};
  const assets = new Map();
  for (const [key, value] of Object.entries(manifest.assets ?? {})) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
      // 资产键名不进报告：路径只到 assets 层，坏键逐条隔离。
      emit(null, null, 'E-ASSET-BASE64', 'assets', 'fatal');
      continue;
    }
    const bytes = Buffer.from(value, 'base64');
    const clean = key.replace(/^\.\//, '');
    assets.set(clean, {
      head: bytes.subarray(0, 8).toString('hex'),
      length: bytes.length,
      sha256: sha256Hex(bytes),
      canonical: key === clean,
    });
  }

  const stagedIds = new Set();
  const seenEntryIds = new Set();
  const slotUsage = new Map();
  for (const entry of manifest.entries) {
    // ID 约束：非法 ID 不透传原文，坏条目隔离，不影响其余条目。
    const idOk = isPlainObject(entry) && idQualified(entry.id);
    if (!idOk ||
        (typeof entry.raw !== 'string' && !(entry.raw instanceof Uint8Array)) ||
        typeof entry.sha256 !== 'string') {
      emit(idOk ? entry.id : null, null, 'E-ENTRY-FIELDS', 'entries', 'fatal');
      counts.entries++;
      continue;
    }
    counts.entries++;
    const id = entry.id;
    if (seenEntryIds.has(id)) {
      emit(id, null, 'E-ENTRY-DUP', 'entries', 'fatal');
      continue;
    }
    seenEntryIds.add(id);
    stagedIds.add(id);

    const raw = toBytes(entry.raw);
    const digest = sha256Hex(raw);

    // —— 预期版本索引：兼容摘要串，支持 {sha256, slot, historySha256} 增强形式 ——
    const rawExpected = Object.hasOwn(index, id) ? index[id] : undefined;
    let expectedSha = null;
    let expectedSlot = null;
    let expectedHistorySha = null;
    let expectedAuthor = null;
    let expectedAuthorBroken = false;
    let enhanced = false;
    if (typeof rawExpected === 'string') {
      if (!SHA_RULE.test(rawExpected)) {
        emit(id, null, 'E-SHA-EXPECTED-MISSING', 'expectedIndex', 'fatal');
        counts.version.expectedMissing++;
      } else {
        expectedSha = rawExpected;
      }
    } else if (isPlainObject(rawExpected)) {
      // 增强形式在 {sha256, slot, historySha256} 之外仅允许可选 author。
      const baseOk = ['sha256', 'slot', 'historySha256'].every(k => Object.hasOwn(rawExpected, k));
      const hasAuthorKey = Object.hasOwn(rawExpected, 'author');
      const keyCount = Object.keys(rawExpected).length;
      const shapeOk = baseOk && (keyCount === 3 || (keyCount === 4 && hasAuthorKey));
      if (!shapeOk) {
        emit(id, null, 'E-INDEX-FORMAT', 'expectedIndex', 'fatal');
        counts.version.indexFormat++;
      } else {
        enhanced = true;
        const shaOk = typeof rawExpected.sha256 === 'string' && SHA_RULE.test(rawExpected.sha256);
        const slotOk = rawExpected.slot === null ||
          (typeof rawExpected.slot === 'string' && SLOT_RULE.test(rawExpected.slot));
        const histOk = rawExpected.historySha256 === null ||
          (typeof rawExpected.historySha256 === 'string' && SHA_RULE.test(rawExpected.historySha256));
        if (!shaOk) {
          emit(id, null, 'E-INDEX-FORMAT', 'expectedIndex.sha256', 'fatal');
          counts.version.indexFormat++;
        } else {
          expectedSha = rawExpected.sha256;
        }
        if (!slotOk) {
          emit(id, null, 'E-INDEX-FORMAT', 'expectedIndex.slot', 'fatal');
          counts.version.indexFormat++;
        } else {
          expectedSlot = rawExpected.slot;
        }
        if (!histOk) {
          emit(id, null, 'E-INDEX-FORMAT', 'expectedIndex.historySha256', 'fatal');
          counts.version.indexFormat++;
        } else {
          expectedHistorySha = rawExpected.historySha256;
        }
        if (hasAuthorKey && !validAttributionAuthor(rawExpected.author)) {
          emit(id, null, 'E-INDEX-FORMAT', 'expectedIndex.author', 'fatal');
          counts.version.indexFormat++;
          expectedAuthorBroken = true;
        } else if (hasAuthorKey) {
          expectedAuthor = rawExpected.author;
        }
      }
    } else {
      emit(id, null, 'E-SHA-EXPECTED-MISSING', 'expectedIndex', 'fatal');
      counts.version.expectedMissing++;
    }

    // 原始内容不符（计数）、自报摘要冲突、双匹配才计 verified；可继续的继续诊断。
    const entryShaOk = entry.sha256 === digest;
    if (expectedSha !== null && expectedSha !== digest) {
      emit(id, null, 'E-SHA-MISMATCH', 'raw.sha256', 'fatal');
      counts.version.mismatched++;
    }
    if (!entryShaOk) {
      emit(id, null, 'E-SHA-ENTRY-CONFLICT', 'entries.sha256', 'fatal');
      counts.version.entryConflicts++;
    }
    const digestVerified = expectedSha !== null && expectedSha === digest && entryShaOk;
    if (digestVerified) counts.version.verified++;

    let item;
    try {
      item = JSON.parse(raw.toString('utf8'));
    } catch {
      emit(id, null, 'E-JSON', 'raw', 'fatal');
      continue;
    }

    // 题位（题位仅检索线索）：给出即须合法；非法不阻断后续检查，题位按空处理。
    let slot = null;
    let slotMismatched = false;
    const rawSlot = entry.slot;
    if (rawSlot !== undefined && rawSlot !== null && rawSlot !== '') {
      if (typeof rawSlot !== 'string' || !SLOT_RULE.test(rawSlot)) {
        emit(id, null, 'E-SLOT', 'slot', 'fatal');
      } else {
        slot = rawSlot;
      }
    }
    // 增强索引预期题位与条目不一致：报题位错配并以独立索引为准继续。
    const actualSlot = slot;
    if (expectedSlot !== null && slot !== expectedSlot) {
      emit(id, slot, 'E-SLOT-MISMATCH', 'slot', 'fatal');
      counts.version.slotMismatches++;
      slotMismatched = true;
      slot = expectedSlot;
    }

    // 校订追溯：历史非对象报损坏；增强索引独立核对整对象历史；可继续的继续诊断。
    if (entry.history !== undefined && !isPlainObject(entry.history)) {
      emit(id, null, 'E-HISTORY-BROKEN', 'history', 'fatal');
    }
    if (enhanced) {
      const actualHistorySha = entry.history === undefined
        ? null
        : sha256Hex(Buffer.from(JSON.stringify(entry.history), 'utf8'));
      if (actualHistorySha !== expectedHistorySha) {
        emit(id, slot, 'E-HISTORY-MISMATCH', 'history', 'fatal');
        counts.version.historyMismatches++;
      }
    }
    for (const finding of historyStructureFindings(entry.history)) {
      emit(id, slot, finding.code, finding.path, 'fatal');
    }

    // 独立署名声明：与装载层共用同一纯校验，逐字绑定条目题位（须已存在且合法）、
    // 标识与实际摘要；损坏与原件作者冲突在此隔离报出，署名原文不进报告。
    let declarationAuthor = null;
    let declarationBroken = false;
    if (entry.attribution !== undefined) {
      const verdict = validateAttribution(entry.attribution, {
        slot: actualSlot, id, sha256: digest, sourceAuthor: item?.source?.author,
      });
      if (!verdict.ok) {
        emit(id, slot, verdict.reason === 'conflict' ? 'E-ATTRIBUTION-CONFLICT' : 'E-ATTRIBUTION-FIELD',
          'attribution', 'fatal');
        declarationBroken = true;
      } else {
        declarationAuthor = verdict.author;
      }
    }
    // 声明与独立预期署名须成对且一致：仅一方在场（含简略索引无法核署名）或值不一致
    // 均按缺配对致命报出；两侧齐备才可能补缺失作者。署名配对在途时还要求独立预期
    // 题位有效非空且与条目实际题位相同：预期题位缺失或非法（含仅报索引格式的情形）
    // 按缺配对致命报出并阻断补作者；无署名的旧索引（slot 可为 null）不受影响。
    let pairedAuthor = null;
    if (!declarationBroken && !expectedAuthorBroken) {
      if (declarationAuthor !== null && expectedAuthor !== null) {
        if (declarationAuthor === expectedAuthor) pairedAuthor = declarationAuthor;
        else emit(id, slot, 'E-ATTRIBUTION-PAIR', 'expectedIndex.author', 'fatal');
      } else if (declarationAuthor !== null || expectedAuthor !== null) {
        emit(id, slot, 'E-ATTRIBUTION-PAIR',
          declarationAuthor !== null ? 'expectedIndex.author' : 'attribution', 'fatal');
      }
    }
    if (pairedAuthor !== null && (expectedSlot === null || expectedSlot !== actualSlot)) {
      if (expectedSlot === null) {
        emit(id, slot, 'E-ATTRIBUTION-PAIR', 'expectedIndex.slot', 'fatal');
      }
      pairedAuthor = null;
    }

    // 排除判定仅查自有键（与装载层 excluded 口径一致，防原型键误命中）。
    const excluded = (Object.hasOwn(LEGACY_LESSON_POLICY.excluded, id) && !!LEGACY_LESSON_POLICY.excluded[id])
      || item?.source?.exam === '构造样例';
    const historyOnly = !excluded && Object.hasOwn(LEGACY_LESSON_POLICY.historyOnly, id);
    const sups = entry.supplementalFigures;
    const hasSups = sups !== undefined && Array.isArray(sups) && sups.length > 0;
    if (hasSups && (excluded || historyOnly)) {
      emit(id, slot, 'E-POLICY-SUPPLEMENT', 'supplementalFigures', 'fatal');
    }
    if (excluded) {
      // 排除件不占题位、不参与教学检查与同题位重复统计。
      emit(id, slot, 'OLD-EXCLUDED', 'policy', 'review');
      counts.excluded++;
      continue;
    }
    if (historyOnly) {
      // 仅历史件同样不占题位。
      emit(id, slot, 'OLD-HISTORY-ONLY', 'policy', 'review');
      counts.historyOnly++;
      continue;
    }

    counts.active++;
    counts.items++;
    // 标记计数按清单实际题位（索引回填值不作继承依据）与真实条目学科核，与装载同款解析。
    if (provenanceFlagFor({ id, slot: actualSlot, subject: item?.subject, history: entry.history,
      provenanceFlags: LEGACY_LESSON_POLICY.provenanceFlags })) counts.flagged++;
    if (slot) slotUsage.set(slot, (slotUsage.get(slot) ?? 0) + 1);

    const fatalBefore = counts.fatal;
    const reviewBefore = counts.review;
    // 质检副本补缺失作者：仅在声明与独立预期署名有效配对、独立预期题位与实际题位一致、
    // 实际摘要核符、内部 id 与条目标识一致（raw.id 不同仍按旧规则只报 E-SCHEMA 并跳过，
    // 不补署名）、且原件确实缺作者时进行；清单与原件字节不改，其余件检查不受影响。
    const canSupplement = pairedAuthor !== null && digestVerified && !slotMismatched &&
      isPlainObject(item) && item.id === id &&
      isPlainObject(item.source) && !hasOriginalAuthor(item.source);
    const itemForQuality = canSupplement
      ? { ...item, source: { ...item.source, author: pairedAuthor } } : item;
    const seg = qualityItem(itemForQuality, {
      id, slot, assets,
      extraConditions: entry.extraConditions,
      supplementalFigures: sups,
      emit: (code, path, level) => emit(id, slot, code, path, level),
      counts,
    });
    items.push({
      id, slot, counts: { ...seg }, fatal: counts.fatal - fatalBefore, review: counts.review - reviewBefore,
    });
  }

  // 同题位重复：仅统计在用件；历史与排除件不占位。
  for (const [dupSlot, total] of slotUsage.entries()) {
    if (total > 1) emit(null, dupSlot, 'W-SLOT-DUP', 'slot', 'review');
  }

  for (const key of Object.keys(index)) {
    if (stagedIds.has(key)) continue;
    counts.version.staleEntries++;
    if (idQualified(key)) {
      emit(key, null, 'OLD-INDEX-STALE', 'expectedIndex', 'review');
    } else {
      emit(null, null, 'E-INDEX-FORMAT', 'expectedIndex', 'fatal');
    }
  }
  return finish();
}
