import concepts from '../catalog/concepts.json' with { type: 'json' };
import lessons from '../catalog/lessons.json' with { type: 'json' };

export function lessonUpdate(records, input, updatedAt) {
  const { topic, kind, step } = input ?? {};
  if (typeof topic !== 'string' || !Object.hasOwn(lessons, topic) || !Number.isInteger(step)) return null;
  const count = lessons[topic].steps.length;
  const prior = records[topic];
  if (step < 1 || step > count || !['start', 'step', 'help', 'complete'].includes(kind)) return null;
  if (kind === 'start' ? step !== 1 : !prior) return null;
  if (kind === 'step' && Math.abs(prior.step - step) > 1) return null;
  if (kind === 'help' && step !== prior.step) return null;
  if (kind === 'complete' && (step !== count || prior.step !== count)) return null;
  return { step, updatedAt, completed: kind === 'complete' || !!prior?.completed, helped: kind === 'help' || !!prior?.helped };
}

function mistakesFor(questions, events) {
  const wrong = new Map();
  for (const row of events) {
    const item = questions.get(row.item_id);
    if (!item || row.kind || row.result !== 'wrong' || row.grading !== 'server' || row.grader !== 'shared-grade-kernel') continue;
    const part = item.parts?.find(p => p.id === row.part_id);
    const key = item.id + '@' + (row.part_id ?? '');
    wrong.set(key, { id: item.id, title: item.title, part: part?.id, label: part?.label,
      corrected: (part ?? item).result === 'ok', count: (wrong.get(key)?.count ?? 0) + 1, at: row.created_at });
  }
  return [...wrong.values()].sort((a, b) => b.at.localeCompare(a.at));
}

// 年卷错问回链（A03/H30/H31）：math 回题位路由，理化回题位试卷条目路由；
// pid 只取现行目录 selfTests 的明确映射，宽泛领域 topics 不作关联；
// 数学和理化题页都从查询参数 part 读取分问；迁移、失效与超纲历史保持只读。
export function paperLinks(catalog, mistakes) {
  return mistakes.map(entry => {
    if (entry?.type !== 'paper') return entry;
    const slot = catalog?.papers?.[entry.subject]?.find(paper => paper.year === entry.year)
      ?.slots?.find(slot => slot.number === entry.number) ?? null;
    const rawPending = Array.isArray(entry.pending) ? entry.pending : [];
    const pending = rawPending.filter(row => row && !row.stale && !row.missing && !row.migrated);
    // 纯迁移、缺题位/缺内容、找不到现行题位、仅失效分问或无真实当版错题的历史只读保留，
    // 不给 href、pid，pids 为空；混合记录只用现行待订正行回链。
    const readOnly = Boolean(entry.migrated || entry.missing || !slot ||
      (rawPending.length > 0 && !pending.length) ||
      (!pending.length && !entry.correctedCount && (entry.staleCount > 0 || !entry.wrongCount)));
    const baseHref = entry.subject === 'math'
      ? '/solve/' + entry.year + '/' + entry.number
      : '/item/paper-' + entry.subject + '-' + entry.year + '-' + entry.number;
    const href = readOnly ? null : baseHref;
    const selfTests = !readOnly && Array.isArray(slot.selfTests) ? slot.selfTests : [];
    return {
      ...entry,
      wrong_count: entry.wrongCount,
      corrected: !entry.pending.length && entry.correctedCount > 0,
      part: pending[0]?.partId ?? pending[0]?.n ?? null,
      pid: selfTests[0] ?? null,
      pids: selfTests,
      href,
      pending: pending.map(row => ({ ...row,
        ...(href && { href: row.partId == null && row.n == null ? href
          : href + '?part=' + encodeURIComponent(row.partId ?? row.n) }) })),
    };
  });
}

export function knowledgeDetail(catalog, topic, { knowledge, tasks, archive, drills }, events) {
  const { id, subject, name, vol, domain, card, pre, auxiliary, unlocks, courses } = catalog.knowledge[topic];
  const point = knowledge.topics.find(t => t.id === id);
  const links = keys => keys.map(id => ({ id, name: catalog.knowledge[id].name }));
  const skills = point?.skills ?? [];
  const practice = skills.flatMap(group => group.drills.map(drill => ({ ...drill, skill: group.name })));
  const tracks = tasks.filter(t => t.topic === id);
  const questions = new Map([...tracks.flatMap(t => t.questions), ...drills.filter(d => d.topic === id)]
    .map(q => [q.id, q]));
  const related = courses.flatMap(id => {
    const q = questions.get(id);
    return q && !practice.some(d => d.id === id) ? [{ id, title: q.title, result: q.result }] : [];
  });
  const masteries = Object.fromEntries(tracks.map(track => {
    const evidence = archive.skills.find(skill => skill.topic === id && skill.name === track.name);
    return [track.name, { ...evidence, dueItem: track.dueItem }];
  }));
  // A03/H30 知识页错题：直接用 paperLinks 已判关联（pids 含目标且 href 有效）的年卷错问；
  // 纯迁移、失效题位与超纲分问已在 paperLinks 拒绝，这里不重复遍历题位。
  const linked = paperLinks(catalog, archive.mistakes);
  const paperMistakes = linked
    .filter(entry => entry.type === 'paper' && entry.href && entry.pids?.includes(topic))
    .map(entry => {
      const pendingPart = entry.pending[0];
      return {
        id: ['paper', entry.subject, entry.year, entry.number].join('-'),
        title: entry.title ?? entry.year + ' 年第 ' + entry.number + ' 题',
        part: pendingPart?.partId ?? (pendingPart?.n != null ? String(pendingPart.n) : undefined),
        label: pendingPart ? (pendingPart.n != null ? ' · 第 ' + pendingPart.n + ' 问'
          : pendingPart.partId ? ' · 分问 ' + pendingPart.partId : '') : '',
        corrected: entry.corrected,
        count: entry.wrongCount, at: entry.lastWrong ?? '',
        href: pendingPart?.href ?? entry.href,
        year: entry.year, number: entry.number, subject: entry.subject, kind: 'paper',
      };
    });
  const mistakes = [...mistakesFor(questions, events), ...paperMistakes]
    .sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
  return {
    id, subject, name, vol, domain, card, ...concepts[id],
    before: links([...pre, ...auxiliary]), after: links(unlocks),
    prerequisites: point?.prerequisites ?? [], practice, related, masteries,
    mistakes, lesson: lessons[id], progress: knowledge.lessons[id],
  };
}
