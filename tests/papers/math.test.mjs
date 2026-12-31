// H32–H37：数学三年真题逐题作答的业务函数与路由测试。
// 全部使用 catalog/paper-practice.json 里已有的自制合成题，不引入外部题目。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMathPapers, gradeChoice, gradeFill, fillAliases, mathSlotShape } from '../../papers/math.mjs';
import { buildArchive } from '../../planner/archive.mjs';
import paperPractice from '../../catalog/paper-practice.json' with { type: 'json' };

// catalog.papers.math 的最小结构（真实结构见 catalog/catalog.mjs 的 papers()）。
const catalog = {
  papers: {
    math: [2026, 2025, 2024].map(year => ({
      year,
      slots: Array.from({ length: 23 }, (_, i) => ({
        number: i + 1, score: i < 10 ? 3 : i < 15 ? 4 : 6, hasFig: false,
      })),
    })),
  },
};

const student = crypto.randomUUID();
test('E05 仅有题面时允许阅读，不能写入作答、伪造自评或读取解析', () => {
  const store = new Map();
  const handle = createMathPapers(store, catalog, undefined, {
    'math/2024/1': { title: '观察图形', stem: '观察相邻图形的变化。' },
  });
  const path = '/api/me/solve/2024/1';
  const view = handle(student, 'GET', path).data;
  assert.equal(view.input, 'display');
  assert.equal(view.text, '观察相邻图形的变化。');
  assert.deepEqual(view.history, []);
  for (const endpoint of ['answer', 'fill', 'self']) {
    assert.equal(handle(student, 'POST', path + '/' + endpoint, { given: 'A', part: 1, ok: true }), null);
  }
  assert.equal(handle(student, 'GET', path + '/solution'), null);
  assert.equal(handle(student, 'GET', path + '/solution/1'), null);
  assert.equal(store.size, 0);
});
function create() {
  const store = new Map();
  let tick = 0;
  const clock = () => new Date(Date.UTC(2027, 0, 2) + ++tick * 1000).toISOString();
  const papers = createMathPapers(store, catalog, clock);
  const call = (method, path, input, user = student) =>
    papers(user, method, path, input);
  return { store, call };
}

test('H32 年份清单：三年九卷之外不命中，未授权 401', () => {
  const { call } = create();
  const list = call('GET', '/api/me/solve');
  assert.equal(list.status, 200);
  assert.deepEqual(list.data.years.map(y => [y.year, y.count]),
    [[2026, 23], [2025, 23], [2024, 23]]);
  assert.equal(call('GET', '/api/me/solve', undefined, null).status, 401);
  assert.equal(call('GET', '/api/me/solve/2027'), null);
  assert.equal(call('GET', '/api/me/other'), undefined);
  assert.equal(call('POST', '/api/me/solve'), undefined);
  assert.equal(call('GET', '/api/me/solve/2024/1/answer'), undefined);
});

test('H33 年卷：题号与分值齐全，判分后回卷看到最近结果，换年不串号', async () => {
  const { call } = create();
  const paper = call('GET', '/api/me/solve/2024');
  assert.equal(paper.status, 200);
  assert.equal(paper.data.count, 23);
  assert.deepEqual(paper.data.slots.at(-1), { number: 23, score: 6, hasFig: false, title: '反比例函数与矩形', last: null });

  const answered = call('POST', '/api/me/solve/2024/2/answer', { given: 'D' });
  assert.deepEqual(answered.data, { result: 'ok' });
  assert.equal(call('GET', '/api/me/solve/2024').data.slots[1].last, 'ok');
  assert.equal(call('GET', '/api/me/solve/2025').data.slots[1].last, null);
  assert.equal(call('GET', '/api/me/solve/2024/23').status, 200); // 末题 23 有效
  assert.equal(call('GET', '/api/me/solve/2024/24'), null);      // 24 才越界
});

