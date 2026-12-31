export const PRIVATE_LESSON_SCOPE = 'private-local-lessons';

const MAIN_LABEL = /^[（(](\d+)[）)]/;
const SINGLE_PART_ID = 'p1';
export const clone = value => structuredClone(value);

export function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function unitsOf(item) {
  if (Array.isArray(item.parts) && item.parts.length) {
    return item.parts.map((p, idx) => {
      const hasLabel = typeof p.label === 'string' && p.label.trim().length > 0;
      return {
        key: p.id, id: p.id, hasLabel, label: hasLabel ? p.label : ('练习步 ' + (idx + 1)),
        short: p.short, ask: p.ask || '', part: p, model: p.model,
      };
    });
  }
  return [{ key: SINGLE_PART_ID, id: SINGLE_PART_ID, hasLabel: true, label: '整题作答', short: undefined, ask: '', part: null, model: item.model }];
}

export function answerSpecOf(unit) {
  return unit.part?.interaction ?? unit.model?.answer;
}

export function isManualReview(answer) {
  return answer?.kind === 'text' && answer.input?.manualReview === true;
}

// 旧 requiredParts / requiredPart 契约：有选项的选择，或声明了非数组对象 input 的单元才算需提交作答。
export function isAnswerableUnit(unit) {
  const ans = answerSpecOf(unit);
  if (!isPlainObject(ans)) return false;
  if (ans.kind === 'choice') return Array.isArray(ans.options) && ans.options.length > 0;
  return isPlainObject(ans.input);
}

export function effectiveModel(item, unit) {
  const base = { ...(item.shared || {}), ...unit.model };
  const ans = answerSpecOf(unit);
  return isPlainObject(ans) ? { ...base, answer: ans } : base;
}

export function stepsOf(model) {
  return Array.isArray(model.steps) ? model.steps : [];
}

// 主问只用原卷（n）层级：label 有（n）前缀按 label；第X空按 ask 的（n）前缀归主问，
// 子项编号优先取 ask 内该主问下的局部圈号（①/②），不把全卷累计空号当成问内子号；
// 内部拆步不重新编成原卷小问，练习步只标练习步序号。
export function groupUnits(units) {
  const groups = [];
  const total = units.length;
  const single = total <= 1;
  units.forEach((u, idx) => {
    const label = u.label || ('练习步 ' + (idx + 1));
    const m = u.hasLabel ? label.match(MAIN_LABEL) : null;
    // 缺 label 的分问各自独立成组并标唯一练习步序号，绝不合并成一个同名组。
    let main = !u.hasLabel ? ('练习步 ' + (idx + 1)) : (m ? `（${m[1]}）` : label);
    let sub = m ? label.slice(m[0].length).trim() : '';
    let mainConfirmed = Boolean(m);
    let paperTag = label;
    if (u.hasLabel && !m && /^第.*空$/.test(label)) {
      const am = String(u.ask || '').match(/^[（(](\d+)[）)]\s*([①-⑩])?/);
      if (am) {
        main = `（${am[1]}）`;
        sub = am[2] || '';
        mainConfirmed = true;
        if (!sub) paperTag = label; // 整问一空时原空号仅作来源标记，子 chip 不重复挂累计号
      }
    }
    let g = groups.find(x => x.main === main);
    if (!g) {
      g = { main, items: [], examSubQuestion: mainConfirmed };
      groups.push(g);
    }
    const stepLabel = single ? '整题作答' : '练习步 ' + (idx + 1) + '/' + total;
    g.items.push({
      partKey: u.key, label, sub,
      chip: u.short || (u.hasLabel ? (sub || label) : '练习步 ' + (idx + 1)),
      stepLabel, statusGroup: main, paperTag: sub || !u.hasLabel ? undefined : paperTag,
    });
  });
  // chip 全局去重：任何重名 chip 追加确定序号直至唯一，避免切问按钮同名混淆。
  const usedChips = new Set();
  for (const g of groups) {
    for (const it of g.items) {
      const base = it.chip;
      let candidate = base;
      let n = 2;
      while (usedChips.has(candidate)) candidate = base + '（' + (n++) + '）';
      it.chip = candidate;
      usedChips.add(candidate);
    }
  }
  return groups.map(g => ({ main: g.main, examSubQuestion: g.examSubQuestion, items: g.items }));
}
