import { requiredPart } from '../shared/runtime/player.mjs';
import { expectedOf, gradeItemAnswer } from '../shared/grade.mjs';
import { subjectId, source } from './catalog.mjs';

const topics = new Map(source.topics.map(topic => [topic.id, topic]));
const terms = { up: '上', down: '下', full: '年级' };

function requireField(condition, field, message = '缺失或无效') {
  if (!condition) throw new Error(field + ' ' + message);
}

function checkControls(value, path = '') {
  if (typeof value === 'string') {
    const text = path === 'stem.text' ? value.replace(/\n(?=[一-鿿【])/g, '') : value;
    requireField(!/[\x00-\x1f\x7f]/.test(text), path, '含控制字符，请检查转义');
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) checkControls(child, path ? path + '.' + key : key);
  }
}

function prose(value, path, warnings) {
  requireField(typeof value === 'string' && value.trim(), path);
  const plain = value.replace(/\$\$[^$]+\$\$|\$[^$]+\$/g, ' ').replace(/《[^》]+》/g, ' ');
  const unitsRemoved = plain.replace(/(?<![a-zA-Z])(?:km|dm|cm|mm|m)[²³]/g, '');
  requireField(!plain.includes('$'), path, '公式标记未闭合');
  if (value.includes('√') || /[²³π∛≤≥]/.test(unitsRemoved)) {
    requireField(warnings, path, '请用公式标记和根式命令');
    warnings.add(path + ' 请复核选项公式');
  }
  requireField(!/•|(?<![a-zA-Z0-9)²³])·|·(?![a-zA-Z0-9(])/.test(plain), path, '不可用分隔点排版');
  requireField(!/[a-zA-Z0-9²³]　[a-zA-Z0-9]/.test(plain), path, '疑似漏写乘号');
  const language = plain.replace(/^(?:滑块|主读数|副读数|画布|本课件)：/, '');
  // 关卡族补编号关、关N、两关类；放行「开关 2」「有关 2 个量」等复合词，《》内书名已先行剔除。
  // 「用户」命中报错固定建议、不回显原词；内部文档名按原文查，书名号不豁免；过程与教师结论词覆盖全部学生可见字段。
  requireField(!/滑块|主读数|副读数|画布|本课件|用户|待机|关卡|闯关|通关|一关一问|可动量|总览|第\s*[一二三四五六七八九十百\d]+\s*关|(?<![开有相把])关\s*\d|[一二三四五六七八九十两几]\s*关/.test(language),
    path, /用户/.test(language) ? '请去掉界面或游戏术语，水电费情境可写住户或每户' : '请去掉界面或游戏术语');
  requireField(!/[\u4e00-\u9fffA-Za-z0-9·_-]{2,60}\.md/.test(value), path, '请去掉内部文档名');
  // 标题与题干按语境放行接力赛、接力运送与完成接力，讲解、结论及孤立接力仍拦。
  const conclusions = path === 'title' || path === 'stem.text' ? plain.replace(/接力[赛运搬传棒完]|(?<=完成)接力/g, ' ') : plain;
  requireField(!/收出|收口|送到|接力|带出|登场|口诀命中|对接|落定|基本盘|用足|预防针|先认动作|先认全|路线全通|得解|一条主线|收笔|白捡|漏送|各拿一份|先认出/.test(conclusions),
    path, '请改写成具体学科动作');
}

function indexed(list, path, key = 'id') {
  requireField(Array.isArray(list), path);
  const ids = new Set();
  for (const row of list) {
    const id = row?.[key];
    requireField(typeof id === 'string' && id.trim() && !ids.has(id), path + '.' + key, '缺失或重复');
    ids.add(id);
  }
  return ids;
}

