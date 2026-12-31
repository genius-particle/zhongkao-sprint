// 数据源：catalog.papers.math（年卷、题号、分值）+ catalog/paper-practice.json（题面与答案）。
// 判分全部在服务端：单选/多选按集合比对（漏选记错但可补选、不透露漏项），
// 填空做归一与数值等价（指定题位可带该题声明的变量前缀/单位别名，见 fillAliases），
// 解答题按问自评后才解锁对应问的解析。
import paperPractice from '../catalog/paper-practice.json' with { type: 'json' };
import steps from './math-steps.json' with { type: 'json' };
import { normText } from '../shared/grade.mjs';

// 选项图（E03）：原卷选项图为图形照片，这里用原创简笔 SVG 同构替代，
// 与 paper-practice.json 的选项文字按序对齐（viewBox 0 0 132 92）。
// 2024 第 7 题「轴对称辨认」：正方形 4 条对称轴、等边三角形 3 条、圆无数条，
// 只有长宽不等的矩形恰有 2 条，故答案 D。
const optionFigs = {
  '2024/7': [
    { path: 'M42 22 H90 V70 H42 Z', labels: [] },
    { path: 'M66 14 L98 74 H34 Z', labels: [] },
    { path: 'M34 46 A32 32 0 1 0 98 46 A32 32 0 1 0 34 46', labels: [] },
    { path: 'M20 30 H112 V62 H20 Z', labels: [] },
  ],
};

// ── 纯函数：判分与结构解析（可独立测试） ──────────────────────────────────

/** 解答题按 （1）（2） 标记拆分问。题干与官方答案都按同一组标记切齐。 */
export function parseParts(stem, answer) {
  const cut = text => String(text ?? '').split(/(?=（\d）)/).map(s => s.trim()).filter(Boolean);
  const asks = cut(stem), keys = cut(answer);
  const marked = keys.filter(s => /^（\d）/.test(s));
  const parts = (marked.length ? marked : keys).map((text, i) => ({
    n: i + 1,
    answer: text.replace(/^（\d）/, '').replace(/[。．]\s*$/, ''),
  })).filter(part => part.answer);
  // 题干常以一段不带（n）的说明（背景条件）开头，它属于第一问的问法；
  // 其余 （n） 段按序各对应一问，去掉标记后配对，避免说明被误当成问题拆走。
  const merged = asks.length === parts.length + 1 ? [asks[0] + asks[1], ...asks.slice(2)] : asks;
  return parts.map(part => ({ ...part,
    ask: (merged[part.n - 1] ?? '').replace(/^（\d）/, '').trim(),
  }));
}

/**
 * 选择判分：单选只能交一项，多选可选不重复的 A–D。全对 ok；是答案的真子集 missing
 * （多选漏选：记错、可补选、不透露漏了哪些）；其余 wrong；格式无效 null。
 */
export function gradeChoice(expected, given) {
  if (typeof given !== 'string') return null;
  const choice = given.toUpperCase().replace(/\s+/g, '');
  if (!/^[A-D]{1,4}$/.test(choice) || new Set(choice).size !== choice.length ||
      (expected.length === 1 && choice.length !== 1)) return null;
  const key = [...expected.toUpperCase()].sort().join('');
  const picked = [...choice].sort().join('');
  if (picked === key) return 'ok';
  return [...picked].every(letter => key.includes(letter)) ? 'missing' : 'wrong';
}

/** 数值等价：负号 − 归一，整数/小数/分数都按精确值比（BigInt 交叉相乘）。 */
function numeric(text) {
  const s = normText(text).replace(/−/g, '-');
  const fraction = /^([+-]?\d+(?:\.\d+)?)\/([+-]?\d+(?:\.\d+)?)$/.exec(s);
  if (fraction) {
    const den = BigInt(fraction[2].replace('.', '')) * 10n ** BigInt((fraction[1].split('.')[1] ?? '').length);
    if (den === 0n) return null; // 分母为 0 不是可判的数值
    return { num: BigInt(fraction[1].replace('.', '')) *
      10n ** BigInt((fraction[2].split('.')[1] ?? '').length), den };
  }
  if (/^[+-]?(\d+(?:\.\d*)?|\.\d+)$/.test(s)) {
    const decimals = s.split('.')[1] ?? '';
    return { num: BigInt(s.replace('.', '')), den: 10n ** BigInt(decimals.length) };
  }
  return null;
}

