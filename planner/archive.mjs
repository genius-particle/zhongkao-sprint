import { studyDate } from './mastery.mjs';
import { paperArchive, validTime } from './archive-papers.mjs';

function counts() {
  return { attempts: 0, independent: 0, corrected: 0, helped: 0 };
}

// 动态只收真实学习动作来源；先修提示与加练来源只用于排程与推荐，不入动态。
const dynamicSources = new Set(['practice', 'retest', 'next', 'transfer', 'weekly']);
const byTimeDesc = (a, b) => (Date.parse(b.at ?? '') || 0) - (Date.parse(a.at ?? '') || 0);
const later = (at, kept) => !kept || Date.parse(at) > Date.parse(kept) ? at : kept;

export function buildArchive({ tasks, drills = [], events, date,
  math, science, evidence, points, topics, versions, time, user, lessons, legacy, activityTimes = [] }) {
  const visible = new Map();
  const skills = tasks.map(({ topic, name, level, due, status, stage, subject, questions }) => {
    const skill = { topic, name, level, due, status, stage, ...counts() };
    for (const question of questions) visible.set(question.id, { skill, parts: question.parts, state: 'unseen',
      ...(question.title && { title: question.title }), ...(subject && { subject }) });
    return skill;
  });
  for (const { id, name, topic, result, help, weeklyOf, parts, title, subject } of drills) {
    if (!result && !help && !weeklyOf) continue;
    let skill = skills.find(s => s.topic === topic && s.name === name);
    if (!skill) {
      skill = { name, topic, level: 'extra', status: 'idle', due: null, stage: null, ...counts() };
      skills.push(skill);
    }
    visible.set(id, { skill, parts, weeklyOf, state: 'unseen', ...(title && { title }), ...(subject && { subject }) });
  }
  const days = new Set();
  const ids = new Set();
  const requests = new Set();
  const recent = [];
  const timeline = [];
  let todayCompleted = 0;
  let lastStudy = null;
  const wrongKeys = new Map();   // skill → 当版错问待订正行
  const wrongStats = new Map();  // skill → 错题/历史错问计数与时间
  const lostWrongs = new Map();  // 可信旧档题号 → 错问计数

  for (const event of events) {
    if (event?.source === 'legacy-import') {
      // 旧档导入一律先于现行题分支作纯历史：即使题号命中现行库，题面与分问也可能已变。
      // 不做技能/分问校验，不进当版统计，不给答题入口；保留旧 version 与旧 partId。
      const { id, item_id: itemId, created_at: at, result, part_id: partId } = event;
      const day = validTime(at) ? studyDate(at) : null;
      if (!Number.isSafeInteger(id) || id < 1 || ids.has(id) || day === null || day > date ||
          typeof itemId !== 'string' || !itemId ||
          (event.kind ? !['hint', 'answer', 'step'].includes(event.kind) || result !== undefined
            : event.grading !== 'server' || event.grader !== 'shared-grade-kernel' ||
              !['ok', 'wrong'].includes(result))) continue;
      ids.add(id);
      const kind = event.kind ?? 'attempt';
      if (!event.kind) {
        days.add(day);
        lastStudy = later(at, lastStudy);
        if (result === 'wrong') {
          const lost = lostWrongs.get(itemId) ?? { wrongCount: 0, lastWrong: null };
          lost.wrongCount++;
          lost.lastWrong = later(at, lost.lastWrong);
          lostWrongs.set(itemId, lost);
        }
      }
      timeline.push({ id, itemId, name: itemId, at, kind, source: 'legacy-import',
        missing: true, legacy: true,
        ...(result !== undefined && { result }),
        ...(event.version !== undefined && { version: event.version }),
        ...(partId && { partId }) });
      continue;
    }
    const item = visible.get(event?.item_id);
    if (!item) continue;
    const { skill } = item;
    const { id, item_id: itemId, created_at: at, source, result, given, requestId } = event;
    if (event.topic !== skill.topic || (source !== 'prerequisite' && event.skill !== skill.name) ||
        !Number.isSafeInteger(id) || id < 1 || ids.has(id) ||
        (item.weeklyOf ? source !== 'weekly' || event.weeklyOf !== item.weeklyOf
          : !['practice', 'retest', 'next', 'transfer', 'drill', 'prerequisite'].includes(source)) || !validTime(at)) continue;
    const day = studyDate(at);
    if (day > date) continue;
    // 事件自带版本号才可验证历史版本来源：与现行版本不符的作答只作历史，不改当版状态。
    const historical = event.version !== undefined && versions instanceof Map &&
      versions.get(itemId) !== undefined && versions.get(itemId) !== event.version;

    const kind = event.kind ?? 'attempt';
    const part = item.parts?.find(p => p.id === event.part_id);
    // 旧档/旧版事件的分问可能已被移除：保留历史行（裸 partId），不给当版入口。
    if (item.parts && !part && !historical) continue;
    const row = { id, itemId, name: skill.name, at, kind, source,
      ...(part && { partId: part.id, label: part.label }),
      ...(!part && historical && event.part_id && { partId: event.part_id }) };
    if (kind === 'attempt') {
      if ((!historical && item.state === 'ok') || event.grading !== 'server' || event.grader !== 'shared-grade-kernel' ||
          !['ok', 'wrong'].includes(result) || requests.has(requestId)) continue;
      if (requestId) requests.add(requestId);
      row.result = result;
      if (typeof given === 'string' && /^(?:[A-D]{1,3}|-?\d{1,5}(?:[./]\d{1,5})?)$/i.test(given)) {
        row.given = given;
      }
      skill.attempts++;
      let stats = wrongStats.get(skill);
      if (!stats) {
        stats = { subject: item.subject, wrongCount: 0,
          correctedCount: 0, staleCount: 0, lastWrong: null, lastCorrected: null };
        wrongStats.set(skill, stats);
      }
      if (!stats.subject && item.subject) stats.subject = item.subject;
      // 历史作答：计事件与学习日，不增当版独立/完成，不覆盖当版待订正。
      days.add(day);
      lastStudy = later(at, lastStudy);
      if (historical) {
        if (result === 'wrong') {
          stats.staleCount++;
          stats.lastWrong = later(at, stats.lastWrong);
        }
      } else {
        let skillPending = wrongKeys.get(skill);
        if (!skillPending) {
          skillPending = new Map();
          wrongKeys.set(skill, skillPending);
        }
        const wrongKey = itemId + '|' + (part?.id ?? '');
        if (result === 'wrong') {
          skillPending.set(wrongKey, { itemId,
            ...(part && { partId: part.id, ...(part.label && { label: part.label }) }),
            ...(item.title && { title: item.title }), at,
            ...(row.given !== undefined && { given: row.given }) });
          stats.wrongCount++;
          stats.lastWrong = later(at, stats.lastWrong);
        } else if (skillPending.delete(wrongKey)) {
          stats.correctedCount++;
          stats.lastCorrected = later(at, stats.lastCorrected);
        }
        if (event.assisted && item.state === 'unseen') item.state = 'help';
        if (result === 'ok' && (!part || event.complete)) {
          if (day === date && !item.weeklyOf) todayCompleted++;
          if (item.state === 'unseen' && !item.weeklyOf) skill.independent++;
          if (item.state === 'wrong') skill.corrected++;
        }
        if (result === 'wrong' || !part || event.complete) item.state = result;
      }
    } else {
      if (!['hint', 'answer', 'step'].includes(kind) || result !== undefined) continue;
      if (!historical) {
        skill.helped++;
        if (item.state === 'unseen') item.state = 'help';
      }
    }
    ids.add(id);
    if (dynamicSources.has(source) || historical) {
      timeline.push({ ...row, ...(item.title && { title: item.title }),
        ...(historical && { stale: true, ...(event.version !== undefined && { version: event.version }) }) });
    }
    recent.push(row);
    if (recent.length > 20) recent.shift();
  }

  for (const at of activityTimes) {
    if (!validTime(at)) continue;
    const day = studyDate(at);
    if (day > date) continue;
    days.add(day);
    lastStudy = later(at, lastStudy);
  }
  const paper = paperArchive({ math, science, evidence, date });
  for (const day of paper.days) days.add(day);
  for (const row of paper.rows) lastStudy = later(row.at, lastStudy);

  // A04 真实课件动态：同一课件同一分钟同类同步去重（保留最新），倒序合并；浏览不计学习日，不含答案。
  const lessonRows = [];
  const seenLessons = new Set();
  for (const row of [...(Array.isArray(lessons) ? lessons : [])].reverse()) {
    if (!row || !validTime(row.at) || studyDate(row.at) > date ||
        !['start', 'step', 'help', 'complete'].includes(row.kind)) continue;
    const key = row.topic + '|' + String(row.at).slice(0, 16) + '|' + row.kind + '|' + (row.step ?? '');
    if (seenLessons.has(key)) continue;
    seenLessons.add(key);
    lessonRows.push({ at: row.at, kind: 'lesson', action: row.kind, name: row.topic,
      lessonTopic: row.topic, ...(Number.isInteger(row.step) && { step: row.step }) });
  }

  const mistakes = [...paper.mistakes];
  for (const [skill, stats] of wrongStats) {
    const rows = [...(wrongKeys.get(skill)?.values() ?? [])];
    if (!stats.wrongCount && !stats.staleCount && !rows.length) continue;
    mistakes.push({ key: 'skill|' + skill.topic + '|' + skill.name, type: 'skill',
      ...(stats.subject && { subject: stats.subject }), topic: skill.topic, name: skill.name,
      wrongCount: stats.wrongCount, correctedCount: stats.correctedCount, staleCount: stats.staleCount,
      pending: rows.sort(byTimeDesc), lastWrong: stats.lastWrong,
      ...(stats.lastCorrected && { lastCorrected: stats.lastCorrected }) });
  }
  for (const [name, lost] of lostWrongs) {
    mistakes.push({ key: 'missing|' + name, type: 'missing', name,
      wrongCount: lost.wrongCount, lastWrong: lost.lastWrong });
  }
  mistakes.sort((a, b) => (Date.parse(b.lastWrong ?? '') || 0) - (Date.parse(a.lastWrong ?? '') || 0));

  const topicRows = Array.isArray(topics) ? topics.filter(row => row && typeof row.id === 'string') : [];
  const topicOf = pid => topicRows.find(row => row.id === pid);
  const pointEvents = (Array.isArray(points?.events) ? points.events : [])
    .filter(row => row && typeof row.pid === 'string' && row.pid && validTime(row.ts) &&
      studyDate(row.ts) <= date && ['none', 'learning', 'lit', 'weak'].includes(row.action))
    // 同时刻返回 0 保持写入时的倒序原序。
    .sort((a, b) => (a.ts === b.ts ? 0 : a.ts < b.ts ? 1 : -1))
    .slice(0, 50)
    .map(row => {
      const topic = topicOf(row.pid);
      return { at: row.ts, pid: row.pid, action: row.action, name: topic?.name ?? row.pid,
        ...(topic?.subject && { subject: topic.subject }),
        ...(row.from !== undefined && { from: row.from }) };
    });

  const states = points && points.points && typeof points.points === 'object' && !Array.isArray(points.points)
    ? Object.entries(points.points)
      .filter(([, row]) => row && ['none', 'learning', 'lit', 'weak'].includes(row.state))
      .map(([pid, row]) => ({ pid, state: row.state, at: typeof row.updated_at === 'string' ? row.updated_at : '' }))
    : [];
  // A05 学习/薄弱分类只认真实考点状态，旧建议字样不当掌握依据。
  const classify = state => states.filter(row => row.state === state)
    .sort((a, b) => b.at.localeCompare(a.at))
    .map(({ pid }) => {
      const topic = topicOf(pid);
      return { pid, name: topic?.name ?? pid, ...(topic?.subject && { subject: topic.subject }) };
    });

  const totals = counts();
  for (const skill of skills) {
    for (const key of Object.keys(totals)) totals[key] += skill[key];
  }
  let streak = 0;
  const offset = days.has(date) ? 0 : 1;
  while (days.has(studyDate(date, -offset - streak))) streak++;

  const badges = [];
  if (totals.independent > 0) badges.push('first-independent');
  if (totals.corrected > 0) badges.push('first-corrected');
  if (streak >= 3) badges.push('streak-3');
  if (streak >= 7) badges.push('streak-7');
  if (skills.some(skill => skill.level === 'mastered')) badges.push('mastered');

  const archive = { studyDays: days.size, streak, todayCompleted, ...totals, skills,
    recent: recent.reverse(), lastStudy, firstDay: [...days].sort()[0] ?? null, badges, mistakes,
    // 各来源先各自倒序再归并；同时刻返回 0，保留已倒排的原序。
    events: [...timeline].reverse()
      .concat(lessonRows, [...paper.rows].reverse())
      .sort((a, b) => (a.at === b.at ? 0 : a.at < b.at ? 1 : -1))
      .slice(0, 50),
    pointEvents, learningItems: classify('learning'), suggestedItems: classify('weak') };
  if (time && Number.isFinite(time.todaySeconds) && Number.isFinite(time.totalSeconds)) {
    archive.todaySeconds = time.todaySeconds;
    archive.totalSeconds = time.totalSeconds;
  }
  if (typeof user === 'string' && user) archive.user = user;
  if (legacy) archive.legacy = legacy;
  return archive;
}
