export function selfTestSlots(mounts, contents) {
  const sorted = [...contents].sort((a, b) => {
    const [, ay, an] = a.slot.split('/');
    const [, by, bn] = b.slot.split('/');
    return by - ay || an - bn;
  });
  const latest = new Map();
  for (const { topic, references } of mounts) {
    const match = sorted.find(q => references.some(id => q.items.includes(id)));
    if (match) latest.set(topic, match.slot);
  }
  return latest;
}

export function questionHits(years, id) {
  return years.flatMap(({ year, slots }) => slots
    .filter(q => q.topics.includes(id))
    .map(q => ({ ...q, year })))
    .sort((a, b) => a.year - b.year || a.number - b.number);
}

export function scoreSummary(hits) {
  const known = hits.map(q => q.score).filter(s => s != null);
  const unknown = hits.length - known.length;
  if (!known.length) return { score: null, unknown };
  const approx = known.some(s => s.startsWith('约 '));
  const total = known.reduce((sum, s) => sum + Number(s.replace(/^约 /, '')), 0);
  return { score: (approx ? '约 ' : '') + total, unknown };
}
