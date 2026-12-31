import { requiredPart } from '../shared/runtime/player.mjs';
import subjects from './subjects.json' with { type: 'json' };
import topics from './topics.json' with { type: 'json' };
import mounts from './mounts.json' with { type: 'json' };
import manifest from './manifest.json' with { type: 'json' };
import contents from './contents.json' with { type: 'json' };
import slices from './slices.json' with { type: 'json' };
import news from './news.json' with { type: 'json' };
import examTags from './exam-tags.json' with { type: 'json' };
import paperPractice from './paper-practice.json' with { type: 'json' };
import { newsIndex } from './news.mjs';
import { selfTestSlots } from './exams.mjs';

export const source = { subjects, topics, mounts, manifest, contents, slices, news, examTags };
const aliases = new Map([['math', 'math'], ['physics', 'physics'], ['phys', 'physics'],
  ['chemistry', 'chemistry'], ['chem', 'chemistry']]);

export function subjectId(name) {
  return aliases.get(name);
}

function unique(values, label) {
  const seen = new Set();
  for (const value of values) {
    if (!value || seen.has(value)) throw new Error(label + '缺失或重复 ' + value);
    seen.add(value);
  }
  return seen;
}

function checkGraph(points, next) {
  const visiting = new Set();
  const complete = new Set();
  function visit(id) {
    if (complete.has(id)) return;
    if (visiting.has(id)) throw new Error('知识关系成环 ' + id);
    if (!Object.hasOwn(points, id)) throw new Error('知识关系悬空 ' + id);
    visiting.add(id);
    for (const other of unique(next(points[id]), '知识关系')) visit(other);
    visiting.delete(id);
    complete.add(id);
  }
  for (const id of Object.keys(points)) visit(id);
}

function subjectMap(subject, rows, courses, references) {
  const { id, name, volumes, domains, blocks, c, c_bg, c_ink, default_view } = subject;
  const d = [], auxiliary = [];
  function edges(to, links, target) {
    for (const { id: from, strength } of links) {
      if (!['hard', 'soft'].includes(strength)) throw new Error('未知先修强度 ' + to);
      target.push({ a: from, b: to, s: strength });
    }
    return links.map(link => link.id);
  }
  const points = rows.map(point => ({
    id: point.id, name: point.name, subject: point.subject, vol: point.vol,
    domain: point.domain, card: point.card, block: point.block, unlocks: point.unlocks,
    pre: edges(point.id, point.pre, d), auxiliary: edges(point.id, point.auxiliary ?? [], auxiliary),
    courses: courses.get(point.id) ?? [], courseCount: references.get(point.id)?.length ?? 0,
  }));
  const t = Object.fromEntries(points.map(point => [point.id, point]));
  checkGraph(t, point => [...point.pre, ...point.auxiliary]);
  checkGraph(t, point => point.unlocks);
  const books = new Map([...unique(volumes, '分册')].map(vol => [vol, new Map()]));
  unique(domains.map(card => card.name), '领域');
  unique(blocks.map(block => block.name), '卷面');
  for (const point of rows.toSorted((a, b) => a.bookOrder - b.bookOrder)) {
    const chapters = books.get(point.vol);
    if (!chapters || !point.domain || !domains.some(card => card.name === point.card)
      || !blocks.some(block => block.name === point.block && block.domains.includes(point.card))) {
      throw new Error('目录归属错误 ' + point.id);
    }
    if (!chapters.has(point.domain)) chapters.set(point.domain, []);
    chapters.get(point.domain).push(point.id);
  }
  const v = Array.from(books, ([name, chapters]) => ({
    name, chapters: Array.from(chapters, ([name, points]) => ({ name, points })),
  }));
  function group(entries, key) {
    return entries.map(entry => {
      const ids = points.filter(point => point[key] === entry.name).map(point => point.id);
      return { ...entry, n: ids.length, points: ids };
    });
  }
  return {
    subject_id: id, subject_name: name, c, c_bg, c_ink, default_view, has_part_data: false,
    total_topics: points.length, total_edges: d.length,
    volume_count: v.length, knowledge_page_ids: Object.keys(t),
    map_meta: { n: points.length, deps: d.length, hard: d.filter(e => e.s === 'hard').length, volumes: v.length },
    map_data: { t, v, d, auxiliary, domains: group(domains, 'card'), blocks: group(blocks, 'block') },
  };
}

