import paperPractice from '../catalog/paper-practice.json' with { type: 'json' };
import physicsSamples from './physics-samples.json' with { type: 'json' };
import chemistrySamples from './chemistry-samples.json' with { type: 'json' };

// 理化年卷服务端口径（E07 E08 H19）。
// 展示 = GET 年卷/题位列表；讲解型（有选项的客观题）= POST given 服务端比对示范答案，
// 有有效判分（对错均算已答）即计入，答错待订正；做卷型自评 = 无选项的主观、计算、填空题位，
// 先按问看示范答案，POST mark right/wrong 即计入。
// catalog 题位的 selfTests 是考点自测标签，与题型无关，不作为口径依据。
// 进度按 user + subject + year + number 独立存 store。
// 讲解：未完整作答不返回整题 explain；分问示范答案只在该问已作答（讲解型）
// 或做题前即可见（自评型，供按问看答案再自评）。

const ALIAS = { physics: 'physics', phys: 'physics', chemistry: 'chemistry', chem: 'chemistry' };
const SAMPLES = { physics: physicsSamples, chemistry: chemistrySamples };
const MAX_INPUT = 200;

// 按 “（1）…（2）…” 拆分题干/答案。第一段是引述或描述，不算作分问。
function splitNumbered(text) {
  const chunks = String(text).split(/（\d）/);
  if (chunks.length <= 1) return { intro: String(text).trim(), items: [] };
  return {
    intro: chunks[0].trim(),
    items: chunks.slice(1).map(s => s.trim().replace(/[。？]$/, '').trim()).filter(Boolean),
  };
}

// 分问 = 编号段各成问，题干描述留在 intro；未编号则整题一问。
function buildParts(stem, answer) {
  const sq = splitNumbered(stem);
  const sa = splitNumbered(answer);
  if (sq.items.length && sq.items.length === sa.items.length) {
    return {
      intro: sq.intro || null,
      parts: sq.items.map((prompt, i) => ({ id: 'p' + (i + 1), prompt, refAnswer: sa.items[i] })),
    };
  }
  if (!sq.items.length && sa.items.length) {
    return {
      intro: sq.intro || null,
      parts: sa.items.map((refAnswer, i) => ({ id: 'p' + (i + 1), prompt: sq.intro, refAnswer })),
    };
  }
  return { intro: null, parts: [{ id: 'p1', prompt: String(stem).trim(), refAnswer: String(answer).trim() }] };
}

function slotContent(subject, year, number) {
  const slot = `${subject}/${year}/${number}`;
  const stored = paperPractice[slot];
  if (stored?.stem?.trim() && stored.answer?.trim()) {
    const built = buildParts(stored.stem, stored.answer);
    return { sample: false, slot, title: stored.title, stem: stored.stem,
      options: stored.options ?? null, figure: stored.figure ?? null,
      explain: stored.explain, ...built };
  }
  const filled = SAMPLES[subject]?.[slot];
  if (filled?.stem?.trim() && filled.answer?.trim()) {
    const built = buildParts(filled.stem, filled.answer);
    return { sample: true, slot, title: filled.title, stem: filled.stem,
      options: filled.options ?? null, figure: filled.figure ?? null,
      explain: filled.explain, ...built };
  }
  throw new Error(`理化题位缺内容: ${slot}`);
}

function slotMode(content) {
  return content.options?.length ? 'explain' : 'paper';
}

function selection(raw, content, part) {
  if (typeof raw !== 'string' || raw.length > MAX_INPUT) return null;
  const keys = raw.normalize('NFKC').toUpperCase().replace(/[\s,、]/g, '');
  if (!/^[A-Z]+$/.test(keys) || new Set(keys).size !== keys.length ||
      (part.refAnswer.length === 1 && keys.length !== 1) ||
      [...keys].some(k => k.charCodeAt(0) - 65 >= content.options.length)) return null;
  return [...keys].sort().join('');
}

