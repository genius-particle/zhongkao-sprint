// 课片的服务端多用户运行态：所有解锁由服务端作答/求助记录决定，绝不采信客户端解锁列表。
// 记录按 user + 原ID + 原字节 SHA 摘要 + 分问隔离，不与样例成绩或原创掌握合并；reset 一并清除。
import paperPractice from '../../catalog/paper-practice.json' with { type: 'json' };
const USER_KEY_PREFIX = 'lessonRuntime/';
const HELP_MODES = new Set(['step', 'all', 'answer']);

export class LessonRuntimeError extends Error {
  constructor(status, code) {
    super(code);
    this.name = 'LessonRuntimeError';
    this.status = status;
    this.code = code;
  }
}

const emptyRec = sha256 => ({ sha256, parts: {}, position: null, positions: {}, completionEvents: [] });

function blankPart(totalSteps) {
  return {
    attempts: [], lastGiven: null, lastResult: null, solved: false, independentOk: false,
    helped: false, answerRevealed: false, unlockedSteps: 0, totalSteps, viewedComplete: false,
  };
}

export function createLessonRuntime({ lessons, store, clock = () => new Date() }) {
  const enabled = Boolean(lessons && lessons.stats().activeCount > 0);
  const userKey = user => USER_KEY_PREFIX + user;

  function readUser(user) {
    return store.get(userKey(user)) ?? { records: {} };
  }
  function writeUser(user, data) {
    store.set(userKey(user), data);
  }

  function partMeta(id, partKey) {
    const view = lessons?.clientQuestion(id);
    if (!view) return null;
    const part = view.parts.find(p => p.id === partKey);
    return part ? { view, part } : null;
  }

  function requireActive(user, id) {
    if (!user || typeof user !== 'string') throw new LessonRuntimeError(401, 'unauthenticated');
    if (!enabled) throw new LessonRuntimeError(404, 'lessons-unavailable');
    const s = lessons.summaryById(id);
    if (!s) throw new LessonRuntimeError(404, 'lesson-not-found');
    return s;
  }

  function ensureRec(user, id, sha256) {
    const data = readUser(user);
    const key = id + '@' + sha256;
    if (!data.records[key] || data.records[key].sha256 !== sha256) {
      data.records[key] = emptyRec(sha256);
    }
    return { data, rec: data.records[key], key };
  }

  function partState(rec, part) {
    if (!rec.parts[part.id]) rec.parts[part.id] = blankPart(part.totalSteps);
    return rec.parts[part.id];
  }

  function recordCompletionEvent(rec, partKey, at) {
    rec.completionEvents.push({ partKey, at, event: 'cw:complete' });
    if (rec.completionEvents.length > 100) rec.completionEvents = rec.completionEvents.slice(-100);
  }

  // 只查该学档留下记录的题，按当前内容版本匹配。年卷和学档共用同一份白名单摘要。
  function examProgress(user) {
    const rows = new Map();
    if (!enabled || !user) return rows;
    const { records } = readUser(user);
    // 学档归并按时间稳定排序。同毫秒先列最后提交的题，旧档无序号时退回建档倒序。
    const keys = Object.keys(records).reverse().sort((a, b) =>
      (records[b].submitOrder ?? 0) - (records[a].submitOrder ?? 0));
    for (const key of keys) {
      const [id] = key.split('@');
      const view = lessons.examShape(id);
      if (!view || key !== id + '@' + view.progressKey) continue;
      const rec = records[key];
      const required = view.parts.filter(part => part.required);
      const attempted = required.filter(part => rec.parts[part.id]?.attempts?.length);
      const submitted = view.parts.filter(part => part.answerable && rec.parts[part.id]?.attempts?.length);
      if (!submitted.length) continue;
      const latest = submitted.map(part => rec.parts[part.id].attempts.at(-1).at).sort().at(-1);
      const focus = view.parts.find(part => part.id === rec.position?.partKey) ?? submitted.at(-1);
      const [subject, year, number] = view.slot.split('/');
      rows.set(view.slot, {
        kind: 'exam', subject, year: Number(year), number: Number(number), at: latest,
        progress: {
          partId: focus.id, label: focus.label, required: required.length, answered: attempted.length,
          solved: required.filter(part => rec.parts[part.id]?.solved).length,
          helped: view.parts.some(part => part.answerable && rec.parts[part.id]?.helped),
          pending: submitted.filter(part => rec.parts[part.id].lastResult === 'pending').length,
        },
      });
    }
    return rows;
  }

  function viewFor(user, id) {
    if (!user || !enabled) return null;
    const base = lessons.clientQuestion(id);
    if (!base) return null;
    const data = readUser(user);
    const rec = data.records[id + '@' + (base.progressKey || base.sourceSha256)];
    const unlocked = [], stepLimits = {}, revealAnswers = [];
    const stateParts = {};
    let doneCount = 0, manualReviewCount = 0, pendingCount = 0;
    for (const part of base.parts) {
      const p = rec?.parts?.[part.id];
      const totalSteps = part.totalSteps;
      const unlockedSteps = Math.max(0, Math.min(totalSteps, p?.unlockedSteps ?? 0));
      if (unlockedSteps > 0) { unlocked.push(part.id); stepLimits[part.id] = unlockedSteps; }
      const answerRevealed = part.hasReferenceAnswer && Boolean(p?.answerRevealed || (p?.solved && unlockedSteps > 0));
      if (answerRevealed) revealAnswers.push(part.id);
      if (part.mode === 'manual-review') {
        manualReviewCount++;
        if (p?.lastResult === 'pending') pendingCount++;
      } else if (p?.solved) doneCount++;
      stateParts[part.id] = {
        lastResult: p?.lastResult ?? null,
        lastGiven: p?.lastGiven ?? null,
        solved: Boolean(p?.solved),
        // 旧记录也保留作答与解锁状态，待核期间不展示为独立证据。
        independentOk: !part.disputedCondition && Boolean(p?.independentOk),
        helped: Boolean(p?.helped),
        answerRevealed,
        unlockedSteps, totalSteps, attempts: p?.attempts?.length ?? 0,
        viewedComplete: Boolean(p?.viewedComplete),
        history: (p?.attempts ?? []).slice(-20).map(a => ({
          at: a.at, given: a.given, result: a.result, assisted: Boolean(a.assisted), sha256: a.sha256,
        })),
      };
    }
    const full = lessons.clientQuestion(id, { unlocked, stepLimits, revealAnswers });
    // 标识该题位在驾驶舱/样例接口是否真有自编样例；独立页据此避免把仅含徽标的返回值当样例题面。
    const paperSample = Boolean(base.slot && typeof paperPractice[base.slot]?.title === 'string' && paperPractice[base.slot].title.trim());
    return {
      ...full,
      paperSample,
      revision: store.get('revision/' + user) ?? 0,
      position: rec?.position ?? null,
      positions: Object.fromEntries(Object.entries(rec?.positions ?? {}).map(([k, v]) => [k, { step: v.step }])),
      doneCount, requiredCount: base.parts.filter(p => p.required).length,
      ...(manualReviewCount ? { manualReviewCount, pendingCount } : {}),
      explainOnlyCount: base.parts.filter(p => !p.answerable).length,
      completionEventCount: rec?.completionEvents?.length ?? 0,
      state: stateParts,
      scoreMigrationBySlot: false, masteryCounted: false,
    };
  }

  function viewWithNotice(user, id, notice) {
    return { ...viewFor(user, id), ...(notice ? { notice } : {}) };
  }

  function submit(user, id, input) {
    const summary = requireActive(user, id);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new LessonRuntimeError(400, 'bad-body');
    const { partKey, given } = input;
    const meta = partMeta(id, partKey);
    if (!meta) throw new LessonRuntimeError(404, 'part-not-found');
    if (!meta.part.answerable) throw new LessonRuntimeError(400, 'part-not-submittable');
    if (typeof given !== 'string' || given.length > 1024) throw new LessonRuntimeError(400, 'bad-given');
    if (!given.trim()) return { view: viewWithNotice(user, id, '请先填写作答再提交') };

    const graded = lessons.grade(id, partKey, given);
    if (!graded || graded.result === 'unreadable') {
      if (meta.part.mode === 'wiring') {
        return { view: viewWithNotice(user, id, '请按要求完成接线，检查端点、重复线及所需的划叉和短答。') };
      }
      if (meta.part.mode === 'manual-review') {
        return { view: viewWithNotice(user, id, '请写下具体建议，不能只填标点或完成声明。') };
      }
      return { view: viewWithNotice(user, id, '作答格式未能识别，请检查写法后再提交') };
    }
    const progressKey = meta.view.progressKey || summary.sourceSha256;
    const now = clock().toISOString();
    const { data, rec } = ensureRec(user, id, progressKey);
    const p = partState(rec, meta.part);
    data.submitOrder = (data.submitOrder ?? 0) + 1;
    rec.submitOrder = data.submitOrder;
    const assisted = Boolean(p.helped);
    p.attempts.push({
      id: (p.attempts.at(-1)?.id ?? 0) + 1, at: now, given: given.slice(0, 1024),
      result: graded.result, assisted, source: 'legacy-lesson', sha256: summary.sourceSha256, progressKey,
    });
    if (p.attempts.length > 50) p.attempts = p.attempts.slice(-50);
    p.lastGiven = given.slice(0, 1024);
    p.lastResult = graded.result;
    if (graded.result === 'ok') {
      const wasDone = p.solved;
      p.solved = true;
      p.unlockedSteps = meta.part.totalSteps;
      p.answerRevealed = meta.part.hasReferenceAnswer;
      if (!assisted && !meta.part.disputedCondition) p.independentOk = true;
      if (!wasDone) recordCompletionEvent(rec, partKey, now);
    }
    const keepStep = rec.positions?.[partKey]?.step ?? 0;
    rec.position = { partKey, step: Math.min(keepStep, Math.max(0, p.unlockedSteps - 1)), at: now };
    rec.positions = { ...(rec.positions || {}), [partKey]: { step: rec.position.step, at: now } };
    writeUser(user, data);
    return { view: viewFor(user, id) };
  }

  function help(user, id, input) {
    const summary = requireActive(user, id);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new LessonRuntimeError(400, 'bad-body');
    const { partKey, mode } = input;
    if (!HELP_MODES.has(mode)) throw new LessonRuntimeError(400, 'bad-help-mode');
    const meta = partMeta(id, partKey);
    if (!meta) throw new LessonRuntimeError(404, 'part-not-found');
    if (mode === 'answer' && !meta.part.hasReferenceAnswer) {
      throw new LessonRuntimeError(400, 'reference-unavailable');
    }
    if ((mode === 'step' || mode === 'all') && meta.part.totalSteps === 0) {
      throw new LessonRuntimeError(400, 'steps-unavailable');
    }
    const now = clock().toISOString();
    const nowKey = (lessons.clientQuestion(id)?.progressKey || summary.sourceSha256);
    const { data, rec } = ensureRec(user, id, nowKey);
    const p = partState(rec, meta.part);
    p.helped = true;
    if (mode === 'step') {
      p.unlockedSteps = Math.min(meta.part.totalSteps, p.unlockedSteps + 1);
    } else if (mode === 'all') {
      p.unlockedSteps = meta.part.totalSteps;
    } else if (mode === 'answer') {
      p.answerRevealed = true;
    }
    if (!meta.part.answerable && p.unlockedSteps >= meta.part.totalSteps && meta.part.totalSteps > 0 && !p.viewedComplete) {
      p.viewedComplete = true;
      recordCompletionEvent(rec, partKey, now);
    }
    const stepNow = mode === 'step' ? Math.max(0, p.unlockedSteps - 1) : Math.max(0, (rec.positions?.[partKey]?.step ?? 0));
    const clampedNow = Math.min(stepNow, Math.max(0, p.unlockedSteps - 1));
    rec.position = { partKey, step: clampedNow, at: now };
    rec.positions = { ...(rec.positions || {}), [partKey]: { step: clampedNow, at: now } };
    writeUser(user, data);
    return { view: viewFor(user, id) };
  }

  function savePosition(user, id, input) {
    const summary = requireActive(user, id);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new LessonRuntimeError(400, 'bad-body');
    const { partKey, step } = input;
    const meta = partMeta(id, partKey);
    if (!meta || !Number.isInteger(step) || step < 0) throw new LessonRuntimeError(400, 'bad-position');
    const now = clock().toISOString();
    const nowKey = (lessons.clientQuestion(id)?.progressKey || summary.sourceSha256);
    const { data, rec } = ensureRec(user, id, nowKey);
    const p = partState(rec, meta.part);
    const maxStep = Math.max(0, p.unlockedSteps - 1);
    const clamped = Math.min(step, maxStep);
    rec.position = { partKey, step: clamped, at: now };
    rec.positions = { ...(rec.positions || {}), [partKey]: { step: clamped, at: now } };
    if (!meta.part.answerable && step === meta.part.totalSteps - 1 && p.unlockedSteps >= meta.part.totalSteps && !p.viewedComplete) {
      p.viewedComplete = true;
      recordCompletionEvent(rec, partKey, now);
    }
    writeUser(user, data);
    return { view: viewFor(user, id) };
  }

  function stepFrame(user, id, partKey, stepIndex) {
    if (!enabled || !user) return null;
    const view = viewFor(user, id);
    if (!view?.parts.some(p => p.id === partKey)) return null;
    const pState = view.state[partKey];
    return lessons.clientStepFrame(id, partKey, stepIndex, {
      unlocked: pState.unlockedSteps > 0 ? [partKey] : [],
      stepLimits: { [partKey]: pState.unlockedSteps },
    });
  }

  return {
    get enabled() { return enabled; },
    viewFor,
    submit,
    help,
    savePosition,
    stepFrame,
    preview(user, id, partKey, input = {}) {
      requireActive(user, id);
      const opts = input && typeof input === 'object' ? input : {};
      // 可选带 step：走 stepFrame 同一服务端解锁与互动标记校验，再按当前步重算；
      // 无分数、进度与 revision 副作用，纯只读预览。
      if (opts.step !== undefined) {
        const base = this.stepFrame(user, id, partKey, opts.step);
        if (!base?.interactive) return null;
        return lessons.clientStepBoardPreview(id, partKey, opts.step, { changes: opts.changes ?? {} });
      }
      return lessons.clientBoardPreview(id, partKey, {
        changes: opts.changes ?? {}, dragMove: opts.dragMove ?? null, pens: opts.pens ?? null,
      });
    },
    getAsset(assetRef) {
      return enabled ? lessons.getAssetByRef(assetRef) : null;
    },
    examProgress,
    slotSummary(slot) {
      if (!enabled || typeof slot !== 'string') return null;
      const found = lessons.lookupSlot(slot);
      return found.status === 'found' ? found.items[0] : null;
    },
    slotBadge(slot, progress) {
      const s = this.slotSummary(slot);
      if (!s) return null;
      return { id: s.id, ...(s.originalExam ? { originalExam: true } : {}),
        ...(progress?.has(slot) && { progress: progress.get(slot).progress }),
        sourceShort: s.sourceShort, exactTranscript: s.exactTranscript, flagLabels: s.flagLabels };
    },
    listSummaries() {
      return enabled ? lessons.listActiveSummaries() : [];
    },
    reset(user) {
      if (user) store.delete(userKey(user));
    },
  };
}
