const dayMs = 86400000;
const offset = 8 * 3600000;
const minutes = { new: 8, practice: 6, correction: 6, retest: 6 };

export function baseMinutes({ index, retest, seen, wrong, remaining, weeklyDifficulty }) {
  if (weeklyDifficulty) {
    const adjustment = weeklyDifficulty === 'basic' ? -2 : weeklyDifficulty === 'advanced' ? 2 : 0;
    return { kind: 'weekly', base: 5 + adjustment + Math.max(0, remaining - 1) };
  }
  const kind = retest ? 'retest' : wrong ? 'correction' : index === 0 && !seen ? 'new' : 'practice';
  return { kind, base: minutes[kind] + Math.max(0, remaining - 1) };
}

function valid({ id, start, end }) {
  return typeof id === 'string' && id.trim() && Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) && start >= 0 && start < end && end - start <= 30000;
}

export function appendTime(rows, input, nowMs) {
  if (!input || !valid(input) || !Number.isSafeInteger(nowMs)) return null;
  const { id, start, end } = input;
  if (end > nowMs + 5000 || end < nowMs - 120000) return null;
  if (rows.some(r => r.id === id && r.start === start && r.end === end)) return rows.slice();
  return [...rows, { id, start, end }];
}

function midnight(ms) {
  return Math.floor((ms + offset) / dayMs) * dayMs - offset;
}

function calibration(spans, events, tasks, today) {
  const history = new Map();
  for (const event of events) {
    const at = Date.parse(event.created_at);
    if (!(at < today)) continue;
    const attempt = !event.kind && event.grading === 'server' && ['ok', 'wrong'].includes(event.result);
    const help = !event.result && ['hint', 'answer', 'step'].includes(event.kind);
    if (!attempt && !help) continue;
    const rows = history.get(event.item_id) ?? [];
    rows.push({ ...event, at });
    history.set(event.item_id, rows);
  }

  const groups = new Map();
  for (const { subject, questions } of tasks) {
    if (!subject) continue;
    for (const [index, { id, stage, parts, weeklyDifficulty }] of questions.entries()) {
      const rows = (history.get(id) ?? []).sort((a, b) => a.at - b.at);
      const finish = rows.find(e => e.result === 'ok' && (parts?.length || e.part_id ? e.complete : true));
      const day = finish ? midnight(finish.at) : today;
      const prior = rows.filter(e => e.at < day);
      const passed = new Set(prior.filter(e => e.result === 'ok').map(e => e.part_id));
      const remaining = parts?.filter(p => !passed.has(p.id)).length ?? 1;
      const { kind, base } = baseMinutes({ index, retest: stage, seen: prior.length, weeklyDifficulty,
        wrong: prior.some(e => e.result === 'wrong'), remaining });
      const key = subject + '/' + kind;
      const group = groups.get(key) ?? { ids: [], samples: new Map() };
      groups.set(key, group);
      group.ids.push(id);
      if (!finish || day < today - 30 * dayMs) continue;

      const ms = (spans.get(id) ?? []).reduce((sum, { start, end }) =>
        sum + Math.max(0, Math.min(end, finish.at) - Math.max(start, day)), 0);
      const ratio = ms / (60000 * base);
      if (ratio >= 0.25 && ratio <= 3) group.samples.set(id, { at: finish.at, ratio });
    }
  }

  const pace = {};
  for (const { ids, samples } of groups.values()) {
    if (samples.size < 3) continue;
    const ratios = [...samples.values()].sort((a, b) => b.at - a.at).slice(0, 9)
      .map(s => s.ratio).sort((a, b) => a - b);
    const mid = Math.floor(ratios.length / 2);
    const median = (ratios[mid] + ratios[ratios.length - 1 - mid]) / 2;
    for (const id of ids) pace[id] = Math.max(0.75, Math.min(1.25, median));
  }
  return pace;
}

export function studyTime(rows, events, tasks, date) {
  const today = Date.parse(date + 'T00:00:00+08:00');
  const spans = new Map();
  let through = 0, totalMs = 0, todayMs = 0;
  for (const row of rows.filter(valid).sort((a, b) => a.start - b.start || a.end - b.end)) {
    const start = Math.max(through, row.start);
    const end = Math.min(row.end, today + dayMs);
    if (start >= end) continue;
    through = end;
    totalMs += end - start;
    todayMs += Math.max(0, end - Math.max(start, today));
    if (start >= today || end <= today - 30 * dayMs) continue;
    const list = spans.get(row.id) ?? [];
    list.push({ start, end });
    spans.set(row.id, list);
  }
  return { todaySeconds: Math.floor(todayMs / 1000), totalSeconds: Math.floor(totalMs / 1000),
    pace: calibration(spans, events, tasks, today) };
}