test('H34 题面：选择给选项不给答案，填空标输入，解答按问拆且无解析', () => {
  const { call } = create();
  const choice = call('GET', '/api/me/solve/2024/1').data;
  assert.deepEqual({ input: choice.input, multi: choice.multi, options: choice.options },
    { input: 'choice', multi: false, options: ['2', '3', '4', '5'] });
  assert.ok(!('answer' in choice) && !('explain' in choice));
  assert.deepEqual([choice.prev, choice.next], [null, 2]);

  const fill = call('GET', '/api/me/solve/2024/11').data;
  assert.equal(fill.input, 'fill');
  assert.ok(!('options' in fill) && !('answer' in fill));

  const solve = call('GET', '/api/me/solve/2024/16').data;
  assert.equal(solve.input, 'solve');
  assert.deepEqual(solve.parts.map(p => [p.n, p.self, 'answer' in p, 'explain' in p]),
    [[1, null, false, false], [2, null, false, false]]);
  assert.deepEqual([solve.prev, solve.next], [15, 17]);

  // E03 选项图：2024 第 7 题轴对称辨认随题面下发原创选项图，与选项同序；无图的题不带该字段。
  const sym = call('GET', '/api/me/solve/2024/7').data;
  assert.equal(sym.options?.length, 4);
  assert.equal(sym.optionFigs?.length, sym.options.length);
  for (const fig of sym.optionFigs) {
    assert.equal(typeof fig.path, 'string');
    assert.match(fig.path, /^[MLVHAZ mlvhaz\d,.-]+$/);
    assert.ok(Array.isArray(fig.labels));
  }
  assert.ok(!('optionFigs' in choice), '无选项图的题不携带该字段');
});

test('E03 单选判分：错选记 wrong、全对 ok、ok 后不可改答', () => {
  assert.equal(gradeChoice('B', 'B'), 'ok');
  assert.equal(gradeChoice('B', 'A'), 'wrong');
  assert.equal(gradeChoice('B', 'b '), 'ok');
  assert.equal(gradeChoice('B', 'AB'), null);
  assert.equal(gradeChoice('AC', 'ABCD'), 'wrong');
  assert.equal(gradeChoice('B', 'AA'), null);
  assert.equal(gradeChoice('B', ''), null);
  assert.equal(gradeChoice('B', 'E'), null);
  assert.equal(gradeChoice('B', 3), null);

  const { call } = create();
  assert.equal(call('POST', '/api/me/solve/2024/1/answer', { given: 'ZZ' }).status, 400);
  assert.equal(call('GET', '/api/me/solve/2024/3/solution').status, 403); // 未作答不给答案
  assert.deepEqual(call('POST', '/api/me/solve/2024/1/answer', { given: 'C' }).data, { result: 'wrong' });
  const sol = call('GET', '/api/me/solve/2024/1/solution').data; // 已作答且非漏选即可看示范答案
  assert.equal(sol.answer, 'B');
  assert.ok(sol.explain);
  assert.deepEqual(call('POST', '/api/me/solve/2024/1/answer', { given: 'B' }).data, { result: 'ok' });
  assert.equal(call('POST', '/api/me/solve/2024/1/answer', { given: 'A' }).status, 409);
});

