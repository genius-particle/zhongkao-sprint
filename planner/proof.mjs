const resultTexts = { ok: '答对', wrong: '答错', partial: '部分对' };
const paperSubjects = new Set(['math', 'physics', 'chemistry']);

// 北京时间统一展示：UTC 结尾的 ISO 换算 +8，'YYYY-MM-DD HH:mm(:ss)' 视为已是北京时间，其余不猜。
function beijingTime(given) {
  const time = paperInstant(given);
  return Number.isFinite(time)
    ? new Date(time + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ')
    : '时间待核';
}

/**
 * K09 注入校验：只收下可信服务端数据源的年卷作答行，畸形行逐条剔除，
 * 全部无效或没注入时返回 null，展示层如实按数据未就绪处理。
 * 行内题号若命中本仓在册题目（原创例题或专项题），该行剔除，防止把自编题当原卷。
 * @param {{papers?: object[], pendingTopics?: string[]}} [input]
 * @param {{has(id: string): boolean}} [items] 仓库在册题目索引（原创/专项）。
 * @returns {{papers: object[], pendingTopics?: string[]} | null}
 */
export function paperEvidence(input, items) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const rows = (Array.isArray(input.papers) ? input.papers : []).filter(row => {
    if (!row || typeof row !== 'object') return false;
    if (typeof row.topic !== 'string' || !row.topic.trim()) return false;
    if (!paperSubjects.has(row.subject) || !Number.isInteger(row.year)) return false;
    if (typeof row.number !== 'string' || !row.number.trim()) return false;
    if (!['ok', 'wrong', 'partial'].includes(row.result)) return false;
    if (beijingTime(row.answeredAt) === '时间待核') return false;
    if (typeof row.itemId !== 'string' || !row.itemId.trim()) return false;
    if (items?.has?.(row.itemId)) return false;
    return row.given === undefined || typeof row.given === 'string' || typeof row.given === 'number';
  }).map(row => ({ topic: row.topic, subject: row.subject, year: row.year, number: row.number,
    answeredAt: row.answeredAt, result: row.result,
    ...(row.given !== undefined && { given: String(row.given) }), itemId: row.itemId }));
  const pendingTopics = Array.isArray(input.pendingTopics)
    ? [...new Set(input.pendingTopics.filter(id => typeof id === 'string' && id.trim()))] : [];
  if (!rows.length && !pendingTopics.length) return null;
  return { papers: rows, ...(pendingTopics.length && { pendingTopics }) };
}

// 统一折算成时刻再比先后：带时区的 ISO 按其偏移，'YYYY-MM-DD HH:mm(:ss)' 视为北京时间，读不出时刻返回 NaN。
export function paperInstant(given) {
  if (typeof given !== 'string') return NaN;
  const parts = /^(\d{4}-\d{2}-\d{2})[ T]([01]\d:[0-5]\d|2[0-3]:[0-5]\d)(:[0-5]\d(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/.exec(given);
  if (!parts) return NaN;
  const [, date, minutes, seconds = '', zone = '+08:00'] = parts;
  const day = new Date(date);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) return NaN;
  return Date.parse(date + 'T' + minutes + seconds + zone);
}

function later(row, kept) {
  const at = paperInstant(row.answeredAt);
  const prior = paperInstant(kept.answeredAt);
  if (Number.isNaN(at) || Number.isNaN(prior)) {
    if (Number.isNaN(at) !== Number.isNaN(prior)) return !Number.isNaN(at);
    return String(row.answeredAt ?? '') >= String(kept.answeredAt ?? '');
  }
  return at >= prior;
}

/**
 * K09 真题验证：把注入的真题作答行汇总成展示证据。
 * @param {{pendingTopics?: string[], papers?: object[]} | undefined} paperEvidence
 *   papers 行结构：{ topic, subject, year, number, answeredAt, result: 'ok'|'wrong'|'partial',
 *                    given?, itemId }，answeredAt 为北京时间或带时区偏移的 ISO。
 * @param {string} topicId 知识点 id。
 * @returns {{status: 'pending'|'missing'|'matched', label: string, papers?: object[]}}
 */
export function sumPaperEvidence(paperEvidence, topicId) {
  // 调用方根本没接真题数据源时，诚实地报未就绪，而不是当作已收录却无匹配。
  if (!paperEvidence) return { status: 'pending', label: '真题数据未就绪，专项通过不代表真题表现。' };
  const rows = paperEvidence?.papers?.filter(row =>
    row?.topic === topicId && Number.isFinite(row.year) && typeof row.number === 'string'
    && ['ok', 'wrong', 'partial'].includes(row.result)) ?? [];
  if (!rows.length) {
    return paperEvidence?.pendingTopics?.includes(topicId)
      ? { status: 'pending', label: '真题数据未就绪，专项通过不代表真题表现。' }
      : { status: 'missing', label: '没有匹配到已收录的中考真题。' };
  }
  const byPaper = new Map();
  for (const row of rows) {
    const key = row.subject + '/' + row.year + '/' + row.number;
    const kept = byPaper.get(key);
    if (!kept || later(row, kept)) byPaper.set(key, row);
  }
  const papers = [...byPaper.values()].map(row => ({
    trace: row.subject + ' · ' + row.year + ' 年 · 第 ' + row.number + ' 题',
    at: beijingTime(row.answeredAt),
    result: row.result,
    resultText: resultTexts[row.result],
    ...(row.given !== undefined && { given: String(row.given) }),
    ...(row.itemId && { itemId: String(row.itemId) }),
  }));
  return { status: 'matched', label: '中考真题作答', papers };
}
