import { checkPosition } from './position-check.mjs';
import { repoPath } from '../paths.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { collectErrors, collectPageErrors, localOrigin, tabletViewports, withChromium, withTouchPage } from './common.mjs';
import { contrast } from './contrast.mjs';

const base = localOrigin(process.argv[2] ?? 4317);
const folder = process.env.TODAY_EVIDENCE || repoPath('.local/today');
mkdirSync(folder, { recursive: true });
const bank = new Map(['content-v2', 'drills', 'bank'].flatMap(dir =>
  readdirSync(repoPath(dir)).map(name => {
    const item = JSON.parse(readFileSync(repoPath(dir + '/' + name)));
    return [item.id, item];
  })));
// 新上下文直接打开第二问，不能借用先前访问题库留下的样式。
async function checkColdParts(browser, viewport) {
  await withTouchPage(browser, viewport, async page => {
    const errors = collectErrors(page);
    await page.addInitScript(id => localStorage.setItem('zhongkao.demo.v2', id), crypto.randomUUID());
    await page.goto(base + '/?q=phys-motion-basic&part=p2');
    await page.locator('[data-part=p2][aria-pressed=true]').waitFor();
    const styles = await page.locator('article .parts').evaluate(group => ({
      display: getComputedStyle(group).display,
      wrap: getComputedStyle(group).flexWrap,
      inactive: getComputedStyle(group.querySelector('[data-part=p1]')).backgroundColor,
      active: getComputedStyle(group.querySelector('[data-part=p2]')).backgroundColor,
      ask: getComputedStyle(group.nextElementSibling).fontSize,
    }));
    assert.equal(styles.display, 'flex');
    assert.equal(styles.wrap, 'wrap');
    assert.notEqual(styles.active, styles.inactive, '当前分问与其他分问应有不同底色');
    assert.equal(styles.ask, '20px');

    // 直接按分问编号定位，忽略穿插在题目间的单位说明等只读页。
    const partButton = id => page.locator('article button[data-part="' + id + '"]');
    async function switchByKey(button, key, target) {
      await button.focus();
      await page.keyboard.press(key);
      await page.waitForURL(url => url.searchParams.get('part') === target);
      await page.locator('article button[data-part="' + target + '"][aria-pressed=true]').waitFor();
      assert.ok(await button.evaluate(el => el === document.activeElement), key + ' 切到 ' + target + ' 后焦点丢失');
    }
    const input = page.getByLabel('数值答案');
    for (const target of ['p1', 'p2']) {
      await input.fill('987');
      await switchByKey(partButton(target), 'Enter', target);
      assert.equal(await input.inputValue(), '', '切分问应清空未提交的作答');
    }

    await page.goto(base + '/?q=integrated-probability-basic&part=format');
    await page.locator('button[data-part=format][aria-pressed=true]').waitFor();
    const group = page.getByRole('button', { name: '两盘积分', exact: true });
    await switchByKey(group, 'Enter', 'p1');
    assert.equal(await group.getAttribute('aria-current'), 'true');
    await switchByKey(partButton('p2'), 'Space', 'p2');
    assert.deepEqual(errors, []);
  });
}

async function checkLessonRecovery(browser) {
  await withTouchPage(browser, tabletViewports()[0], async page => {
    const errors = collectErrors(page);
    const url = base + '/item/lesson-test-recovery?part=p2';
    const user = 'member-' + crypto.randomUUID();
    await page.addInitScript(id => localStorage.setItem('zhongkao.active', id), user);
    const calls = [];
    const failOnce = new Set(['/api/me', '/api/study']);
    const truncated = { status: 200, contentType: 'application/json', body: '{' };
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      calls.push(path);
      if (failOnce.delete(path)) return route.fulfill(truncated);
      if (path === '/api/me') return route.fulfill({ json: { user_id: user, nickname: '测试' } });
      if (path === '/api/study') return route.fulfill({ json: { revision: 1 } });
      // 只核对恢复后已读到原题位的请求，不需要真实课片。
      return route.fulfill(truncated);
    });
    await page.goto(url);
    const alert = page.getByRole('alert').filter({ hasText: '无法打开当前学档' });
    for (const expected of [['/api/me'], ['/api/me', '/api/me', '/api/study']]) {
      await alert.waitFor();
      assert.deepEqual(calls, expected);
      assert.equal(page.url(), url);
      await Promise.all([page.waitForEvent('load'), alert.getByRole('button', { name: '重新加载' }).tap()]);
    }
    await page.getByText('该题的旧解析暂时未能读取。').waitFor();
    assert.equal(page.url(), url);
    assert.deepEqual(calls.slice(3), ['/api/me', '/api/study', '/api/me/lessons/item/test-recovery']);
    await page.evaluate(() => {
      localStorage.setItem('zhongkao.active', '2');
      window.dispatchEvent(new StorageEvent('storage', { key: 'zhongkao.active' }));
    });
    await alert.waitFor();
    assert.equal(await page.getByText('该题的旧解析暂时未能读取。').count(), 0);
    assert.deepEqual(errors, []);
  });
}

