import { summarize } from './point-progress.mjs';
import concepts from './concepts.json' with { type: 'json' };
import lessons from './lessons.json' with { type: 'json' };

const examDate = '2027-06-21';

export function countdown(date, today = false) {
  const days = (Date.parse(examDate) - Date.parse(date)) / 86400000;
  return { iso: examDate, estimate: true, days: today ? Math.max(0, days) : days };
}

export function buildCockpit(map, papers, date, states, tasks) {
  const { subject_id: subject, map_data: { t, domains, blocks, v: books } } = map;
  const points = {};
  for (const { id, name, vol, domain, card, pre, unlocks, courses } of Object.values(t)) {
    const mark = states[id]?.state;
    const state = ['lit', 'weak', 'learning'].includes(mark) ? mark : 'none';
    const { concept, goal } = concepts[id];
    const lesson = lessons[id];
    points[id] = { id, name, vol, domain, card, pre, unlocks, courses, state, source: states[id]?.source,
      concept, goal, lesson: Boolean(lesson?.steps.length), example: lesson?.steps[0] };
  }
  return {
    subject, dday: countdown(date),
    hasPartData: subject !== 'physics' && map.has_part_data,
    skills: { total: tasks.length, mastered: tasks.filter(t => t.level === 'mastered').length },
    books, papers, ...summarize(subject, points, domains, blocks),
  };
}