function storeKey(user, subject, year, number) {
  return ['science', user, subject, year, number].join(':');
}

function loadRecord(store, user, subject, year, number) {
  return store.get(storeKey(user, subject, year, number)) ?? { attempts: {}, right: {}, marks: {} };
}

// 一题的实时状态：讲解型按服务端有效判分（对错均算已答），做卷型数已自评问；
// 全部已答但仍有答错未订正时标 fix（待订正），不冒充完成。
function slotView(record, mode, parts) {
  const answered = mode === 'paper' ? record.marks : record.attempts;
  const done = parts.filter(part => answered[part.id] !== undefined).length;
  const required = parts.length;
  const wrongLeft = parts.some(part => answered[part.id] !== undefined &&
    (mode === 'paper' ? record.marks[part.id] === 'wrong' : !record.right[part.id]));
  const status = done === 0 ? 'none'
    : done === required ? (wrongLeft ? 'fix' : 'done') : 'partial';
  return { done, required, status };
}

function partState(record, mode, partId) {
  if (mode === 'paper') return record.marks[partId] ?? 'none';
  if (record.right[partId]) return 'right';
  if (record.attempts[partId] !== undefined) return 'wrong';
  return 'none';
}

function findYear(catalog, subject, year) {
  return catalog.papers?.[subject]?.find(entry => entry.year === year) ?? null;
}

function paperView(user, catalog, store, subject, year) {
  const entry = findYear(catalog, subject, year);
  if (!entry) return null;
  const slots = entry.slots.map(catalogSlot => {
    const number = catalogSlot.number;
    const content = slotContent(subject, year, number);
    const mode = slotMode(content);
    const record = loadRecord(store, user, subject, year, number);
    return {
      number, title: content.title, stem: content.stem, sample: content.sample,
      score: catalogSlot.score ?? null,
      mode, ...slotView(record, mode, content.parts),
    };
  });
  const complete = slots.length > 0 && slots.every(s => s.done === s.required && s.required > 0);
  const status = complete ? (slots.some(s => s.status === 'fix') ? 'fix' : 'done')
    : slots.some(s => s.status !== 'none') ? 'partial' : 'none';
  return { year, status, slots };
}

function slotDetail(user, catalog, store, subject, year, number) {
  const entry = findYear(catalog, subject, year);
  const catalogSlot = entry?.slots.find(s => s.number === number);
  if (!catalogSlot) return null;
  const content = slotContent(subject, year, number);
  const mode = slotMode(content);
  const record = loadRecord(store, user, subject, year, number);
  const view = slotView(record, mode, content.parts);
  // 完整作答 = 全部必答问均有判分/自评；答错可看讲解订正，但完成态只认无待订正。
  const full = view.required > 0 && view.done === view.required;
  return {
    subject, year, number, slot: content.slot,
    title: content.title, stem: content.stem, options: content.options,
    multiple: mode === 'explain' && content.parts[0].refAnswer.length > 1,
    figure: content.figure,
    score: catalogSlot.score ?? null,
    intro: content.intro, sample: content.sample, mode,
    // 整题讲解只在完整作答后返回，防止提前泄露。
    explain: full ? content.explain : null,
    explainLocked: !full,
    parts: content.parts.map(part => {
      const attempted = mode === 'paper' || record.attempts[part.id] !== undefined;
      return {
        id: part.id, prompt: part.prompt, state: partState(record, mode, part.id),
        given: mode === 'explain' ? record.attempts[part.id] ?? null : null,
        // 自评型作答前即可按问看示范答案；讲解型在该问作答后才展示。
        refAnswer: attempted ? part.refAnswer : null,
      };
    }),
    ...view,
  };
}

/**
 * 旧结构（无逐问历史）到历史行的只读投影：按最后活动时间，保留旧时刻，不伪造数据。
 * 升级首次写入前调用，避免旧错问与学习日在后续续答中丢失。
 */
