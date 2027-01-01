import paperPractice from '../../catalog/paper-practice.json' with { type: 'json' };
import { reply } from './http-reply.mjs';

export function handleMathPaper(practice, catalog, user, method, path, body) {
  const result = practice.mathPaper(catalog, user, method, path, body);
  if (!result) return reply(404);
  let data = result.data;
  if (method === 'GET' && result.status === 200 && practice.lessons?.enabled) {
    const detailM = /^\/api\/me\/solve\/(\d{4})\/(\d+)$/.exec(path);
    const yearM = /^\/api\/me\/solve\/(\d{4})$/.exec(path);
    if (detailM) {
      const badge = practice.lessons.slotBadge('math/' + detailM[1] + '/' + detailM[2]);
      if (badge) data = { ...data, legacyLesson: badge };
    } else if (yearM && Array.isArray(data?.slots)) {
      const progress = practice.lessons.examProgress(user);
      data = { ...data, slots: data.slots.map(s => {
        const badge = practice.lessons.slotBadge('math/' + yearM[1] + '/' + s.number, progress);
        return badge ? { ...s, legacyLesson: badge } : s;
      }) };
    }
  }
  return reply(result.status, data);
}

export function handlePaperSample(practice, catalog, user, paper) {
  const [, subject, year, n, reveal] = paper;
  const slot = catalog.papers[subject]?.find(p => p.year === Number(year))?.slots.find(q => q.number === Number(n));
  if (!slot) return reply(404);
  const sample = paperPractice[[subject, year, n].join('/')];
  const badge = practice.lessons?.slotBadge?.(subject + '/' + year + '/' + n) ?? null;
  if (!slot.sample || !sample) {
    // 有原解析但缺自编样例的题位返回真实来源徽标，不伪造样例/空态；无库或无原解析时保持 404。
    if (reveal || !badge) return reply(404);
    return reply(200, { legacyLesson: badge });
  }
  const withLegacy = obj => (badge ? { ...obj, legacyLesson: badge } : obj);
  const { title, stem, options, figure, answer, explain } = sample;
  if (!answer?.trim()) return reveal ? reply(404) : reply(200, withLegacy({ title, stem, figure, display: true }));
  if (subject === 'math' && ((options && answer.length > 1) || answer.includes('（2）'))) {
    const target = '/solve/' + year + '/' + n;
    const view = practice.mathPaper(catalog, user, 'GET', '/api/me' + target)?.data;
    const unlocked = view?.parts ? view.parts.every(p => p.self !== null)
      : ['wrong', 'ok'].includes(view?.history.at(-1)?.result);
    if (!unlocked) return reveal ? reply(403) : reply(200, withLegacy({ title, stem, options, figure, solve: target }));
  }
  return reply(200, withLegacy(reveal ? { answer, explain } : { title, stem, options, figure }));
}

export function handleSciencePaper(practice, catalog, user, method, path, science, input) {
  const result = practice.sciencePaper(catalog, user, method, science ? '/solve/' + science[1] : path, input);
  if (!science && result?.status === 200) {
    const { subject, year, items } = result.data;
    return reply(200, { subject, year, items: items.map(item => ({
      ...item, subject: subject === 'physics' ? 'phys' : 'chem',
      item_id: ['paper', subject, year, item.number].join('-'),
      part_count: item.required, answered_count: item.done,
    })) });
  }
  if (result) {
    let data = result.data;
    if (result.status === 200 && practice.lessons?.enabled) {
      const fullSubject = raw => ({ physics: 'physics', phys: 'physics', chemistry: 'chemistry', chem: 'chemistry' })[raw];
      const detailM = /^\/solve\/(physics|chemistry|chem|phys)\/(\d{4})\/(\d+)$/.exec(science ? '/solve/' + science[1] : '');
      const yearM = /^(physics|chemistry|chem|phys)(?:\/(\d{4}))?$/.exec(science?.[1] ?? '');
      if (detailM) {
        const badge = practice.lessons.slotBadge(fullSubject(detailM[1]) + '/' + detailM[2] + '/' + detailM[3]);
        if (badge) data = { ...data, legacyLesson: badge };
      } else if (method === 'GET' && yearM) {
        const subject = fullSubject(yearM[1]);
        const progress = practice.lessons.examProgress(user);
        const withBadges = paper => ({ ...paper, slots: paper.slots.map(s => {
          const badge = practice.lessons.slotBadge(subject + '/' + paper.year + '/' + s.number, progress);
          return badge ? { ...s, legacyLesson: badge } : s;
        }) });
        if (yearM[2] && Array.isArray(data?.slots)) data = withBadges(data);
        else if (!yearM[2] && Array.isArray(data?.years)) data = { ...data, years: data.years.map(withBadges) };
      }
    }
    return reply(result.status, data);
  }
  return null;
}
