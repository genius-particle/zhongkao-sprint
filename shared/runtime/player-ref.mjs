// 共用题目播放器的来源契约（#22/#32）：把题目引用解析为统一 Ref，按来源给出
// 可用动作、来源标签、舞台提示与课件求助按钮判据。判分、求助请求、解锁、串行
// 重试和进度写入仍由各来源现有接口与页面承担，这里不做统一写入协议。
//
// Ref 形态（与 PLAYER-DESIGN.md 一致）：
//   { source: 'item', id }                                    原创 Item v2
//   { source: 'lesson', id }                                  真题分问课片
//   { source: 'sample', subject, year, number, entry }        自编样例
//   { source: 'personal', id }                                个人拍照题

/**
 * @typedef {{
 *   source: 'item' | 'lesson' | 'sample' | 'personal',
 *   id?: string,
 *   subject?: string,
 *   year?: number,
 *   number?: number,
 *   entry?: 'preview' | 'solve',
 * }} QuestionRef
 */

// 个人题只供图文复习：单一说明性分问，无必答交互，动作列表为空。
export const personalParts = [{ id: 'p1', label: '个人题', ask: '对照原图复习' }];

/**
 * @param {unknown} id
 * @returns {QuestionRef | undefined}
 */
export function parseQuestionRef(id) {
  if (typeof id !== 'string') return undefined;
  let match = id.match(/^lesson-([a-z0-9-]+)$/);
  if (match) return { source: 'lesson', id: match[1] };
  match = id.match(/^paper-(physics|chemistry)-(\d{4})-(\d+)$/);
  if (match) return { source: 'sample', subject: match[1], year: Number(match[2]), number: Number(match[3]), entry: 'solve' };
  if (id === 'personal' || /^personal-[a-z0-9-]+$/.test(id)) return { source: 'personal', id };
  if (/^[a-z][a-z0-9_-]*$/.test(id)) return { source: 'item', id };
  return undefined;
}

/**
 * @param {QuestionRef | null | undefined} ref
 * @returns {string}
 */
export function refSourceLabel(ref) {
  if (!ref) return '';
  if (ref.source === 'item') return '原创练习';
  if (ref.source === 'lesson') return '真题分问';
  if (ref.source === 'personal') return '个人拍照题';
  const subject = { math: '数学', physics: '物理', chemistry: '化学' }[ref.subject] ?? ref.subject;
  return ref.entry === 'preview' ? subject + '样例预览' : subject + '样例作答';
}

// 各来源真实存在的动作：样例没有求助入口，个人题只能打开图文，均不声明提交。
const sourceActions = {
  item: { submit: ['grade'], help: true },
  lesson: { submit: ['grade', 'self'], help: true },
  sample: { submit: ['grade', 'self'], help: false },
  personal: { submit: [], help: false },
};

// 共用舞台行：按来源、当前形态和真实可用的动作给出提示条文案；来源不提供的
// 动作即使调用方传入也不会显示。
// mode：answer 当前可作答；preview 只读预览或说明；review 已答后的回看复习。
/**
 * @param {QuestionRef} ref
 * @param {'answer' | 'preview' | 'review'} mode
 * @param {{ submit?: 'grade' | 'self', help?: boolean }} [actions]
 */
export function stageLine(ref, mode, actions = {}) {
  if (!ref || !['answer', 'preview', 'review'].includes(mode)) return undefined;
  const capabilities = sourceActions[ref.source];
  if (!capabilities) return undefined;
  const submit = mode === 'answer' && actions.submit && capabilities.submit.includes(actions.submit) ? actions.submit : undefined;
  const help = actions.help === true && capabilities.help;
  const extras = [];
  if (mode === 'preview') extras.push('不可提交');
  if (ref.source === 'personal') extras.push('仅本机保存');
  if (submit === 'grade') extras.push('提交判分');
  if (submit === 'self') extras.push('对照自评');
  if (help) extras.push('可求助');
  const base = ref.source === 'personal' ? '图文复习' : { answer: '可作答', preview: '仅预览', review: '回看复习' }[mode];
  return {
    source: ref.source, mode, answerable: mode === 'answer' && ref.source !== 'personal',
    label: refSourceLabel(ref), note: [base, ...extras].join(' · '),
  };
}

/**
 * @typedef {{
 *   mode: 'choice' | 'draw' | 'text' | 'value' | 'explain-only' | 'manual-review' | 'wiring',
 *   answerable: boolean,
 *   exam: boolean,
 *   solvedView: boolean,
 *   explaining: boolean,
 *   lastResult: string | null,
 *   hasSteps: boolean,
 *   canRequestReference: boolean,
 *   stepsUnlocked: number,
 *   totalSteps: number,
 * }} LessonHelpContext
 */

// 帮助按钮与舞台提示共用同一组判据：只有当前界面确实会渲染对应求助按钮时，
// 才把该动作计为可求助，避免出现没有可操作按钮的提示。
/**
 * @param {LessonHelpContext} context
 */
export function lessonHelpActions(context) {
  const { mode, answerable, exam, solvedView, explaining, lastResult, hasSteps, canRequestReference, stepsUnlocked, totalSteps } = context;
  const manual = mode === 'manual-review';
  const wrong = lastResult === 'wrong';
  const stepsLeft = stepsUnlocked < totalSteps;
  const base = !manual && !solvedView;
  const answerForm = base && answerable;
  const explainOnly = base && !answerable;
  const actions = {
    keySteps: answerForm && wrong && hasSteps,
    answerSteps: answerForm && (exam || wrong) && hasSteps,
    answerReference: answerForm && (exam || wrong) && canRequestReference && !explaining,
    explainSteps: explainOnly && hasSteps,
    explainReference: explainOnly && (exam || !hasSteps) && canRequestReference && !explaining,
    manualSteps: manual && stepsLeft,
    manualReference: manual && canRequestReference,
    explainingSteps: explaining && stepsLeft,
    explainingReference: explaining && !manual && (exam || answerable) && canRequestReference && lastResult !== 'ok',
  };
  return { ...actions, any: Object.values(actions).some(Boolean) };
}