export function legacyHistory(record) {
  const attempts = record.attempts && typeof record.attempts === 'object' ? record.attempts : {};
  const marks = record.marks && typeof record.marks === 'object' ? record.marks : {};
  const right = record.right && typeof record.right === 'object' ? record.right : {};
  const at = record.updatedAt instanceof Date ? record.updatedAt.toISOString()
    : typeof record.updatedAt === 'string' && record.updatedAt ? record.updatedAt : null;
  if (!at) return [];
  return [...new Set([...Object.keys(attempts), ...Object.keys(marks)])].map(pid => {
    const mark = marks[pid];
    return mark !== undefined
      ? { at, partId: pid, mark }
      : { at, partId: pid,
        ...(attempts[pid] !== undefined && { given: attempts[pid] }),
        result: right[pid] ? 'ok' : 'wrong' };
  });
}

function saveRecord(store, user, subject, year, number, mode, input, clock) {
  const record = loadRecord(store, user, subject, year, number);
  const partId = input.partId;
  const at = new Date(clock()).toISOString();
  // 升级首次续答：先按旧时刻把已有分问状态无重复地投影成历史行，再落本次写入。
  if (!Array.isArray(record.history) || !record.history.length) {
    record.history = legacyHistory(record);
  }
  if (mode === 'paper') {
    record.marks[partId] = input.mark;
    record.attempts[partId] = input.mark;
  } else {
    record.attempts[partId] = input.given;
    const part = slotContent(subject, year, number).parts.find(p => p.id === partId);
    if (part && input.given === selection(part.refAnswer, slotContent(subject, year, number), part)) record.right[partId] = true;
    else delete record.right[partId];
  }
  // 时钟只读一次：updatedAt 与历史行同一时刻。
  record.updatedAt = at;
  record.history = [...record.history, mode === 'paper'
    ? { at, partId, mark: input.mark }
    : { at, partId, given: input.given, result: record.right[partId] ? 'ok' : 'wrong' }];
  const key = storeKey(user, subject, year, number);
  // 记录键索引进 store，供没有 keys() 的后端（SQLite、DO）按用户清除。
  const indexed = store.get('science-index/' + user);
  if (!Array.isArray(indexed) || !indexed.includes(key)) {
    store.set('science-index/' + user, [...(indexed ?? []), key]);
  }
  store.set(key, record);
}

