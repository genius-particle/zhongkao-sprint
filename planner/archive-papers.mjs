import contents from '../catalog/contents.json' with { type: 'json' };
import { studyDate } from './mastery.mjs';
import { paperInstant } from './proof.mjs';
import { mathSlotShape } from '../papers/math.mjs';
import { scienceSlotShape, legacyHistory } from '../papers/science.mjs';

// 只读目录元数据：题位存在性与 catalog.papers 同源（catalog/contents.json 是其唯一数据源）。
// 聚合据此区分「可回链题位」与「已不存在的旧题位」，不在此重建目录。
const slots = new Set(contents.map(row => String(row?.slot ?? '')).filter(Boolean));
const subjects = new Set(['math', 'physics', 'chemistry']);
const wrongish = new Set(['wrong', 'missing', 'self-wrong']);
const selfResults = new Set(['self-right', 'self-wrong']);
const selfPart = row => Number(/^第 (\d+) 问$/.exec(String(row.given ?? ''))?.[1]);

export function validTime(at) {
  return typeof at === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(at) &&
    Number.isFinite(Date.parse(at)) && new Date(at).toISOString().startsWith(at.slice(0, 10));
}

// 迁移记录时间兼容：复用 proof.mjs 的 paperInstant（北京时间与带偏移 ISO 同收），读不出返回 null。
function evidenceAt(given) {
  const ms = paperInstant(given);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

const later = (at, kept) => !kept || Date.parse(at) > Date.parse(kept) ? at : kept;
const byTimeDesc = (a, b) => (Date.parse(b.at ?? '') || 0) - (Date.parse(a.at ?? '') || 0);

function entryFor(entries, subject, year, number, shape) {
  const key = [subject, year, number].join('/');
  let entry = entries.get(key);
  if (!entry) {
    const exists = slots.has(key);
    entry = { key, type: 'paper', subject, year, number, title: shape?.title ?? null,
      wrongCount: 0, correctedCount: 0, staleCount: 0, migratedCount: 0, migratedWrongs: 0,
      localRows: 0, pending: [], rows: [], lastWrong: null,
      missing: !exists ? 'slot' : !shape ? 'content' : undefined };
    entries.set(key, entry);
  }
  return entry;
}

// 未来行不入档；行同时挂在条目（长尾历史，不截断）与动态池（倒序取 50）上。
// migrated 行只计条目历史，不计 localRows，保证 migrated 标识只描述纯迁移条目。
function pushRow(entry, rows, days, date, row, migrated = false) {
  const day = studyDate(row.at);
  if (day > date) return false;
  if (entry.missing) row.missing = true;
  entry.rows.push(row);
  if (!migrated) entry.localRows++;
  rows.push(row);
  days.add(day);
  return true;
}

function mathSide(math, entries, rows, days, date) {
  for (const [key, record] of Object.entries(math ?? {})) {
    const match = /^(\d{4})\/([1-9]\d*)$/.exec(String(key));
    if (!match || !record || typeof record !== 'object') continue;
    const year = Number(match[1]);
    const number = Number(match[2]);
    const shape = mathSlotShape(year, number);
    const entry = entryFor(entries, 'math', year, number, shape);
    const bindable = !entry.missing;
    const answers = Array.isArray(record.answers) ? record.answers : [];
    const pending = new Map();   // 'q'（整题）或 'p<n>'（分问）→ 待订正行
    const hadWrong = new Set();  // 出现过待订正的分问，供订正计数
    const staleSeen = new Set(); // 过期分问只按问计一次
    const outOfShape = n => !!shape && !shape.parts.includes(n);
    const markStale = n => { if (!staleSeen.has(n)) { staleSeen.add(n); entry.staleCount++; } };
    // 每问只取第一条有效自评的前态（包括未来才发生的订正）。没有历史时才读当前映射。
    const initialSelf = { ...record.self };
    for (let i = answers.length - 1; i >= 0; i--) {
      const row = answers[i];
      if (!selfResults.has(row?.result) || !validTime(row.at)) continue;
      const n = selfPart(row);
      if (Number.isInteger(n) && n >= 1) initialSelf[n] = row.result === 'self-right' ? row.previousSelf : undefined;
    }
    for (const [raw, ok] of Object.entries(initialSelf)) {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1 || String(n) !== raw || ok !== false) continue;
      if (outOfShape(n)) { markStale(n); continue; }
      // 无时间的错问仅入历史卡，不进入动态、学习日或最近学习时间。
      entry.rows.push({ at: null, kind: 'paper', subject: 'math', year, number, n,
        given: '第 ' + n + ' 问', result: 'self-wrong' });
      entry.localRows++;
      entry.wrongCount++;
      hadWrong.add(n);
      if (bindable) pending.set('p' + n, { n, at: null });
    }

    for (const row of answers) {
      if (!row || !validTime(row.at) || !['ok', 'wrong', 'missing', ...selfResults].includes(row.result)) continue;
      const result = row.result;
      const selfRow = selfResults.has(result);
      const n = selfRow ? selfPart(row) : NaN;
      const inPart = selfRow && Number.isInteger(n) && n >= 1;
      // 逐问自评题没有整题提交入口，旧整题判分不能生成或清除现行待办。
      const stale = inPart ? outOfShape(n) : selfRow || shape?.input === 'solve';
      const line = { at: row.at, kind: 'paper', subject: 'math', year, number, result,
        ...(typeof row.given === 'string' && row.given && { given: row.given }),
        ...(inPart && { n }), ...(stale && { stale: true }) };
      if (!pushRow(entry, rows, days, date, line)) continue;
      if (wrongish.has(result)) {
        if (stale) {
          markStale(inPart ? n : 'q');
          entry.lastWrong = later(row.at, entry.lastWrong);
          continue;
        }
        entry.wrongCount++;
        entry.lastWrong = later(row.at, entry.lastWrong);
        if (inPart) {
          hadWrong.add(n);
          if (bindable) pending.set('p' + n, { n, at: row.at });
        } else if (bindable) {
          pending.set('q', { at: row.at, ...(typeof row.given === 'string' && { given: row.given }) });
        }
      } else if (inPart) {
        pending.delete('p' + n);
        if (hadWrong.delete(n)) entry.correctedCount++;
      } else if (pending.delete('q')) entry.correctedCount++;
    }

    for (const row of pending.values()) entry.pending.push(row);
  }
}