// E04/H36：按年题号声明的填空「变量前缀 + 单位」合法别名。只有列出的题位接受这类
// 写法，别名逐字取自该题问法（解为多少 → x；记作多少元 → 元；是多少欧姆 → Ω/欧姆；
// 是多少米 → m/米；多少本 → 本）；前缀与单位都可省略，且区分大小写（x 不收 X、
// m 不收 M、Ω 不收 ω），全角折半照旧。写错变量、写错单位或带尾随杂项一律 wrong；
// 未列出的题位不剥离任何前后缀。新增题位必须在此显式登记。
export const fillAliases = {
  '2024/11': { var: 'x' },
  '2025/11': { units: ['元'] },
  '2025/12': { units: ['Ω', '欧姆'] },
  '2025/14': { units: ['m', '米'] },
  '2026/12': { units: ['本'] },
};

/**
 * 填空判分：归一（全角折半、折空格、小写）后精确相等，或数值等价。
 * 空串或超过 32 字符返回 null（不可判），其余 ok/wrong。
 * alias 是 fillAliases 里按年题号取到的那份：用保大小写的归一剥掉匹配中的变量前缀
 * 与单位后缀，剩下的裸值连同剥掉单位的期望值交回原有判分；句号只在整段末尾去一次，
 * 剥完的裸值不再二次去句号，没剥掉前后缀就原样判，错变量/错单位/尾随杂项由原有
 * 判分自然判错。
 */
export function gradeFill(expected, given, alias = null) {
  if (typeof given !== 'string' || given.length > 32 || !normText(given)) return null;
  // 比对前去空白、负号 − 归一为 -、去掉句尾句号；再退回数值等价。
  const norm = s => normText(s).replace(/−/g, '-').replace(/\s+/g, '').replace(/。$/, '');
  const fracLike = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)\/[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
  const judge = (a, b) => {
    const x = numeric(a), y = numeric(b);
    if ((fracLike.test(a) && !x) || (fracLike.test(b) && !y)) return null;
    if (a === b) return 'ok';
    return x && y && x.num * y.den === y.num * x.den ? 'ok' : 'wrong';
  };
  if (!alias) return judge(norm(expected), norm(given));
  // 前缀/单位区分大小写：剥别名用只折全角、NFC 兼容键盘欧姆 Ω（U+2126，不用会把
  // 上标 ² 变数字的 NFKC）、去空白、保大小写的 fold；句号只在整段末尾去一次，
  // 剥完的裸值交回原判分函数时不再去句号，负号、数值等价照旧。
  const fold = s => String(s ?? '')
    .normalize('NFC')
    .replace(/　/g, ' ')
    .replace(/[！-～]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/\s+/g, '')
    .replace(/。$/, '');
  const light = s => normText(s).replace(/−/g, '-');
  const units = (alias.units ?? []).map(fold).sort((p, q) => q.length - p.length);
  let s = fold(given);
  const head = alias.var ? fold(alias.var) + '=' : null;
  if (head && s.startsWith(head)) s = s.slice(head.length);
  for (const u of units) {
    if (s.endsWith(u) && s.length > u.length) { s = s.slice(0, -u.length); break; }
  }
  let want = fold(expected);
  for (const u of units) if (want.endsWith(u)) { want = want.slice(0, -u.length); break; }
  return judge(light(want), light(s));
}

/**
 * 题型判定：无有效答案是纯展示；有选项是选择（答案多字符为多选）；
 * 解答题＝官方答案带两个及以上（n）分问标记；其余无选项题都是填空。
 */
function shape(sample) {
  if (!sample.answer?.trim()) return { input: 'display' };
  if (sample.options?.length) {
    return { input: 'choice', multi: sample.answer.trim().length > 1 };
  }
  const marked = String(sample.answer).match(/（\d）/g)?.length ?? 0;
  return marked > 1 ? { input: 'solve' } : { input: 'fill' };
}

/** 学档聚合用只读形状：题位内容存在时给标题、输入形态与分问号；无内容或仅展示返回 null。 */
export function mathSlotShape(year, number) {
  const sample = paperPractice[['math', year, number].join('/')] ?? null;
  if (!sample) return null;
  const kind = shape(sample);
  if (kind.input === 'display') return null;
  return { title: sample.title, input: kind.input, ...(kind.input === 'choice' && { multi: kind.multi }),
    parts: kind.input === 'solve' ? parseParts(sample.stem, sample.answer).map(part => part.n) : [] };
}

// ── 入口 ────────────────────────────────────────────────────────────────