test('E03 多选：纯漏选记错、保留可编辑、不透露漏项；重复提交防抖', () => {
  // 仓内数学卷无多选原题；用原创结构样例标记 synthetic 走纯函数验证。
  assert.equal(gradeChoice('AC', 'AC'), 'ok');
  assert.equal(gradeChoice('AC', 'CA'), 'ok');
  assert.equal(gradeChoice('AC', 'A'), 'missing');
  assert.equal(gradeChoice('AC', 'AB'), 'wrong');
  assert.equal(gradeChoice('AC', 'ACD'), 'wrong');
  assert.equal(gradeChoice('ACD', 'CD'), 'missing');

  const { call } = create();
  // 真实可达的叠加多选样例 math/2024/8
  const view = call('GET', '/api/me/solve/2024/8').data;
  assert.equal(view.multi, true);
  assert.equal(view.options.length, 4);
  assert.deepEqual(call('POST', '/api/me/solve/2024/8/answer', { given: 'A' }).data, { result: 'missing' });
  const gate = call('GET', '/api/me/solve/2024/8/solution'); // 漏选看不到答案
  assert.equal(gate.status, 403);
  assert.ok(!('answer' in (gate.data ?? {})));
  assert.deepEqual(call('POST', '/api/me/solve/2024/8/answer', { given: 'AB' }).data, { result: 'wrong' });
  assert.deepEqual(call('POST', '/api/me/solve/2024/8/answer', { given: 'DCA' }).data, { result: 'ok' }); // 顺序无关
  const sol = call('GET', '/api/me/solve/2024/8/solution').data; // 补选全对后才给
  assert.equal(sol.answer, 'ACD');
  assert.ok(sol.explain);

  // 防抖：同 requestId 同作答回放，不同作答 409 冲突；不再限定 uuid 形态
  const id = 'retry-1';
  assert.deepEqual(call('POST', '/api/me/solve/2025/1/answer', { given: 'B', requestId: id }).data, { result: 'ok' });
  assert.deepEqual(call('POST', '/api/me/solve/2025/1/answer', { given: 'B', requestId: id }).data, { result: 'ok' });
  assert.equal(call('POST', '/api/me/solve/2025/1/answer', { given: 'C', requestId: id }).status, 409);
  assert.equal(call('POST', '/api/me/solve/2025/1/answer', { given: 'C', requestId: 'x' }).status, 409); // 已对锁
  assert.equal(call('POST', '/api/me/solve/2025/1/answer', { given: 'C', requestId: 7 }).status, 400);
  assert.equal(call('POST', '/api/me/solve/2025/1/answer', { given: 'C', requestId: '' }).status, 400);
});

test('E04 填空判分：空值无效 400、等价值 ok、错值可重试、ok 后锁定', () => {
  assert.equal(gradeFill('3', '  '), null);
  assert.equal(gradeFill('3', ''), null);
  assert.equal(gradeFill('3', 'x'.repeat(33)), null);
  assert.equal(gradeFill('3', '1/0'), null);      // 分母为零，不写入作答历史
  assert.equal(gradeFill('1/0', '1/0'), null);    // 同写 1/0 也不可判
  assert.equal(gradeFill('3', '3。'), 'ok');
  assert.equal(gradeFill('20', '20.0'), 'ok');
  assert.equal(gradeFill('3/5', '0.6'), 'ok');
  assert.equal(gradeFill('−23', '-23'), 'ok');
  assert.equal(gradeFill('(−1, 2)', '(-1,2)'), 'ok');
  assert.equal(gradeFill('60 本', '60本'), 'ok');
  assert.equal(gradeFill('20', '21'), 'wrong');
  assert.equal(gradeFill('0.75', '1.5/2'), 'ok');
  assert.equal(gradeFill('4', '2/0.5'), 'ok');
  assert.equal(gradeFill('12', '1,2'), 'wrong');
  assert.equal(gradeFill('乙', '甲'), 'wrong');

  const { call } = create();
  assert.equal(call('POST', '/api/me/solve/2024/11/fill', { given: '' }).status, 400);
  assert.equal(call('POST', '/api/me/solve/2024/11/fill', { given: '1/0' }).status, 400);
  assert.deepEqual(call('POST', '/api/me/solve/2024/11/fill', { given: '4' }).data, { result: 'wrong' });
  // 防抖先于已对锁：同 requestId 不同输入是冲突，同 id 同输入回放
  const rid = 'fill-1';
  assert.deepEqual(call('POST', '/api/me/solve/2024/12/fill', { given: '9', requestId: rid }).data, { result: 'wrong' });
  assert.equal(call('POST', '/api/me/solve/2024/12/fill', { given: '(−1, 2)', requestId: rid }).status, 409);
  assert.deepEqual(call('POST', '/api/me/solve/2024/12/fill', { given: '9', requestId: rid }).data, { result: 'wrong' });
  assert.deepEqual(call('POST', '/api/me/solve/2024/11/fill', { given: '3' }).data, { result: 'ok' });
  assert.equal(call('POST', '/api/me/solve/2024/11/fill', { given: '3' }).status, 409);
  assert.equal(call('POST', '/api/me/solve/2024/12/fill', { given: ' ' }).status, 400); // 空白不可判
  const history = call('GET', '/api/me/solve/2024/11').data.history;
  assert.deepEqual(history.map(h => [h.given, h.result]), [['4', 'wrong'], ['3', 'ok']]);
});

