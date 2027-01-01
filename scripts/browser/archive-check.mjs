import { repoPath } from '../paths.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { collectErrors, forEachTabletPage, localOrigin, withChromium } from './common.mjs';
import { contrast } from './contrast.mjs';

// R18 与 A01–A07 学档界面端到端检查（仅用 Playwright 内置 Chromium chromium.launch()，合成随机用户隔离）。
const base = localOrigin(process.argv[2] ?? 4317);
const folder = process.env.ARCHIVE_EVIDENCE || repoPath('.local/archive');
mkdirSync(folder, { recursive: true });
const paperPractice = JSON.parse(readFileSync(repoPath('catalog/paper-practice.json'), 'utf8'));
const allItems = ['content-v2', 'drills', 'bank'].flatMap(dir =>
  readdirSync(repoPath(dir)).map(name => JSON.parse(readFileSync(repoPath(dir + '/' + name), 'utf8'))));

function answerOf(item) {
  const a = item.model.answer;
  // 精确分数分问（value+input.exact）的正例取精确式：标称小数在练习口径正是被拒写法。
  return String(a.key ?? a.accept?.[0] ?? (a.input?.exact === true ? a.expr : a.value) ?? a.expr);
}
function wrongOf(item) {
  const right = answerOf(item);
  if (/^[A-D]$/.test(right)) return 'ABCD'.split('').find(letter => letter !== right);
  return '999999';
}
const getJson = async (path, user) => {
  const res = await fetch(base + '/api/' + path, { headers: { 'X-Study': user } });
  assert.equal(res.status, 200, 'GET ' + path);
  return res.json();
};