async function checkLateLessonResponses(browser) {
  const url = base + '/item/lesson-test-late';
  for (const [delayed, action] of [
    ['/api/me', 'switch'],
    ['/api/study', 'leave'],
    ['/api/me/lessons/item/test-late', 'switch'],
    ['/api/me', 'current'],
  ]) {
    await withTouchPage(browser, tabletViewports()[0], async page => {
      page.setDefaultTimeout(9000);
      const errors = collectPageErrors(page);
      const user = 'member-' + crypto.randomUUID();
      await page.addInitScript(id => {
        if (location.pathname === '/item/lesson-test-late') localStorage.setItem('zhongkao.active', id);
      }, user);
      const gate = Promise.withResolvers();
      let held = false;
      await page.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname;
        if (path === delayed && !held) {
          held = true;
          await gate.promise;
          if (action !== 'switch') return route.fulfill({ status: 401, json: {} });
        }
        if (path === '/api/me') return route.fulfill({ json: { user_id: user, nickname: '测试' } });
        // 离页后科目页自行读取进度，使用截断回包确认新页面已挂载。
        if (path === '/api/study' && action === 'leave') return route.fulfill({ body: '{' });
        return route.fulfill({ json: { revision: 1 } });
      });
      let request;
      try {
        [request] = await Promise.all([page.waitForRequest(base + delayed), page.goto(url)]);
        if (action === 'leave') {
          await page.getByRole('link', { name: /返回科目/ }).tap();
          await page.getByRole('heading', { name: '学档未能打开' }).waitFor();
        } else if (action === 'switch') {
          await page.evaluate(() => {
            localStorage.setItem('zhongkao.active', '2');
            window.dispatchEvent(new StorageEvent('storage', { key: 'zhongkao.active' }));
          });
          await page.getByRole('alert').filter({ hasText: '无法打开当前学档' }).waitFor();
        }
        await page.evaluate(() => sessionStorage.setItem('cockpit-position-test', 'new'));
      } finally {
        gate.resolve();
        await page.unrouteAll({ behavior: 'wait' });
      }
      const response = await request.response();
      assert.equal(response.status(), action === 'switch' ? 200 : 401);
      if (action === 'current') {
        await page.waitForURL(base + '/login');
        assert.equal(await page.evaluate(() => localStorage.getItem('zhongkao.active')), 'out');
      } else {
        await response.finished();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(page.url(), action === 'leave' ? base + '/subjects' : url, delayed);
        assert.equal(await page.evaluate(() => localStorage.getItem('zhongkao.active')), action === 'leave' ? user : '2');
        assert.equal(await page.evaluate(() => sessionStorage.getItem('cockpit-position-test')), 'new', delayed);
      }
      assert.deepEqual(errors, []);
    });
  }
}