test('E04 填空别名：声明过的变量前缀与单位判对，错写判错，无别名题位不剥离', () => {
  const fill = (year, number, given) =>
    gradeFill(paperPractice[`math/${year}/${number}`].answer, given, fillAliases[year + '/' + number]);
  // 7 个曾误判为错的红例转绿：正确前缀/单位不再判错
  assert.equal(fill(2024, 11, 'x = 3'), 'ok');
  assert.equal(fill(2025, 12, '30 Ω'), 'ok');
  assert.equal(fill(2025, 14, '10.5 m'), 'ok');
  assert.equal(fill(2026, 12, '60'), 'ok');
  assert.equal(fill(2025, 11, '−23 元'), 'ok');
  assert.equal(fill(2025, 12, '30 欧姆'), 'ok');
  assert.equal(fill(2025, 14, '10.5米'), 'ok');
  // 裸值与既有等价写法不回退：前缀、单位都可省略
  assert.equal(fill(2026, 12, '60本'), 'ok');
  assert.equal(fill(2025, 12, '30'), 'ok');
  assert.equal(fill(2024, 11, '3'), 'ok');
  assert.equal(fill(2024, 11, 'x=9/3'), 'ok');
  assert.equal(fill(2024, 11, 'ｘ＝３'), 'ok'); // 全角折半保留
  // 反例：错单位、错变量、数值错、非法尾随、同号异答（丢负号）、别名大小写
  assert.equal(fill(2025, 12, '30 m'), 'wrong');
  assert.equal(fill(2024, 11, 'y=3'), 'wrong');
  assert.equal(fill(2024, 11, 'X=3'), 'wrong'); // 变量区分大小写
  assert.equal(fill(2025, 14, '10.5 M'), 'wrong'); // 单位区分大小写
  assert.equal(fill(2025, 12, '30 ω'), 'wrong'); // Ω 不收小写 ω
  assert.equal(fill(2026, 12, '61 本'), 'wrong');
  assert.equal(fill(2025, 14, '10.5 cm'), 'wrong');
  assert.equal(fill(2025, 12, '30 ΩΩ'), 'wrong');
  assert.equal(fill(2025, 12, '30。Ω'), 'wrong'); // 句号只在整段末尾去一次
  assert.equal(fill(2025, 12, '30。。'), 'wrong');
  assert.equal(fill(2025, 12, '30。欧姆。'), 'wrong');
  assert.equal(fill(2025, 12, '30 \u2126'), 'ok'); // 键盘欧姆符号 Ω 与 Ω 规范等价
  assert.equal(fill(2025, 12, '30 Ω。'), 'ok'); // 整段末尾一个句号照常容忍
  assert.equal(fill(2025, 11, '23 元'), 'wrong');
  assert.equal(fill(2025, 12, '30米'), 'wrong');
  assert.equal(fill(2025, 14, '10.5 秒'), 'wrong');
  assert.equal(fill(2026, 12, '60本本'), 'wrong');
  assert.equal(fill(2025, 12, 'R=30'), 'wrong');
  // 无别名题位：任何前后缀都不剥离，精确判分保留（等价的因式分解形式仍判错）
  assert.equal(fill(2024, 13, '20米'), 'wrong');
  assert.equal(fill(2024, 14, '6m'), 'wrong');
  assert.equal(fill(2025, 15, '14本'), 'wrong');
  assert.equal(fill(2026, 11, 'x(6x−9)'), 'wrong');
  assert.equal(fill(2026, 11, '3X(2X−3)'), 'ok'); // 无别名题位保持原归一，大小写不敏感
  // 零分母不可判（null → 400），带前缀或单位同样适用
  assert.equal(fill(2024, 11, '1/0'), null);
  assert.equal(fill(2024, 11, 'x=1/0'), null);
  assert.equal(fill(2025, 12, '30/0 Ω'), null);
  assert.equal(fill(2026, 12, '60/0本'), null);
  // 两参旧签名行为不变
  assert.equal(gradeFill('60 本', '60本'), 'ok');
  assert.equal(gradeFill('3', '30米'), 'wrong');

  // 装配：fill 入口按真实年题号取别名表，历史按提交原文保存
  const { call } = create();
  assert.deepEqual(call('POST', '/api/me/solve/2025/12/fill', { given: '30 Ω' }).data, { result: 'ok' });
  assert.deepEqual(call('POST', '/api/me/solve/2024/11/fill', { given: 'x = 3' }).data, { result: 'ok' });
  assert.deepEqual(call('GET', '/api/me/solve/2024/11').data.history.map(h => [h.given, h.result]),
    [['x = 3', 'ok']]);
});

