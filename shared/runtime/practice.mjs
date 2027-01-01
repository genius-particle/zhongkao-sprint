import { evaluateAnswer, practiceAttempts } from './attempts.mjs';
import { requiredPart, itemProgress, resumeFor } from './player.mjs';
import { createTaskSelector, explain, openedTasks, plannedTasks, selectDaily, subjects } from './practice-tasks.mjs';
import { dailySnapshot, resumeQuestions, studySnapshot } from './study-snapshot.mjs';

import { createExplainer } from './explain.mjs';
import { createMathPapers } from '../../papers/math.mjs';
import { appendTime, studyTime } from '../../planner/time.mjs';
import { mergeMarks, pointSnapshot, readMarks, saveMark } from '../../planner/point-state.mjs';
import { trackParts } from '../../planner/parts.mjs';
import { buildKnowledge } from '../../planner/knowledge.mjs';
import { createSciencePapers, clearScienceRecords, listScienceRecords } from '../../papers/science.mjs';
import { paperEvidence } from '../../planner/proof.mjs';
import { buildCockpit } from '../../catalog/cockpit.mjs';
import { knowledgeDetail, lessonUpdate } from '../../planner/detail.mjs';
import { buildArchive } from '../../planner/archive.mjs';
import { fullMarks } from '../../planner/today.mjs';
import { studyDate } from '../../planner/mastery.mjs';
import { planGoal } from '../../planner/feedback.mjs';
import { readLegacyArchive, readLegacyReleases, listLegacyUsers, clearLegacyArchive, legacySummary } from '../../planner/archive-upgrade.mjs';
import { createLessonRuntime } from '../lessons/lesson-runtime.mjs';

function validSettings(value) {
  if (!value || ![20, 40, 60].includes(value.budget) ||
      Object.keys(value).some(key => !['budget', 'goals', 'weekly'].includes(key)) ||
      ('weekly' in value && typeof value.weekly !== 'boolean')) return false;
  const { goals } = value;
  if (!goals || typeof goals !== 'object' || Array.isArray(goals)) return false;
  return Object.entries(goals).every(([subject, scores]) => {
    if (!Object.hasOwn(fullMarks, subject) || !scores || typeof scores !== 'object' || Array.isArray(scores)) return false;
    return Object.entries(scores).every(([key, score]) =>
      ['recent', 'target'].includes(key) && Number.isFinite(score) && score >= 0 && score <= fullMarks[subject]);
  });
}

/** @typedef {{get(id: string): any, set(id: string, value: unknown): void, delete(id: string): void}} PracticeStore */

/**
 * @param {object} options
 * @param {object[]} options.items
 * @param {PracticeStore} options.store
 * @param {object[]} options.drills
 * @param {object[]} options.bank
 * @param {(item: any) => unknown} options.graphFor
 * @param {object | null} [options.stagedLessons]
 * @param {() => Date} [options.clock]
 * @param {object} [options.explanation]
 */
export function assemblePractice({ items, store, drills, bank, graphFor, stagedLessons, clock, explanation }) {
  return createPractice(items, store, clock, drills, bank, graphFor, explanation, stagedLessons);
}

/**
 * @param {object[]} items
 * @param {PracticeStore} [store]
 * @param {() => Date} [clock]
 * @param {object[]} [drills]
 * @param {object[]} [bank]
 * @param {(item: any) => unknown} [graphFor]
 * @param {object} [explanation]
 * @param {object | null} [legacyLessons]
 */
