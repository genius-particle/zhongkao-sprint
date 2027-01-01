import { requiredPart, panelsFor, publicInput } from './player.mjs';
import { buildKnowledge } from '../../planner/knowledge.mjs';
import { buildPlan } from '../../planner/today.mjs';
import { masteryFor, studyDate } from '../../planner/mastery.mjs';

function sourceFooter({ exam, year, books = [] }) {
  const volumes = books.map(id => {
    const [, grade, term] = /^(?:[a-z]+-)?([1-9])-(up|down|full)$/.exec(id);
    return '零一二三四五六七八九'[grade] + '年级' + { up: '上册', down: '下册', full: '全一册' }[term];
  });
  return '来源：' + [exam === '原创' ? '原创练习' : exam, year && year + ' 年', volumes.join('、')].filter(Boolean).join('，');
}

export const subjects = { phys: 'physics', chem: 'chemistry', math: 'math' };

function question(item) {
  const { id, stem, model, parts, source } = item;
  const input = parts
    ? { panels: panelsFor(item), parts: parts.filter(requiredPart).map(p =>
      ({ id: p.id, label: p.label, ask: p.ask, ...publicInput(p.model) })) }
    : publicInput(model);
  return { id, text: stem.text, ...input, provenance: sourceFooter(source), ...(stem.materials && { materials: stem.materials }) };
}

function feedback(item, rows) {
  const last = rows.findLast(e => !e.kind);
  const help = rows.findLast(e => e.kind);
  return {
    attemptId: last?.id, result: last?.result, given: last?.given, corrected: rows.some(e => e.result === 'wrong'),
    help: help?.kind, steps: help && (help.explanation?.steps ?? explain(item, help.kind)),
    reason: help?.explanation?.reason, next: help?.explanation?.next,
  };
}

export function explain(item, kind) {
  if (kind === 'answer') return [item.model.answer.text];
  if (kind === 'hint') return [item.model.steps[0].say];
  return item.model.steps.map(step => step.say);
}

