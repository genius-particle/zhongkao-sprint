import { repoUrl } from '../../scripts/paths.mjs';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { gradeItemAnswer } from '../../shared/grade.mjs';

const bank = new URL('./bank/', repoUrl);
const stages = ['basic', 'retest', 'next', 'transfer'];
// 手算答案独立于题库表达式。每行核对题干条件、所问对象、答案和推理依据。
const cases = {
  element: ['ct_9a_ch4_008', '根据化学式求元素质量', [
    [/SiO₂.*30 克/, ['前项', 7, '28∶32'], ['硅元素', 14, '60 份']],
    [/34 克.*NH₃/, ['相对分子质量', 17, '三个氢原子'], ['氢元素', 6, '3／17']],
    [/CaCO₃.*钙元素 12 克/, ['碳酸钙重', 30, '40%'], ['氧元素', 14.4, '48∶40']],
    [/60 克.*Fe₂O₃.*Fe₃O₄.*相同/, ['甲样品中铁', 42, '70%'], ['乙样品中氧', 16, '64∶168']],
  ]],
  solution: ['ct_9b_ch9_006', '计算溶质的质量分数', [
    [/12 克蔗糖.*68 克水/, ['溶液的质量', 80, '溶剂'], ['蔗糖的质量分数', 15, '80 克']],
    [/50 克.*12%.*25 克水/, ['氯化钠的质量', 6, '溶剂和溶液的质量都增加，溶质氯化钠的质量不变'], ['质量分数', 8, '75 克']],
    [/10%.*取出 40 克.*15 克水/, ['取出', 4, '10%'], ['蒸发后', 16, '25 克']],
    [/60 克.*5%.*40 克.*20%/, ['蔗糖的质量', 11, '8 克'], ['质量分数', 11, '100 克'], ['加多少克水', 120, '220 克']],
  ]],
  conservation: ['ct_9a_ch5_001', '用质量守恒定律推算质量', [
    [/18 克水.*9 克水.*氢气 1 克/, ['共生成', 9, '未分解'], ['氧气', 8, '共 9 克']],
    [/16 克铜粉.*6 克氧气.*20 克/, ['参加', 4, '质量之和'], ['还剩', 2, '22 克']],
    [/125 克.*10 克.*130.6 克/, ['总质量', 135, '碳酸钙'], ['逸出', 4.4, '唯一']],
    [/25 克.*18.4 克.*16.2 克/, ['第二次', 2.2, '起始质量'], ['5 克未变化', 11.2, '原有杂质'], ['百分之几', 75, '8.8 克']],
  ]],
  classification: ['ct_9a_ch2_002', '区分纯净物和混合物', [
    [/上层.*空气.*天然气.*纯氧气.*呼出的气体.*下层.*液体/, ['上层哪瓶气体是纯净物', 'C', '多种气体', '纯氧气'], ['证据足以说明下层的液体', 'A', '透明', '含有水和多种矿物质']],
    [/纯水.*冰.*糖水/, ['分类', 'B', 'H₂O', '甲是纯净物，乙是混合物'], ['融化', 'D', '状态改变', '仍是纯净物，因为只有一种物质']],
    [/容器内只有记录卡所列的分子.*甲中有 N₂.*乙中有 N₂ 和 H₂.*丙中有 CO₂.*丁中有 CO 和 CO₂/, ['纯净物', 'A', '一种分子', '甲和丙'], ['戊容器中只有 O₂ 和 O₃', 'C', '分子构成不同', '混合物，因为有氧气和臭氧']],
    [/氯化钠.*细沙.*冷凝/, ['滤液', 'D', '通过滤纸', '混合物，因为含水和氯化钠'], ['残留物', 'B', '只有氯化钠', '都是纯净物']],
  ]],
};

const recovery = {
  element: [/Al₂O₃.*51 克.*27、16.*铝元素的质量/, 51 * 54 / (54 + 48), 24],
  solution: [/100 克.*食盐 9 克.*蒸发掉 25 克水.*百分号前的数/, 9 * 100 / (100 - 25), 9],
  conservation: [/甲 12 克、乙 7 克、丙 3 克.*甲剩余 2 克.*新生成/, 12 - 2 + 7, 20],
  classification: [/金属样品.*哪一件属于纯净物/, 'D', 'A'],
};

test('化学题库每个技能各有四个阶段和一道可选独立加练', () => {
  assert.deepEqual(Object.keys(recovery).sort(), Object.keys(cases).sort());
  const expected = Object.keys(cases).flatMap(group => [...stages, 'recovery'].map(stage => `chem-${group}-${stage}.json`));
  assert.deepEqual(readdirSync(bank).filter(name => /^chem-.*\.json$/.test(name)).sort(), expected.sort());
});

