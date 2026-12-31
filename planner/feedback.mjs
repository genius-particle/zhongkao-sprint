import { masteryFor, studyDate } from './mastery.mjs';

// 徽章沿用旧版：第一天、连续三天、今日达标。
export function collectibles(streak, done, total, firstDay) {
  const badges = [
    { key: 'first', label: '第一天', unlocked: Boolean(firstDay), have: firstDay ? 1 : 0, goal: 1 },
    { key: 'streak3', label: '连续三天', unlocked: streak >= 3, have: Math.min(streak, 3), goal: 3 },
  ];
  if (total > 0) {
    badges.push({ key: 'all', label: '今日达标', unlocked: done >= total, have: Math.min(done, total), goal: total });
  }
  return badges;
}

// 只有清单内的普通任务计入达标；回看讲解无需重答，空清单不得奖。
export function planGoal(plan) {
  const items = (plan?.items ?? []).filter(row => row.kind !== 'review');
  const done = items.filter(row => row.done).length;
  return { done, total: items.length, reached: items.length > 0 && done === items.length };
}

function studyDays(events, date) {
  const days = new Set();
  for (const event of events) {
    if (event.kind || event.grading !== 'server' || event.grader !== 'shared-grade-kernel' ||
        !['ok', 'wrong'].includes(event.result) || !Number.isFinite(Date.parse(event.created_at))) continue;
    const day = studyDate(event.created_at);
    if (day <= date) days.add(day);
  }
  return days;
}

function streakDays(days, date) {
  let streak = 0;
  const offset = days.has(date) ? 0 : 1;
  while (days.has(studyDate(date, -offset - streak))) streak++;
  return streak;
}

// 首次延迟变式：按事件顺序取最早升到 mastered 的技能，即时保留与求助都不算。
export function firstTransfer(groups, events, today) {
  let best = null;
  for (const { name, evidence } of groups) {
    let row = null;
    masteryFor(evidence, events, today, found => { row = found; });
    if (row && (!best || row.id < best.row.id)) best = { row, name, evidence };
  }
  if (!best) return null;
  const item = best.evidence.find(row => row.id === best.row.item_id);
  return { date: studyDate(best.row.created_at), skill: best.name, title: item?.title ?? best.row.item_id,
    itemId: best.row.item_id };
}

export function studyFeedback({ events, date, plan, groups = [], goal = null, learned = null }) {
  // 学档聚合已并入年卷判分/自评的学习日时，传 learned（已验证 streak 与首次学习日）作唯一口径；
  // 独立调用仍按事件流现口径统计：浏览、时长、标记不计，自评与旧成绩不进当版掌握与达标。
  const days = learned ? null : studyDays(events, date);
  const count = learned ? learned.streak : streakDays(days, date);
  const firstDay = learned ? learned.firstDay : (days.size ? [...days].sort()[0] : null);
  const current = planGoal(plan);
  // 首达只按已持久化记录展示：读取不造时间，重启与扩预算都不改首次值。
  const done = goal ? goal.total : current.done;
  const total = goal ? goal.total : current.total;
  return { firstGoal: goal, streak: count, badges: collectibles(count, done, total, firstDay),
    firstTransfer: firstTransfer(groups, events, date) };
}