export function createTaskSelector({ allItems, byId, legacy, bank, graphFor }) {
  const catalog = buildKnowledge({ items: allItems });
  const labels = new Map();
  for (const topic of catalog.topics) {
    for (const check of topic.prerequisites) {
      if (check.itemId) labels.set(check.itemId, '先修检查');
    }
    for (const skill of topic.skills) {
      for (const drill of skill.drills) labels.set(drill.id, drill.label);
    }
  }
  const basics = allItems.filter(item => item.practice.purpose === 'practice' &&
    (legacy.has(item.id) || (bank.length && item.practice.difficulty === 'basic')));
  const reviewable = new Map(basics.map(item => [item.id, item]));
  const groups = basics.map(item => {
    const { topic, skill } = item.practice;
    const sameSkill = allItems.filter(other => other.subject === item.subject &&
      other.practice.topic === topic && other.practice.skill === skill);
    const pool = sameSkill.filter(other => other.practice.purpose === 'retest');
    const ordinary = sameSkill.filter(other => other.practice.purpose !== 'retest');
    const immediate = pool.find(p => !p.practice.retest_stage);
    if (!immediate) throw new Error('缺少复测题：' + item.id);
    const reserved = pool.filter(p => p.practice.retest_stage).sort((a, b) => a.practice.order - b.practice.order);
    const recovery = ordinary.filter(other => other.practice.recovery);
    return { name: skill, pair: [item, immediate], reserved, recovery, evidence: [...ordinary, ...reserved] };
  });
  const originalGroups = groups.filter(group => legacy.has(group.pair[0].id));
  const tasks = originalGroups.map(({ name, pair }) => ({ name, questions: [question(pair[0])] }));
  const extras = allItems.filter(item => !basics.includes(item) && !item.practice.retest_stage &&
    ['diagnostic', 'practice', 'variant'].includes(item.practice.purpose) &&
    (labels.has(item.id) || bank.includes(item))).sort((a, b) => a.practice.order - b.practice.order);
  const stageLabels = { diagnostic: '基础诊断', practice: '标准练习', variant: '进阶变式' };

  function progress(item, events) {
    const rows = events.filter(e => e.item_id === item.id);
    const prompt = { ...question(item), title: item.title, stage: item.practice.retest_stage,
      retest: item.practice.purpose === 'retest', firstAttempt: extras.includes(item),
      diagram: item.stem.figures?.length ? graphFor(byId.get(item.weeklyOf) ?? item) : undefined };
    if (!item.parts) return { ...prompt, ...feedback(item, rows) };
    const parts = prompt.parts.map(part => ({
      ...part, ...feedback(item.parts.find(p => p.id === part.id), rows.filter(e => e.part_id === part.id)),
    }));
    const done = parts.length && parts.every(p => p.result === 'ok');
    return { ...prompt, parts, result: done ? 'ok' : parts.some(p => p.result === 'wrong') ? 'wrong' : undefined,
      corrected: parts.some(p => p.corrected), help: rows.findLast(e => e.kind)?.kind };
  }

  function remainingDrills(group, events) {
    // 即时加练只要求做对，求助与订正不产生独立掌握证据。
    if (events.some(e => e.item_id === group.pair[1].id && e.grading === 'server' &&
        ['wrong', 'ok'].includes(e.result))) return [];
    // 独立加练可提供跨日证据，不给已有学档追加即时复测门槛。
    return group.evidence.filter(item => !item.practice.retest_stage && !item.practice.recovery && !events.some(e =>
      e.item_id === item.id && e.grading === 'server' && e.result === 'ok' && (!e.part_id || e.complete)))
      .sort((a, b) => a.practice.order - b.practice.order);
  }

  function plan(events, now, selected = groups) {
    const today = studyDate(now);
    return selected.map(group => {
      const { name, pair, reserved, recovery, evidence } = group;
      const { task, ...state } = masteryFor(evidence, events, today);
      const visible = reserved.filter(item => task?.item_id === item.id || events.some(e => e.item_id === item.id));
      const remaining = remainingDrills(group, events);
      const available = remaining.length ? [pair[0]] : pair;
      const questions = [...available, ...visible].map(item => progress(item, events));
      // 订正后推荐尚未作答或求助的加练。只打开题面后刷新仍可继续。
      const guided = state.level === 'guided' && questions[0].result === 'ok' && recovery.length > 0;
      const fresh = recovery.find(item => !events.some(e => e.item_id === item.id && e.kind !== 'start'));
      return { name, topic: pair[0].practice.topic, subject: subjects[pair[0].subject] ?? pair[0].subject,
        ...state, dueItem: task?.item_id ?? null, questions,
        ...(guided && { recoveryId: fresh?.id ?? null }),
        ...(remaining.length && { remaining: remaining.length, nextDrill: remaining[0].id }) };
    });
  }

  function weeklyRounds(events, date, enabled, opened) {
    const rounds = new Map();
    const started = new Set(events.filter(e => e.source === 'weekly').map(e => e.item_id));
    for (const id of opened) if (id.startsWith('weekly-')) started.add(id);
    if (!enabled && !started.size) return rounds;
    for (const event of events) {
      if (event.grading !== 'server' || event.result !== 'ok' || (event.part_id && !event.complete)) continue;
      const original = reviewable.get(event.weeklyOf ?? event.item_id);
      if (!original) continue;
      const due = studyDate(event.created_at, 7);
      const id = 'weekly-' + due + '-' + original.id;
      if (due > date || (!enabled && !started.has(id))) continue;
      rounds.set(id, { ...original, id, weeklyOf: original.id, weeklyDifficulty: original.practice.difficulty ?? 'standard' });
    }
    return rounds;
  }

  function drillQuestions(events, rounds) {
    return [...extras, ...rounds.values()].map(item => ({
      ...progress(item, events), topic: item.practice.topic, title: item.title, subject: subjects[item.subject],
      label: item.weeklyOf ? '一周复习' : labels.get(item.id) ?? (item.practice.skill ? stageLabels[item.practice.purpose] : '先修检查'),
      weeklyOf: item.weeklyOf,
      // 学档技能名只剥末尾来源尾注（旧 先修检查 / 新 纯原创），不动 practice.skill、title 与 provenance 署名。
      name: item.practice.skill ?? item.title.replace(/（原创(?:先修检查)?）$/, ''),
      graph: item.id === 'math-mt8b-ch23-002-formula-variant',
    }));
  }

  return { groups, originalGroups, tasks, extras, progress, plan, weeklyRounds, drillQuestions };
}

export function openedTasks(positions, date) {
  const opened = new Set();
  for (const mark of Object.values(positions?.marks ?? {})) {
    if (mark.id.startsWith('weekly-') || (mark.planned && studyDate(mark.at) === date)) opened.add(mark.id);
  }
  return opened;
}

export function plannedTasks(tasks, rounds) {
  return tasks.concat(Array.from(rounds.values(), item => ({
    name: item.practice.skill, subject: subjects[item.subject], questions: [item],
  })));
}

export function selectDaily({ date, settings, events, planned, pace, last, opened, rounds, display }) {
  const shown = last?.date === date ? last.before : last?.after ?? {};
  const { deferredSubjects = [], ...plan } = buildPlan({ tasks: planned, events, date, settings, pace, shown, opened });
  const assigned = new Set([...plan.items, ...plan.activeExtra, ...plan.completedExtra].map(row => row.id));
  for (const event of events) if (event.source === 'weekly') assigned.add(event.item_id);
  const selected = new Map([...rounds].filter(([id]) => assigned.has(id)));
  let update;
  if (display) {
    const after = { ...last?.after };
    const pending = plan.items.filter(row => !row.done && row.kind !== 'retest');
    if (pending.some(row => after[row.id] !== date)) {
      for (const row of pending) after[row.id] = date;
      update = { date, before: shown, after };
    }
  }
  return { update, plan, rounds: selected, deferredSubjects };
}
