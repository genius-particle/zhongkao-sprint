function nextLesson(points) {
  const pool = points.filter(p => p.lesson && p.state !== 'lit');
  const unlocks = (a, b) => b.unlocks.length - a.unlocks.length;
  const ready = pool.filter(p => p.ready).sort(unlocks);
  if (ready.length) return { mode: 'go', id: ready[0].id };
  pool.sort((a, b) => a.pre.length - b.pre.length || unlocks(a, b));
  return pool.length ? { mode: 'gap', id: pool[0].id } : null;
}

export function summarize(subject, marks, domains, blocks) {
  const points = {};
  for (const point of Object.values(marks)) {
    points[point.id] = { ...point, ready: point.pre.every(id => marks[id]?.state === 'lit') };
  }
  function progress(ids) {
    const counts = { total: ids.length, lit: 0, learning: 0, weak: 0 };
    for (const id of ids) {
      const { state } = points[id];
      if (state !== 'none') counts[state]++;
    }
    return counts;
  }
  const withProgress = entry => ({ ...entry, progress: progress(entry.points) });
  const next = nextLesson(Object.values(points));
  return {
    points, progress: progress(Object.keys(points)),
    domains: domains.map(card => ({
      ...withProgress(card),
      suggested: next && card.points.includes(next.id) ? next.id : null,
    })),
    blocks: blocks.map(withProgress),
    next: subject === 'physics' ? null : next,
  };
}