test('E05 解答题：自评前无解析，评一问只解锁一问答案，全部自评完才给共有讲解', () => {
  const { call } = create();
  const before = call('GET', '/api/me/solve/2024/16').data.parts;
  assert.ok(before.every(p => !('answer' in p) && !('explain' in p)));
  // 题干的说明段归入第一问问法，不误拆；第二问只拿自己的问法
  const asks = call('GET', '/api/me/solve/2025/19').data.parts.map(p => p.ask);
  assert.match(asks[0], /拱门高度满足/);
  assert.match(asks[0], /求地面处的跨度/);
  assert.equal(asks[1], '距中心水平距离 1 m 的立柱多高时刚好顶到拱门？');

  assert.equal(call('POST', '/api/me/solve/2024/16/self', { part: 3, ok: true }).status, 400);
  assert.equal(call('POST', '/api/me/solve/2024/16/self', { part: 1 }).status, 400);
  assert.equal(call('POST', '/api/me/solve/2024/16/self', { part: 1, ok: 'yes' }).status, 400);
  assert.equal(call('POST', '/api/me/solve/2024/11/self', { part: 1, ok: true }), null); // 非解答题

  const first = call('POST', '/api/me/solve/2024/16/self', { part: 1, ok: true });
  assert.equal(first.status, 200);
  assert.equal(first.data.answer, '4');
  assert.ok(first.data.explain && !first.data.explain.includes('x−2'));
  const parts = call('GET', '/api/me/solve/2024/16').data.parts;
  assert.deepEqual(parts.map(p => [p.n, p.self, 'answer' in p, 'explain' in p]),
    [[1, true, true, true], [2, null, false, false]]); // 第二问仍未解锁

  const second = call('POST', '/api/me/solve/2024/16/self', { part: 2, ok: false });
  assert.equal(second.data.answer, 'x−2，x≠−2');
  assert.ok(second.data.explain && second.data.explain !== first.data.explain);
  const after = call('GET', '/api/me/solve/2024/16').data.parts;
  assert.deepEqual(after.map(p => [p.n, p.self, 'explain' in p]), [[1, true, true], [2, false, true]]);
});

test('H37 分问示范答案：solution/:n 只给该问答案，不串问不带讲解', () => {
  const { call } = create();
  assert.deepEqual(call('GET', '/api/me/solve/2024/16/solution/1').data, { answer: '4' });
  const two = call('GET', '/api/me/solve/2024/16/solution/2').data;
  assert.equal(two.answer, 'x−2，x≠−2');
  assert.ok(!('explain' in two));
  assert.equal(call('GET', '/api/me/solve/2024/16/solution/3'), null);
  assert.equal(call('GET', '/api/me/solve/2024/16/solution'), null);      // 解答题无整题答案接口
  assert.equal(call('GET', '/api/me/solve/2024/1/solution/1'), null);     // 选择题无分问
  assert.equal(call('POST', '/api/me/solve/2024/16/solution/1'), undefined);
});

test('E06 题内导航：首题无前题、末题无后题、非法题号 404', () => {
  const { call } = create();
  const head = call('GET', '/api/me/solve/2025/1').data;
  assert.deepEqual([head.prev, head.next, head.year, head.number], [null, 2, 2025, 1]);
  const tail = call('GET', '/api/me/solve/2025/23').data;
  assert.deepEqual([tail.prev, tail.next], [22, null]);
  assert.equal(call('GET', '/api/me/solve/2025/0'), null);
  assert.equal(call('GET', '/api/me/solve/2025/24'), null);
  assert.equal(call('GET', '/api/me/solve/2024/16').data.prev, 15);
});

