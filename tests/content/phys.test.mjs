import { repoUrl } from '../../scripts/paths.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { gradeItemAnswer } from '../../shared/grade.mjs';

const bank = new URL('./bank/', repoUrl);
const topics = {
  motion: ['pt_8a_ch1_006', 'phys-8-up', '计算平均速度'],
  circuit: ['pt_9_ch17_002', 'phys-9-full', '运用欧姆定律'],
  density: ['pt_8a_ch6_002', 'phys-8-up', '应用密度公式'],
  power: ['pt_8b_ch11_003', 'phys-8-down', '计算机械功率'],
};

// 独立复算。依次列出题干数据、每问的语义关键词、单位、预期值和易错值。
const cases = {
  'motion-basic': [[20,60,10,12], ['直道','米每秒',60/20,2.4], ['全程','米每秒',72/30,2.1]],
  'motion-retest': [[30,90,15,15,45], ['仅计算行驶','米每秒',135/45,2.25], ['到终点','米每秒',135/60,3]],
  'motion-next': [[80,50,30], ['总路程','米',2*80,0], ['全程','米每秒',160/(50+30),1]],
  'motion-transfer': [[150,30,6], ['合计','秒',300/6,25], ['第二棒','米每秒',150/(50-30),6]],
  'circuit-basic': [[20,6,4], ['初始','安',6/20,0.2], ['调节后','安',4/20,0.3]],
  'circuit-retest': [[3,0.15], ['阻值','欧',3/0.15,0.05], ['0.25安','伏',20*0.25,3]],
  'circuit-next': [[2,80,5], ['阻值','欧',2000/80,0.025], ['高档','毫安',80*5/2,0.2]],
  'circuit-transfer': [[6,2,20,150], ['备选','伏',150*20/1000,4], ['实际','欧',(6-2)*1000/20,300]],
  'density-basic': [[108,120,30], ['原蜡块','克每立方厘米',108/120,0.09], ['小块','克',108/4,81]],
  'density-retest': [[65,150,230,220], ['密度','克每立方厘米',(230-65)/150,230/150], ['另取','毫升',220*150/165,242]],
  'density-next': [[54,40,64], ['总体积','立方厘米',64-40,64], ['密度','克每立方厘米',54/24,54/64]],
  'density-transfer': [[100,216,2.7], ['材料','立方厘米',216/2.7,100], ['0.8克','克',(100-80)*0.8,80]],
  'power-basic': [[12,3600,8], ['第一次','瓦',3600/12,450], ['第二次','焦',3600*8/12,3600]],
  'power-retest': [[15,9000,1.5], ['甲对','瓦',9000/15,900], ['乙对','秒',15/1.5,22.5]],
  'power-next': [[1,24,20], ['运转期间','瓦',24000/60,0.4], ['停机满','瓦',24000/80,400]],
  'power-transfer': [[100,12000,40,90,60], ['前40秒','焦',90*40,5400], ['后60秒','瓦',(12000-3600)/60,120]],
};

const stages = ['basic', 'retest', 'next', 'transfer'];
const recovery = {
  motion: [/18 秒.*90 米.*12 秒.*72 米.*全程平均速度是多少米每秒/, (90 + 72) / (18 + 12), 5.5],
  circuit: [/3\.6 伏.*150 毫安.*阻值是多少欧/, 3.6 * 1000 / 150, 0.024],
  density: [/81 克.*40 毫升.*70 毫升.*密度是多少克每立方厘米/, 81 / (70 - 40), 81 / 70],
  power: [/半分钟.*900 牛.*6 米.*平均功率是多少瓦/, 900 * 6 / 30, 5400],
};

test('物理四项技能均有常规、即时、隔日和迁移题，另有一道可选独立加练', () => {
  const ids = Object.keys(topics).flatMap(name => stages.map(stage => name + '-' + stage));
  assert.deepEqual(Object.keys(cases).sort(), ids.sort());
  assert.deepEqual(Object.keys(recovery).sort(), Object.keys(topics).sort());
  const all = ids.concat(Object.keys(topics).map(name => name + '-recovery'));
  assert.deepEqual(readdirSync(bank).filter(f => f.startsWith('phys-') && f.endsWith('.json')).sort(),
    all.map(id => 'phys-' + id + '.json').sort());
});