async function checkViewport(browser, { width, height }) {
  await checkColdParts(browser, { width, height });
  await withTouchPage(browser, { width, height }, async page => {
    const user = crypto.randomUUID();
    const headers = { 'X-Study': user, 'Content-Type': 'application/json' };
    const study = async () => (await fetch(base + '/api/study', { headers })).json();
    const btn = name => page.getByRole('button', { name, exact: typeof name === 'string' });
    page.setDefaultTimeout(9000);
    const errors = collectErrors(page);
    await page.addInitScript(id => localStorage.setItem('zhongkao.demo.v2', id), user);
    async function snapshot(name) {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(160);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        [...document.querySelectorAll('.skills-dialog[open],.goal-line')].every(el => el.scrollWidth <= el.clientWidth + 1)));
      await page.screenshot({ path: folder + '/' + width + '-' + name + '.png' });
    }
    async function complete() {
      for (let i = 0; i < 30; i++) {
        const data = await study();
        const target = data.plan.items.find(q => !q.done && q.kind !== 'review');
        if (!target) return data.feedback.firstGoal;
        const row = bank.get(target.id);
        assert.ok(row);
        const visible = [...data.tasks.flatMap(t => t.questions), ...data.drills].find(q => q.id === row.id);
        for (const p of row.parts ?? [row]) {
          if (row.parts && !visible.parts.some(v => v.id === p.id && v.result !== 'ok')) continue;
          const a = p.model.answer;
          // 精确分数分问（value+input.exact）的正例取精确式：标称小数在练习口径正是被拒写法。
          const given = String(a.key ?? a.accept?.[0] ?? (a.input?.exact === true ? a.expr : a.value) ?? a.expr);
          const response = await fetch(base + '/api/grade', { method: 'POST', headers,
            body: JSON.stringify({ id: row.id, given, partId: row.parts && p.id, requestId: crypto.randomUUID() }) });
          assert.equal(response.status, 200, target.id);
          assert.equal((await response.json()).result, 'ok');
        }
      }
      assert.fail('计划未能收束');
    }
    try {
      await page.goto(base + '/today');
      const dialog = page.getByRole('dialog', { name: '技能进度' });
      await btn(/技能进度与徽章/).tap();
      await dialog.getByText(/35 项技能/).waitFor();
      await btn('数学试点').tap();
      await dialog.getByText(/12 个考点 · 24 项技能/).waitFor();
      await btn('缺题 0').tap();
      await dialog.getByRole('link', { name: '回科目目录' }).waitFor();
      await btn('未覆盖 24').tap();
      await snapshot('pilot');
      await btn('关闭').tap();
      await page.locator('summary').filter({ hasText: '查看全部可学' }).tap();
      await page.locator('[data-ordinary="phys-motion-basic"]').tap();
      const answer = page.getByLabel('数值答案');
      // 服务端已记账，分别截断判分和紧随的进度回包。切回标签页读到新作答后，
      // 原来的重试提示必须随旧实例消失，此时再次提交会被视为新订正。
      async function refreshAfterTruncatedReply(path, message, nextButton) {
        const alert = page.getByRole('alert').filter({ hasText: message });
        await page.route('**/api/' + path, async route => {
          const response = await route.fetch();
          assert.equal(response.status(), 200);
          await route.fulfill({ status: 200, contentType: 'application/json', body: '{' });
        }, { times: 1 });
        await btn('提交答案').tap();
        await alert.waitFor();
        await Promise.all([
          page.waitForResponse(r => r.url().endsWith('/api/study') && r.ok()),
          page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))),
        ]);
        await btn(nextButton).waitFor();
        assert.equal(await alert.count(), 0, '自动刷新后仍显示旧判分提示');
      }
      await answer.fill('3');
      await refreshAfterTruncatedReply('grade', '提交失败，请重试。', '继续第2问');
      await btn('继续第2问').tap();
      await page.locator('[data-part=p2][aria-pressed=true]').waitFor();
      await answer.fill('1');
      await refreshAfterTruncatedReply('study', '已判分，进度读取失败。原样提交可重新读取进度。', '提交订正');
      await btn('提交订正').waitFor();
      await btn('查看讲解').tap();
      // 讲解翻步：第一步时“上一步”禁用，成色后对比度 ≥4.5 且底色不与可用态深绿相同；“下一步”可用同样达标。
      const prevStep = btn('上一步');
      await prevStep.waitFor();
      assert.ok(await prevStep.isDisabled());
      const lockedStep = await prevStep.evaluate(contrast);
      assert.ok(lockedStep.ratio >= 4.5, '翻步禁用对比度 ' + lockedStep.ratio);
      assert.notEqual(await prevStep.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(23, 96, 82)');
      const nextStep = btn('下一步');
      await nextStep.waitFor();
      assert.equal(await nextStep.isDisabled(), false);
      const readyStep = await nextStep.evaluate(contrast);
      assert.ok(readyStep.ratio >= 4.5, '翻步可用对比度 ' + readyStep.ratio);
      await nextStep.tap();
      await page.getByText(/第 2 \/ /).waitFor();
      const back = page.getByRole('link', { name: /返回今日/ });
      await back.tap();
      await btn('继续上次学习').waitFor();
      await page.reload();
      await btn('继续上次学习').tap();
      await page.locator('[data-part=p2][aria-pressed=true]').waitFor();
      await page.getByText(/第 2 \/ /).waitFor();
      await snapshot('resume');
      // X01 受控迟包：第一问 /events 已发出但扣住回包，点订正第二问快速切回。
      // 切回后必须立刻仍在刚看的第 2 步，迟到的旧回包不得踢回第 1 步，也不得循环重发；
      // 先后由路由内承诺决定，末尾等待仅作稳定期观察，不参与排序。
      await checkPosition(page, () => page.locator('[data-part=p1]').tap(), async () => {
        await btn('订正第2问').tap();
        await page.locator('[data-part=p2][aria-pressed=true]').waitFor();
        await page.getByText(/第 2 \/ /).waitFor();
      }, async seq => {
        const resume = (await study()).resume;
        assert.deepEqual([resume.partId, resume.step], ['p2', 2]);
        await page.waitForTimeout(400);
        assert.deepEqual(seq, [['p1', 0], ['p2', 2]]);
        await page.getByText(/第 2 \/ /).waitFor();
      });
      // X02 翻步快照失败：position 已写入而 GET study 503 时，页面必须停在原步并保住实际展示步数，
      // 只有拿到成功快照才淘汰旧记忆；先后全部由响应承诺决定。
      let resume;
      // 浏览器会为 503 资源加载记一条控制台报错，只在注入窗口内按精确地址与逐字文本单独计数。
      const study503Text = 'Failed to load resource: the server responded with a status of 503 (Service Unavailable)';
      let study503Console = 0;
      const consoleProbe = m => {
        if (m.type() === 'error' && m.text() === study503Text && m.location()?.url === base + '/api/study') study503Console++;
      };
      await page.route('**/api/study', async route => {
        assert.equal(route.request().method(), 'GET');
        await route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
      }, { times: 1 });
      page.on('console', consoleProbe);
      try {
        await Promise.all([
          page.waitForResponse(r => r.url().endsWith('/api/study') && r.status() === 503),
          btn('下一步').tap(),
        ]);
        await page.getByText('操作失败，请刷新后再试。').waitFor();
        await page.getByText(/第 2 \/ /).waitFor();
        resume = (await study()).resume;
        assert.deepEqual([resume.partId, resume.step], ['p2', 3]);
        const event = () => page.waitForResponse(r => r.url().endsWith('/api/me/items/phys-motion-basic/events') && r.ok());
        await Promise.all([event(), page.locator('[data-part=p1]').tap()]);
        await Promise.all([event(), btn('订正第2问').tap()]);
        await page.getByText(/第 2 \/ /).waitFor();
        resume = (await study()).resume;
        assert.deepEqual([resume.partId, resume.step], ['p2', 2]);
      } finally {
        page.off('console', consoleProbe);
        await page.unrouteAll({ behavior: 'wait' });
      }
      // 再次翻步：拿到成功快照后进入第 3 步；后翻、切换清理与重载均保住实际步数。
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/api/study') && r.ok()),
        btn('下一步').tap(),
      ]);
      await page.getByText(/第 3 \/ /).waitFor();
      resume = (await study()).resume;
      assert.deepEqual([resume.partId, resume.step], ['p2', 3]);
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/api/study') && r.ok()),
        btn('上一步').tap(),
      ]);
      await page.getByText(/第 2 \/ /).waitFor();
      resume = (await study()).resume;
      assert.deepEqual([resume.partId, resume.step], ['p2', 2]);
      const cleanupEvent = () => page.waitForResponse(r => r.url().endsWith('/api/me/items/phys-motion-basic/events') && r.ok());
      await Promise.all([cleanupEvent(), page.locator('[data-part=p1]').tap()]);
      await Promise.all([cleanupEvent(), btn('订正第2问').tap()]);
      await page.getByText(/第 2 \/ /).waitFor();
      await page.reload();
      await page.getByText(/第 2 \/ /).waitFor();
      resume = (await study()).resume;
      assert.deepEqual([resume.partId, resume.step], ['p2', 2]);
      // 翻步快照的 503 是本用例注入的预期失败：响应条目与精确地址逐字文本的控制台报错各恰好一条，
      // 分别移除后交还既有断言；其他时段、其他地址、文本不同或重复出现的条目仍会让全局断言失败。
      const failedAt = errors.indexOf('503 ' + base + '/api/study');
      assert.notEqual(failedAt, -1, '翻步快照 503 未到达页面');
      errors.splice(failedAt, 1);
      assert.equal(study503Console, 1, '预期控制台报错应恰好一次，实际 ' + study503Console);
      const consoleRows = errors.filter(t => t === study503Text);
      assert.deepEqual(consoleRows, [study503Text], '控制台报错条目应恰好一条');
      errors.splice(errors.indexOf(study503Text), 1);
      await page.locator('[data-part=p1]').tap();
      await btn('订正第2问').tap();
      await answer.fill('2.4');
      await btn('提交订正').tap();
      await page.getByText('整题已完成').waitFor();
      await back.tap();
      await btn('20 分钟').tap();
      await page.locator('button[aria-pressed=true]').filter({ hasText: '20 分钟' }).waitFor();
      const first = await complete();
      assert.equal(first.minutes, 20);
      const refresh = page.waitForResponse(r => r.url().endsWith('/api/study'));
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
      await refresh;
      await page.getByText('今日宝箱已开启').waitFor();
      await btn('60 分钟').tap();
      await page.locator('button[aria-pressed=true]').filter({ hasText: '60 分钟' }).waitFor();
      assert.deepEqual((await study()).feedback.firstGoal, first);
      assert.deepEqual(await complete(), first);
      await page.reload();
      await page.getByText('今日小结').waitFor();
      await page.getByText(/首次达标 · 20 分钟/).waitFor();
      await snapshot('finished');
      await btn(/技能进度与徽章/).tap();
      await dialog.getByText('今日达标 · 已获得').waitFor();
      await dialog.locator('.progress-tasks button').first().tap();
      await back.tap();
      await page.getByText('今日宝箱已开启').waitFor();
      assert.deepEqual(errors, []);
      console.log(width, '技能试点、跨分问订正、讲解续做、缓存恢复、预算变更与首次达标通过');
    } catch (e) {
      console.error('今日页检查失败', width);
      await page.screenshot({ path: folder + '/' + width + '-failed.png' });
      throw e;
    }
  });
  // 忙时禁用悬停：拦截 settings 保持真实 busy（不改 DOM 禁用），独立学档避免动上方用户计划。
  await checkBusy(browser, { width, height });
  // T08 答对后导航：每个尺寸用独立新合成用户，不污染上面的既有流程。
  await withTouchPage(browser, { width, height }, async solo => {
    const learner = crypto.randomUUID();
    const soloHeaders = { 'X-Study': learner, 'Content-Type': 'application/json' };
    const soloBtn = name => solo.getByRole('button', { name, exact: typeof name === 'string' });
    const soloOverflow = async () => assert.ok(await solo.evaluate(() =>
      document.documentElement.scrollWidth <= innerWidth), '页面横向溢出');
    solo.setDefaultTimeout(9000);
    const soloErrors = collectErrors(solo);
    await solo.addInitScript(id => localStorage.setItem('zhongkao.demo.v2', id), learner);
    try {
      const first = (await (await fetch(base + '/api/study', { headers: soloHeaders })).json())
        .plan.items.find(row => !row.done && row.kind !== 'review');
      const key = bank.get(first.id).model.answer.key;
      await solo.goto(base + '/today');
      const plan = solo.getByTestId('plan');
      await plan.locator('button').first().tap();
      await solo.locator(`input[name="answer"][value="${key}"]`).check();
      await soloBtn('提交答案').tap();
      await solo.getByText('答对了').waitFor();
      // 今日第一题独立答对：复习区出现相邻操作按钮，间距至少 8px，窄屏可换行。
      await soloBtn(/继续专项/).waitFor();
      const gap = await solo.evaluate(() => {
        const rows = [...document.querySelectorAll('.review-answer > button')];
        if (rows.length < 2) throw new Error('答对后缺少相邻操作按钮');
        let least = Infinity;
        for (let i = 1; i < rows.length; i++) {
          const a = rows[i - 1].getBoundingClientRect();
          const b = rows[i].getBoundingClientRect();
          least = Math.min(least, b.top === a.top ? b.left - a.right : b.top - a.bottom);
        }
        return least;
      });
      assert.ok(gap >= 8 - 1e-3, '操作按钮间距不足 8px：' + gap);
      await soloOverflow();
      await solo.screenshot({ path: folder + '/' + width + '-answered.png' });
      // 点下一项、后退两次和刷新仍显示已完成。
      const next = solo.locator('button.today-next');
      const before = solo.url();
      await next.tap();
      await solo.waitForURL(url => url.href !== before);
      await solo.getByRole('link', { name: /返回今日/ }).waitFor();
      await solo.goBack();
      await next.waitFor();
      await solo.goBack();
      await plan.getByText('已完成', { exact: true }).first().waitFor();
      await solo.reload();
      await plan.getByText('已完成', { exact: true }).first().waitFor();
      await soloOverflow();
      // 服务端学档与页面口径一致：计划项已完成且为独立答对。
      const soloStudy = await (await fetch(base + '/api/study', { headers: soloHeaders })).json();
      assert.ok(soloStudy.plan.items.find(row => row.id === first.id).done);
      assert.equal(soloStudy.review.summary.independent, 1);
      assert.deepEqual(soloErrors, []);
      console.log(width, '答对后点下一项、后退两次与刷新仍显示已完成，操作按钮间距通过');
    } catch (e) {
      console.error('今日页检查失败', width);
      await solo.screenshot({ path: folder + '/' + width + '-solo-failed.png' });
      throw e;
    }
  });
}

