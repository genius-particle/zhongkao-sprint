import { studyDate } from './mastery.mjs';
import { baseMinutes } from './time.mjs';

export const fullMarks = { math: 120, physics: 80, chemistry: 50 };

export function subjectGap({ recent, target } = {}) {
  return recent == null || target == null ? null : Math.max(0, target - recent);
}

function candidates(tasks, events, date, pace) {
  const history = new Map();
  for (const [order, event] of events.entries()) {
    const day = studyDate(event.created_at);
    if (day > date) continue;
    const row = history.get(event.item_id) ?? {};
    if (day === date) {
      row.active = true;
      // 分问可能跨越预算调整，首次整题完成后不再改写来源。
      if (!row.passed && (event.planSource === 'planned' || event.planSource === 'extra')) {
        row.planSource = event.planSource;
        row.planBudget = event.planBudget;
      }
    } else {
      row.seenBefore = true;
      if (event.result === 'wrong') row.priorWrong = true;
    }
    if (event.part_id && event.result === 'ok') {
      row.passedParts ??= new Set();
      row.passedParts.add(event.part_id);
      if (day < date) {
        row.priorParts ??= new Set();
        row.priorParts.add(event.part_id);
      }
    }
    if (event.result === 'wrong') row.wrong = true;
    if (event.result === 'ok' && (!event.part_id || event.complete) && !row.passed) {
      row.passed = day;
      row.completedAt = order;
    }
    history.set(event.item_id, row);
  }

  const rows = new Map();
  for (const { name, subject, questions, dueItem } of tasks) {
    for (const [index, { id, stage, parts, weeklyDifficulty }] of questions.entries()) {
      const { active, seenBefore, wrong, priorWrong, passed, completedAt, planSource, passedParts, priorParts } = history.get(id) ?? {};
      const done = passed === date;
      function add(kind, reason) {
        // 作答中按剩余问数估算，完成后保留今天开始时的问数，与用时校准一致。
        const solved = done ? priorParts : passedParts;
        const remaining = parts?.filter(part => !solved?.has(part.id)).length ?? 1;
        const { base } = baseMinutes({ index, retest: stage || dueItem === id, seen: seenBefore,
          weeklyDifficulty, wrong: priorWrong, remaining });
        const estimate = kind === 'review' ? 0 : Math.round(base * (pace[id] ?? 1));
        const item = { id, name, subject, kind, minutes: estimate, done: Boolean(passed), reason };
        const prerequisite = index === 1 && !stage && !active && !seenBefore ? questions[0].id : null;
        const partialBudget = !done && passedParts?.size ? history.get(id).planBudget : null;
        rows.set(id, { item, subject, active, prerequisite, completedAt, planSource, seenBefore, partialBudget });
      }
      if (weeklyDifficulty) {
        if (!passed || done) add('weekly', done ? '已完成一周复习' : '上次答对已满一周，重新作答');
      } else if (passed && !done) {
        // 已答对的普通题只提供回看入口，不增加今天的作答或用时要求。
        if (!stage && studyDate(passed, 7) <= date) add('review', '已答对满一周，可回看讲解，无需重答');
      } else if (id === dueItem) {
        add('retest', '复测到期，独立试一道新题');
      } else if (wrong) {
        add('correction', done ? '今天已订正' : '上次答错了，再试一次');
      } else if (stage && !seenBefore && active) {
        add(done ? 'retest' : 'practice', done ? '今天已完成复测题' : '已看提示或答案，继续跟练');
      } else if (stage && !seenBefore) {
        continue;
      } else if (index === 0 && !seenBefore) {
        add('new', done ? '今天已完成首次练习' : '先试一道基础题');
      } else {
        add('practice', done ? '今天已完成练习' : seenBefore || active ? '接着完成这道题' : '换一道题，检验本轮学习');
      }
    }
  }
  return [...rows.values()];
}

export function buildPlan({ tasks, events, date, settings, pace = {}, shown = {}, opened = new Set() }) {
  const { budget, goals } = settings;
  const plan = { minutes: 0, items: [], completedExtra: [], activeExtra: [], additional: [], deferred: 0 };
  const used = { math: 0, physics: 0, chemistry: 0 };
  const rows = candidates(tasks, events, date, pace);
  const pending = { completed: [], active: [], retest: [], correction: [], new: [], owed: [], practice: [], review: [], weekly: [] };
  const deferred = new Map();
  for (const row of rows) {
    if (opened.has(row.item.id)) row.active = true;
    if (row.item.kind === 'review') pending.review.push(row);
    else if (row.planSource === 'extra' && !(row.partialBudget && row.partialBudget < budget)) plan.additional.push(row.item);
    else if (row.item.done) pending.completed.push(row);
    else if (row.active) pending.active.push(row);
    else if (row.seenBefore && row.item.kind === 'practice') pending.owed.push(row);
    else pending[row.item.kind].push(row);
  }

  function place({ item, subject, active, prerequisite }) {
    const overflow = plan.completedExtra.length || plan.activeExtra.length;
    if (!overflow && plan.minutes + item.minutes <= budget && !deferred.has(prerequisite)) {
      plan.items.push(item);
      plan.minutes += item.minutes;
      used[subject] += item.minutes;
    } else if (item.done) plan.completedExtra.push(item);
    else if (active) plan.activeExtra.push(item);
    else deferred.set(item.id, subject);
  }

  // 按实际占用分钟分配同类任务，分差每达满分的四分之一多一个份额。
  function priority({ subject }) {
    const gap = subjectGap(goals[subject]) ?? 0;
    return (used[subject] + 8) / (1 + 4 * gap / fullMarks[subject]);
  }
  const weighted = new Set(rows.map(row => row.subject)).size > 1;
  function take(kind, limit = Infinity) {
    const queue = pending[kind];
    while (queue.length && limit-- > 0) {
      queue.sort((a, b) => {
        if (kind === 'new' || kind === 'practice') {
          const order = (shown[a.item.id] ?? '').localeCompare(shown[b.item.id] ?? '');
          if (order) return order;
        }
        return weighted ? priority(a) - priority(b) : 0;
      });
      place(queue.shift());
    }
  }

  pending.completed.sort((a, b) => a.completedAt - b.completedAt).forEach(place);
  pending.retest.forEach(place);
  pending.active.forEach(place);
  take('correction', 1);
  const fresh = pending.practice.find(row => !shown[row.item.id]);
  if (fresh && pending.new.every(row => shown[row.item.id])) {
    // 新学题都列过时，先为尚未列过的换题练习安排配对基础题。
    const index = pending.new.findIndex(row => row.item.id === fresh.prerequisite);
    if (index >= 0) place(pending.new.splice(index, 1)[0]);
    place(pending.practice.splice(pending.practice.indexOf(fresh), 1)[0]);
  } else take('new', 1);
  take('correction');
  take('owed', 1);
  take('weekly');
  take('new');
  take('owed');
  take('practice');
  for (const { item } of pending.review) plan.items.push(item);
  plan.deferred = deferred.size;
  if (deferred.size) plan.deferredSubjects = [...new Set(deferred.values())];
  return plan;
}
