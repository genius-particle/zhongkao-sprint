import { repoUrl, repoPath } from '../../scripts/paths.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import sample from '../../bank/chem-classification-basic.json' with { type: 'json' };
import tank from '../../bank/integrated-linear-basic.json' with { type: 'json' };
import { checkItem } from '../../catalog/quality.mjs';
import { notation } from '../../shared/notation.mjs';

test('上架练习标题不夹带用途，选项公式可渲染，题号与文件逐件对应', () => {
  const ids = new Set();
  for (const folder of ['content-v2', 'drills', 'bank']) {
    const root = new URL('./' + folder + '/', repoUrl);
    for (const name of readdirSync(root).filter(name => name.endsWith('.json'))) {
      const item = JSON.parse(readFileSync(new URL(name, root), 'utf8'));
      assert.equal(name, item.id + '.json');
      assert.ok(!ids.has(item.id), name);
      ids.add(item.id);
      const warnings = new Set();
      assert.equal(checkItem(item, warnings), 'CC-BY-SA-4.0', name);
      assert.deepEqual([...warnings], [], name);
      for (const part of item.parts ?? [item]) {
        for (const option of part.model?.answer?.options ?? []) {
          assert.doesNotThrow(() => notation(option.text), name);
        }
      }
    }
  }
  assert.equal(ids.size, 231);
});

function reject(change, reason, original = sample) {
  const item = structuredClone(original);
  change(item);
  assert.throws(() => checkItem(item), reason);
}

test('独立加练不能标为基础入口或保留复测', () => {
  for (const patch of [{}, { difficulty: 'standard', purpose: 'retest' },
    { difficulty: 'standard', retest_stage: 'next' }]) {
    reject(item => Object.assign(item.practice, { recovery: true }, patch), /practice.recovery/);
  }
});

test('原创题标明主题与出处，保留本地验证限制', () => {
  assert.equal(checkItem(sample), 'CC-BY-SA-4.0');
  const draft = structuredClone(sample);
  draft.source.license = '仅供本地验证';
  assert.equal(checkItem(draft), '仅供本地验证');
  draft.source.license = '原创';
  assert.equal(checkItem(draft), '许可待核');
  reject(i => i.title = '选择题（原创）', /title/);
  reject(i => i.title = '（原创）', /title/);
  reject(i => i.title = '气体分类（真题）', /title/);
  reject(i => i.source.license = ' ', /license/);
  reject(i => i.source.exam = '中考', /exam/);
  reject(i => i.source.author = '', /author/);
  reject(i => i.subject = 'phys', /books|knowledge_points/);
  reject(i => i.source.books = ['chem-9-down'], /knowledge_points/);
  reject(i => i.parts[0].knowledge_points[0].why = '', /why/);
  reject(i => i.knowledge_points[0].id = 'ct_9a_ch2_999', /knowledge_points/);
});

test('分问、读题邀请和讲解分别校验', () => {
  reject(i => delete i.parts[0].ask, /ask/);
  reject(i => i.parts[1].ask = ' ', /ask/);
  reject(i => i.parts[1].id = i.parts[0].id, /id/);
  reject(i => i.stem.notes[0].before = 'p9', /before/);
  reject(i => i.parts[0].model.steps = [], /steps/);
  reject(i => i.parts[1].model.steps[0].say = '收口，口诀命中。', /say/);
  reject(i => i.parts[1].model.steps[0].say = '移动滑块', /say/);
  const reading = { ...sample, stages: [{ body: { text: '先猜一猜，哪些瓶子里只有一种气体？' } }] };
  checkItem(reading);
  reject(i => i.stages[0].body.text = '看看这些瓶子。', /邀请/, reading);
  reject(i => i.stages[0].body.text = '先试着对答案。', /对答案/, reading);
  reject(i => i.parts[1].model.steps[0].say = '至此得解，一条主线。', /具体学科动作/, tank);
});

