// 题目接口和本地发布共用同一套可见作答字段。
export function publicInput({ answer } = {}) {
  if (!answer) return {};
  const input = {};
  if (answer.kind === 'choice') {
    input.options = answer.options.map(({ key, text, figure }) =>
      figure === undefined ? { key, text } : { key, text, figure });
  }
  if (answer.kind === 'text') input.textInput = true;
  if (input.textInput || answer.input?.placeholder) input.placeholder = answer.input?.placeholder || '填写答案';
  return input;
}

export function requiredPart(part) {
  const answer = part.interaction ?? part.model?.answer;
  if (answer?.kind === 'choice') return Array.isArray(answer.options) && answer.options.length > 0;
  return !!answer?.input && typeof answer.input === 'object' && !Array.isArray(answer.input);
}

export function panelsFor(item) {
  const panels = [];
  for (const part of item.parts) {
    for (const note of item.stem.notes ?? []) {
      if (note.before === part.id) panels.push({ id: note.id, label: note.label, ask: note.ask });
    }
    const { id, label, ask, group } = part;
    panels.push({ id, label, ask, group, required: requiredPart(part) });
  }
  return panels;
}

export function resumeFor(question, mark) {
  if (!mark || mark.id !== question.id) return;
  const part = question.parts?.find(p => p.id === mark.partId);
  if (question.panels && !question.panels.some(p => p.id === mark.partId)) return;
  if (!question.panels && mark.partId !== undefined) return;
  const answer = part ?? question;
  const step = answer.help === 'step' && answer.steps ? Math.min(mark.step, answer.steps.length) : 0;
  return { id: mark.id, partId: mark.partId, step, at: mark.at };
}

export function itemProgress(question, rows, positions) {
  const parts = question.parts ?? [question];
  const states = parts.map(p => p.result ?? null);
  const count = states.filter(Boolean).length;
  const next = states.includes(null) ? states.indexOf(null) : states.indexOf('wrong');
  const mark = question.resume;
  const attempts = rows.filter(e => e.result).map(({ id, part_id, result, created_at, given }) =>
    ({ id, part_id, result, created_at, given }));
  const events = rows.filter(e => e.kind).map(({ kind, part_id, created_at }) =>
    ({ kind: 'help', mode: kind, part_id, created_at }));
  for (const event of positions?.events ?? []) {
    if (event.item_id === question.id) events.push(event);
  }
  events.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return {
    item_id: question.id, ids: parts.map(p => question.parts ? p.id : 'p1'),
    states, count, total: states.length, next, attempts, events: events.slice(0, 50),
    resume: mark && { part_id: mark.partId ?? 'p1', ...(mark.step && { step: mark.step }) },
  };
}
