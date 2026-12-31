import { resumeFor } from './player.mjs';
import { reviewFor } from '../../planner/review.mjs';
import { studyFeedback } from '../../planner/feedback.mjs';
import { fullMarks, subjectGap } from '../../planner/today.mjs';
import { studyDate } from '../../planner/mastery.mjs';

export function dailySnapshot({ date, settings, history, time, plan, rounds, deferredSubjects }) {
  const allocation = Object.keys(fullMarks).map(id => ({
    id, gap: subjectGap(settings.goals[id]), deferred: deferredSubjects.includes(id),
    minutes: plan.items.filter(row => row.subject === id).reduce((n, row) => n + row.minutes, 0),
  }));
  const budgetHistory = history.filter(row => studyDate(row.at) === date);
  return { date, settings, time, plan, rounds, allocation, budgetHistory };
}

export function resumeQuestions(tasks, drills, position) {
  if (!position) return { tasks, drills, resume: null };
  let resume = null;
  function withResume(question) {
    const state = resumeFor(question, position.marks?.[question.id] ?? position);
    if (question.id === position.id && state) resume = { ...state, title: question.title,
      label: question.panels?.find(p => p.id === state.partId)?.label };
    return { ...question, resume: state };
  }
  const resumedDrills = drills.map(withResume);
  const resumedTasks = tasks.map(task => ({ ...task, questions: task.questions.map(withResume) }));
  return { tasks: resumedTasks, drills: resumedDrills, resume };
}

export function studySnapshot({ revision, daily, tasks, drills, resume, knowledge, archive, events, groups, goal }) {
  const { date } = daily;
  return { revision, ...daily, tasks, drills, resume, knowledge,
    feedback: studyFeedback({ events, date, plan: daily.plan, groups, goal,
      ...(archive.firstDay !== undefined && { learned: { streak: archive.streak, firstDay: archive.firstDay } }) }),
    review: reviewFor({ tasks, drills, events, date, plan: daily.plan }),
    archive,
  };
}