export function createSciencePapers(store, catalog, clock) {
  return function handle(user, method, path, input) {
    // 与 practice.mjs 同一 revision 键，供前端在写操作头里回传（重置后自增，旧值 409）。
    const revision = () => store.get('revision/' + user) ?? 0;
    let m;
    m = path.match(/^\/solve\/([a-z]+)$/);
    if (m) {
      if (method !== 'GET') return undefined;
      const subject = ALIAS[m[1]];
      if (!subject || !catalog.papers?.[subject]) return undefined;
      const years = catalog.papers[subject].map(({ year }) => year);
      const data = { subject, latest: Math.max(...years), revision: revision(),
        years: catalog.papers[subject]
          .map(({ year }) => paperView(user, catalog, store, subject, year)) };
      return { status: 200, data };
    }
    m = path.match(/^\/solve\/([a-z]+)\/(\d{4})$/);
    if (m) {
      if (method !== 'GET') return undefined;
      const subject = ALIAS[m[1]];
      const year = Number(m[2]);
      if (!subject) return undefined;
      const view = findYear(catalog, subject, year) && paperView(user, catalog, store, subject, year);
      return view
        ? { status: 200, data: { ...view, revision: revision() } }
        : { status: 404, data: { error: '年份不存在' } };
    }
    m = path.match(/^\/solve\/([a-z]+)\/(\d{4})\/(\d+)$/);
    if (m) {
      if (method !== 'GET' && method !== 'POST') return undefined;
      const subject = ALIAS[m[1]];
      if (!subject) return undefined;
      const year = Number(m[2]);
      const number = Number(m[3]);
      if (!findYear(catalog, subject, year)?.slots.some(s => s.number === number)) {
        return { status: 404, data: { error: '题位不存在' } };
      }
      const content = slotContent(subject, year, number);
      const mode = slotMode(content);
      if (method === 'POST') {
        const part = content.parts.find(p => p.id === input?.partId);
        if (!part) return { status: 400, data: { error: '缺少有效分问' } };
        if (mode === 'paper') {
          const ok = input.given === undefined && (input.mark === 'right' || input.mark === 'wrong');
          if (!ok) return { status: 400, data: { error: '缺少有效自评标记' } };
        } else {
          // 讲解型拒绝伪造 mark；作答必须是非空且不超长的字符串。
          const given = selection(input.given, content, part);
          if (!given || input.mark !== undefined) return { status: 400, data: { error: '请选择有效选项' } };
          input = { partId: part.id, given };
        }
        saveRecord(store, user, subject, year, number, mode, input, clock);
      }
      return { status: 200,
        data: { ...slotDetail(user, catalog, store, subject, year, number), revision: revision() } };
    }
    // 只精确匹配带 subject/year 筛选的清单，不拦截 /api/me/items 下其它路径。
    if (path.split('?')[0] === '/api/me/items') {
      if (method !== 'GET') return undefined;
      const query = new URLSearchParams(path.split('?')[1] ?? '');
      const subject = ALIAS[query.get('subject') ?? ''];
      const rawYear = query.get('year');
      const year = Number(rawYear);
      if (!subject || !Number.isInteger(year) || !rawYear) {
        return { status: 400, data: { error: '缺少 subject 或 year' } };
      }
      const entry = findYear(catalog, subject, year);
      if (!entry) return { status: 404, data: { error: '年份不存在' } };
      const items = entry.slots.map(catalogSlot => {
        const number = catalogSlot.number;
        const content = slotContent(subject, year, number);
        const mode = slotMode(content);
        const record = loadRecord(store, user, subject, year, number);
        return { number, mode, sample: content.sample, title: content.title,
          ...slotView(record, mode, content.parts) };
      });
      return { status: 200, data: { subject, year, items } };
    }
    return undefined;
  };
}

// 用户重置时清除其全部理化作答记录，返回清除条数，供上层重置流程调用。
export function clearScienceRecords(store, user) {
  const prefix = `science:${user}:`;
  let cleared = 0;
  const indexed = store.get('science-index/' + user);
  const keys = Array.isArray(indexed) ? indexed
    : typeof store.keys === 'function' ? [...store.keys()] : [];
  for (const key of keys) {
    if (String(key).startsWith(prefix) && store.delete(key)) cleared++;
  }
  store.delete('science-index/' + user);
  return cleared;
}

/** 学档聚合用只读形状：题位内容存在时给标题、口径与分问 id；缺内容返回 null。 */
export function scienceSlotShape(subject, year, number) {
  if (!ALIAS[subject]) return null;
  try {
    const content = slotContent(subject, year, number);
    return { title: content.title, mode: slotMode(content), parts: content.parts.map(part => part.id) };
  } catch {
    return null;
  }
}

/** 按用户收集年卷作答记录（含旧结构），供学档聚合使用；坏键与跨用户键跳过。 */
export function listScienceRecords(store, user) {
  const prefix = `science:${user}:`;
  const indexed = store.get('science-index/' + user);
  const keys = Array.isArray(indexed) ? indexed
    : typeof store.keys === 'function' ? [...store.keys()] : [];
  const records = [];
  for (const key of keys) {
    if (typeof key !== 'string' || !key.startsWith(prefix)) continue;
    const [subject, year, number] = key.slice(prefix.length).split(':');
    if (!ALIAS[subject] || !/^\d{4}$/.test(year ?? '') || !/^[1-9]\d*$/.test(number ?? '')) continue;
    const record = store.get(key);
    if (record && typeof record === 'object') {
      records.push({ subject: ALIAS[subject], year: Number(year), number: Number(number), record });
    }
  }
  return records;
}
