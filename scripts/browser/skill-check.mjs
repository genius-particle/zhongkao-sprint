import { repoPath } from '../paths.mjs';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { collectErrors, forEachTabletPage, localOrigin, tabletViewports, withChromium } from './common.mjs';

const base = localOrigin(process.argv[2] ?? 4317);
const folder = process.env.SKILL_EVIDENCE ?? repoPath('.local/skills');
mkdirSync(folder, { recursive: true });
const prefix = 'math-mt8b-ch23-002-slope-';
const topic = base + '/knowledge/mt_8b_ch23_002';
await withChromium(async browser => {
  await forEachTabletPage(browser, async (page, { width }) => {
    const student = crypto.randomUUID();
    const headers = { 'X-Study': student, 'Content-Type': 'application/json' };
    page.setDefaultTimeout(8500);
    await page.addInitScript(id => localStorage.setItem('zhongkao.demo.v2', id), student);
    const errors = collectErrors(page);
    const group = page.locator('.knowledge-skill[aria-label="判断增减性"]');
    const boost = group.locator('.knowledge-reinforce');
    const grade = async (suffix, given, expected) => {
      const result = await fetch(base + '/api/grade', {
        method: 'POST', headers, body: JSON.stringify({ id: prefix + suffix, given, requestId: crypto.randomUUID() }),
      });
      assert.equal(result.status, 200, suffix);
      assert.equal((await result.json()).result, expected, suffix);
    };
    const status = async (id, code) => {
      const res = await fetch(base + '/api/me/items/' + prefix + id, { headers });
      assert.equal(res.status, code, id);
      await res.arrayBuffer();
    };
    const snap = async name => {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(150);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        [...document.querySelectorAll('.knowledge-skill,.knowledge-reinforce')].every(el =>
          el.scrollWidth <= el.clientWidth + 1)), name);
      await page.screenshot({ path: folder + '/' + width + '-' + name + '.png' });
    };
    try {
      await status('retest', 404);
      await grade('start', '1', 'wrong');
      await grade('start', '2', 'wrong');
      await page.goto(topic);
      await group.waitFor();
      assert.equal(await boost.count(), 0);
      await grade('basic', 'A', 'wrong');
      await page.reload();
      const target = boost.locator('button[data-drill$="slope-standard"]');
      await target.waitFor();
      assert.match(await group.locator('h3').innerText(), /答错 2/);
      await page.locator('.knowledge-paper').filter({ hasText: '未就绪' }).waitFor();
      await group.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await snap('recommend');
      await target.tap();
      await page.getByLabel('数值答案').fill('-2');
      await page.getByRole('button', { name: '提交答案' }).tap();
      await page.getByText(/答对了/).first().waitFor();
      await page.getByRole('link', { name: /返回考点/ }).tap();
      await boost.locator('button[data-drill$="slope-variant"]').waitFor();
      // 在送达服务端前扣住 start。题面一出现就返回，直到考点页接手等待才放行。
      const eventUrl = base + '/api/me/items/' + prefix + 'variant/events';
      const hold = Promise.withResolvers();
      await page.route(eventUrl, async route => {
        await hold.promise;
        await route.continue();
      }, { times: 1 });
      try {
        const [request] = await Promise.all([
          page.waitForRequest(eventUrl),
          (async () => {
            await group.locator('.knowledge-drills [data-drill$="slope-variant"]').tap();
            await page.getByLabel('数值答案').waitFor();
            await page.getByRole('link', { name: /返回考点/ }).tap();
          })(),
        ]);
        assert.equal(request.postDataJSON().kind, 'start');
        await page.getByRole('status').filter({ hasText: '正在保存学习位置' }).waitFor();
        const returned = new URL(page.url());
        assert.equal(returned.origin + returned.pathname, topic);
        assert.equal(returned.searchParams.get('skill'), '判断增减性');
        assert.equal(returned.hash, '#practice');
      } finally {
        hold.resolve();
      }
      await group.locator('.knowledge-shortfall').waitFor();
      await group.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await snap('shortfall');
      await grade('basic', 'C', 'ok');
      await page.reload();
      await group.waitFor();
      assert.equal(await boost.count(), 0);
      await grade('start', '9', 'ok');
      await status('retest', 404);
      await grade('variant', '3', 'ok');
      await status('retest', 200);
      await status('next', 404);
      await status('transfer', 404);
      await page.reload();
      await group.waitFor();
      assert.match(await group.locator('h3').innerText(), /答对 4/);
      await group.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await snap('corrected');
      assert.deepEqual(errors, []);
      console.log(width, '同技能补强、返回、无未见题、订正、保留题解锁与跨日锁定通过');
    } catch (e) {
      console.error(page.url(), errors, (await page.locator('body').innerText()).slice(0, 420));
      await page.screenshot({ path: folder + '/' + width + '-failure.png' });
      throw e;
    }
    // —— #31 回归：受控拦截 start 写入，覆盖明确失败、重试、始终无响应、可操作恢复、换档、离开与在途请求中止。——
    // 在独立页面写入确定的新学档，不与 #30 的初始化脚本竞争同一键。
    const gate = Promise.withResolvers();
    const hold = Promise.withResolvers();
    const stayHold = Promise.withResolvers();
    const profiles = { home: crypto.randomUUID(), away: crypto.randomUUID() };
    let page2 = null;
    let errors2 = [];
    try {
      page2 = await browser.newPage({
        viewport: tabletViewports().find(item => item.width === width) ?? tabletViewports()[0], hasTouch: true });
      page2.setDefaultTimeout(8500);
      // 控制台报错默认不带资源地址；附加 location URL 供受控时间段精确核对，其余采集保持不变。
      errors2 = collectErrors(page2, {
        consoleError: message => message.text() + ' @ ' + (message.location()?.url ?? ''),
      });
      await page2.addInitScript(ids => {
        // 只在首次导航写入合成学档，之后正常换档与重新加载不得被初始化脚本写回。
        if (localStorage.getItem('zhongkao.seed')) return;
        localStorage.setItem('zhongkao.seed', '1');
        localStorage.setItem('zhongkao.active', '2');
        localStorage.setItem('zhongkao.demo.v2.second', ids.home);
        localStorage.setItem('zhongkao.demo.v2', ids.away);
      }, profiles);
      await page2.goto(topic);
      const group2 = page2.locator('.knowledge-skill[aria-label="判断增减性"]');
      await group2.waitFor();
      const standard = group2.locator('.knowledge-drills [data-drill$="slope-standard"]');
      const variant = group2.locator('.knowledge-drills [data-drill$="slope-variant"]');
      const back = page2.getByRole('link', { name: /返回考点/ });
      const savingStatus = page2.getByRole('status').filter({ hasText: '正在保存学习位置' });
      const unconfirmed = page2.getByText('学习位置保存尚未确认');
      const failure = page2.getByText('未能保存学习位置，请重新打开练习。');
      const reload = page2.getByRole('button', { name: '重新加载' });
      const account = page2.getByLabel('本机学档');
      const idle = page2.locator('.study-home[aria-busy="false"]');
      const switchTarget = slot => page2.waitForFunction(
        expected => document.querySelector('.study-identity select')?.value === expected, slot, { timeout: 8500 });
      const studyRead = studentId => page2.waitForResponse(response =>
        response.url() === base + '/api/study' && response.request().headers()['x-study'] === studentId,
        { timeout: 8500 });
      const eventPath = id => '/api/me/items/' + prefix + id + '/events';
      const eventsUrl = id => base + eventPath(id);
      const standardUrl = eventsUrl('standard');
      const variantUrl = eventsUrl('variant');
      const studyOf = async id => {
        const res = await fetch(base + '/api/study', { headers: { 'X-Study': id } });
        assert.equal(res.status, 200, 'GET /api/study');
        return res.json();
      };
      const posts = [];
      const grades = [];
      page2.on('request', request => {
        if (request.method() === 'POST' && request.url().startsWith(base + '/api/me/items/')) posts.push(request);
        if (request.method() === 'POST' && request.url() === base + '/api/grade') grades.push(request);
      });
      const consoleLog = [];
      const failureLog = [];
      page2.on('console', message => {
        if (message.type() === 'error') consoleLog.push({
          text: message.text(), url: message.location()?.url ?? '', at: Date.now(),
        });
      });
      page2.on('requestfailed', request => {
        failureLog.push({ url: request.url(), error: request.failure()?.errorText ?? '', at: Date.now() });
      });
      const postSequence = () => posts.map(request => [new URL(request.url()).pathname, request.postDataJSON()?.kind]);
      // 明确失败：写入先被扣住，等待状态出现后再放行为拒绝，提示未保存并保留推荐与练习入口。
      const faultConsoleText = 'Failed to load resource: net::ERR_FAILED';
      await page2.route(standardUrl, async route => {
        await gate.promise;
        await route.abort();
      }, { times: 1 });
      const [first] = await Promise.all([
        page2.waitForRequest(standardUrl),
        (async () => {
          await standard.tap();
          await back.waitFor();
        })(),
      ]);
      assert.equal(first.postDataJSON().kind, 'start');
      assert.equal(posts.length, 1);
      await back.tap();
      await savingStatus.waitFor();
      const faultStartedAt = Date.now();
      const [consoleMessage, failedRequest] = await Promise.all([
        page2.waitForEvent('console', {
          predicate: message => message.type() === 'error' && message.text() === faultConsoleText &&
            message.location()?.url === standardUrl,
        }),
        page2.waitForEvent('requestfailed', {
          predicate: request => request.url() === standardUrl && request.failure()?.errorText === 'net::ERR_FAILED',
        }),
        failure.waitFor(),
        group2.waitFor(),
        Promise.resolve().then(() => gate.resolve()),
      ]);
      const faultEndedAt = Date.now();
      assert.equal(consoleMessage.location()?.url, standardUrl);
      assert.equal(failedRequest.failure()?.errorText, 'net::ERR_FAILED');
      // 受控时间段内按资源 URL 精确核对 console location 与 requestfailed 各一次；其他时段、其他地址或额外条目仍会保留。
      const duringFault = at => at >= faultStartedAt && at <= faultEndedAt;
      assert.equal(consoleLog.filter(entry => duringFault(entry.at) && entry.text === faultConsoleText &&
        entry.url === standardUrl).length, 1, '受控失败应产生一条对应 URL 的控制台报错');
      assert.equal(failureLog.filter(entry => duringFault(entry.at) && entry.url === standardUrl &&
        entry.error === 'net::ERR_FAILED').length, 1, '受控失败应产生一条对应 URL 的请求失败');
      // 只豁免已精确核对的两条受控失败记录，其余采集与断言保留。
      const removeCollected = expected => {
        const index = errors2.indexOf(expected);
        assert.notEqual(index, -1, '受控失败条目应已进入错误采集: ' + expected);
        errors2.splice(index, 1);
      };
      removeCollected(standardUrl);
      removeCollected(faultConsoleText + ' @ ' + standardUrl);
      assert.deepEqual(errors2, []);
      // 重试：重新打开练习补发一次 start，返回后不再等待已失败的写入。
      const [retried] = await Promise.all([
        page2.waitForRequest(standardUrl),
        (async () => {
          await standard.tap();
          await back.waitFor();
        })(),
      ]);
      assert.equal(retried.postDataJSON().kind, 'start');
      await back.tap();
      await group2.waitFor();
      assert.equal(await failure.count(), 0);
      assert.equal(posts.length, 2);
      assert.deepEqual(postSequence(), [[eventPath('standard'), 'start'], [eventPath('standard'), 'start']]);
      // 始终无响应：打开标准题后立即返回考点；旧请求在等待上限后中止并移出待等待，恢复入口保持可操作。
      const holdDone = Promise.withResolvers();
      let holdOutcome = 'pending';
      await page2.route(standardUrl, async route => {
        await hold.promise;
        try {
          await route.continue();
          holdOutcome = 'continued';
        } catch {
          holdOutcome = 'canceled';
        } finally {
          holdDone.resolve();
        }
      }, { times: 1 });
      const [held] = await Promise.all([
        page2.waitForRequest(standardUrl),
        (async () => {
          await standard.tap();
          await back.waitFor();
        })(),
      ]);
      assert.equal(held.postDataJSON().kind, 'start');
      assert.equal(posts.length, 3);
      await back.tap();
      await savingStatus.waitFor();
      await unconfirmed.waitFor({ timeout: 15000 });
      assert.ok(await reload.isVisible());
      assert.ok(await page2.getByRole('link', { name: '选择本机学档' }).isVisible());
      await page2.screenshot({ path: folder + '/' + width + '-position-recovery.png' });
      // 离开：经选择本机学档到登录页，再从本机演示回到同一学档，按服务端真实进度恢复。
      await Promise.all([
        page2.getByRole('heading', { name: '登录学习档案' }).waitFor(),
        page2.getByRole('link', { name: '选择本机学档' }).tap(),
      ]);
      const [homeRead] = await Promise.all([
        studyRead(profiles.home),
        page2.getByRole('button', { name: '学习者 2' }).tap(),
      ]);
      assert.equal(homeRead.status(), 200);
      await switchTarget('2');
      await idle.waitFor();
      await page2.goto(topic);
      await group2.waitFor();
      assert.equal(await unconfirmed.count(), 0);
      assert.equal(await failure.count(), 0);
      assert.match(await standard.innerText(), /未答/);
      // 换档：旧学档写入仍被扣住时切到另一学档，进度响应按目标学档头匹配，旧请求不得串档。
      const [awayRead] = await Promise.all([
        studyRead(profiles.away),
        account.selectOption('1'),
      ]);
      assert.equal(awayRead.status(), 200);
      await switchTarget('1');
      await idle.waitFor();
      assert.equal(await unconfirmed.count(), 0);
      assert.equal(await failure.count(), 0);
      // 换回原学档：重新读取服务端当前进度，结果与被扣住的旧请求无关。
      const [backHomeRead] = await Promise.all([
        studyRead(profiles.home),
        account.selectOption('2'),
      ]);
      assert.equal(backHomeRead.status(), 200);
      await switchTarget('2');
      await idle.waitFor();
      await page2.goto(topic);
      await group2.waitFor();
      assert.equal(await unconfirmed.count(), 0);
      assert.equal(await failure.count(), 0);
      assert.match(await standard.innerText(), /未答/);
      // 同档新开 variant：先让 variant 的 start 真实成功，再放行被扣住的旧 standard 请求并核对服务端位置仍是 variant。
      const [variantStart] = await Promise.all([
        page2.waitForResponse(response => response.url() === variantUrl &&
          response.request().headers()['x-study'] === profiles.home && response.status() === 200),
        (async () => {
          await variant.tap();
          await page2.locator('.item-title').filter({ hasText: '含参数的增减性' }).waitFor();
        })(),
      ]);
      assert.equal(variantStart.request().postDataJSON().kind, 'start');
      assert.equal((await variantStart.json()).id, prefix + 'variant');
      assert.equal(posts.length, 4);
      assert.deepEqual(postSequence(), [
        [eventPath('standard'), 'start'], [eventPath('standard'), 'start'],
        [eventPath('standard'), 'start'], [eventPath('variant'), 'start'],
      ]);
      hold.resolve();
      await holdDone.promise;
      if (holdOutcome === 'continued') await held.response();
      assert.equal((await studyOf(profiles.home)).resume?.id, prefix + 'variant');
      assert.equal(posts.length, 4);
      assert.match(await page2.locator('.item-title').innerText(), /含参数的增减性/);
      assert.equal(await unconfirmed.count(), 0);
      assert.equal(await failure.count(), 0);
      // 留在题面等到超时：等待上限到达即中止该项并给出可操作恢复；返回考点不再等待，迟到的旧请求不写回 variant。
      await back.tap();
      await group2.waitFor();
      const stayDone = Promise.withResolvers();
      let stayOutcome = 'pending';
      await page2.route(standardUrl, async route => {
        await stayHold.promise;
        try {
          await route.continue();
          stayOutcome = 'continued';
        } catch {
          stayOutcome = 'canceled';
        } finally {
          stayDone.resolve();
        }
      }, { times: 1 });
      const [stayRequest] = await Promise.all([
        page2.waitForRequest(standardUrl),
        (async () => {
          await standard.tap();
          await back.waitFor();
        })(),
      ]);
      assert.equal(stayRequest.postDataJSON().kind, 'start');
      assert.equal(posts.length, 5);
      await unconfirmed.waitFor({ timeout: 15000 });
      assert.ok(await reload.isVisible());
      assert.ok(await page2.getByText('重新打开练习即可重试').isVisible());
      await page2.screenshot({ path: folder + '/' + width + '-position-question-recovery.png' });
      stayHold.resolve();
      await stayDone.promise;
      if (stayOutcome === 'continued') await stayRequest.response();
      await back.tap();
      await group2.waitFor();
      assert.equal(await unconfirmed.count(), 0);
      assert.equal(await failure.count(), 0);
      assert.match(await standard.innerText(), /未答/);
      assert.equal(posts.length, 5);
      assert.equal((await studyOf(profiles.home)).resume?.id, prefix + 'variant');
      assert.deepEqual(grades, []);
      assert.deepEqual(errors2, []);
      console.log(width, '位置写入超时恢复、明确失败、重试、换档与在途请求中止通过');
    } catch (e) {
      console.error(page2?.url() ?? page.url(), errors2, (await (page2 ?? page).locator('body').innerText()).slice(0, 420));
      if (page2) await page2.screenshot({ path: folder + '/' + width + '-position-recovery-failure.png' });
      throw e;
    } finally {
      gate.resolve();
      hold.resolve();
      stayHold.resolve();
      await page2?.close();
    }
  });
});