test('真实数据：69 个数学题位全部可访问、类型判定正确、解析门槛按问生效', () => {
  // 真实 catalog.papers.math（catalog.mjs papers() 的 bySubject.math）每卷 slots 除 number/score/hasFig 外还带
  // topics/selfTests/sample/figDefaultOpen；用同构样例验证 math.mjs 不依赖字段顺序且容忍额外字段。
  const realShaped = {
    papers: { math: [2026, 2025, 2024].map(year => ({
      year,
      slots: Array.from({ length: 23 }, (_, i) => ({
        number: i + 1, score: i < 8 ? 3 : i < 10 ? 4 : i < 16 ? 4 : 6, hasFig: false,
        topics: [], selfTests: [], sample: paperPractice[`math/${year}/${i + 1}`]?.title ?? null,
        figDefaultOpen: false,
      })),
    })) },
  };
  const { call } = (() => {
    const papers = createMathPapers(new Map(), realShaped);
    return { call: (m, p, i) => papers('u-real', m, p, i) };
  })();

  const list = call('GET', '/api/me/solve');
  assert.deepEqual(list.data.years.map(y => [y.year, y.count]), [[2026, 23], [2025, 23], [2024, 23]]);

  const counts = { choice: 0, fill: 0, solve: 0 };
  for (const year of [2024, 2025, 2026]) {
    for (let number = 1; number <= 23; number++) {
      const view = call('GET', `/api/me/solve/${year}/${number}`);
      assert.ok(view, `math/${year}/${number} 无题面`);
      const data = view.data;
      assert.ok(!('answer' in data) && !('explain' in data), `math/${year}/${number} 泄露答案或解析`);
      counts[data.input]++;
      if (data.input === 'choice') {
        assert.ok(Array.isArray(data.options) && data.options.length >= 2, `选择题缺选项 ${year}/${number}`);
        // 叠加的原创多选样例是唯一多选
        assert.equal(!!data.multi, year === 2024 && number === 8, `${year}/${number} 多选判定不对`);
        if (!(year === 2024 && number === 8)) {
          assert.match(String(paperPractice[`math/${year}/${number}`].answer), /^[A-D]$/);
        }
      } else if (data.input === 'solve') {
        assert.ok(data.parts.length >= 2, `解答题分问不足 ${year}/${number}`);
        assert.ok(data.parts.every(p => !('answer' in p) && !('explain' in p)));
      }
    }
  }
  assert.deepEqual(counts, { choice: 30, fill: 15, solve: 24 });

  // 判分与解锁在真实题面上生效：单选、填空、解答逐问各验一例。
  assert.deepEqual(call('POST', '/api/me/solve/2024/1/answer', { given: 'B' }).data, { result: 'ok' });
  assert.deepEqual(call('POST', '/api/me/solve/2026/11/fill', { given: '3x(2x−3)' }).data, { result: 'ok' });
  const self = call('POST', '/api/me/solve/2025/19/self', { part: 1, ok: true });
  assert.equal(self.status, 200);
  assert.equal(self.data.answer, '4 m。'.replace('。', ''));
  assert.ok(self.data.explain);
  const parts = call('GET', '/api/me/solve/2025/19').data.parts;
  assert.deepEqual(parts.map(p => [p.n, 'answer' in p]), [[1, true], [2, false]]);
});

test('存储：按用户与题位独立，重试只追加不覆盖', () => {
  const { store, call } = create();
  call('POST', '/api/me/solve/2024/2/answer', { given: 'D' });
  const other = createMathPapers(store, catalog);
  assert.equal(other(crypto.randomUUID(), 'GET', '/api/me/solve/2024').data.slots[1].last, null);
  assert.equal(other(null, 'GET', '/api/me/solve').status, 401);
  const state = store.get('solve/' + student);
  assert.equal(state['2024/2'].answers.length, 1);
  assert.ok(state['2024/2'].answers[0].at);
});

