import { gradeItemAnswer } from '../grade.mjs';
import { gradeWiring } from './lesson-wiring.mjs';
import { unitsOf, answerSpecOf, isManualReview, isAnswerableUnit, effectiveModel } from './legacy-units.mjs';
import { readingDigits, literalDecimal, parseScientificNotation, scientificTarget, normalizePlainMath,
  hasUnsafeLayout, stripPairedDelimiters, rationalEntryForm, combine, exactValue, exactTarget } from './legacy-math.mjs';

// 只过滤无内容或仅声明已完成的输入，保留原文，建议本身由人核对。
function hasSuggestion(text) {
  if (typeof text !== 'string' || text.length > 1024) return false;
  const compact = text.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '');
  // 地点可以放在动词前后。只在剩余文字也是完成声明时拒绝，提交仍用原文。
  const withoutPlace = compact.replace(/(?:在|到)(?:草稿纸|答题卡|答题纸|纸|本子|试卷)(?:上面|上)?/gu, '');
  // 宾语既可前置，也可跟在动词之后。语气词只随完成声明一起过滤。
  const subject = '(?:本人|我)?(?:已经|已)?';
  const object = '(?:本题|此题|建议|答案|想法|任务)';
  const action = '(?:填写|写|作答|答题|答|做题|做|提交|完成)(?:完毕|完成|完|好)?';
  const tone = '[了啦呀啊哦呢哟喽哈]*';
  const declaration = new RegExp(`${subject}(?:(?:把|将)?${object}${subject})?${action}${tone}(?:${object}${tone})?`, 'gu');
  return withoutPlace.replace(declaration, '').length > 0;
}

export function grade(r, partKey, given) {
  if (!r) return null;
  const unit = unitsOf(r.item).find(u => u.key === partKey);
  if (!unit || !isAnswerableUnit(unit)) return null;
  const answer = answerSpecOf(unit);
  if (answer.input?.wiring) {
    return gradeWiring(answer, given, hasSuggestion, text => gradeItemAnswer(effectiveModel(r.item, unit), text).result === 'ok');
  }
  if (isManualReview(answer)) {
    return hasSuggestion(given) ? { result: 'pending', reason: 'manual-review' }
      : { result: 'unreadable', reason: 'missing-suggestion' };
  }
  if (answer.kind === 'value' && answer.input?.literalReading === true) {
    const expected = literalDecimal(answer.expr);
    const actual = typeof given === 'string' ? literalDecimal(readingDigits(given.trim(), answer)) : null;
    if (expected === null || actual === null) return { result: 'unreadable', reason: 'unparsed' };
    return actual === expected ? { result: 'ok', reason: 'ok' } : { result: 'wrong', reason: 'mismatch' };
  }
  if (answer.kind === 'value' && answer.input?.scientificNotation === true) {
    const parsed = parseScientificNotation(typeof given === 'string' ? readingDigits(given.trim(), answer) : null);
    if (!parsed) return { result: 'unreadable', reason: 'unparsed' };
    const target = scientificTarget(effectiveModel(r.item, unit));
    if (!target) return { result: 'unreadable', reason: 'unsupported-target' };
    // 原数（无 ×10^）与未规范系数判错可订正，数值相等也不放行；符号为负或非正整数同样判错。
    // 位数和先剔除任意大指数，再展开尾零逐字比对，末位异值不放过。
    if (!(parsed.plain === false && parsed.proper && parsed.sign !== '-' && parsed.power >= 0
      && parsed.digits.length + parsed.power === target.length
      && target === parsed.digits + '0'.repeat(parsed.power))) {
      return { result: 'wrong', reason: 'mismatch' };
    }
    return { result: 'ok', reason: 'ok' };
  }
  if (answer.kind === 'value' && answer.input?.exactRational === true) {
    // 严格有理数（仅显式 input.exactRational）：按十进制原文与分数做精确比较，
    // 不经浮点、不收紧容差；目标在装载时已限定为非零分母整数分数，此处兜底不计次。
    // 排版命令拼接可能隐藏运算，共享层不可读口径与零次幂、零除、资源超限一致不计次。
    if (typeof given !== 'string') return { result: 'unreadable', reason: 'unparsed' };
    const normalized = normalizePlainMath(given, answer, unit.part ? unit.ask : r.item.stem?.text);
    if (hasUnsafeLayout(normalized)) return { result: 'unreadable', reason: 'unparsed' };
    // 替换后重查：剥定界或转符号若拼接出排版命令仍按不可读拒绝，不吞运算。
    const entry = rationalEntryForm(normalized);
    if (entry === null || hasUnsafeLayout(entry)) return { result: 'unreadable', reason: 'unparsed' };
    const target = exactValue(effectiveModel(r.item, unit).answer.expr, undefined, undefined, true);
    if (!target || target.pi || target.b) return { result: 'unreadable', reason: 'unsupported-target' };
    const givenValue = exactValue(entry, undefined, undefined, true);
    if (!givenValue) return { result: 'unreadable', reason: 'unparsed' };
    const difference = combine(givenValue, '-', target);
    if (!difference) return { result: 'unreadable', reason: 'unparsed' };
    return !difference.a && !difference.b
      ? { result: 'ok', reason: 'ok' } : { result: 'wrong', reason: 'mismatch' };
  }
  // 保守归一只限可提交 value/symbolic：choice/text/draw/extremum 原样交原共享判分
  const normalized = answer && (answer.kind === 'value' || answer.kind === 'symbolic')
    ? normalizePlainMath(given, answer, unit.part ? unit.ask : r.item.stem?.text) : given;
  const strictValue = answer?.kind === 'value' && answer.input?.exact === true
    && answer.input.noDecimalLiterals === true;
  if (strictValue && hasUnsafeLayout(normalized)) return { result: 'unreadable', reason: 'unparsed' };
  // 双开精确值同样只认真正成对的定界符：单向、错配或夹在数字中的命令不可读不计次，
  // 防止共享归一剥出两侧数字或小数点的拼合；成对形式照常交共享判分。
  if (strictValue && stripPairedDelimiters(normalized) === null) {
    return { result: 'unreadable', reason: 'unparsed' };
  }
  const model = effectiveModel(r.item, unit);
  const out = gradeItemAnswer(model, normalized);
  // 共享层可能已判错或判为近似。发现 0^0 或因归一后长度、深度超限未完成幂检查时不计次。
  const decimal = strictValue && /\d\.\d/.test(out.given);
  if (strictValue && (out.result === 'wrong' || (out.result === 'ok' && decimal)) && out.given.includes('^')) {
    const audit = { zeroPower: false, limitExceeded: false };
    exactValue(out.given, undefined, audit);
    if (audit.zeroPower || audit.limitExceeded) return { result: 'unreadable', reason: 'unparsed' };
  }
  // 仅复核明确要求不用小数的精确值题。保留原错答和解析错误。
  if (out.result === 'ok' && strictValue) {
    const approx = { result: 'wrong', reason: 'approx' };
    if (decimal) return approx;
    const givenValue = exactValue(out.given);
    if (givenValue?.scaled && givenValue.d !== 1n) return approx;
    const target = givenValue && exactTarget(model);
    if (target?.pi) {
      if (!target.a || givenValue.b) return { result: 'unreadable', reason: 'unparsed' };
      if (!givenValue.pi) return approx;
    }
    const difference = combine(givenValue, '-', target);
    if (!difference) return { result: 'unreadable', reason: 'unparsed' };
    if (difference.a || difference.b) return approx;
  }
  return { result: out.result, reason: out.reason ?? null };
}
