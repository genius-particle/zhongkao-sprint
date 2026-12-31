import { studyDate } from './mastery.mjs';

function catalog(tasks, drills) {
  const items = new Map();
  function add(question, { name, topic, subject }) {
    const { id, title, parts, retest, weeklyOf } = question;
    items.set(id, {
      info: { id, name, title, subject }, parts, retest, weeklyOf,
      skill: JSON.stringify([subject, topic, name]),
      passed: new Set(), helped: false, wrong: false,
    });
  }
  for (const task of tasks) {
    for (const q of task.questions) add(q, task);
  }
  for (const q of drills) add(q, q);
  return items;
}

function extraPractice(items, mistakes, plan) {
  const excluded = new Set([...plan.items, ...(plan.activeExtra ?? []), ...(plan.completedExtra ?? [])]
    .map(row => row.id));
  const skills = new Set();
  const suggestions = [];
  for (const row of mistakes) {
    const item = items.get(row.id);
    if (item.retest) continue;
    skills.add(item.skill);
    if (excluded.has(row.id)) continue;
    suggestions.push({ ...row, reason: '上次答错了，再试一次' });
    if (suggestions.length === 3) return suggestions;
    excluded.add(row.id);
  }
  for (const { info, skill, retest, helped, passed, wrong, weeklyOf } of items.values()) {
    if (weeklyOf || retest || helped || passed.size || wrong || excluded.has(info.id) || !skills.has(skill)) continue;
    suggestions.push({ ...info, reason: '同类错题练习 · ' + info.name });
    if (suggestions.length === 3) break;
  }
  return suggestions;
}

export function reviewFor({ tasks, drills = [], events, date, plan }) {
  const items = catalog(tasks, drills);
  const parts = { attempts: 0, correct: 0, completed: 0, independent: 0, corrected: 0 };
  const summary = { completed: 0, independent: 0, corrected: 0, retests: 0 };
  const pending = new Map();
  const ids = new Set();
  const requests = new Set();

  for (const event of events) {
    const item = items.get(event?.item_id);
    if (!item || item.done || !Number.isSafeInteger(event.id) || event.id < 1 ||
        ids.has(event.id) || !Number.isFinite(Date.parse(event.created_at))) continue;
    const day = studyDate(event.created_at);
    if (day > date) continue;
    const part = item.parts?.find(p => p.id === event.part_id);
    if (item.parts ? !part : event.part_id !== undefined) continue;
    if (['hint', 'step', 'answer'].includes(event.kind)) {
      ids.add(event.id);
      item.helped = true;
      continue;
    }
    if (event.kind || event.grading !== 'server' || event.grader !== 'shared-grade-kernel' ||
        !['ok', 'wrong'].includes(event.result) || requests.has(event.requestId) ||
        item.passed.has(event.part_id)) continue;
    ids.add(event.id);
    if (event.requestId) requests.add(event.requestId);
    if (event.assisted || event.source === 'courseware-assisted') item.helped = true;
    if (part) parts.attempts++;
    const key = part ?? item;
    pending.delete(key);
    if (event.result === 'wrong') {
      item.wrong = true;
      pending.set(key, { ...item.info, ...(part && { partId: part.id, label: part.label }),
        reason: '上次答错了，待订正' });
      continue;
    }
    item.passed.add(event.part_id);
    if (part) {
      parts.correct++;
      if (item.passed.size !== item.parts.length) continue;
      parts.completed++;
      if (item.wrong) parts.corrected++;
      else if (!item.helped && !item.weeklyOf) parts.independent++;
    }
    item.done = true;
    if (day !== date) continue;
    summary.completed++;
    if (item.wrong) summary.corrected++;
    else if (!item.helped && !item.weeklyOf) {
      if (item.retest) summary.retests++;
      else summary.independent++;
    }
  }
  const mistakes = [...pending.values()].reverse();
  return { mistakes, suggestions: extraPractice(items, mistakes, plan), parts, summary };
}