export function createMathPapers(store, catalog, clock = () => new Date(), samples = paperPractice) {
  const years = catalog?.papers?.math ?? [];
  const byYear = new Map(years.map(paper => [paper.year, paper]));
  const slotOf = (year, number) =>
    byYear.get(year)?.slots.find(slot => slot.number === number) ?? null;
  const sampleOf = (year, number) =>
    samples[['math', year, number].join('/')] ?? null;
  const key = (user) => 'solve/' + user;
  const stateOf = (user) => store.get(key(user)) ?? {};

  function neighbours(paper, number) {
    const slots = paper.slots.map(slot => slot.number);
    const at = slots.indexOf(number);
    return { prev: at > 0 ? slots[at - 1] : null, next: at >= 0 && at < slots.length - 1 ? slots[at + 1] : null };
  }

  function historyOf(state, year, number) {
    const prior = state[year + '/' + number];
    // 旧行可能只存其中一项。整题历史不能推断分问自评，读取时不回写。
    return { ...prior, answers: prior?.answers ?? [], self: prior?.self ?? {} };
  }

  // H32 数学年份清单
  function yearsList() {
    return { subject: 'math', years: years.map(paper => ({
      year: paper.year, count: paper.slots.length,
      total: paper.slots.every(slot => slot.score != null && Number.isFinite(Number(slot.score)))
        ? paper.slots.reduce((n, slot) => n + Number(slot.score), 0) : null,
    })) };
  }

  // H33 年卷与每题最近结果
  function paperView(user, year) {
    const paper = byYear.get(year);
    if (!paper) return null;
    const state = stateOf(user);
    return { year, count: paper.slots.length, slots: paper.slots.map(slot => ({
      number: slot.number, score: slot.score, hasFig: slot.hasFig,
      title: sampleOf(year, slot.number)?.title ?? null,
      last: historyOf(state, year, slot.number).answers.findLast(e => e.result)?.result ?? null,
    })) };
  }

  // H34 题面、历史与解析门槛（答案与解析永不随题面下发）
  function questionView(user, year, number) {
    const slot = slotOf(year, number);
    const sample = sampleOf(year, number);
    if (!slot || !sample) return null;
    const paper = byYear.get(year);
    const { prev, next } = neighbours(paper, number);
    const { answers, self } = historyOf(stateOf(user), year, number);
    const kind = shape(sample);
    const figs = optionFigs[year + '/' + number];
    const view = {
      year, number, score: slot.score, title: sample.title, text: sample.stem,
      ...(sample.figure && { figure: sample.figure }),
      ...(kind.input === 'choice' && { options: sample.options }),
      ...(kind.input === 'choice' && figs?.length === sample.options?.length && { optionFigs: figs }),
      ...kind, prev, next,
      history: answers.map(({ at, given, result }) => ({ at, given, result })),
    };
    if (kind.input !== 'solve') return view;
    const parts = parseParts(sample.stem, sample.answer);
    return { ...view, parts: parts.map(part => ({
      n: part.n, ask: part.ask, self: self[part.n] ?? null,
      ...(self[part.n] != null && { answer: part.answer,
        explain: steps['math/' + year + '/' + number][part.n - 1] }),
    })) };
  }

  function record(user, year, number, row) {
    const state = stateOf(user);
    const id = year + '/' + number;
    const prior = historyOf(state, year, number);
    store.set(key(user), { ...state, [id]: { ...prior, answers: [...prior.answers, row] } });
  }

  function recordSelf(user, year, number, n, ok) {
    const state = stateOf(user);
    const id = year + '/' + number;
    const prior = historyOf(state, year, number);
    const row = { at: new Date(clock()).toISOString(), given: '第 ' + n + ' 问',
      // 旧档可能只有 self。随订正保留前态，归档时只在该问首次有时间的自评上使用。
      ...(ok && prior.self[n] === false && { previousSelf: false }),
      result: ok ? 'self-right' : 'self-wrong' };
    store.set(key(user), { ...state, [id]: { ...prior, self: { ...prior.self, [n]: ok },
      answers: [...prior.answers, row] } });
  }

  // 防抖：同 requestId 且同作答回放上次 result；不同作答是重复提交冲突（409）；格式坏为 'bad'。
  function dedupe(rows, requestId, given) {
    if (requestId !== undefined &&
        (typeof requestId !== 'string' || requestId.length === 0 || requestId.length > 64)) return 'bad';
    if (requestId === undefined) return null;
    const row = rows.findLast(e => e.requestId === requestId);
    if (!row) return null;
    return row.given === given ? row.result : 'conflict';
  }

  // H35 选择题提交
  function answer(user, year, number, input) {
    const sample = sampleOf(year, number);
    if (!slotOf(year, number) || !sample || shape(sample).input !== 'choice') return null;
    const given = typeof input?.given === 'string' ? input.given.trim() : null;
    const result = gradeChoice(sample.answer, given);
    if (!result) return { status: 400, data: { error: 'unreadable' } };
    const { answers } = historyOf(stateOf(user), year, number);
    const hit = dedupe(answers, input?.requestId, given);
    if (hit === 'bad') return { status: 400, data: { error: 'unreadable' } };
    if (hit === 'conflict') return { status: 409, data: { error: 'duplicate' } };
    if (hit) return { status: 200, data: { result: hit } };
    if (answers.some(e => e.result === 'ok')) return { status: 409 };
    record(user, year, number, { at: new Date(clock()).toISOString(), given, result,
      ...(input?.requestId && { requestId: input.requestId }) });
    // missing 不透露漏项：响应只有 result，学生可继续补选重交
    return { status: 200, data: { result } };
  }

  // H36 填空提交
  function fill(user, year, number, input) {
    const slot = slotOf(year, number);
    const sample = sampleOf(year, number);
    if (!slot || !sample || shape(sample).input !== 'fill') return null;
    const given = input?.given;
    const result = gradeFill(sample.answer, given, fillAliases[year + '/' + number]);
    if (!result) return { status: 400, data: { error: 'unreadable' } };
    const { answers } = historyOf(stateOf(user), year, number);
    const hit = dedupe(answers, input?.requestId, given);
    if (hit === 'bad') return { status: 400, data: { error: 'unreadable' } };
    if (hit === 'conflict') return { status: 409, data: { error: 'duplicate' } };
    if (hit) return { status: 200, data: { result: hit } };
    if (answers.some(e => e.result === 'ok')) return { status: 409 };
    record(user, year, number, { at: new Date(clock()).toISOString(), given, result,
      ...(input?.requestId && { requestId: input.requestId }) });
    return { status: 200, data: { result } };
  }

  // H37 只解锁已自评的分问。
  function self(user, year, number, input) {
    const slot = slotOf(year, number);
    const sample = sampleOf(year, number);
    if (!slot || !sample || shape(sample).input !== 'solve') return null;
    const parts = parseParts(sample.stem, sample.answer);
    const part = parts.find(p => p.n === input?.part);
    if (!part || typeof input.ok !== 'boolean') return { status: 400 };
    const prior = historyOf(stateOf(user), year, number).self[part.n];
    if (prior !== input.ok) recordSelf(user, year, number, part.n, input.ok);
    return { status: 200, data: { part: part.n, self: input.ok, answer: part.answer,
      explain: steps['math/' + year + '/' + number][part.n - 1] } };
  }

  // 示范答案：解答题按问只给该问答案（讲解靠自评解锁）；选择/填空已作答且非漏选才给整题
  function solution(user, year, number, part) {
    const sample = sampleOf(year, number);
    if (!slotOf(year, number) || !sample) return null;
    const kind = shape(sample).input;
    if (kind === 'display') return null;
    if (part != null) {
      if (kind !== 'solve') return null;
      const found = parseParts(sample.stem, sample.answer).find(p => p.n === part);
      return found ? { status: 200, data: { answer: found.answer } } : null;
    }
    if (kind === 'solve') return null;
    const { answers } = historyOf(stateOf(user), year, number);
    const last = answers.findLast(e => e.result);
    if (!last) return { status: 403, data: { error: 'unanswered' } };
    if (last.result === 'missing') return { status: 403, data: { error: 'missing' } }; // 漏选可补选，先不给答案
    return { status: 200, data: { answer: sample.answer, explain: sample.explain } };
  }

  function handle(user, method, path, input) {
    if (!user) return { status: 401 };
    // 题号放宽到 \d+，让 0 这类非法题号也命中路由并返回 null（404），而不是 undefined
    const route = /^\/api\/me\/solve(?:\/(\d{4}))?(?:\/(\d+))?(?:\/(answer|fill|self|solution)(?:\/(\d+))?)?$/.exec(path);
    if (!route) return undefined;
    const [, year, number, action, part] = route;
    if (!year) return path === '/api/me/solve' && method === 'GET' ? { status: 200, data: yearsList() } : undefined;
    if ((!number && action) || (part && action !== 'solution') || (number && String(Number(number)) !== number)) return null;
    if (!number) {
      if (method !== 'GET') return undefined;
      const paper = paperView(user, Number(year));
      return paper && { status: 200, data: paper };
    }
    if (!action) {
      if (method !== 'GET') return undefined;
      const question = questionView(user, Number(year), Number(number));
      return question && { status: 200, data: question };
    }
    if (action === 'solution') {
      if (method !== 'GET') return undefined;
      return solution(user, Number(year), Number(number), part === undefined ? null : Number(part));
    }
    if (method !== 'POST') return undefined;
    return { answer, fill, self }[action](user, Number(year), Number(number), input);
  }

  return handle;
}
