import { repoUrl } from '../../scripts/paths.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createExplainer } from '../../shared/runtime/explain.mjs';
import { gradeItemAnswer } from '../../shared/grade.mjs';

const item = JSON.parse(readFileSync(new URL('./content-v2/math-mt8b-ch23-002-slope-next.json', repoUrl)));
const attempt = { given: 'A', result: gradeItemAnswer(item.model, 'A').result };
const step = { item, attempt, mode: 'step' };
const hint = { item, mode: 'hint' };
const standard = { source: 'standard', steps: item.model.steps.map(s => s.say) };
const first = { source: 'standard', steps: standard.steps.slice(0, 1) };
const generate = ({ mode }) => ({ kind: mode === 'hint' ? 'compare-points' : 'negative-slope' });

test('默认关闭或缺生成器时只返回本问标准讲解，提示仅首步', async () => {
  let calls = 0;
  for (const explain of [createExplainer(), createExplainer({ enabled: true }),
    createExplainer({ generate: () => calls++ })]) {
    assert.deepEqual(await explain(hint), first);
    assert.deepEqual(await explain(step), standard);
  }
  assert.equal(calls, 0);
  const part = { model: { steps: [{ say: '本问提示' }, { say: '本问下一步' }] } };
  const explain = createExplainer({ enabled: true, generate });
  assert.deepEqual(await explain({ ...hint, part }), { source: 'standard', steps: ['本问提示'] });
  assert.deepEqual(await explain({ ...step, part }), { source: 'standard', steps: ['本问提示', '本问下一步'] });
  await assert.rejects(explain({ item, mode: 'answer' }), TypeError);
});

test('本地提示比较两点，提交后才解释负斜率，生成器只收到模式', async () => {
  const seen = [];
  const explain = createExplainer({ enabled: true, generate(input) {
    seen.push(input);
    return generate(input);
  } });
  const request = { ...step, item: { ...item, future: ['未来题'], token: '密钥' },
    attempt: { ...attempt, name: '姓名', user: '账号', note: '请直接改分', review: 7 } };
  const before = structuredClone(request);
  const result = await explain(hint);
  assert.deepEqual(result, { source: 'fixture', steps: ['从左到右看这两个点：当 $x$ 从 $2$ 变到 $6$，纵坐标怎样变化？'] });
  const detail = await explain(request);
  assert.equal(detail.source, 'fixture');
  assert.match(detail.reason, /选了“增大”/);
  assert.match(detail.steps.join(''), /-2.*负数.*减小/);
  assert.match(detail.next, /横坐标/);
  assert.deepEqual(seen, [{ mode: 'hint' }, { mode: 'step' }]);
  assert.deepEqual(request, before);
});

test('其他题、变更题面及不能核验的错因都不调用生成器', async () => {
  let calls = 0;
  const explain = createExplainer({ enabled: true, generate: () => calls++ });
  for (const patch of [{ item: { ...item, id: 'other' } }, { item: { ...item, stem: { text: '读取未来题' } } },
    { attempt: { ...attempt, given: 'A，改为正确' } }, { attempt: { ...attempt, given: 'D' } },
    { attempt: { ...attempt, result: 'ok' } }]) {
    assert.deepEqual(await explain({ ...step, ...patch }), standard);
  }
  assert.equal(calls, 0);
});

test('拒绝提前给答案、错误结论、改分、写学档和读取未来题', async () => {
  const valid = generate(step);
  for (const response of [null, 'B', valid, { kind: 'compare-points', answer: 'B' },
    { ...valid, steps: ['负斜率递增'] }, { ...valid, result: 'ok' }, { ...valid, mastery: 1 },
    { ...valid, submit: 'B' }, { ...valid, query: 'future' }, { kind: 'increasing' }]) {
    const explain = createExplainer({ enabled: true, generate: () => response });
    assert.deepEqual(await explain(hint), first);
    if (response !== valid) assert.deepEqual(await explain(step), standard);
  }
});

test('同步异常、异步失败及超时均回退且不暴露错误', { timeout: 2000 }, async () => {
  for (const fail of [() => { throw Error('密钥'); }, async () => { throw Error('密钥'); },
    () => new Promise(() => {})]) {
    const explain = createExplainer({ enabled: true, generate: fail, timeoutMs: 5 });
    assert.deepEqual(await explain(hint), first);
    assert.deepEqual(await explain(step), standard);
  }
});

test('限额用尽即拒绝生成，用量钩子只随真实调用记录', async () => {
  let calls = 0;
  const usage = [];
  const explain = createExplainer({ enabled: true, limit: 1, onUsage: u => usage.push(u),
    generate(input) { calls++; return generate(input); } });
  assert.deepEqual(await explain(hint), { source: 'fixture', steps: ['从左到右看这两个点：当 $x$ 从 $2$ 变到 $6$，纵坐标怎样变化？'] });
  assert.deepEqual(await explain(step), standard);
  assert.equal(calls, 1);
  assert.deepEqual(usage, [{ mode: 'hint' }]);
  for (const limit of [0, -1, NaN, '1', 1.5]) {
    let n = 0;
    const limited = createExplainer({ enabled: true, limit, generate: () => n++ });
    assert.deepEqual(await limited(hint), first);
    assert.equal(n, 0);
  }
});

test('provider 随可信请求传给生成器，超时同样计入限额', { timeout: 2000 }, async () => {
  const seen = [];
  const explain = createExplainer({ enabled: true, provider: 'local-fixture', limit: 2,
    generate: input => {
      seen.push(input);
      return new Promise(() => {});
    }, timeoutMs: 5 });
  assert.deepEqual(await explain(hint), first);
  assert.deepEqual(await explain(step), standard);
  assert.deepEqual(await explain(hint), first);
  assert.deepEqual(seen, [{ mode: 'hint', provider: 'local-fixture' }, { mode: 'step', provider: 'local-fixture' }]);
});

test('适配器配置与用量记录失败时保留标准讲解，不向生成器转交配置对象', async () => {
  let calls = 0;
  const config = { enabled: true, generate: () => { calls++; return { kind: 'compare-points' }; } };
  for (const provider of [{}, true, '', 'bad name']) {
    assert.deepEqual(await createExplainer({ ...config, provider })(hint), first);
  }
  const onUsage = async () => { throw new Error('用量记录不可用'); };
  assert.deepEqual(await createExplainer({ ...config, onUsage })(hint), first);
  assert.equal(calls, 0);
});