async function seed(user) {
  const headers = { 'X-Study': user, 'Content-Type': 'application/json' };
  const post = async (path, body) => {
    const res = await fetch(base + '/api/' + path, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal(res.status, 200, 'POST ' + path + ' -> ' + res.status);
    return res.json();
  };
  const study = await getJson('study', user);
  const candidates = [...study.plan.items.map(q => ({ id: q.id })), ...study.tasks.flatMap(t => t.questions).map(q => ({ id: q.id }))];
  let practiceItem = null;
  for (const row of candidates) {
    const found = allItems.find(item => item.id === row.id);
    if (found && !found.parts && found.model?.answer?.kind === 'choice' && !practiceItem) practiceItem = found;
  }
  assert.ok(practiceItem, '应找到当前可见的无分问选择题作为合成错题');
  assert.equal((await post('grade', { id: practiceItem.id, given: wrongOf(practiceItem), requestId: crypto.randomUUID() })).result, 'wrong');

  // 数学年卷选择题错问：同一 requestId 重放两次，wrong_count 仍须为 1。
  const mp = paperPractice['math/2026/1'];
  const mWrong = mp.answer === 'B' ? 'A' : 'B';
  const retryId = crypto.randomUUID();
  for (let i = 0; i < 2; i++) {
    assert.equal((await post('me/solve/2026/1/answer', { given: mWrong, requestId: retryId })).result, 'wrong');
  }
  // 数学年卷解答题子问错问：动态读取当前真实分问号。
  const mq = await getJson('me/solve/2026/16', user);
  assert.ok(mq.parts?.length, '2026 第 16 题应为分问解答题');
  const mathPartN = mq.parts[0].n;
  const selfOut = await post('me/solve/2026/16/self', { part: mathPartN, ok: false });
  assert.equal(selfOut.self, false);
  const sci = await post('me/solve/physics/2026/22', { partId: 'p2', mark: 'wrong' });
  assert.ok(sci.parts.some(p => p.id === 'p2' && p.state === 'wrong'));

  // 核对样例：数学 2024 第 16 题第 2 问自评错问。
  await post('me/solve/2024/16/self', { part: 2, ok: false });
  await post('me/state', { pid: 'mt_7a_ch1_010', st: 'learning' });
  await post('me/state', { pid: 'mt_8b_ch23_002', st: 'weak' });
  const arc = await getJson('me/archive', user);
  assert.ok(arc.mistakes.some(m => m.type === 'paper' && m.subject === 'math' && m.number === 16));
  return { practiceItem, correct: answerOf(practiceItem), mathPartN };
}

await withChromium(async browser => {
  await forEachTabletPage(browser, async (page, { width, height }) => {
    page.setDefaultTimeout(12000);
    const user1 = crypto.randomUUID();
    const user2 = crypto.randomUUID();
    await seed(user2);
    let offlineExpected = false;
    const errors = collectErrors(page, {
      ignore: () => offlineExpected,
      pageError: e => 'pageerror: ' + e.message,
      consoleError: m => 'console: ' + m.text(),
      requestFailed: r => 'reqfail ' + r.url(),
    });
    await page.addInitScript(([a, b]) => {
      localStorage.setItem('zhongkao.active', '1');
      localStorage.setItem('zhongkao.demo.v2', a);
      localStorage.setItem('zhongkao.demo.v2.second', b);
    }, [user1, user2]);

    const archive = page.locator('[data-testid="archive"]');
    const btn = (name, root = page) => root.getByRole('button', { name, exact: typeof name === 'string' });
    async function overflow(label) {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        width + ' ' + label + ' 页面横向溢出');
    }
    async function shot(name) {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(160);
      await overflow(name);
      await page.screenshot({ path: folder + '/' + width + '-' + name + '.png' });
    }

    try {
      // 空档首次目录请求失败。仅模拟服务端历史与动态，不能开放迁移写接口。
      const mapPath = '**/api/me/subjects/math/map';
      const livePath = '**/api/me/archive';
      await page.route(livePath, async route => {
        const response = await route.fetch();
        const json = await response.json();
        json.events.unshift({ kind: 'paper', subject: 'math', year: 2024, number: 22,
          migrated: true, at: '2024-06-17T07:30:00Z', result: 'wrong' });
        for (const topic of ['mt_8b_ch23_002', 'missing_lesson_topic']) {
          json.events.push({ kind: 'lesson', action: 'start', step: 1, at: '2024-06-17T07:29:00Z',
            lessonTopic: topic, name: topic });
        }
        json.recent = json.events;
        const paper = { type: 'paper', subject: 'math', year: 2024, pending: [], href: null,
          wrongCount: 0, correctedCount: 0, staleCount: 0 };
        const corrected = { wrongCount: 1, correctedCount: 1, corrected: true };
        const old = { stale: true, result: 'wrong' };
        const imported = { migrated: true, result: 'wrong' };
        json.mistakes.push(
          { ...paper, ...corrected, key: 'math/2024/16', number: 16, staleCount: 1, href: '/solve/2024/16',
            rows: [old, { n: 2, result: 'self-wrong' }, { n: 2, result: 'self-right' }] },
          { ...paper, ...corrected, key: 'math/2026/1', year: 2026, number: 1, href: '/solve/2026/1',
            rows: [imported, { result: 'wrong' }, { result: 'ok' }] },
          { ...paper, key: 'math/2024/17', number: 17, staleCount: 1, rows: [old] },
          { ...paper, key: 'math/2024/22', number: 22, migrated: true, rows: [imported] },
        );
        await route.fulfill({ response, json });
      });
      offlineExpected = true;
      await page.route(mapPath, route => route.abort());
      await page.goto(base + '/archive');
      const mapWarning = page.getByText(/考点目录暂未加载完成/);
      await mapWarning.waitFor();
      await page.unroute(mapPath);
      offlineExpected = false;
      const migrated = page.locator('[data-testid="archive-events"] li').filter({ hasText: '2024 年第 22 题' });
      await migrated.waitFor();
      assert.match(await migrated.innerText(), /只读/);
      assert.equal(await migrated.locator('a,button').count(), 0);
      const lessonTitles = page.getByTestId('archive-events').locator('b').filter({ hasText: /^课件 · / });
      assert.deepEqual(await lessonTitles.allTextContents(), ['课件 · 一次函数的图象和性质', '课件 · 考点名称同步中']);
      const historyCard = (year, number) => archive.locator(
        '[data-testid="archive-history"] [data-archive-anchor="paper:math:' + year + ':' + number + '"]');
      for (const [year, number] of [[2024, 16], [2026, 1]]) {
        const card = historyCard(year, number);
        assert.match(await card.innerText(), /已订正 1 次/);
        assert.doesNotMatch(await card.innerText(), /不回链|仅剩失效/);
        const href = await card.getByRole('link', { name: /回看原题/ }).getAttribute('href');
        assert.equal(new URL(href, base).pathname, '/solve/' + year + '/' + number);
      }
      assert.match(await historyCard(2024, 16).innerText(), /旧版错问 1 条（只读）/);
      for (const number of [17, 22]) {
        const card = historyCard(2024, number);
        assert.match(await card.innerText(), /不回链/);
        assert.doesNotMatch(await card.innerText(), /已订正/);
        assert.equal(await card.locator('a,button').count(), 0);
      }
      await page.unroute(livePath);
      const metric = label => archive.locator('.archive-metric').filter({ hasText: label }).locator('strong');
      const firstBadge = archive.locator('.archive-badges li').filter({ hasText: '第一天' });
      assert.equal(await metric('学习天数').innerText(), '0');
      assert.equal(await metric('连续学习').innerText(), '0');
      assert.equal(await firstBadge.getAttribute('data-earned'), 'false');

      // 同账户另一端自评，当前页面不重载，刷新后分类、连学及徽章同时更新。
      const postPaper = async (path, body) => {
        const response = await fetch(base + '/api/me/solve/' + path, { method: 'POST',
          headers: { 'X-Study': user1, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        assert.equal(response.status, 200);
      };
      await postPaper('2026/17/self', { part: 2, ok: false });
      await btn('刷新学档').click();
      await archive.locator('[data-testid="archive-pending"] a[href*="/solve/2026/17"]').waitFor();
      assert.equal(await metric('学习天数').innerText(), '1');
      assert.equal(await metric('连续学习').innerText(), '1');
      assert.equal(await firstBadge.getAttribute('data-earned'), 'true');
      await mapWarning.waitFor({ state: 'detached' });
      assert.equal(await page.locator('select[aria-label="手动标记考点"] option').count(), 387);
      assert.equal(await migrated.count(), 0);

      const { practiceItem, correct, mathPartN } = await seed(user1);
      await postPaper('chemistry/2026/14', { partId: 'p2', mark: 'wrong' });
      for (const [pid, path, part] of [
        ['mt_7b_ch10_004', '/solve/2026/17', '2'],
        ['pt_8b_ch10_001', '/item/paper-physics-2026-22', 'p2'],
        ['ct_9a_ch5_005', '/item/paper-chemistry-2026-14', 'p2'],
      ]) {
        const origin = '/knowledge/' + pid;
        await page.goto(base + origin);
        const mistake = page.locator('#mistakes + .knowledge-links a[href^="' + path + '?"]');
        await mistake.click();
        await page.waitForURL(url => url.pathname === path && url.searchParams.get('part') === part);
        const focused = page.locator('.mp-part[data-archive-focus="true"],.science-part[data-archive-focus="true"]');
        await focused.waitFor();
        assert.equal(await focused.getAttribute('data-part'), part);
        await page.getByRole('link', { name: /返回原考点/ }).click();
        await page.waitForURL(url => url.pathname === origin && url.hash === '#mistakes');
        await mistake.waitFor();
      }

      // 两个入口：/archive 与 ?view=archive。
      await page.goto(base + '/archive');
      await archive.waitFor();
      await page.getByRole('heading', { name: '我的学档' }).waitFor();
      await page.goto(base + '/?view=archive');
      await archive.waitFor();
      await page.goto(base + '/archive');
      await archive.waitFor();

      // A01 概览：当前身份、累计与今日用时、最近学习、连学与徽章；在线不含完整旧档原文。
      const bodyText = () => page.locator('body').innerText();
      for (const text of ['当前身份：', '累计用时', '最近学习', '连续学习', '徽章']) {
        assert.ok((await bodyText()).includes(text), '概览缺少 ' + text);
      }
      const apiArchive = await getJson('me/archive', user1);
      assert.ok(!JSON.stringify(apiArchive).includes('password_hash'));
      const textNow = await bodyText();
      assert.ok(!textNow.includes('payload'), '学档页不应展示原始 payload 字段');

      // A03 数学年卷整题回链（同 requestId 重试只记 1 次），原卷返回路径并存。
      const pendingBox = page.locator('[data-testid="archive-pending"]');
      const mathCard = pendingBox.locator('li', { hasText: '2026 年第 1 题' }).first();
      await mathCard.waitFor();
      assert.ok((await mathCard.innerText()).includes('错 1 次'), '年卷同请求重试不得重复记次');
      assert.ok(await mathCard.locator('.archive-topic-links a').count() >= 1, '有 pids 映射的年卷卡必须有非空考点链接');
      assert.ok((await bodyText()).includes('练习累计作答'), '概览练习统计须明确标注为练习口径');
      await mathCard.getByRole('link', { name: /去订正/ }).first().click();
      await page.waitForURL(url => url.pathname === '/solve/2026/1');
      await page.getByRole('link', { name: /返回学档原位置/ }).waitFor();
      assert.ok(await page.locator('.exam-page a.back').count() >= 1, '原驾驶舱/卷面返回链接应保留');
      await shot('math-paper-backlink');
      await page.getByRole('link', { name: /返回学档原位置/ }).click();
      await archive.waitFor();
      await pendingBox.locator('li', { hasText: '2026 年第 1 题' }).first().waitFor();

      // pids 显式考点筛选：年卷错问可通过任一映射 selfTests 考点筛到，且不重复出现或重复计次。
      const mCardApi = (await getJson('me/archive', user1)).mistakes
        .find(m => m.type === 'paper' && m.subject === 'math' && m.year === 2026 && m.number === 1);
      assert.ok(mCardApi.pids?.length, '数学 2026 第 1 题应有显式 pids 映射');
      const topicSelect = page.locator('select[aria-label="筛选错题考点或技能"]');
      for (const pid of mCardApi.pids) {
        await topicSelect.selectOption(pid);
        const matchedCards = pendingBox.locator(':scope > li', { hasText: '2026 年第 1 题' });
        await matchedCards.first().waitFor();
        assert.equal(await matchedCards.count(), 1, '多个映射考点筛选不得重复记卡');
      }
      await topicSelect.selectOption('');

      // 订正往返保留已选科目与考点筛选（msub/mtopic 随回链进出题页）。
      const filterSubject = page.locator('select[aria-label="筛选错题科目"]');
      await filterSubject.selectOption('math');
      await page.waitForFunction(() => location.search.includes('msub=math'));
      const firstTopic = mCardApi.pids[0];
      await topicSelect.selectOption(firstTopic);
      await page.waitForURL(url => url.searchParams.get('mtopic') === firstTopic);
      const keepLink = pendingBox.locator(':scope > li', { hasText: '2026 年第 1 题' }).getByRole('link', { name: /去订正/ }).first();
      await keepLink.click();
      await page.waitForURL(url => url.pathname === '/solve/2026/1' && url.searchParams.get('msub') === 'math' && url.searchParams.get('mtopic') === firstTopic);
      await page.getByRole('link', { name: /返回学档原位置/ }).click();
      await archive.waitFor();
      await page.waitForFunction(pid => document.querySelector('select[aria-label="筛选错题科目"]')?.value === 'math' &&
        document.querySelector('select[aria-label="筛选错题考点或技能"]')?.value === pid, firstTopic);
      await filterSubject.selectOption('');
      await page.waitForURL(url => !url.searchParams.has('msub'));
      await topicSelect.selectOption('');
      await page.waitForFunction(() => !location.search.includes('msub=') && !location.search.includes('mtopic='));

      // A03 数学自评错问完整闭环：学档进第 2 问 -> 订正后重新自评 -> 返回原位置 -> 待办消失、历史保留。
      const independentBefore = (await getJson('study', user1)).archive.independent;
      const q16Before = await getJson('me/solve/2024/16', user1);
      const otherPartBefore = q16Before.parts.find(p => p.n !== 2);
      await pendingBox.locator('a[href*="/solve/2024/16"]').first().click();
      await page.waitForURL(url => url.pathname === '/solve/2024/16' && url.searchParams.get('part') === '2');
      const selfFocus = page.locator('[data-archive-focus="true"]');
      await selfFocus.waitFor();
      assert.equal(await selfFocus.getAttribute('data-part'), '2');
      assert.ok(await selfFocus.getByRole('button').count() >= 1, '自评错问必须有页面订正操作');
      const posSelf = await selfFocus.boundingBox();
      assert.ok(posSelf && posSelf.y >= -10 && posSelf.y < height, '第 2 问应滚入当前视口');
      await selfFocus.getByRole('button', { name: '订正后重新自评：我答对了' }).click();
      await page.waitForFunction(() => {
        const el = document.querySelector('[data-archive-focus="true"]');
        return el?.textContent.replace(/\s+/g, '').includes('我的自评答对了');
      });
      const q16After = await getJson('me/solve/2024/16', user1);
      assert.equal(q16After.parts.find(p => p.n === 2).self, true);
      if (otherPartBefore) {
        assert.equal(q16After.parts.find(p => p.n === otherPartBefore.n).self, otherPartBefore.self, '重新自评不得按问越界改其他分问');
      }
      assert.ok(q16After.history.some(h => h.result === 'self-wrong') && q16After.history.some(h => h.result === 'self-right'),
        '重新自评须保留首次错误历史');
      assert.equal((await getJson('study', user1)).archive.independent, independentBefore, '自评订正不得计入独立掌握');
      await shot('math-self-reassessed');
      await page.getByRole('link', { name: /返回学档原位置/ }).click();
      await archive.waitFor();
      await page.waitForFunction(() => {
        const pending = document.querySelector('[data-testid="archive-pending"]');
        const history = document.querySelector('[data-testid="archive-history"]')?.textContent ?? '';
        return pending && !pending.querySelector('a[href*="/solve/2024/16"]') &&
          history.includes('2024 年第 16 题') && history.includes('已订正');
      });
      const returnedCard = page.locator('.archive-cards > li[data-return-focus="true"]');
      await returnedCard.waitFor();
      assert.ok((await returnedCard.innerText()).includes('2024 年第 16 题'), '订正返回后原位置高亮卡片应为目标错题');

      // 数学年卷子问回链：定位第 mathPartN 问并高亮，返回后仍在学档。
      const mathSubLink = pendingBox.locator('li', { hasText: '2026 年第 16 题' })
        .getByRole('link', { name: new RegExp('去订正 · 第 ' + mathPartN + ' 问') });
      await mathSubLink.click();
      await page.waitForURL(url => url.pathname === '/solve/2026/16' && url.searchParams.get('part') === String(mathPartN));
      assert.ok(!page.url().includes('%22') && !decodeURIComponent(page.url()).includes('"'),
        '数学分问 URL 须为直达数值 ?part=' + mathPartN + '，实际 ' + page.url());
      const focusedMath = page.locator('.mp-part[data-archive-focus="true"]');
      await focusedMath.waitFor();
      assert.equal(await focusedMath.getAttribute('data-part'), String(mathPartN));
      await page.getByRole('link', { name: /返回学档原位置/ }).click();
      await archive.waitFor();

      // 物理年卷分问 p2 回链高亮滚至目标问，订正后返回原位置：待办消失、历史保留。
      await filterSubject.selectOption('physics');
      await page.waitForURL(url => url.searchParams.get('msub') === 'physics');
      const physCard = pendingBox.locator(':scope > li', { hasText: '物理 · 2026 年第 22 题' });
      await physCard.getByRole('link', { name: '去订正 · 第 2 问', exact: true }).click();
      await page.waitForURL(url => url.pathname === '/item/paper-physics-2026-22' && url.searchParams.get('part') === 'p2');
      assert.equal(new URL(page.url()).searchParams.get('msub'), 'physics');
      const focusedSci = page.locator('.science-part[data-archive-focus="true"]');
      await focusedSci.waitFor();
      assert.equal(await focusedSci.getAttribute('data-part'), 'p2');
      await page.waitForFunction(() => {
        const el = document.querySelector('.science-part[data-archive-focus="true"]');
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.height > 0 && r.top >= -10 && r.bottom <= window.innerHeight + 10;
      });
      await focusedSci.locator('summary').click();
      await focusedSci.getByRole('button', { name: '做对了' }).click();
      await page.locator('.science-part[data-part="p2"][data-state="right"]').waitFor();
      await page.getByRole('link', { name: /返回学档原位置/ }).click();
      await archive.waitFor();
      await page.waitForFunction(() => {
        const pending = document.querySelector('[data-testid="archive-pending"]')?.textContent ?? '';
        const history = document.querySelector('[data-testid="archive-history"]')?.textContent ?? '';
        return !pending.includes('2026 年第 22 题') && history.includes('2026 年第 22 题') && history.includes('已订正');
      });
      assert.equal(await filterSubject.inputValue(), 'physics');
      await filterSubject.selectOption('');
      await page.waitForURL(url => !url.searchParams.has('msub'));

      // 普通练习从原位置订正：URL 带 view=archive，订正后返回学档该练习待订正按钮消失。
      // 题面出现后才写入位置。订正与换档都等待这次写入，先按学档和题号确认回包。
      const withResponse = async (user, method, path, trigger) => {
        const [response] = await Promise.all([
          page.waitForResponse(r => r.url() === base + '/api/' + path && r.request().method() === method &&
            r.request().headers()['x-study'] === user),
          trigger(),
        ]);
        assert.equal(response.status(), 200, method + ' ' + path);
        return response;
      };
      const openPractice = async trigger => {
        const saved = await withResponse(user1, 'POST', 'me/items/' + practiceItem.id + '/events', trigger);
        assert.equal(saved.request().postDataJSON().kind, 'start');
        assert.equal((await saved.json()).id, practiceItem.id);
      };
      const practiceButtons = pendingBox.getByRole('button', { name: /去订正/ });
      assert.equal(await practiceButtons.count(), 1, '本用例只种了一道普通练习错题');
      await openPractice(() => practiceButtons.click());
      await page.waitForURL(url => url.searchParams.get('view') === 'archive');
      await page.getByRole('link', { name: /返回学档$/ }).waitFor();
      await page.getByRole('heading', { name: '再试一次 · 你的答案是 ' + wrongOf(practiceItem), exact: true }).waitFor();
      await page.locator('input[name="answer"][value="' + correct + '"]').check();
      const grade = await withResponse(user1, 'POST', 'grade', () => btn('提交订正').click());
      assert.equal(grade.request().postDataJSON().id, practiceItem.id);
      assert.equal(grade.request().postDataJSON().given, correct);
      assert.equal((await grade.json()).result, 'ok');
      await page.locator('.review-answer, .feedback.ok').first().waitFor();
      await page.getByRole('link', { name: /返回学档$/ }).click();
      await archive.waitFor();
      await page.waitForFunction(() => {
        const pending = document.querySelector('[data-testid="archive-pending"]');
        const history = document.querySelector('[data-testid="archive-history"]')?.textContent ?? '';
        const buttons = pending ? [...pending.querySelectorAll('button')].filter(b => b.textContent.includes('去订正')) : [];
        return buttons.length === 0 && history.includes('已订正 1 次');
      });
      await shot('after-correction');

      // A05 手动标记移动：learning -> weak -> none，DOM 与 API 同步移动，弱项文案不伪称掌握。
      const classesRoot = page.locator('#archive-classes-title').locator('..').locator('..');
      const cols = classesRoot.locator('.archive-two-col > div');
      const markForm = page.locator('.archive-mark-form');
      const markSelect = markForm.locator('select[aria-label="手动标记考点"]');
      await page.waitForFunction(() => document.querySelector('select[aria-label="手动标记考点"]')?.querySelectorAll('option').length === 387);
      const optionData = await markSelect.locator('option').evaluateAll(opts =>
        opts.map(o => [o.value, o.textContent ?? '']));
      assert.equal(new Set(optionData.map(([v]) => v)).size, 387, '全量考点选项须按 id 去重共 387 个');
      const nonPilotOpt = optionData.find(([v]) => v === 'mt_7a_ch1_010');
      assert.ok(nonPilotOpt, '387 全量目录须包含非试点考点');
      assert.ok(!nonPilotOpt[1].includes('mt_7a_ch1_010'), '选项文案不得显示原始 ID');
      assert.ok(nonPilotOpt[1].startsWith('数学 · ') && nonPilotOpt[1].length > 4);
      assert.ok(optionData.some(([, t]) => t.startsWith('物理 · ')), '全量目录须含物理真实名称');
      assert.ok(optionData.some(([, t]) => t.startsWith('化学 · ')), '全量目录须含化学真实名称');

      await markSelect.selectOption('mt_7a_ch1_010');
      await markForm.locator('select[aria-label="手动标记状态"]').selectOption('weak');
      await markForm.getByRole('button', { name: '保存标记' }).click();
      await page.waitForFunction(() => document.querySelector('.archive-mark-form [role="status"]')?.textContent?.includes('已更新'));
      const afterWeak = await getJson('me/archive', user1);
      const movedName = nonPilotOpt[1].slice(nonPilotOpt[1].indexOf('·') + 1).trim();
      assert.ok(afterWeak.learningItems.every(r => r.pid !== 'mt_7a_ch1_010'));
      const pointRows = page.getByTestId('archive-point-events').locator('li');
      const checkPointLink = href => {
        const current = new URL(page.url());
        const expected = new URLSearchParams({ from: 'archive', archiveFrom: 'dynamics' });
        for (const key of ['msub', 'mtopic']) {
          if (current.searchParams.has(key)) expected.set(key, current.searchParams.get(key));
        }
        const target = new URL(href, current);
        assert.equal(target.origin, current.origin);
        assert.equal(target.pathname, '/knowledge/mt_7a_ch1_010');
        assert.equal(target.hash, '');
        assert.deepEqual([...target.searchParams].sort(), [...expected].sort());
      };
      const waitForClassification = action => page.waitForFunction(({ action, name }) => {
        const columns = document.querySelector('#archive-classes-title')?.closest('section')?.querySelectorAll('.archive-two-col > div');
        const columnLink = 'a[href="/knowledge/mt_7a_ch1_010"]';
        const first = document.querySelector('[data-testid="archive-point-events"] li');
        if (columns?.length !== 2 || columns[0].querySelector(columnLink) || !first?.querySelector('a[href]')) return false;
        const weak = columns[1].querySelector(columnLink)?.closest('li');
        return (action === 'weak' ? weak?.querySelector('b')?.textContent === name : !weak) &&
          first.querySelector('b')?.textContent === name &&
          first.querySelector('small')?.textContent.startsWith(action === 'weak' ? '标为薄弱' : '清回未学');
      }, { action, name: movedName });
      await waitForClassification('weak');
      assert.equal(await cols.nth(1).getByText(movedName, { exact: true }).count(), 1);
      assert.equal(await cols.nth(0).getByText(movedName, { exact: true }).count(), 0);
      assert.ok(!(await cols.nth(1).innerText()).includes('mt_7a_ch1_010'), '非试点薄弱卡不得显示原始 ID');
      // 非试点详情回链合法且接口可读；标记后顶部考点动态同步显示真实名称与链接。
      await cols.nth(1).locator('a[href="/knowledge/mt_7a_ch1_010"]').waitFor();
      assert.equal((await getJson('me/knowledge/mt_7a_ch1_010', user1)).id, 'mt_7a_ch1_010');
      checkPointLink(await pointRows.first().getByRole('link', { name: '查看考点' }).getAttribute('href'));
      assert.ok((await classesRoot.innerText()).includes('不代表已掌握'));
      await markForm.locator('select[aria-label="手动标记状态"]').selectOption('none');
      await markForm.getByRole('button', { name: '保存标记' }).click();
      await page.waitForFunction(() => {
        const form = document.querySelector('.archive-mark-form [role="status"]');
        return form?.textContent.includes('已更新');
      });
      const afterNone = await getJson('me/archive', user1);
      await waitForClassification('none');
      checkPointLink(await pointRows.first().getByRole('link', { name: '查看考点' }).getAttribute('href'));
      assert.ok(afterNone.learningItems.every(r => r.pid !== 'mt_7a_ch1_010') &&
        afterNone.suggestedItems.every(r => r.pid !== 'mt_7a_ch1_010'));

      // A04 两类动态：55 次标记变更后考点标记动态只显示最近 20 条，学习动态不超过 20 条，均有回链。
      const headers = { 'X-Study': user1, 'Content-Type': 'application/json' };
      for (let i = 0; i < 55; i++) {
        await fetch(base + '/api/me/state', { method: 'POST', headers,
          body: JSON.stringify({ pid: 'mt_7a_ch1_010', st: i % 2 ? 'learning' : 'weak' }) });
      }
      await btn('刷新学档').click();
      await pointRows.nth(19).waitFor();
      assert.equal(await pointRows.count(), 20);
      assert.ok(await page.locator('[data-testid="archive-events"] li').count() <= 20);
      const latestMarks = await pointRows.evaluateAll(rows => rows.map(row => ({
        name: row.querySelector('b')?.textContent, action: row.querySelector('small')?.textContent,
        href: row.querySelector('a')?.getAttribute('href'),
      })));
      for (const [index, mark] of latestMarks.entries()) {
        assert.equal(mark.name, movedName);
        assert.ok(mark.action.startsWith(index % 2 ? '标为在学' : '标为薄弱'));
        checkPointLink(mark.href);
      }
      await shot('dynamics-and-classes');

      // 断网回退：联网失败不崩页、不丢已缓存的 387 目录与已加载学档；恢复联网后刷新清错并回到最新数据。
      const syncErr = page.locator('p[role="status"]').filter({ hasText: '动态存档暂时未能同步' });
      const cachedPaper = pendingBox.locator('a[href*="/solve/2026/17"]');
      await cachedPaper.waitFor();
      const cachedHref = await cachedPaper.getAttribute('href');
      offlineExpected = true;
      await page.context().setOffline(true);
      await btn('刷新学档').click();
      await syncErr.waitFor();
      assert.equal(await cachedPaper.getAttribute('href'), cachedHref);
      assert.equal(await page.locator('[data-testid="archive-point-events"] li').count(), 20);
      await postPaper('2026/17/self', { part: 2, ok: true });
      assert.equal(await markSelect.locator('option').count(), 387, '断网回退须保留缓存的全量目录');
      await page.context().setOffline(false);
      await page.waitForFunction(() => navigator.onLine);
      offlineExpected = false;
      await btn('刷新学档').click();
      await syncErr.waitFor({ state: 'detached' });
      await cachedPaper.waitFor({ state: 'detached' });
      await page.locator('[data-testid="archive-history"] a[href*="/solve/2026/17"]').waitFor();

      // 禁用态对比度抽验口径：直接对主操作按钮调 contrast()。
      const refreshBtn = btn('刷新学档');
      await refreshBtn.hover();
      const contrastResult = await refreshBtn.evaluate(contrast);
      assert.ok(contrastResult.ratio >= 4.5, '刷新按钮对比度 ' + contrastResult.ratio);

      // 账户切换清掉筛选、旧页和回链：带筛选与 focus 状态下切到学习者 2。
      await page.goto(base + '/archive?' + new URLSearchParams({ focus: 'mistakes', msub: 'math', mtopic: firstTopic }));
      await archive.waitFor();
      await page.waitForURL(url => url.searchParams.get('focus') === 'mistakes' &&
        url.searchParams.get('msub') === 'math' && url.searchParams.get('mtopic') === firstTopic);
      await page.waitForFunction(pid => document.querySelector('select[aria-label="筛选错题科目"]')?.value === 'math' &&
        document.querySelector('select[aria-label="筛选错题考点或技能"]')?.value === pid, firstTopic);
      checkPointLink(await pointRows.first().getByRole('link', { name: '查看考点' }).getAttribute('href'));
      await page.getByLabel('本机学档').selectOption('2');
      await page.waitForFunction(() => !location.search.includes('focus=') && !location.search.includes('q='));
      await page.waitForURL(url => !url.searchParams.has('msub') && !url.searchParams.has('mtopic'));
      assert.equal(await topicSelect.inputValue(), '');
      assert.equal(await page.locator('select[aria-label="筛选错题科目"]').inputValue(), '');
      // 学习者 1 已订正普通练习（待订正按钮 0 个），学习者 2 仍有自己的普通练习待订正（1 个），证明未串档也未留旧页。
      await page.waitForFunction(() => {
        const pending = document.querySelector('[data-testid="archive-pending"]');
        return pending && [...pending.querySelectorAll('button')].filter(b => b.textContent.includes('去订正')).length === 1;
      });
      await archive.getByText('学档编号 ' + user2, { exact: true }).waitFor();
      await pendingBox.locator('a[href*="/item/paper-physics-2026-22"]').waitFor();
      assert.equal(await archive.locator('a[href*="/solve/2026/17"]').count(), 0, '学习者 2 不得出现学习者 1 独有的年卷记录');
      // 在题目页切账户也清掉 q 回链回学档。
      await page.getByLabel('本机学档').selectOption('1');
      await page.waitForFunction(() => {
        const pending = document.querySelector('[data-testid="archive-pending"]');
        return pending && [...pending.querySelectorAll('button')].filter(b => b.textContent.includes('去订正')).length === 0;
      });
      const questionSearch = new URLSearchParams({ q: practiceItem.id, view: 'archive', part: 'p1',
        focus: 'mistakes', from: 'archive', msub: 'math', mtopic: firstTopic });
      const unavailable = new URLSearchParams(questionSearch);
      unavailable.set('q', 'unavailable-archive-question');
      await page.goto(base + '/?' + unavailable);
      await page.getByRole('heading', { name: '这道题暂不可用' }).waitFor();
      await page.getByRole('link', { name: '返回学档' }).click();
      await page.waitForURL(url => url.pathname === '/archive' && url.searchParams.get('focus') === 'mistakes' &&
        url.searchParams.get('msub') === 'math' && url.searchParams.get('mtopic') === firstTopic && url.searchParams.get('part') === 'p1');
      await archive.waitFor();
      await openPractice(() => page.goto(base + '/?' + questionSearch));
      await page.getByLabel('本机学档').waitFor();
      await page.getByRole('link', { name: /返回学档$/ }).waitFor();
      await page.locator('.review-answer input:checked:disabled[value="' + correct + '"]').waitFor();
      assert.equal(await page.getByLabel('本机学档').inputValue(), '1');
      const switched = await withResponse(user2, 'GET', 'study', () => page.getByLabel('本机学档').selectOption('2'));
      assert.equal((await switched.json()).archive.user, user2);
      await archive.waitFor();
      assert.ok(!new URL(page.url()).searchParams.has('q'), '切换身份后旧 q 参数应清除');
      await page.waitForURL(url => url.pathname === '/archive' && !url.search);
      assert.equal(await page.getByLabel('本机学档').inputValue(), '2');
      assert.equal(await filterSubject.inputValue(), '');
      assert.equal(await topicSelect.inputValue(), '');
      await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="archive-pending"] button')]
        .filter(b => b.textContent.includes('去订正')).length === 1);
      await page.getByLabel('本机学档').selectOption('1');
      await archive.waitFor();
      await shot('overview-restored');

      // 刷新后数据仍在且无控制台/网络错误。
      await page.reload();
      await archive.waitFor();
      await btn('刷新学档').waitFor();
      assert.deepEqual(errors, [], width + ' 控制台/网络错误：' + errors.join(' | '));
      console.log(width, 'R18/A01–A07 学档回链、分问订正返回、两类 20 条动态、标记移动、身份切换与刷新通过');
    } catch (e) {
      console.error(page.url(), errors, (await page.locator('body').innerText()).slice(0, 500));
      await page.screenshot({ path: folder + '/' + width + '-archive-failed.png' });
      throw e;
    }
  });
});