test('旧整题历史缺 self 时不解锁分问，第 2 问先错后对仅追加该问历史', () => {
  const { store, call } = create();
  const key = 'solve/' + student;
  const path = '/api/me/solve/2024/16';
  const old = { at: '2024-06-17T07:30:00Z', given: 'B', result: 'wrong' };
  store.set(key, { '2024/16': { answers: [old] } });
  const read = () => call('GET', path).data;
  const states = view => view.parts.map(p => [p.n, p.self, 'answer' in p, 'explain' in p]);
  assert.deepEqual(states(read()), [[1, null, false, false], [2, null, false, false]]);
  assert.deepEqual(read().history, [old]);
  assert.ok(!Object.hasOwn(store.get(key)['2024/16'], 'self'));
  for (const ok of [false, true]) {
    const reply = call('POST', path + '/self', { part: 2, ok });
    assert.equal(reply.status, 200);
    assert.equal(reply.data.self, ok);
    assert.deepEqual(states(read()), [[1, null, false, false], [2, ok, true, true]]);
  }
  const history = read().history;
  assert.deepEqual(history[0], old);
  assert.deepEqual(history.slice(1).map(r => [r.given, r.result]),
    [['第 2 问', 'self-wrong'], ['第 2 问', 'self-right']]);
});

test('缺 answers 的旧行可读卷面、追加自评和选择题作答，已有分问状态保留', () => {
  const { store, call } = create();
  const path = '/api/me/solve/2024';
  store.set('solve/' + student, { '2024/16': { self: { 1: false } }, '2024/1': {} });
  assert.equal(call('GET', path).data.slots[15].last, null);
  const before = call('GET', path + '/16').data;
  assert.deepEqual(before.history, []);
  assert.deepEqual(before.parts.map(p => [p.self, 'explain' in p]), [[false, true], [null, false]]);
  assert.equal(call('POST', path + '/16/self', { part: 2, ok: true }).status, 200);
  const after = call('GET', path + '/16').data;
  assert.deepEqual(after.parts.map(p => p.self), [false, true]);
  assert.deepEqual(after.history.map(r => r.result), ['self-right']);
  assert.equal(call('POST', path + '/1/answer', { given: 'B' }).status, 200);
  assert.deepEqual(call('GET', path + '/1').data.history.map(r => r.given), ['B']);
});

test('仅 self 的旧错问订正后仍可重读，按北京日回看不预支后来的自评', () => {
  const key = 'solve/' + student;
  const store = new Map([[key, { '2024/16': { self: { 1: false } } }]]);
  let time = '2027-01-01T15:59:59Z';
  const submit = ok => {
    const papers = createMathPapers(store, catalog, () => time);
    assert.equal(papers(student, 'POST', '/api/me/solve/2024/16/self', { part: 1, ok }).status, 200);
  };
  const read = date => buildArchive({ tasks: [], events: [], date, math: structuredClone(store.get(key)) });
  const initial = read('2026-12-31');
  assert.deepEqual(initial.mistakes[0].pending, [{ n: 1, at: null }]);
  assert.deepEqual([initial.studyDays, initial.lastStudy, initial.events.length], [0, null, 0]);
  submit(false);
  assert.deepEqual(store.get(key)['2024/16'], { self: { 1: false } });
  submit(true);
  const corrected = read('2027-01-01');
  const card = corrected.mistakes[0];
  assert.equal(card?.wrongCount, 1);
  assert.equal(card.correctedCount, 1);
  assert.equal(card.lastWrong, null);
  assert.deepEqual(card.pending, []);
  assert.deepEqual(card.rows.map(r => [r.n, r.result, r.at]),
    [[1, 'self-wrong', null], [1, 'self-right', '2027-01-01T15:59:59.000Z']]);
  assert.deepEqual(corrected.events.map(r => r.result), ['self-right']);
  assert.equal(corrected.studyDays, 1);
  assert.deepEqual(read('2026-12-31'), initial);
  time = '2027-01-01T16:00:01Z';
  submit(true);
  assert.deepEqual(read('2027-01-01'), corrected);
  assert.equal(read('2027-01-02').studyDays, 1);
  submit(false);
  submit(false);
  assert.deepEqual(read('2027-01-02').mistakes[0].pending, [{ n: 1, at: '2027-01-01T16:00:01.000Z' }]);
  time = '2027-01-02T16:00:01Z';
  submit(true);
  assert.deepEqual(read('2026-12-31'), initial);
  assert.deepEqual(read('2027-01-01'), corrected);
  assert.equal(read('2027-01-02').mistakes[0].pending.length, 1);
  const latest = read('2027-01-03');
  const [last] = latest.mistakes;
  assert.deepEqual([latest.studyDays, last.wrongCount, last.correctedCount, last.pending.length], [3, 2, 2, 0]);
  assert.equal(store.get(key)['2024/16'].answers.length, 3);
});