for (const [group, [condition, correct, wrong]] of Object.entries(recovery)) {
  test('物理 ' + group + '-recovery', () => {
    const [topic, book, skill] = topics[group];
    const id = 'phys-' + group + '-recovery';
    const item = JSON.parse(readFileSync(new URL(id + '.json', bank), 'utf8'));
    assert.deepEqual([item.v, item.id, item.subject], [2, id, 'phys']);
    assert.deepEqual(item.source.books, [book]);
    assert.equal(item.knowledge_points[0].id, topic);
    assert.deepEqual(item.practice, {
      topic, skill, difficulty: 'standard', purpose: 'practice', order: 5, grading: 'server', recovery: true,
    });
    assert.match(item.stem.text, condition);
    assert.equal(item.model.answer.kind, 'value');
    assert.equal(gradeItemAnswer(item.model, String(correct)).result, 'ok');
    assert.equal(gradeItemAnswer(item.model, String(wrong)).result, 'wrong');
    assert.equal(gradeItemAnswer(item.model, ' ').reason, 'empty');
  });
}

for (const [slug, [numbers, ...checks]] of Object.entries(cases)) {
  test('物理 ' + slug, () => {
    const [group, stage] = slug.split('-');
    const [topic, book, skill] = topics[group];
    const index = stages.indexOf(stage);
    const id = 'phys-' + slug;
    const item = JSON.parse(readFileSync(new URL(id + '.json', bank), 'utf8'));
    assert.deepEqual([item.v, item.id, item.subject], [2, id, 'phys']);
    assert.ok(item.title.trim());
    assert.deepEqual(item.source, { exam: '原创', author: 'AI辅助编写', license: 'CC-BY-SA-4.0', books: [book] });
    assert.equal(item.knowledge_points[0].id, topic);
    assert.deepEqual(item.practice, {
      topic, skill, difficulty: ['basic', 'standard', 'standard', 'advanced'][index],
      purpose: index ? 'retest' : 'practice', order: index + 1, grading: 'server',
      ...(index >= 2 ? { retest_stage: stage } : {}),
    });
    assert.deepEqual(item.shared, { scene: [] });
    assert.deepEqual(item.stem.figures, []);
    assert.deepEqual(item.stem.text.match(/\d+(?:\.\d+)?/g).map(Number), numbers);
    assert.equal(item.parts.length, checks.length);
    checks.forEach(([keyword, unit, correct, wrong], i) => {
      const { id, label, ask, model, knowledge_points } = item.parts[i];
      assert.equal(id, 'p' + (i + 1));
      assert.equal(label, '第' + (i + 1) + '问');
      assert.equal(knowledge_points[0].id, topic);
      assert.ok(ask.includes(keyword) && ask.includes('多少' + unit), ask);
      assert.doesNotMatch(item.stem.text + ask, /[a-zA-Z$\\]/);
      assert.deepEqual(model.events, ['cw:complete']);
      assert.equal(model.answer.kind, 'value');
      assert.equal(gradeItemAnswer(model, String(correct)).result, 'ok', ask);
      assert.equal(gradeItemAnswer(model, String(wrong)).result, 'wrong', ask);
      assert.equal(gradeItemAnswer(model, ' ').reason, 'empty', ask);
      assert.ok(model.steps.length >= 2);
      model.steps.forEach(({ id, say }, j) => {
        assert.equal(id, 's' + (j + 1));
        assert.ok(say.trim().length >= 8);
      });
      assert.doesNotMatch(model.steps[0].say, /[＝=]/);
      assert.equal(model.steps.at(-1).say, model.answer.text);
      const result = String(correct) + unit;
      assert.ok(['＝', '即'].some(prefix => model.answer.text.includes(prefix + result)), model.answer.text);
    });
  });
}