export function createPractice(items, store = new Map(), clock = () => new Date(), drills = [], bank = [], graphFor = () => undefined, explanation = {}, legacyLessons = null) {
  const explainQuestion = createExplainer(explanation);
  const lessonRuntime = createLessonRuntime({ lessons: legacyLessons, store, clock });
  const allItems = [...items, ...drills, ...bank];
  const byId = new Map(allItems.map(item => [item.id, item]));
  if (byId.size !== allItems.length) throw new Error('题库有重复题号');
  const legacy = new Set(items.map(item => item.id));
  const { groups, originalGroups, tasks, extras, progress, plan, weeklyRounds, drillQuestions } =
    createTaskSelector({ allItems, byId, legacy, bank, graphFor });

  function paperEvidenceOf(user) {
    // papers/<user> 只由服务端可信数据源写入（syncPapers），学档事件与作答请求碰不到它。
    return paperEvidence(store.get('papers/' + user), byId);
  }

  function browsedOf(user) {
    const marks = store.get('position/' + user)?.marks;
    return marks ? Object.keys(marks).filter(id => byId.has(id) || String(id).startsWith('weekly-'))
      : [];
  }

  function today(user) {
    return user ? plan(store.get(user) ?? [], clock().toISOString(), originalGroups) : tasks;
  }

  function schedule(user, events, now, tasks, display = false) {
    const date = studyDate(now);
    const { history = [], ...settings } = store.get('settings/' + user) ?? { budget: 40, goals: {} };
    const opened = openedTasks(store.get('position/' + user), date);
    const rounds = weeklyRounds(events, date, settings.weekly, opened);
    const planned = plannedTasks(tasks, rounds);
    const { pace, ...time } = studyTime(store.get('time/' + user) ?? [], events, planned, date);
    const key = 'shown/' + user;
    const last = store.get(key);
    const { update, ...selection } = selectDaily({
      date, settings, events, planned, pace, last, opened, rounds, display,
    });
    // 展示计划时先记下待完成题目，再汇总预算和学档。仅查阅存档时不写展示记录。
    if (update) store.set(key, update);
    return dailySnapshot({ date, settings, history, time, ...selection });
  }

  function revision(user) {
    return store.get('revision/' + user) ?? 0;
  }

  function study(user, display = true) {
    const now = clock().toISOString();
    const events = store.get(user) ?? [];
    const planned = plan(events, now);
    const { rounds, ...daily } = schedule(user, events, now, planned, display);
    const { date } = daily;
    const questions = drillQuestions(events, rounds);
    const { tasks, drills, resume } = resumeQuestions(planned, questions, store.get('position/' + user));
    // K09 真题证据按账户从可信服务端数据源注入；K07 仅浏览记录取自 position.marks 的题号。
    const knowledge = { ...buildKnowledge({ items: allItems, events,
      paperEvidence: paperEvidenceOf(user), browsed: [...browsedOf(user)] }),
      lessons: store.get('lessons/' + user) ?? {} };
    const goal = store.get('goal/' + user)?.[date] ?? null;
    // A01–A05 学档聚合只算一次：三科年卷判分/自评的学习日与 streak 作为唯一口径回传反馈，
    // 避免两处各算一套（浏览、时长、标记不计；自评与旧成绩不进当版掌握与预算达标）。
    const archive = buildArchive({ tasks, drills, events, date, ...(user && {
      user,
      math: store.get('solve/' + user) ?? {},
      activityTimes: attempts.activityTimes(user),
      science: listScienceRecords(store, user),
      evidence: store.get('papers/' + user)?.papers ?? [],
      points: readMarks(store, user),
      topics: knowledge.topics,
      versions: new Map(allItems.map(item => [item.id, item.v])),
      lessons: store.get('lesson-events/' + user) ?? [],
      exams: [...lessonRuntime.examProgress(user).values()],
      legacy: user ? legacySummary(readLegacyArchive(store, user)) : null,
      time: { todaySeconds: daily.time.todaySeconds, totalSeconds: daily.time.totalSeconds } }) });
    return studySnapshot({ revision: revision(user), daily, tasks, drills, resume, knowledge, archive, events, groups, goal });
  }

  function saveSettings(user, input) {
    if (!user || !validSettings(input)) return null;
    const key = 'settings/' + user;
    const { budget: from = 40, history = [] } = store.get(key) ?? {};
    const at = clock().toISOString();
    // 换设置前后各按当刻计划检查一次首达：下调预算揭露的既有完成也要以真实当刻落档。
    recordGoal(user, at);
    if (input.budget === from) {
      store.set(key, { ...input, history });
    } else {
      const events = store.get(user) ?? [];
      const before = schedule(user, events, at, plan(events, at)).plan;
      const date = studyDate(at);
      const started = openedTasks(store.get('position/' + user), date);
      for (const event of events) if (studyDate(event.created_at) === date) started.add(event.item_id);
      const completed = before.items.filter(row => row.done && row.kind !== 'review').map(row => row.id);
      const active = before.items.filter(row => !row.done && started.has(row.id)).map(row => row.id);
      store.set(key, { ...input, history: [...history, { at, from, to: input.budget, completed, active }] });
    }
    recordGoal(user, at);
    return study(user);
  }

  function visibleItem(user, id) {
    if (user && typeof id === 'string' && id.startsWith('weekly-')) {
      const events = store.get(user) ?? [];
      const now = clock().toISOString();
      return schedule(user, events, now, plan(events, now)).rounds.get(id);
    }
    const item = byId.get(id);
    if (!user || !item) return null;
    if (extras.includes(item)) return item;
    const group = groups.find(g => g.pair.includes(item) || g.reserved.includes(item));
    if (!group) return null;
    const events = store.get(user) ?? [];
    const [task] = plan(events, clock().toISOString(), [group]);
    if (!task.questions.some(q => q.id === id)) return null;
    return item;
  }

  const partTracker = trackParts(store);

  function position(user, input) {
    const item = visibleItem(user, input?.id);
    if (!item) return null;
    const { id, partId, step = 0 } = input;
    const events = store.get(user) ?? [];
    const q = progress(item, events);
    const prompt = q.parts ? q.parts.find(p => p.id === partId) ?? q.panels.find(p => p.id === partId) : partId === undefined && q;
    if (!prompt || !Number.isInteger(step) || step < 0 || step > (prompt.help === 'step' ? prompt.steps.length : 0)) return null;
    const mark = { id, partId, step, at: clock().toISOString() };
    const key = 'position/' + user;
    const prior = store.get(key);
    const marks = prior?.marks ?? (prior ? { [prior.id]: prior } : {});
    const row = { item_id: id, part_id: partId ?? 'p1', kind: step ? 'step' : 'start', step_no: step, created_at: mark.at };
    const repeated = prior?.id === id && prior.partId === partId && prior.step === step;
    const positions = repeated ? prior.events?.slice(1) : prior?.events;
    const planned = !item.weeklyOf && !extras.includes(item) &&
      ((marks[id]?.planned && studyDate(marks[id].at) === studyDate(mark.at)) ||
       schedule(user, events, mark.at, plan(events, mark.at)).plan.items.some(task => task.id === id && !task.done));
    store.set(key, { ...mark, marks: { ...marks, [id]: { ...mark, planned } }, events: [row, ...(positions ?? [])].slice(0, 50) });
    if (item.practice.purpose !== 'retest' && (!q.parts || q.parts.includes(prompt))) {
      partTracker.enter(user, id, partId, step > 0 && step === prompt.steps.length);
    }
    return { ...mark, title: item.title, label: partId ? prompt.label : undefined };
  }

  function detail(user, id, onlyProgress) {
    const item = visibleItem(user, id);
    if (!item) return null;
    const rows = (store.get(user) ?? []).filter(e => e.item_id === id);
    const question = progress(item, rows);
    const positions = store.get('position/' + user);
    question.resume = resumeFor(question, positions?.marks?.[id] ?? positions);
    const state = itemProgress(question, rows, positions);
    return onlyProgress ? state : { ...question, item_id: id, version: item.v, subject: subjects[item.subject], progress: state };
  }

  function event(user, id, input) {
    const item = visibleItem(user, id);
    if (!item || !input || Object.keys(input).some(k => !['kind', 'part_id', 'step_no'].includes(k))) return null;
    const partId = !item.parts && input.part_id === 'p1' ? undefined : input.part_id;
    const { kind, step_no: step } = input;
    if (kind === 'start' && step === undefined) return position(user, { id, partId });
    if (kind === 'step' && step > 0) return position(user, { id, partId, step });
    if (['hint', 'answer'].includes(kind) && step === undefined) return submit(user, { id, partId }, kind);
    return null;
  }

  function time(user, input) {
    if (!visibleItem(user, input?.id)) return null;
    const key = 'time/' + user;
    const rows = appendTime(store.get(key) ?? [], input, clock().getTime());
    if (!rows) return null;
    store.set(key, rows);
    const date = studyDate(clock().toISOString());
    const { todaySeconds, totalSeconds } = studyTime(rows, [], [], date);
    return { todaySeconds, totalSeconds };
  }

  async function explainAttempt(user, input) {
    const item = visibleItem(user, input?.id);
    if (!item || Object.keys(input).some(k => !['id', 'partId', 'attemptId', 'mode'].includes(k))) return null;
    const { mode, partId, attemptId } = input;
    if (!['hint', 'step'].includes(mode)) return null;
    const part = item.parts?.find(p => p.id === partId);
    if (item.parts ? !part || !requiredPart(part) : partId !== undefined) return null;
    const history = () => (store.get(user) ?? []).filter(e => e.item_id === item.id && e.part_id === partId);
    const rows = history();
    const attempt = rows.findLast(e => e.result);
    if (!attempt && extras.includes(item)) return null;
    if (mode === 'step' ? attempt?.grading !== 'server' || attempt.id !== attemptId ||
      attempt.version !== undefined && attempt.version !== item.v : attempt || attemptId !== undefined) return null;
    const prior = rows.at(-1);
    if (prior?.kind === mode) return prior.explanation ?? { source: 'standard', steps: explain(part ?? item, mode) };
    if (mode === 'step' && locked(item, part, store.get(user) ?? [])) return null;
    const before = revision(user);
    const output = await explainQuestion({ item, part, attempt, mode });
    if (before !== revision(user) || history().at(-1)?.id !== prior?.id) return null;
    return submit(user, input, mode, output) && output;
  }

  function locked(item, part, events) {
    return part && item.parts.slice(0, item.parts.indexOf(part)).some(p => requiredPart(p) &&
      !events.some(e => e.item_id === item.id && e.part_id === p.id && e.result === 'ok'));
  }

  const attempts = practiceAttempts(store, clock, visibleItem, submit, detail);

  // 用户加北京时间学习日的首次非空清单完成：最后一题提交或调整预算揭露完成时，
  // 都以真实当刻持久化当时的预算与题数；按学习日保留历史便于联验，同日不重复，
  // 读取不落档，重启与扩预算都不改首次值。
  function recordGoal(user, now) {
    const events = store.get(user) ?? [];
    const daily = schedule(user, events, now, plan(events, now));
    const saved = store.get('goal/' + user) ?? {};
    if (saved[daily.date]) return;
    const { total, reached } = planGoal(daily.plan);
    if (!reached) return;
    store.set('goal/' + user, { ...saved, [daily.date]: { at: now, minutes: daily.settings.budget, total } });
  }

  function submit(user, input, kind, output) {
    const now = clock().toISOString();
    const events = user ? store.get(user) ?? [] : [];
    const item = user ? visibleItem(user, input?.id)
      : legacy.has(input?.id) && byId.get(input.id).practice.purpose === 'practice' && byId.get(input.id);
    if (!item) return null;
    const extra = extras.includes(item);
    const part = item.parts?.find(p => p.id === input.partId);
    if (item.parts ? !part || !requiredPart(part) : input.partId !== undefined) return null;
    const target = part ?? item;
    const { topic, skill, purpose, retest_stage } = item.practice;
    const base = { id: revision(user) + events.length + 1, item_id: item.id, version: item.v, topic, skill, created_at: now,
      ...(part && { part_id: part.id }),
      ...(item.weeklyOf && { weeklyOf: item.weeklyOf }),
      source: item.weeklyOf ? 'weekly' : extra ? (skill ? 'drill' : 'prerequisite') : retest_stage ?? purpose };
    const previous = events.filter(e => e.item_id === item.id && e.part_id === part?.id);
    function record(fields) {
      if (!extra) {
        const daily = schedule(user, events, now, plan(events, now));
        base.planBudget = daily.settings.budget;
        base.planSource = daily.plan.items.some(q => q.id === item.id) ? 'planned' : 'extra';
      }
      store.set(user, [...events, { ...base, ...fields }]);
      if (fields.result === 'ok') recordGoal(user, now);
      if (!retest_stage && purpose !== 'retest' && (fields.result === 'ok' || fields.kind === 'answer')) {
        partTracker.finish(user, item.id, part?.id);
      }
    }
    if (kind) {
      if (!user || !['hint', 'answer', 'step'].includes(kind)) return null;
      // 后问的演算可能引用前问结果。可自由作答，前问完成后再给解答。
      if (kind !== 'hint' && locked(item, part, events)) return null;
      if ((extra || kind === 'step') && !previous.some(e => e.result)) return null;
      if (previous.at(-1)?.kind !== kind) record({ kind, ...(output?.source === 'fixture' && { explanation: output }) });
      return { steps: explain(target, kind) };
    }

    const { given, requestId } = input;
    if (requestId !== undefined) {
      if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId)) return null;
      if (attempts.used(user, requestId)) return null;
      const saved = events.find(e => e.requestId === requestId);
      if (saved) return saved.item_id === item.id && saved.part_id === part?.id && saved.given === given ? { result: saved.result } : null;
    }
    const checked = evaluateAnswer(part ? { ...item.shared, ...part.model } : item.model, given);
    if (!checked) return null;
    const { result } = checked;
    if (!user) return { result, steps: result === 'unreadable' ? [] : explain(target, 'step') };
    const last = previous.findLast(e => e.result);
    if (last?.result === 'ok' && given !== last.given) return null;
    const repeated = !requestId && last?.given === given && previous.at(-1) === last &&
      studyDate(last.created_at) === studyDate(now);
    if (result !== 'unreadable' && last?.result !== 'ok' && !repeated) {
      if (part) {
        base.complete = result === 'ok' && item.parts.every(p => !requiredPart(p) || p === part ||
          events.some(e => e.item_id === item.id && e.part_id === p.id && e.result === 'ok'));
      }
      const assisted = input.assisted === true || previous.some(e => e.kind);
      record({ requestId, given, result, grading: 'server', grader: 'shared-grade-kernel', ...(assisted && { assisted }) });
    }
    return { result };
  }

  return { tasks, today, study, revision, saveSettings, position, detail, event, time, explainAttempt, grade: (input, user) => submit(user, input),
    lessons: lessonRuntime,
    ordinaryItems(user) {
      const events = store.get(user) ?? [];
      return allItems.filter(item => item.practice.purpose !== 'retest' && visibleItem(user, item.id))
        .map(item => {
          const ids = item.parts?.filter(requiredPart).map(part => part.id) ?? ['p1'];
          const rows = events.filter(e => e.item_id === item.id && e.grading === 'server'
            && ['ok', 'wrong'].includes(e.result));
          const answered = ids.filter(id => rows.some(row => (row.part_id ?? 'p1') === id));
          return { item_id: item.id, title: item.title, subject: item.subject,
            part_count: ids.length, answered_count: answered.length };
        });
    },
    sciencePaper(catalog, user, method, path, input) {
      return createSciencePapers(store, catalog, clock)(user, method, path, input);
    },
    attempts, syncParts: partTracker.sync,
    // 可信服务端数据源注入真实年卷证据；行内题号命中本仓原创/专项题目时拒绝注入。
    syncPapers(user, input) {
      if (!user) return null;
      const evidence = paperEvidence(input, byId);
      if (!evidence) return null;
      store.set('papers/' + user, evidence);
      return evidence;
    },
    cockpit(user, map, papers) {
      const now = clock().toISOString();
      const activities = plan(store.get(user) ?? [], now).filter(t => t.subject === map.subject_id);
      return buildCockpit(map, papers, studyDate(now), readMarks(store, user).points, activities);
    },
    pointState(user) {
      return pointSnapshot(readMarks(store, user), clock().toISOString());
    },
    mark(user, catalog, input) {
      return saveMark(store, user, catalog, input, clock().toISOString());
    },
    mergeMarks(user, catalog, input) {
      return mergeMarks(store, user, catalog, input, clock().getTime());
    },
    knowledge(user, catalog, topic) {
      return knowledgeDetail(catalog, topic, study(user, false), store.get(user) ?? []);
    },
    // H29 v1 快照只存本人：已验证合法 JSON 的原文本原样保存（避免大数精度丢失），
    // 不参与判分与真实学情，body.user_id 对存储主体无影响；缺档看存储行而非真值。
    saveProfile(user, raw) {
      if (!user || typeof raw !== 'string') return null;
      store.set('profile/' + user, { schema_v: 'v1', payload: raw, created_at: clock().toISOString() });
      return { ok: true };
    },
    hasProfile(user) {
      return Boolean(store.get('profile/' + user));
    },
    profileSnapshot(user) {
      const snapshot = store.get('profile/' + user);
      return snapshot ? snapshot.payload : null;
    },
    legacyArchive: user => (user ? readLegacyArchive(store, user) : null),
    legacyContentReleases: () => readLegacyReleases(store),
    legacyUsers: () => listLegacyUsers(store),
    lesson(user, input) {
      const key = 'lessons/' + user;
      const records = store.get(key) ?? {};
      const at = clock().toISOString();
      const next = lessonUpdate(records, input, at);
      if (next) {
        store.set(key, { ...records, [input.topic]: next });
        // A04 课件动态：按用户保留 start/step/help/complete 历史，供学档合并（浏览不计学习日）。
        const events = store.get('lesson-events/' + user) ?? [];
        store.set('lesson-events/' + user, [...events,
          { at, topic: input.topic, kind: input.kind, step: input.step }]);
      }
      return next;
    },
    help: (input, user) => input?.kind ? submit(user, input, input.kind) : null,
    mathPaper(catalog, user, method, path, input) {
      return createMathPapers(store, catalog, clock)(user, method, path, input);
    },
    reset(user) {
      lessonRuntime.reset(user);
      clearScienceRecords(store, user);
      store.delete('solve/' + user);
      attempts.reset(user);
      const saved = store.get('settings/' + user);
      if (saved?.history) store.set('settings/' + user, { ...saved, history: [] });
      partTracker.reset(user);
      store.set('revision/' + user, revision(user) + (store.get(user)?.length ?? 0) + 1);
      store.delete(user);
      store.delete('shown/' + user);
      store.delete('position/' + user);
      store.delete('time/' + user);
      store.delete('states/' + user);
      store.delete('lessons/' + user);
      // 课件事件历史与 v1 快照同属学档，重置一并清除，身份键不在此碰。
      store.delete('lesson-events/' + user);
      store.delete('profile/' + user);
      // 服务端注入的真题证据属于学档，重置一并清除，避免旧证据残留。
      store.delete('papers/' + user);
      store.delete('goal/' + user);
      clearLegacyArchive(store, user);
    } };
}