test('关卡词面补编号、关N与两关类，控件与教学用语放行', () => {
  reject(i => i.parts[1].model.steps[0].say = '关 2 先试算', /界面或游戏术语/, tank);
  reject(i => i.parts[1].model.steps[0].say = '两关逐问', /界面或游戏术语/, tank);
  reject(i => i.parts[1].model.steps[0].say = '第一关先列式', /界面或游戏术语/, tank);
  const exempt = structuredClone(tank);
  exempt.parts[1].model.steps[0].say = '先闭合开关 2，观察示数变化。';
  checkItem(exempt);
  exempt.parts[1].model.steps[0].say = '先认清有关 2 个量的条件，命中率更高。';
  checkItem(exempt);
});

test('关卡与界面词覆盖题干、选项、图注与读题提示', () => {
  reject(i => i.stem.text = '第一关先想一想。', /界面或游戏术语/);
  reject(i => i.stem.materials[0].alt = '闯关示意图', /界面或游戏术语/);
  reject(i => i.stem.notes[0].ask = '第 2 关先数一数瓶数。', /界面或游戏术语/);
  reject(i => i.parts[0].model.answer.options[0].text = '通关路线', /界面或游戏术语/);
});

test('用户建议改写、内部文档名与过程词覆盖讲解以外字段', () => {
  const userCase = structuredClone(sample);
  userCase.stem.text = '自来水公司按用户用量分档计费。';
  assert.throws(() => checkItem(userCase), err => /水电费情境可写住户或每户/.test(err.message) && !err.message.includes('用户'));
  checkItem({ ...sample, stem: { ...sample.stem, text: '自来水公司对每户按月计费。' } });
  reject(i => i.stem.text = '解法详见 验算步骤.md', /内部文档名/);
  reject(i => i.stem.notes[0].ask = '解法详见《验算步骤.md》。', /内部文档名/);
  reject(i => i.stem.text = '至此得解。', /具体学科动作/);
  reject(i => i.parts[0].model.answer.options[0].text = '一条主线', /具体学科动作/);
});

test('接力在标题与题干按语境放行，讲解、结论与孤立接力仍拦', () => {
  checkItem({ ...sample, title: '接力运书（原创）' });
  checkItem({ ...sample, stem: { ...sample.stem, text: '学校 4×100 米接力赛要求每人跑 100 米完成接力。' } });
  reject(i => i.parts[1].model.steps[0].say = '本题像接力赛，一棒传一棒。', /具体学科动作/, tank);
  reject(i => i.parts[0].model.answer.options[0].text = '接力完成', /具体学科动作/);
  reject(i => i.stem.text = '上下两问接力衔接，缺一不可。', /具体学科动作/);
});

test('图注、图表和分组使用学生可读文案，保留乘号、书名及单位', () => {
  checkItem({ ...sample, stem: { ...sample.stem, text: '《诗经·小雅》，体积 2 cm³，力矩 2 N·m，面积 $πr²$。' } });
  reject(i => i.stem.materials[0].alt = '', /alt/);
  reject(i => i.stem.materials[2].rows[1].pop(), /rows/);
  reject(i => i.stem.materials[2].rows[0][1] = '物质 · 分类', /分隔点/);
  reject(i => i.parts[1].group = '第一步·判断', /分隔点/);
  reject(i => i.parts[0].model.answer.options[1].figure = 'lost', /figure/);
  reject(i => i.stem.notes[0].ask = '• 重要', /分隔点/);
  reject(i => i.stem.text = 'a　b', /乘号/);
  reject(i => i.stem.text = '长度≤2', /公式/);
  reject(i => i.stem.text = '$√2$', /公式/);
  reject(i => i.stem.text = '面积 $πr²', /公式/);
  reject(i => i.parts[1].model.steps[0].say = '\frac{2}{3}', /控制字符/);
  reject(i => i.source.author += '\n', /控制字符/);
  reject(i => i.stem.text = '预览\nabla', /控制字符/);
  checkItem({ ...sample, stem: { ...sample.stem, text: '读题\n【说明】' } });
});