async function checkBusy(browser, viewport) {
  const busyPage = await browser.newPage({ viewport });
  try {
    await busyPage.addInitScript(id => localStorage.setItem('zhongkao.demo.v2', id), crypto.randomUUID());
    busyPage.setDefaultTimeout(9000);
    let releaseSettings;
    const settingsGate = new Promise(resolve => { releaseSettings = resolve; });
    await busyPage.route('**/api/settings', async route => {
      await settingsGate;
      await route.continue();
    });
    try {
      await busyPage.goto(base + '/today');
      const primary = busyPage.locator('.study-list .study-primary').first();
      await primary.waitFor();
      const currentBudget = await busyPage.locator('.study-options button[aria-pressed=true]').textContent();
      const altBudget = currentBudget === '20 分钟' ? '40 分钟' : '20 分钟';
      await busyPage.getByRole('button', { name: altBudget, exact: true }).click();
      await busyPage.locator('.study-primary:disabled').first().waitFor();
      for (const target of [busyPage.locator('.study-list .study-primary:disabled').first(),
        busyPage.locator('.study-bar nav button:disabled').first()]) {
        await target.hover({ force: true });
        await busyPage.waitForTimeout(100);
        assert.ok(await target.evaluate(el => el.matches(':hover') && el.matches(':disabled')));
        const state = await target.evaluate(contrast);
        assert.ok(state.ratio >= 4.5, '忙时悬停禁用对比度 ' + state.ratio);
        assert.notEqual(await target.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(12, 67, 56)');
      }
    } finally {
      releaseSettings();
      await busyPage.unrouteAll({ behavior: 'wait' });
      await busyPage.locator('.study-primary:enabled').first().waitFor();
    }
  } finally {
    await busyPage.close();
  }
}

await withChromium(async browser => {
  await checkLessonRecovery(browser);
  await checkLateLessonResponses(browser);
  for (const viewport of tabletViewports()) await checkViewport(browser, viewport);
});