function scienceSide(list, entries, rows, days, date) {
  for (const { subject, year, number, record } of list ?? []) {
    if (!subjects.has(subject) || !Number.isInteger(year) || !Number.isInteger(number) || number < 1 ||
        !record || typeof record !== 'object') continue;
    const shape = scienceSlotShape(subject, year, number);
    const entry = entryFor(entries, subject, year, number, shape);
    const bindable = !entry.missing;
    const partIds = new Set(shape?.parts ?? []);
    // 旧结构（无 history 字段）用只读投影得到同一套历史行，不再另维护一条 fallback 口径。
    const history = Array.isArray(record.history) && record.history.length
      ? record.history : legacyHistory(record);
    const pending = new Map();

    if (history.length) {
      const hadWrong = new Set();
      const staleSeen = new Set();
      for (const row of history) {
        if (!row || !validTime(row.at)) continue;
        const pid = typeof row.partId === 'string' ? row.partId : '';
        const selfRow = row.mark !== undefined;
        const result = selfRow ? (row.mark === 'right' ? 'self-right' : 'self-wrong') : row.result;
        if (!selfRow && !['ok', 'wrong'].includes(result)) continue;
        const stale = pid && !partIds.has(pid);
        const line = { at: row.at, kind: 'paper', subject, year, number,
          ...(pid && { partId: pid }),
          ...(selfRow ? { self: true, result }
            : { result, ...(typeof row.given === 'string' && { given: row.given }) }),
          ...(stale && { stale: true }) };
        if (!pushRow(entry, rows, days, date, line)) continue;
        if (wrongish.has(result)) {
          if (stale) { if (!staleSeen.has(pid)) { staleSeen.add(pid); entry.staleCount++; } continue; }
          entry.wrongCount++;
          entry.lastWrong = later(row.at, entry.lastWrong);
          if (bindable) pending.set(pid || '?', { ...(pid && { partId: pid }), at: row.at });
          if (pid) hadWrong.add(pid);
        } else {
          pending.delete(pid || '?');
          if (hadWrong.delete(pid)) entry.correctedCount++;
        }
      }
    }
    for (const row of pending.values()) entry.pending.push(row);
  }
}

// 迁移记录（旧系统年卷）：只保留历史轨迹，绝不产生待订正或绑定现行题目。
function evidenceSide(list, entries, rows, days, date) {
  for (const row of list ?? []) {
    if (!row || typeof row !== 'object' || !subjects.has(row.subject) || !Number.isInteger(row.year) ||
        typeof row.number !== 'string' || !/^[1-9]\d*$/.test(row.number.trim()) ||
        !['ok', 'wrong', 'partial'].includes(row.result)) continue;
    const at = evidenceAt(row.answeredAt);
    if (!at || studyDate(at) > date) continue;
    const number = Number(row.number.trim());
    const shape = row.subject === 'math' ? mathSlotShape(row.year, number)
      : scienceSlotShape(row.subject, row.year, number);
    const entry = entryFor(entries, row.subject, row.year, number, shape);
    entry.migratedCount++;
    if (row.result === 'wrong') {
      entry.migratedWrongs++;
      entry.lastWrong = later(at, entry.lastWrong);
    }
    pushRow(entry, rows, days, date, { at, kind: 'paper', subject: row.subject, year: row.year, number,
      migrated: true, ref: String(row.itemId ?? ''), result: row.result,
      ...(row.given !== undefined && { given: String(row.given) }) }, true);
  }
}

/**
 * 三科年卷聚合（A02/A03）：
 * - math   solve/<user> 记录：answers 历史行 + self 分问映射（旧结构兼容）。
 * - science 年卷记录列表：listScienceRecords 的输出（含无 history 的旧结构）。
 * - evidence 服务端注入的迁移记录行（papers/<user>.papers）。
 * 返回 { rows: 动态行, days: 学习日集合, mistakes: 错题条目（不截断） }。
 */
export function paperArchive({ math, science, evidence, date }) {
  const entries = new Map();
  const rows = [];
  const days = new Set();
  mathSide(math, entries, rows, days, date);
  scienceSide(science, entries, rows, days, date);
  evidenceSide(evidence, entries, rows, days, date);

  const mistakes = [];
  for (const entry of entries.values()) {
    if (!entry.wrongCount && !entry.staleCount && !entry.pending.length &&
        !entry.migratedWrongs && !entry.missing) continue;
    const { bindable, migratedCount, migratedWrongs, localRows, ...out } = entry;
    if (migratedCount && !localRows) out.migrated = true;
    out.pending.sort(byTimeDesc);
    mistakes.push(out);
  }
  mistakes.sort((a, b) => (Date.parse(b.lastWrong ?? '') || 0) - (Date.parse(a.lastWrong ?? '') || 0));
  return { rows, days, mistakes };
}
