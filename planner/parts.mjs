export function partSample(list, history) {
  const allowed = new Map(list.map(row => [row.item, row.parts]));
  const samples = new Map();
  for (const { item_id: item, part_id: id, kind, result } of history) {
    const keys = allowed.get(item);
    if (!keys || (!kind && !result)) continue;
    let sample = samples.get(item);
    if (!sample) {
      sample = { item, events: 0, missing: 0, attemptsWithoutPart: 0, parts: [] };
      samples.set(item, sample);
    }
    if (kind) sample.events++;
    if (!keys.includes(id)) {
      if (kind) sample.missing++;
      else sample.attemptsWithoutPart++;
      continue;
    }
    let cell = sample.parts.find(p => p.part === id);
    if (!cell) {
      cell = { part: id, entered: false, completed: false, attempts: 0, correct: 0 };
      sample.parts.push(cell);
    }
    if (kind === 'start' || kind === 'cw:start') cell.entered = true;
    if (kind === 'complete' || kind === 'cw:complete') cell.completed = true;
    if (!kind) {
      cell.attempts++;
      if (result === 'ok') cell.correct++;
    }
  }
  return [...samples.values()];
}

function rate(count, base) {
  return !base || count > base ? '分母不足' : (100 * count / base).toFixed(1) + '%';
}

function report({ item, title, parts }, samples) {
  const byEvent = samples.some(row => row.events);
  const entered = p => byEvent ? p.entered : p.attempts > 0;
  const done = p => byEvent ? p.completed : p.correct > 0;
  const entered_item = samples.filter(row => row.parts.some(entered)).length;
  const uncovered = { events: 0, attempts: 0 };
  const counts = new Map(parts.map(part => [part, { part, entered_part: 0, completed: 0, attempts: 0, correct: 0 }]));
  for (const sample of samples) {
    uncovered.events += sample.missing;
    uncovered.attempts += sample.attemptsWithoutPart;
    for (const cell of sample.parts) {
      const total = counts.get(cell.part);
      if (!total) continue;
      if (entered(cell)) total.entered_part++;
      if (done(cell)) total.completed++;
      total.attempts += cell.attempts;
      total.correct += cell.correct;
    }
  }
  const rows = [...counts.values()].map(row => ({
    ...row, arrival: rate(row.completed, entered_item), completion: rate(row.completed, row.entered_part),
    correct_rate: row.attempts ? rate(row.correct, row.attempts) : '无数据',
  }));
  return { item, title, item_title: title, entered_item,
    has_data: entered_item > 0 || rows.some(row => row.attempts || row.completed),
    parts: rows, uncovered, uncovered_total: uncovered.events + uncovered.attempts };
}

export function partBoard(list, profiles) {
  const items = new Map(list.map(({ item }) => [item, []]));
  let ready = false;
  for (const rows of profiles) {
    for (const row of rows) {
      if (!items.has(row.item)) continue;
      items.get(row.item).push(row);
      ready = true;
    }
  }
  return { ready, item_count: list.length, items: ready ? list.map(row => report(row, items.get(row.item))) : [] };
}

export function reportTable(execute, list, members = false) {
  const table = members ? 'member_part_samples' : 'part_samples';
  execute(`CREATE TABLE IF NOT EXISTS ${table} (key TEXT PRIMARY KEY, version INTEGER NOT NULL, summary TEXT NOT NULL)`);
  return {
    replace({ key, version, rows }) {
      execute(`INSERT INTO ${table} VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET version=excluded.version, summary=excluded.summary
        WHERE excluded.version > ${table}.version`, key, version, JSON.stringify(rows));
    },
    read() {
      const records = execute(`SELECT summary FROM ${table} WHERE summary <> '[]'`);
      return partBoard(list, Array.from(records, row => JSON.parse(row.summary)));
    },
  };
}

export function trackParts(store) {
  function mark(user, item, part, kind) {
    const key = 'part-views/' + user;
    const views = store.get(key) ?? [];
    if (views.some(row => row.item_id === item && row.part_id === part && row.kind === kind)) return;
    store.set(key, [...views, { item_id: item, part_id: part, kind }]);
  }
  return {
    enter(user, item, part, atEnd) {
      mark(user, item, part, 'start');
      if (atEnd) mark(user, item, part, 'complete');
    },
    finish(user, item, part) {
      const views = store.get('part-views/' + user) ?? [];
      if (views.some(row => row.item_id === item && row.part_id === part)) mark(user, item, part, 'complete');
    },
    reset(user) {
      store.delete('part-views/' + user);
    },
    async sync(user, list, reports, changed) {
      const key = 'part-sync/' + user;
      const prior = store.get(key);
      if (!changed && prior?.sent) return;
      const records = [...(store.get('part-views/' + user) ?? []), ...(store.get(user) ?? [])];
      if (!prior && !records.length) return;
      const meta = { key: prior?.key ?? crypto.randomUUID(), version: (prior?.version ?? 0) + 1 };
      store.set(key, meta);
      await reports.replace({ ...meta, rows: partSample(list, records) });
      if (store.get(key)?.version === meta.version) store.set(key, { ...meta, sent: true });
    },
  };
}