test('混合旧行逐问补缺，已有时间的第 2 问不重复计错，两问分别订正', () => {
  const { store, call } = create();
  const key = 'solve/' + student;
  const at = '2027-01-01T08:00:00Z';
  const timed = { at, given: '第 2 问', result: 'self-wrong' };
  store.set(key, { '2024/16': { self: { 1: false, 2: false }, answers: [timed] } });
  const read = date => buildArchive({ tasks: [], events: [], date, math: store.get(key) });
  const before = read('2027-01-01');
  assert.deepEqual(before.mistakes[0].pending, [{ n: 2, at }, { n: 1, at: null }]);
  assert.equal(before.mistakes[0].wrongCount, 2);
  assert.equal(before.studyDays, 1);
  for (const part of [1, 2]) {
    assert.equal(call('POST', '/api/me/solve/2024/16/self', { part, ok: true }).status, 200);
    const [card] = read('2027-01-02').mistakes;
    assert.deepEqual(card.pending, part === 1 ? [{ n: 2, at }] : []);
    assert.deepEqual([card.wrongCount, card.correctedCount, card.lastWrong], [2, part, at]);
    assert.deepEqual(read('2027-01-01'), before);
  }
  const [card] = read('2027-01-02').mistakes;
  assert.deepEqual(card.rows.filter(r => r.result === 'self-wrong').map(r => [r.n, r.at]), [[1, null], [2, at]]);
  assert.deepEqual(store.get(key)['2024/16'].answers[0], timed);
});

test('自评追加历史行并兼容旧结构：只有 self 映射也能解锁，历史只增不改', () => {
  const { store, call } = create();
  // 旧结构：answers 为空、仅存 self 映射，照常展示解锁，不缺不重。
  store.set('solve/' + student, { '2024/16': { answers: [], self: { 1: true } } });
  const legacy = call('GET', '/api/me/solve/2024/16').data;
  assert.deepEqual(legacy.parts.map(p => [p.n, p.self]), [[1, true], [2, null]]);
  assert.deepEqual(legacy.history, []);

  // 新自评：追加历史行，self 映射与解锁语义不变。
  assert.equal(call('POST', '/api/me/solve/2024/16/self', { part: 1, ok: false }).status, 200);
  const state = store.get('solve/' + student)['2024/16'];
  assert.deepEqual(state.self, { 1: false });
  assert.deepEqual(state.answers.map(row => [row.given, row.result]), [['第 1 问', 'self-wrong']]);
  assert.ok(state.answers[0].at);
  // 重复自评同一问也只追加行，不覆盖旧行。
  assert.equal(call('POST', '/api/me/solve/2024/16/self', { part: 1, ok: true }).status, 200);
  assert.equal(store.get('solve/' + student)['2024/16'].answers.length, 2);
});

test('mathSlotShape 给学档聚合只读形状：题型与分问号，display 与缺题返回 null', () => {
  const choice = mathSlotShape(2024, 1);
  assert.equal(choice.input, 'choice');
  assert.equal(choice.multi, false);
  assert.deepEqual(choice.parts, []);
  assert.ok(choice.title);
  assert.equal(mathSlotShape(2024, 11).input, 'fill');
  assert.deepEqual(mathSlotShape(2024, 16).parts, [1, 2]);
  assert.equal(mathSlotShape(2023, 20), null);
});