function releases({ published, replacements }, items) {
  unique(items.map(item => item.id), '题号');
  const files = new Map(items.map(item => [item.id, item]));
  const active = unique(published, '上架题号');
  for (const id of active) {
    if (!files.has(id)) throw new Error('缺少上架题目 ' + id);
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('题号无效 ' + id);
  }
  unique(replacements.map(([from]) => from), '替代来源');
  const next = new Map(replacements);
  const resolved = new Map();
  for (const from of next.keys()) {
    if (active.has(from)) throw new Error('替代来源仍在上架 ' + from);
    let id = from;
    const seen = new Set();
    while (next.has(id)) {
      if (seen.has(id)) throw new Error('替代成环 ' + id);
      seen.add(id);
      id = next.get(id);
    }
    if (!active.has(id)) throw new Error('替代目标未上架 ' + id);
    resolved.set(from, id);
  }
  const visible = new Map();
  for (const id of active) {
    const item = files.get(id);
    if (item.practice?.purpose !== 'retest' && !item.practice?.retest_stage) visible.set(id, item);
  }
  return { active, visible, files, resolve: id => resolved.get(id) ?? id };
}

function linkCourses(data, items, byTopic) {
  const { active, visible, files, resolve } = releases(data.manifest, items);
  const courses = new Map(), references = new Map(), topicsByItem = new Map();
  unique(data.mounts.map(row => row.topic), '挂载点');
  for (const row of data.mounts) {
    const point = byTopic.get(row.topic);
    if (!point) throw new Error('挂载点悬空 ' + row.topic);
    references.set(row.topic, [...unique(row.references, '参考资源')]);
    const entries = [];
    for (const id of unique(row.items.map(resolve), '重复挂载')) {
      if (!active.has(id)) continue;
      if (subjectId(files.get(id).subject) !== point.subject) throw new Error('跨学科挂载 ' + id);
      if (!topicsByItem.has(id)) topicsByItem.set(id, []);
      topicsByItem.get(id).push(row.topic);
      if (visible.has(id)) entries.push(id);
    }
    courses.set(row.topic, entries);
  }
  const detached = new Set();
  for (const { id, reason } of data.manifest.unmounted) {
    if (!reason?.trim()) throw new Error('缺少不挂载原因 ' + id);
    if (!active.has(id) || topicsByItem.has(id) || detached.has(id)) throw new Error('挂载冲突 ' + id);
    detached.add(id);
  }
  for (const id of active) {
    if (!topicsByItem.has(id) && !detached.has(id)) throw new Error('题目无归属 ' + id);
  }
  return { courses, references, topicsByItem, visible, resolve };
}

function papers(data, { visible, resolve, topicsByItem }) {
  const solveTopics = {}, slices = {}, paths = new Set();
  const references = new Map(data.mounts.map(m => [m.topic, m.references]));
  const latest = selfTestSlots(data.mounts, data.contents);
  const index = new Map(data.subjects.map(s => [s.id, new Map()]));
  const slots = unique(data.contents.map(row => row.slot), '题位');
  for (const { slot, items, score, hasFig } of data.contents) {
    if (!/^(math|physics|chemistry)\/\d{4}\/[1-9]\d*$/.test(slot)) throw new Error('年卷题位无效 ' + slot);
    const [subject, year, number] = slot.split('/');
    const years = index.get(subject);
    if (!years) throw new Error('年卷学科缺失 ' + slot);
    if (!years.has(year)) years.set(year, { year: Number(year), slots: [] });
    const tags = data.examTags?.[subject];
    const key = year + '/' + number;
    const domains = tags?.domains[key] ?? [];
    const topics = data.topics.filter(p => p.subject === subject && (p.domain === '概率'
      ? references.get(p.id)?.some(id => items.includes(id)) : domains.includes(p.domain))).map(p => p.id);
    const sample = paperPractice[slot];
    const selfTests = sample?.stem?.trim() && sample.answer?.trim() ? Object.keys(tags?.selfTests ?? {})
      .filter(id => tags.selfTests[id] === key && latest.get(id) === slot) : [];
    years.get(year).slots.push({ number: Number(number), score, hasFig, topics, selfTests, sample: sample?.title,
      figDefaultOpen: hasFig && (tags?.figDefaultOpen.includes(key) ?? false) });
    const ids = [...unique(items.map(resolve), '试题关联')].filter(id => visible.has(id));
    if (!ids.length) continue;
    if (ids.some(id => subjectId(visible.get(id).subject) !== subject)) throw new Error('年卷学科错误 ' + slot);
    solveTopics[slot] = [...new Set(ids.flatMap(id => topicsByItem.get(id) ?? []))];
    const prefix = { math: '', physics: 'physics/', chemistry: 'chem/' }[subject];
    const path = '/solve/' + prefix + year;
    paths.add(path);
    if (subject === 'math') paths.add(path + '/' + number);
  }
  for (const { slot, asset } of data.slices) {
    if (!slots.has(slot) || !/^[a-zA-Z0-9_-]+$/.test(asset)) throw new Error('切片引用无效 ' + slot);
    if (Object.hasOwn(solveTopics, slot)) {
      slices[slot] ??= [];
      slices[slot].push(asset);
    }
  }
  const bySubject = {};
  for (const [id, years] of index) {
    bySubject[id] = [...years.values()].sort((a, b) => b.year - a.year);
    for (const paper of bySubject[id]) paper.slots.sort((a, b) => a.number - b.number);
  }
  return { solveTopics, slices, paths, bySubject };
}

