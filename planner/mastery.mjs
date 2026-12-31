export function studyDate(iso, days = 0) {
  return new Date(Date.parse(iso) + (8 + days * 24) * 3600000).toISOString().slice(0, 10);
}

export function masteryFor(drills, events, today, onMastered) {
  const byId = new Map(drills.map(item => [item.id, item.practice]));
  const seen = new Set();
  let level = 'new';
  let due = null;
  let stage = null;

  for (const row of events) {
    const { item_id: id, created_at: at } = row;
    const practice = byId.get(id);
    if (!practice || seen.has(id) || row.kind === 'start') continue;
    // 先答对部分分问仍可独立完成。错答或求助会立即结束首次独立尝试。
    if (row.part_id && row.result === 'ok' && !row.complete && !row.assisted) continue;
    seen.add(id);
    const passed = !row.kind && row.grading === 'server' && row.grader === 'shared-grade-kernel'
      && row.result === 'ok' && !row.assisted && row.source !== 'courseware-assisted';
    if (['practice', 'variant', 'diagnostic'].includes(practice.purpose) && !stage && level !== 'mastered') {
      level = passed ? 'independent' : 'guided';
      if (passed) {
        stage = 'next';
        due = studyDate(at, 1);
      }
    } else if (stage && practice.retest_stage === stage && studyDate(at) >= due) {
      if (!passed) {
        due = studyDate(at, 1);
      } else if (stage === 'next') {
        level = 'consolidated';
        stage = 'transfer';
        due = studyDate(at, 2);
      } else {
        level = 'mastered';
        stage = due = null;
        // 可选回调：把升到 mastered 的原始事件交给调用方，返回结构保持不变。
        if (onMastered) onMastered(row);
      }
    }
  }

  if (stage && !drills.some(p => p.practice.retest_stage === stage)) {
    return { level, due: null, stage, status: 'missing', task: null };
  }
  const ready = due && today >= due;
  const item = ready && drills.find(p => p.practice.retest_stage === stage && !seen.has(p.id));
  const status = !ready ? (due ? 'scheduled' : 'idle') : !item ? 'missing'
    : today === due ? 'due' : 'overdue';
  return { level, due, stage, status, task: item ? { item_id: item.id } : null };
}