function checkSource({ title, source, subject, practice, knowledge_points: points, parts }, warnings) {
  prose(title, 'title');
  const theme = title.replace(/（原创(?:先修检查|进阶变式|基础诊断|保留复测|标准练习)?）$/, '').trim();
  if (/（原创.+）$/.test(title)) warnings.add('title 请单列用途与难度');
  requireField(theme && !/选择题|填空题|解答题|计算题|判断题|综合题|真题|原创/.test(theme), 'title', '请单列题型，核对主题与出处');
  requireField(source?.exam === '原创', 'source.exam');
  for (const key of ['author', 'license']) {
    requireField(typeof source[key] === 'string' && source[key].trim(), 'source.' + key);
  }
  requireField(['math', 'phys', 'chem'].includes(subject), 'subject');
  requireField(Array.isArray(source.books) && source.books.length, 'source.books');
  const volumes = source.books.map(book => {
    const [, prefix, grade, term] = /^(?:([a-z]+)-)?([789])-(up|down|full)$/.exec(book) ?? [];
    requireField(grade && (prefix ?? 'math') === subject, 'source.books');
    return '零一二三四五六七八九'[grade] + terms[term];
  });
  function anchors(rows, path) {
    requireField(indexed(rows, path).size, path);
    for (const row of rows) {
      const topic = topics.get(row.id);
      requireField(topic && topic.subject === subjectId(subject) && volumes.includes(topic.vol), path, '考点不存在或与学科、分册不符');
      prose(row.why, path + '.why');
    }
  }
  anchors(points, 'knowledge_points');
  requireField(points.some(p => p.id === practice?.topic), 'practice.topic');
  requireField(practice.grading === 'server', 'practice.grading');
  if ('recovery' in practice) {
    requireField(practice.recovery === true && practice.purpose === 'practice' &&
      practice.difficulty === 'standard' && practice.skill && !('retest_stage' in practice),
      'practice.recovery', '独立加练须为同技能标准练习，不得占用复测题');
  }
  if (practice.skill !== undefined) prose(practice.skill, 'practice.skill');
  parts?.forEach((part, i) => {
    if (part.knowledge_points || points.length > 1) anchors(part.knowledge_points, 'parts[' + i + '].knowledge_points');
  });
}

function checkStem({ stem, stages, parts }) {
  prose(stem?.text, 'stem.text');
  if (stages !== undefined) {
    const invitation = stages?.[0]?.body?.text;
    prose(invitation, 'stages[0].body.text');
    requireField(!invitation.includes('对答案'), 'stages[0]', '读题阶段不能对答案');
    requireField(/先猜|先试|先自己想|先别算|先估|猜一猜|试一试/.test(stem.text + '\n' + invitation), 'stages[0]', '读题缺邀请句');
  }
  if (stem.note !== undefined) prose(stem.note, 'stem.note');
  indexed(stem.figures, 'stem.figures');
  for (const figure of stem.figures) prose(figure.alt, 'stem.figures.alt');
  indexed(stem.materials ?? [], 'stem.materials');
  const pictures = new Set();
  for (const { rows, art, alt, id } of stem.materials ?? []) {
    if (rows !== undefined) {
      requireField(!art && Array.isArray(rows) && rows.length, 'stem.materials.rows');
      for (const row of rows) {
        requireField(Array.isArray(row) && row.length && row.length === rows[0].length, 'stem.materials.rows');
        for (const cell of row) prose(cell, 'stem.materials.rows');
      }
    } else {
      requireField(['rack', 'track', 'bottle', 'wheels'].includes(art), 'stem.materials.art');
      prose(alt, 'stem.materials.alt');
      pictures.add(id);
    }
  }
  const ids = indexed(parts ?? [], 'parts');
  indexed(stem.notes ?? [], 'stem.notes');
  for (const note of stem.notes ?? []) {
    requireField(ids.has(note.before) && !ids.has(note.id), 'stem.notes.before');
    prose(note.label, 'stem.notes.label');
    prose(note.ask, 'stem.notes.ask');
  }
  return pictures;
}