export function buildCatalog(data, items) {
  unique(data.topics.map(topic => topic.id), '考点');
  const ids = unique(data.subjects.map(subject => subject.id), '学科');
  const byTopic = new Map(data.topics.map(point => [point.id, point]));
  for (const p of byTopic.values()) {
    if (!ids.has(p.subject) || !/^[a-z0-9_]+$/.test(p.id)) throw new Error('考点无效 ' + p.id);
  }
  const linked = linkCourses(data, items, byTopic);
  const maps = data.subjects.map(subject => subjectMap(subject,
    data.topics.filter(point => point.subject === subject.id), linked.courses, linked.references));
  const cockpit = Object.fromEntries(maps.map(({ subject_id, map_data: { t, domains, blocks, v } }) =>
    [subject_id, { points: Object.values(t), domains, blocks, volOrder: v.map(book => book.name) }]));
  const tree_subjects = data.subjects.map(({ id, name }) => ({ id, name }));
  const subjects = Object.fromEntries(maps.map(map => [map.subject_id, { ...map, tree_subjects }]));
  const paper = papers(data, linked);
  const summaries = maps.map(({ subject_id: id, total_topics: total }) => ({
    id, total, papers: paper.bySubject[id].map(({ year, slots }) => ({ year, count: slots.length })),
  }));
  const knowledge = Object.fromEntries(maps.flatMap(map => Object.entries(map.map_data.t)));
  const knowledgePages = Object.keys(knowledge);
  const parts = {}, requiredParts = {}, figures = {}, reportItems = [];
  for (const [id, item] of linked.visible) {
    if (item.parts?.length) {
      parts[id] = [...unique(item.parts.map(part => part.id), '分问')];
      requiredParts[id] = item.parts.filter(requiredPart).map(part => part.id);
      if (requiredParts[id].length) subjects[subjectId(item.subject)].has_part_data = true;
    }
    if (item.stem?.figures?.length) figures[id] = [...unique(item.stem.figures.map(f => f.id), '题图')];
    if (!item.parts || requiredParts[id]?.length) {
      reportItems.push({ item: id, title: item.title, parts: requiredParts[id] ?? ['main'] });
    }
  }
  const news = newsIndex(data.news);
  const paths = [
    ...maps.map(map => '/subject/' + map.subject_id),
    ...knowledgePages.map(id => '/knowledge/' + id),
    ...Array.from(linked.visible.keys(), id => '/item/' + id),
    ...paper.paths,
  ];
  return { subjects, summaries, cockpit, papers: paper.bySubject, solveTopics: paper.solveTopics, knowledge, knowledgePages,
    parts, requiredParts, reportItems, figures, slices: paper.slices, news, paths };
}

export function publish({ items, drills, bank }) {
  const catalog = buildCatalog(source, [...items, ...drills, ...bank]);
  const published = new Set(manifest.published);
  const active = item => published.has(item.id);
  return { catalog, items: items.filter(active), drills: drills.filter(active), bank: bank.filter(active) };
}
