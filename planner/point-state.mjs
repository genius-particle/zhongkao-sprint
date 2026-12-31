export function readMarks(store, user) {
  const marks = store.get('states/' + user);
  return marks?.points ? marks : { points: marks ?? {}, events: [] };
}

export function pointSnapshot({ points, events }, now) {
  const states = {}, manual = {};
  for (const [id, { state, source }] of Object.entries(points)) {
    states[id] = state;
    if (source === 'manual' && state !== 'none') manual[id] = state;
  }
  return { states, manual, events: events.slice(0, 50), server_time: now };
}

function validMark(catalog, input) {
  const { pid, st, source = 'manual' } = input ?? {};
  return typeof pid === 'string' && Object.hasOwn(catalog.knowledge, pid) &&
    ['none', 'learning', 'lit', 'weak'].includes(st) &&
    (source === 'manual' || (source === 'auto' && st === 'lit'));
}

function update({ points, events }, { pid, st, source = 'manual' }, now) {
  const previous = points[pid];
  const from = previous?.state ?? null;
  if (source === 'auto' && previous?.source === 'manual' && from !== 'none') return null;
  points[pid] = { state: st, source, updated_at: now };
  const changed = st !== (from ?? 'none');
  if (changed) events.unshift({ ts: now, pid, action: st, from });
  return changed ? { ok: true, changed, from } : { ok: true, changed };
}

function copyMarks(store, user) {
  const { points, events } = readMarks(store, user);
  return { points: { ...points }, events: events.slice() };
}

export function saveMark(store, user, catalog, input, now) {
  if (!validMark(catalog, input)) return null;
  const marks = copyMarks(store, user);
  const result = update(marks, input, now);
  if (result) store.set('states/' + user, marks);
  return result ?? { ok: true, changed: false };
}

function editTime(ts) {
  if (typeof ts !== 'string') return NaN;
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2}(?:\.\d+)?)(Z|[+-]\d\d:?\d\d)?$/i.exec(ts.trim());
  if (!match || !Number.isFinite(Date.parse(match[1])) || new Date(match[1]).toISOString().slice(0, 10) !== match[1]) return NaN;
  return Date.parse(match[1] + 'T' + match[2] + (match[3] ?? '+08:00'));
}

export function mergeMarks(store, user, catalog, input, now) {
  const items = input?.items;
  if (!Array.isArray(items) || !items.every(item => validMark(catalog, item))) return null;
  const marks = copyMarks(store, user);
  let applied = 0;
  for (const item of items) {
    const time = editTime(item.ts);
    const previous = marks.points[item.pid]?.updated_at;
    if (!Number.isFinite(time) || time > now || (previous && time <= Date.parse(previous))) continue;
    if (update(marks, item, new Date(time).toISOString())) applied++;
  }
  if (applied) {
    marks.events.sort((a, b) => b.ts.localeCompare(a.ts));
    store.set('states/' + user, marks);
  }
  return { applied, skipped: items.length - applied };
}