function checkBoard(model, path) {
  const { vars = [], defs = [], points = [], scene = [] } = model;
  requireField([vars, defs, points, scene].every(Array.isArray), path);
  for (const id of indexed([...vars, ...defs], path + '.vars/defs')) {
    requireField(/^[a-z][a-z0-9_]*$/.test(id), path + '.vars/defs.id');
  }
  for (const v of vars) prose(v.label, path + '.vars.label');
  indexed(points, path + '.points');
  for (const point of points) {
    if ('cut' in point) requireField(/^(near|far):[A-Z][A-Za-z0-9']*$/.test(point.cut?.pick), path + '.points.cut.pick');
    if ('meet' in point) requireField(['left', 'right'].includes(point.meet?.pick), path + '.points.meet.pick');
  }
  for (const element of scene) {
    if (element.of === 'switch') requireField(typeof element.open === 'boolean', path + '.scene.open');
    if (element.of === 'mirror') requireField([1, -1].includes(element.back), path + '.scene.back');
    for (const key of ['text', 'label']) {
      if (typeof element[key] === 'string') prose(element[key].replace(/[²³]/g, ''), path + '.scene.' + key);
    }
  }
}

function checkAnswer(model, path, pictures, warnings) {
  const a = model.answer;
  prose(a?.text, path + '.text');
  if (a.kind === 'choice') {
    const keys = indexed(a.options, path + '.options', 'key');
    requireField(keys.size > 1 && typeof a.key === 'string' && [...a.key].every(key => keys.has(key)), path + '.key');
    for (const option of a.options) {
      prose(option.text, path + '.options.text', warnings);
      if (option.figure !== undefined) requireField(pictures.has(option.figure), path + '.options.figure');
    }
  } else if (a.kind === 'text') {
    if (a.input === undefined) {
      requireField(!('value' in a || 'accept' in a), path + '.input');
      return;
    }
    requireField(a.input?.kind === 'text', path + '.input');
    requireField(Array.isArray(a.accept) && a.accept.length && a.accept.every(s => typeof s === 'string' && s.trim()), path + '.accept');
  } else {
    requireField(a.kind === 'value', path + '.kind');
    requireField(['expr', 'number'].includes(a.input?.kind), path + '.input');
    let expected;
    try {
      expected = expectedOf(model);
    } catch {
      throw new Error(path + '.expr 求值失败');
    }
    requireField(Number.isFinite(expected.value) && Number.isFinite(expected.tol) && expected.tol >= 0, path + '.expr');
    if (Object.hasOwn(a, 'value')) {
      requireField(Number.isFinite(a.value) && Math.abs(expected.value - a.value) <= expected.tol, path + '.value', '与模型不符');
    }
  }
  // 原创精确分数分问（value+input.exact）：质检样本取标答精确式并开练习口径——
  // 标称小数正是这类单元要拒收的写法，不能当样本；标称值一致性已由上方 expectedOf 自证。
  // 其余题型样本与口径不变。
  const exactFraction = a.kind === 'value' && a.input?.exact === true;
  const samples = a.kind === 'text' ? a.accept : [a.kind === 'choice' ? a.key : exactFraction ? a.expr : a.value ?? a.expr];
  for (const given of samples) {
    requireField(gradeItemAnswer(model, given, { practice: exactFraction }).result === 'ok', path, '判分器未接受标答');
  }
  if (a.input?.placeholder !== undefined) prose(a.input.placeholder, path + '.input.placeholder');
  if (a.input?.approxHint !== undefined) prose(a.input.approxHint, path + '.input.approxHint');
}

export function checkItem(item, warnings = new Set()) {
  requireField(item?.v === 2 && typeof item.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(item.id), 'v/id');
  checkControls(item);
  const multipart = item.parts !== undefined;
  requireField(multipart ? Array.isArray(item.parts) && item.parts.length && item.shared && !item.model : item.model, 'model/parts');
  const pictures = checkStem(item);
  checkSource(item, warnings);
  for (const [i, part] of (item.parts ?? [item]).entries()) {
    const path = multipart ? 'parts[' + i + '].' : '';
    if (multipart) {
      prose(part.label, path + 'label');
      if (part.group !== undefined) prose(part.group, path + 'group');
      if (!(part.ask === '' && item.parts.length === 1 && part.model?.answer?.kind === 'choice')) prose(part.ask, path + 'ask');
    }
    const model = { ...item.shared, ...part.model };
    checkBoard(model, path + 'model');
    const steps = path + 'model.steps';
    requireField(indexed(model?.steps, steps).size, steps);
    for (const step of model.steps) prose(step.say, steps + '.say');
    checkAnswer(model, path + 'model.answer', pictures, warnings);
  }
  requireField((item.parts ?? [item]).some(requiredPart), 'answer.input', '练习至少需要一问能提交');
  if (item.source.license === 'CC-BY-SA-4.0') return 'CC-BY-SA-4.0';
  return item.source.license === '仅供本地验证' ? '仅供本地验证' : '许可待核';
}