test('板书保留允许的上标，图形交点、开关状态、镜背不能靠猜', () => {
  const item = { ...sample, shared: { scene: [{ kind: 'text', text: 'x²' }] } };
  checkItem(item);
  reject(i => i.shared.scene[0].text = 'x≤2', /公式/, item);
  reject(i => i.shared.points = [{ id: 'A', cut: {} }], /pick/);
  reject(i => i.shared.points = [{ id: 'A', meet: { pick: 'far:A' } }], /pick/);
  reject(i => i.shared.vars = [{ id: 'A' }], /vars/);
  reject(i => i.shared.scene = [{ kind: 'symbol', of: 'switch' }], /open/);
  reject(i => i.shared.scene = [{ kind: 'surface', of: 'mirror' }], /back/);
});

test('只讲不答的分问保留结论，其余分问照常判分', () => {
  const item = structuredClone(sample);
  item.parts[0].model.answer = { kind: 'text', text: '空气含有不同气体。' };
  checkItem(item);
  reject(i => i.parts[0].model.answer.value = 1, /input|value/, item);
  reject(i => i.parts[0].model.answer.text = '', /answer.text/, item);
  reject(i => i.parts[0].model.answer.text = '分类收口。', /具体学科动作/, item);
});

test('保留旧标题尾注和选项的核对提示', () => {
  const item = structuredClone(sample);
  item.title = '气体分类（原创基础诊断）';
  item.parts[0].model.answer.options[0].text = '氧气体积≥10 L';
  const warnings = new Set();
  checkItem(item, warnings);
  assert.deepEqual([...warnings], ['title 请单列用途与难度', 'parts[0].model.answer.options.text 请复核选项公式']);
});

test('标答、选项、分问输入必须与实际判分一致', () => {
  reject(i => i.parts[0].model.answer.text = '', /answer.text/);
  reject(i => i.parts[0].model.answer.key = 'Z', /key/);
  reject(i => i.parts[0].model.answer.options[1].key = 'A', /key/);
  reject(i => i.parts[0].model.answer.value++, /value/, tank);
  reject(i => delete i.parts[0].model.answer.input, /input/, tank);
  reject(i => i.parts[0].model.answer.expr = '1/0', /expr/, tank);
  reject(i => i.parts[0].model.answer.input.kind = 'choice', /input/, tank);
});

test('单件命令拒绝错误文案并定位字段，不回显材料', t => {
  const dir = mkdtempSync(join(tmpdir(), 'sprint-quality-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const path = join(dir, sample.id + '.json');
  const run = item => {
    writeFileSync(path, JSON.stringify(item));
    return spawnSync(process.execPath, [repoPath('scripts/quality.mjs'), path], { encoding: 'utf8' });
  };
  assert.equal(run(sample).status, 0);
  const bad = run({ ...sample, title: '私有样例 · 主题' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /title.+分隔点/);
  assert.doesNotMatch(bad.stderr, /私有样例/);
});

test('精确分数单元：标答自证取精确式按练习口径判分，非分数目标保持旧闸', () => {
  const items = readdirSync(new URL('./bank/', repoUrl)).filter(n => n.endsWith('.json'))
    .map(n => JSON.parse(readFileSync(new URL('./bank/' + n, repoUrl), 'utf8')));
  const exact = items.find(item => !item.parts && item.model?.answer?.input?.exact === true &&
    /^[+-]?\d+\/[+-]?\d+$/.test(String(item.model.answer.expr ?? '').replace(/\s+/g, '')));
  assert.ok(exact, '应有普通整数字面量分数目标的精确单元');
  assert.equal(checkItem(exact), 'CC-BY-SA-4.0');
  // 标答不是普通整数分数的 exact 单元不启用练习口径，闸照旧通过
  const nonFraction = structuredClone(exact);
  nonFraction.id += 'x';
  nonFraction.model.answer.expr = '2^3/4';
  nonFraction.model.answer.value = 2;
  assert.equal(checkItem(nonFraction), 'CC-BY-SA-4.0');
});