for (const [group, [topic, skill, rows]] of Object.entries(cases)) {
  test(`chem-${group}-recovery`, () => {
    const id = `chem-${group}-recovery`;
    const item = JSON.parse(readFileSync(new URL(id + '.json', bank), 'utf8'));
    const [condition, correct, wrong] = recovery[group];
    assert.deepEqual([item.v, item.id, item.subject], [2, id, 'chem']);
    assert.equal(item.knowledge_points[0].id, topic);
    assert.deepEqual(item.practice, {
      topic, skill, difficulty: 'standard', purpose: 'practice', order: 5, grading: 'server', recovery: true,
    });
    assert.match(item.stem.text, condition);
    const { model } = item;
    if (group === 'classification') {
      assert.equal(model.answer.kind, 'choice');
      assert.deepEqual(model.answer.options.map(o => o.key), [...'ABCD']);
      assert.equal(model.answer.options[3].text, '纯铝片，只含铝');
      for (const key of ['B', 'C']) assert.equal(gradeItemAnswer(model, key).result, 'wrong');
    } else {
      assert.equal(model.answer.kind, 'value');
    }
    assert.equal(gradeItemAnswer(model, String(correct)).result, 'ok');
    assert.equal(gradeItemAnswer(model, String(wrong)).result, 'wrong');
    assert.equal(gradeItemAnswer(model, '').result, 'unreadable');
  });

  rows.forEach(([condition, ...checks], i) => {
    const stage = stages[i];
    const id = `chem-${group}-${stage}`;
    test(id, () => {
      const item = JSON.parse(readFileSync(new URL(id + '.json', bank), 'utf8'));
      assert.equal(item.id, id);
      assert.equal(item.v, 2);
      assert.equal(item.subject, 'chem');
      assert.ok(item.title.trim());
      assert.equal(item.source.exam, '原创');
      assert.match(item.source.author, /AI辅助编写/);
      assert.equal(item.source.license, 'CC-BY-SA-4.0');
      assert.deepEqual(item.source.books, [group === 'solution' ? 'chem-9-down' : 'chem-9-up']);
      assert.equal(item.knowledge_points[0].id, topic);
      assert.deepEqual(item.practice, {
        topic, skill, difficulty: ['basic', 'standard', 'standard', 'advanced'][i],
        purpose: i === 0 ? 'practice' : 'retest', order: i + 1, grading: 'server',
        ...(i >= 2 && { retest_stage: stage }),
      });
      assert.deepEqual(item.shared, { scene: [] });
      assert.deepEqual(item.stem.figures, []);
      assert.match(item.stem.text, condition);
      assert.equal(item.parts.length, checks.length);
      if (id === 'chem-classification-basic') {
        assert.doesNotMatch(JSON.stringify(item.parts[0]), /下层|液体|矿物质/);
      }
      if (id === 'chem-classification-next') {
        assert.doesNotMatch(JSON.stringify(item.parts[0]), /戊|臭氧|O₃/);
        assert.doesNotMatch(JSON.stringify(item.parts[1]), /甲|乙|丙|丁/);
      }
      checks.forEach(([target, expected, basis, option], j) => {
        const { id, label, ask, knowledge_points, model } = item.parts[j];
        assert.equal(id, 'p' + (j + 1));
        assert.equal(label, `第${j + 1}问`);
        assert.ok(ask.includes(target), ask);
        assert.equal(knowledge_points[0].id, topic);
        assert.ok(knowledge_points[0].why.length >= 4);
        assert.deepEqual(model.events, ['cw:complete']);
        const { steps, answer } = model;
        assert.deepEqual(steps.map(s => s.id), ['s1', 's2', 's3']);
        const [hint, reasoning, conclusion] = steps.map(s => s.say);
        assert.ok(hint.length >= 10);
        assert.doesNotMatch(hint, /选 [A-D]|＝/);
        assert.ok(reasoning.includes(basis), reasoning);
        assert.equal(conclusion, answer.text);
        assert.doesNotMatch(item.stem.text + ask + hint + reasoning + conclusion, /[$\\]/);
        const grade = input => gradeItemAnswer(model, String(input)).result;
        assert.equal(grade(expected), 'ok', ask);
        assert.equal(grade(''), 'unreadable');
        if (option) {
          assert.equal(answer.kind, 'choice');
          assert.equal(answer.key, expected);
          assert.deepEqual(answer.options.map(o => o.key), [...'ABCD']);
          assert.equal(new Set(answer.options.map(o => o.text)).size, 4);
          for (const { key, text } of answer.options) {
            if (key === expected) assert.equal(text, option);
            else assert.equal(grade(key), 'wrong');
          }
          assert.ok(conclusion.endsWith('选 ' + expected + '。'));
        } else {
          assert.equal(answer.kind, 'value');
          assert.match(ask, /克|百分号前的数|相对分子质量|最简整数比/);
          const unit = ask.includes('百分号') ? '%' : ask.includes('克') ? ' 克' : '';
          assert.ok(conclusion.endsWith(expected + unit + '。'), conclusion);
          assert.equal(grade(expected + 1), 'wrong');
        }
      });
    });
  });
}
