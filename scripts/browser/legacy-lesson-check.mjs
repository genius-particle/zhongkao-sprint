// 真题与配套解析 Chromium 端到端检查（仅 MagicPad 3 横屏 1220×814；在已构建并启动的隔离副本宿主上运行）。
// 用法：node scripts/browser/legacy-lesson-check.mjs [port] [--port 4317] [--host 127.0.0.1] [--screenshots <目录>]
// 默认不写截图；只有显式传 --screenshots/--out 或 LEGACY_LESSON_EVIDENCE 时才落截图文件。
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { localOrigin, tabletViewports, withChromium } from './common.mjs';

function opt(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}
const positionalPort = process.argv[2]?.startsWith('--') ? undefined : process.argv[2];
const port = process.argv.includes('--port') ? opt('--port') : positionalPort ?? process.env.PORT ?? 4317;
const host = opt('--host', '127.0.0.1');
const origin = localOrigin(port, host);
const [{ width, height }] = tabletViewports();
const folder = opt('--screenshots', opt('--out', process.env.LEGACY_LESSON_EVIDENCE || null));
if (folder) mkdirSync(folder, { recursive: true });

const userA = crypto.randomUUID();
const userB = crypto.randomUUID();

async function api(user, method, path, body, revision) {
  const res = await fetch(origin + '/api' + path, {
    method,
    headers: {
      'Content-Type': 'application/json', 'X-Study': user,
      ...(revision !== undefined ? { 'X-Study-Revision': String(revision) } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, headers: res.headers, data: json };
}

async function snap(page, name, list) {
  if (!folder) return;
  await page.screenshot({ path: `${folder}/${name}` });
  list.push(name);
}

const pre = await api(userA, 'GET', '/me/lessons');
assert.equal(pre.status, 200, '未检测到已装载的课片');
const activeList = pre.data?.items ?? [];
assert.ok(activeList.length >= 3, '活跃旧解析清单不足');

const views = new Map();
for (const s of activeList) {
  const r = await api(userA, 'GET', '/me/lessons/item/' + encodeURIComponent(s.id));
  assert.equal(r.status, 200, '活跃件锁定视图非 200：' + s.id);
  assert.match(r.headers.get('cache-control') || '', /no-store/);
  assert.equal(r.data.parts.some(p => 'steps' in p || p.stepsUnlocked || 'referenceAnswer' in p), false, '初始锁定件泄步骤：' + s.id);
  assert.equal(s.originalExam, r.data.originalExam ? true : undefined, '清单与单题原卷标记不一致');
  if (s.originalExam) {
    assert(r.data.parts.every(part => part.hasReferenceAnswer && part.totalSteps > 0), '原题分问应有参考答案和解析步骤');
    const { images } = r.data.originalExam;
    assert(images.length >= 1 && images.length <= 12);
    assert(images.every(image => /^ra-[0-9a-f]{24}$/.test(image.assetRef) && image.width > 0 && image.height > 0));
    assert(!JSON.stringify(r.data.originalExam).includes('paperSha256'));
  }
  views.set(s.id, r.data);
}

function bySlot(slot) {
  const s = activeList.find(x => x.slot === slot);
  assert(s, '课片清单缺少必需题位：' + slot);
  return s.id;
}
function pickForSubject(subjFull) {
  const candidates = [...views.values()].filter(v => v.slot?.startsWith(subjFull + '/') &&
    v.parts[0]?.answerable && v.parts[0]?.ask?.trim() &&
    ['choice', 'text', 'value'].includes(v.parts[0].mode));
  assert(candidates.length > 0, '科目缺少可作答代表样本：' + subjFull);
  return candidates[0];
}

// 每个科目明确的年卷 URL 前缀与题位 href 前缀：数学是 /solve/<year>，理化才是 /solve/physics|chem/<year>。
const subjectSamples = [
  { label: 'math', subFull: 'math', yearListPrefix: '/solve/', itemHrefPrefix: '/solve/', sample: pickForSubject('math') },
  { label: 'physics', subFull: 'physics', yearListPrefix: '/solve/physics/', itemHrefPrefix: '/item/paper-physics-', sample: pickForSubject('physics') },
  { label: 'chemistry', subFull: 'chemistry', yearListPrefix: '/solve/chem/', itemHrefPrefix: '/item/paper-chemistry-', sample: pickForSubject('chemistry') },
];
const m20Id = bySlot('math/2025/20');
const c13Id = bySlot('chemistry/2026/13');
const phys21Id = bySlot('physics/2026/21');
const phys22Id = bySlot('physics/2026/22');
const drawSample = [...views.values()].find(v => v.parts.some(p => p.mode === 'draw'));
assert(drawSample, '课片清单缺少作图样本');
const explainSample = [...views.values()].find(v => v.slot !== 'math/2026/23' && v.parts.some(p => !p.answerable));
assert(explainSample, '课片清单缺少非提交讲解单元样本');
const assetSample = [...views.values()].find(v => v.stem.figures.some(f => f.kind === 'asset' && f.assetRef));
assert(assetSample, '课片清单缺少可显示的原始题图样本');

// 图像资产 HTTP 无身份 401 / 有身份 200
const firstAssetRef = assetSample.stem.figures.find(f => f.kind === 'asset' && f.assetRef).assetRef;
const rawNoAuth = await fetch(origin + '/api/me/lessons/asset/' + firstAssetRef);
assert.equal(rawNoAuth.status, 401, '无身份访问资产必须 401');
const rawAuth = await fetch(origin + '/api/me/lessons/asset/' + firstAssetRef, { headers: { 'X-Study': userA } });
assert.equal(rawAuth.status, 200, '有 X-Study 身份访问资产必须 200');
assert.ok((rawAuth.headers.get('content-type') || '').startsWith('image/'));
assert.match(rawAuth.headers.get('cache-control') || '', /no-store/);

// HTTP 安全负例
assert.equal((await fetch(origin + '/api/me/lessons')).status, 401);
assert.equal((await api(userA, 'GET', '/me/lessons/item/math-zx24q11-fenshi-fangcheng-v2')).status, 404);
assert.equal((await api(userA, 'GET', '/me/lessons/item/math-geo-midpoint-rotate')).status, 404);
const probeId = activeList[0].id;
const curRev = views.get(probeId).revision;
assert.equal((await api(userA, 'POST', '/me/lessons/item/' + probeId + '/submit',
  { partKey: views.get(probeId).parts[0].id, given: 'A', unlocked: ['a', 'b'] }, curRev)).status, 400);
assert.equal((await api(userA, 'POST', '/me/lessons/item/' + probeId + '/submit',
  { partKey: views.get(probeId).parts[0].id, given: 'A' }, curRev + 9999)).status, 409);

async function openLessonById(page, id) {
  await page.goto(origin + '/item/lesson-' + encodeURIComponent(id));
  await page.locator('[data-testid="legacy-lesson"]').waitFor();
}

// 各科独立年卷题位链接高度至少 44px 且无横向溢出。
async function assertPaperLinksFit(page) {
  const rows = await page.locator('.mp-slots a, .science-slot a').evaluateAll(bs =>
    bs.map(el => [el.getBoundingClientRect().height, el.scrollWidth - el.clientWidth]));
  assert(rows.length > 0, '卷面没有题位链接');
  assert(rows.every(([h, ov]) => h >= 43.99 && ov <= 1), '卷面题位链接高度不足 44px 或文字横向溢出');
}

async function enterViaRealPaper(page, spec) {
  const { label, yearListPrefix, itemHrefPrefix, sample } = spec;
  assert(sample?.slot, label + ' 样本缺题位线索');
  const parts = sample.slot.split('/');
  const year = parts[1], num = parts[2];
  const yearUrl = origin + yearListPrefix + year;
  await page.goto(yearUrl);
  await page.waitForURL(u => u.pathname === yearListPrefix + year);

  const link = label === 'math'
    ? page.locator(`.mp-slots a[href="${itemHrefPrefix}${year}/${num}"]`)
    : page.locator(`.science-slots a[href="${itemHrefPrefix}${year}-${num}"]`);
  await link.first().waitFor();
  assert.equal(await link.count(), 1, label + ' 卷面上该题位链接必须存在且唯一');
  assert.doesNotMatch(await page.locator('body').innerText(), /原题与旧解析/, label + ' 年卷整页不得混淆题面与解析来源');
  const listText = await link.innerText();
  assert(listText.includes(sample.originalExam ? '真题 · 配套解析' : '旧版题面与解析'), label + ' 题位标记与来源不一致');
  if (sample.originalExam) assert.doesNotMatch(listText, /样例|已答|未作答|缺原题/);
  else assert.match(listText, /缺原题/);
  await link.click();

  await page.waitForURL(u => !u.pathname.endsWith('/' + year) && u.pathname.startsWith('/item/') ||
    (label === 'math' && u.pathname === `/solve/${year}/${num}`));
  await page.locator('[data-testid="legacy-lesson"]').waitFor();
  assert.equal(await page.locator('[data-testid="legacy-lesson"]').getAttribute('data-lesson-id'), sample.id);
}

async function selectPartInPlayer(page, viewData, partId) {
  const group = viewData.groups.find(g => g.items.some(it => it.partKey === partId));
  assert(group, '目标分问不在任何主问组内：' + partId);
  if (!viewData.isSingle) {
    const mainTab = page.locator(`[data-main-group="${group.main}"]`);
    await mainTab.waitFor();
    if ((await mainTab.getAttribute('aria-selected')) !== 'true') {
      await mainTab.click();
      await page.locator(`[data-main-group="${group.main}"][aria-selected="true"]`).waitFor();
    }
    const chip = page.locator(`[data-sub-key="${partId}"]`);
    if (await chip.count()) {
      await chip.waitFor();
      if ((await chip.getAttribute('aria-pressed')) !== 'true') await chip.click();
    }
  }
  await page.locator(`[data-current-part="${partId}"]`).waitFor();
}

async function revealReference(page, part, expanded) {
  const scope = page.locator(expanded ? '.ll-explain' : '.ll-answer-anchor');
  const answer = page.locator(expanded ? '.ll-explain .ll-ref-answer' : '.ll-reference .ll-ref-answer');
  assert.equal(await page.locator('.ll-ref-answer').count(), 0);
  const response = page.waitForResponse(r => r.url().endsWith('/help') && r.request().method() === 'POST');
  await scope.getByRole('button', { name: expanded ? '展开参考答案' : '查看参考答案', exact: true }).click();
  const reply = await response;
  assert.equal(reply.status(), 200);
  const request = reply.request().postDataJSON();
  assert.equal(request.partKey, part.id);
  assert.equal(request.mode, 'answer');
  const view = await reply.json();
  assert(view.parts.find(p => p.id === part.id)?.referenceAnswer?.trim());
  assert.equal(view.state[part.id].solved, false);
  if (!expanded) assert.equal(view.state[part.id].unlockedSteps, 0);
  await answer.waitFor();
  assert((await answer.textContent()).replace('参考答案', '').trim().length > 0);
}

async function answerCurrentPartWrong(page, partDef) {
  for (let attempt = 0; attempt < 6; attempt++) {
    if (await page.locator('.ll-done-box').count()) {
      await page.getByRole('button', { name: '重做本题' }).click();
      await page.locator('.ll-answer').waitFor();
    }
    if (partDef.mode === 'choice') {
      const opts = page.locator('.ll-opt');
      const n = await opts.count();
      assert(n >= 2, '选择题选项不足 2 个');
      await opts.nth(attempt % n).click();
    } else {
      const val = partDef.mode === 'value' ? '-987654321.125' : '绝不可能匹配的合成作答XYZ';
      await page.locator('.ll-input').fill(val);
    }
    const [resp] = await Promise.all([
      page.waitForResponse(r => r.url().includes('/submit') && r.request().method() === 'POST', { timeout: 10000 }),
      page.locator('.ll-answer button[type="submit"]').click(),
    ]);
    assert.equal(resp.status(), 200, '作答提交接口非 200');
    await page.waitForFunction(() => Boolean(document.querySelector('.ll-wrong-note, .ll-done-box')), null, { timeout: 5000 });
    if (await page.locator('.ll-wrong-note').count()) return true;
  }
  return (await page.locator('.ll-wrong-note').count()) > 0;
}

async function checkTouchAndOverflow(page, label) {
  const info = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('.ll-root .ll-btn, .ll-root .ll-primary, .ll-root .ll-tab, .ll-root .ll-chip, .ll-root .ll-opt')]
      .filter(el => el.offsetParent !== null);
    const small = btns.filter(el => { const r = el.getBoundingClientRect(); return r.height < 43.5 || r.width < 43.5; }).length;
    const root = document.querySelector('[data-testid="legacy-lesson"]') || document.documentElement;
    return { small, overflow: document.documentElement.scrollWidth > window.innerWidth + 1 || root.scrollWidth > root.clientWidth + 2 };
  });
  assert.equal(info.small, 0, label + ' 有触控尺寸小于 44px 的旧解析按钮');
  assert.equal(info.overflow, false, label + ' 出现横向溢出');
}

async function assertBoardLooksClean(svgLoc, label) {
  await svgLoc.waitFor();
  const metrics = await svgLoc.evaluate(svg => {
    const box = svg.getBoundingClientRect();
    const vb = (svg.getAttribute('viewBox') || '').split(/\s+/).map(Number);
    const scale = vb[2] > 0 ? box.width / vb[2] : 0;
    const svgCtm = svg.getScreenCTM();
    const ctmScale = svgCtm ? Math.sqrt(Math.abs(svgCtm.a * svgCtm.d - svgCtm.b * svgCtm.c)) : scale;
    const unit = Number(svg.getAttribute('data-board-unit')) || 0;
    const mainG = svg.querySelector('g');
    const swUser = mainG ? parseFloat(mainG.getAttribute('stroke-width') || '0') : 0;
    const strokePx = swUser * ctmScale;
    const shapes = [...svg.querySelectorAll('line, polyline, polygon, path, circle')]
      .filter(el => !el.closest('defs') && !el.closest('.ll-pen') && el.getAttribute('fill') !== '#ffffff');
    const area = Math.max(1, box.width * box.height);
    // 遮挡按实际深色覆盖判定：外接框过半的形状再按像素网格实测填充/描边命中，空心斜线不因外接面积被误判。
    let maxCoverage = 0;
    let sampledShapes = 0;
    for (const el of shapes) {
      const r = el.getBoundingClientRect();
      const bboxRatio = (r.width * r.height) / area;
      if (bboxRatio < 0.5) {
        maxCoverage = Math.max(maxCoverage, bboxRatio);
        continue;
      }
      const ctm = el.getScreenCTM();
      const cs = getComputedStyle(el);
      const hasFill = Boolean(cs.fill && cs.fill !== 'none' && !/rgba?\(0,\s*0,\s*0,\s*0\)|transparent/.test(cs.fill));
      const hasStroke = Boolean(cs.stroke && cs.stroke !== 'none' && parseFloat(cs.strokeWidth || '0') > 0);
      let coverage = 0;
      if (ctm && (hasFill || hasStroke)) {
        const inv = ctm.inverse();
        const cols = 64;
        const rows = Math.max(16, Math.round(cols * box.height / Math.max(1, box.width)));
        let hits = 0;
        for (let row = 0; row < rows; row++) {
          const y = box.top + (row + 0.5) * box.height / rows;
          for (let col = 0; col < cols; col++) {
            const x = box.left + (col + 0.5) * box.width / cols;
            const pt = new DOMPoint(x, y).matrixTransform(inv);
            if ((hasFill && el.isPointInFill(pt)) || (hasStroke && el.isPointInStroke(pt))) hits++;
          }
        }
        coverage = hits / (cols * rows);
        sampledShapes++;
      }
      maxCoverage = Math.max(maxCoverage, coverage);
    }
    const texts = [...svg.querySelectorAll('text')].map(t => {
      const cs = getComputedStyle(t);
      const r = t.getBoundingClientRect();
      const m = t.getScreenCTM();
      const fontUser = parseFloat(cs.fontSize) || 0;
      const fontScale = m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : 0;
      return {
        stroke: cs.stroke, strokeW: parseFloat(cs.strokeWidth || '0'),
        fontUser, fontPx: fontUser * fontScale,
        outside: r.left < box.left - 3 || r.right > box.right + 3 || r.top < box.top - 3 || r.bottom > box.bottom + 3,
        wideRatio: r.width / Math.max(1, box.width),
      };
    });
    const pens = [...svg.querySelectorAll('.ll-pen circle:nth-child(2)')].map(c => parseFloat(c.getAttribute('r') || '0') * ctmScale);
    return {
      w: box.width, h: box.height, scale, ctmScale, unit, strokePx, shapeCount: shapes.length,
      maxCoverage, sampledShapes, texts, pens,
      vbValid: vb.length === 4 && vb[2] > 0 && vb[3] > 0,
    };
  });
  assert(metrics.vbValid && metrics.w >= 200 && metrics.h >= 60, label + ' 画板尺寸或 viewBox 异常：' + JSON.stringify({ w: metrics.w, h: metrics.h }));
  assert(metrics.strokePx >= 0.5 && metrics.strokePx <= 12, label + ' 主线宽屏幕像素异常（疑似粗线糊块）：' + metrics.strokePx);
  assert(metrics.maxCoverage < 0.5, label + ' 存在单块形状实际深色覆盖过半画板：' + metrics.maxCoverage + '（采样形状 ' + metrics.sampledShapes + '）');
  for (const p of metrics.pens) assert(p < metrics.w * 0.08, label + ' 笔点半径过大：' + p);
  for (const t of metrics.texts) {
    assert.equal(t.stroke, 'none', label + ' text 节点仍有描边：' + t.stroke);
    assert(t.fontPx >= 8 && t.fontPx <= 40, label + ' text 屏幕字号不合理：' + t.fontPx);
    assert.equal(t.outside, false, label + ' text 超出画板边界');
    assert(t.wideRatio < 0.6, label + ' 单个 text 横向跨度过大');
  }
}

async function assertContrastHover(page, loc, label) {
  const measure = () => loc.evaluate(el => {
    const parseRgb = s => (s.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(Number);
    const bgOf = node => {
      let cur = node;
      while (cur) {
        const cs = getComputedStyle(cur);
        if (cs.backgroundColor && !cs.backgroundColor.endsWith(', 0)') && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') return parseRgb(cs.backgroundColor);
        cur = cur.parentElement;
      }
      return [255, 255, 255];
    };
    const lum = rgb => {
      const c = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const fg = parseRgb(getComputedStyle(el).color), bg = bgOf(el);
    const l1 = lum(fg), l2 = lum(bg);
    return { ratio: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05), fg, bg };
  });
  const normal = await measure();
  assert(normal.ratio >= 4.5, label + ' 常态对比度不足 4.5：' + normal.ratio.toFixed(2));
  await loc.hover();
  assert.equal(await loc.evaluate(el => el.matches(':hover')), true, label + ' hover 态未生效');
  const hov = await measure();
  assert(hov.ratio >= 4.5, label + ' hover 态对比度不足 4.5：' + hov.ratio.toFixed(2) + ' fg=' + hov.fg.join(',') + ' bg=' + hov.bg.join(','));
  await page.mouse.move(1, 1);
}

// >>> SLOT-ACCOUNT-BEGIN：纯函数对账（活跃清单 × 物化固定全槽），末尾合成断言按标记提取本段复核。
// 按 2024–2026 三年物化每卷固定全槽：数学 23 / 物理 24 / 化学 14，共 183，不依赖调用方同源数据；
// 九卷索引必须与物化全槽逐项一致（双方同错也拒）；182 仅允许缺数学 2024/8，183 必须全档；
// 拒空白或非字符串 ID、错年科、缺槽、重复与数量不符。
function slotAccount(activeList, nineVolSlots) {
  const expected = [];
  for (const year of [2024, 2025, 2026]) {
    for (let n = 1; n <= 23; n++) expected.push('math/' + year + '/' + n);
    for (let n = 1; n <= 24; n++) expected.push('physics/' + year + '/' + n);
    for (let n = 1; n <= 14; n++) expected.push('chemistry/' + year + '/' + n);
  }
  const expectedSet = new Set(expected);
  if (expected.length !== 183 || expectedSet.size !== 183) throw new Error('物化固定全槽自身构建失败');
  if (!Array.isArray(nineVolSlots)) throw new Error('九卷题位索引非数组');
  if (nineVolSlots.length !== 183) throw new Error('九卷题位索引数量不符：' + nineVolSlots.length);
  for (const k of nineVolSlots) {
    if (!expectedSet.has(k)) throw new Error('九卷题位索引与物化固定全槽不符：' + k);
  }
  if (new Set(nineVolSlots).size !== nineVolSlots.length) throw new Error('九卷题位索引自身存在重复');
  if (!Array.isArray(activeList)) throw new Error('活跃清单非数组');
  const listSlots = activeList.map(s => s.slot);
  if (new Set(listSlots).size !== listSlots.length) throw new Error('活跃清单题位存在重复');
  const listIds = activeList.map(s => s.id);
  if (new Set(listIds).size !== listIds.length) throw new Error('活跃清单旧解析标识存在重复');
  const mountedSlots = new Set();
  for (const s of activeList) {
    if (typeof s.id !== 'string' || s.id.trim() === '') throw new Error('活跃清单存在空白或非字符串标识：' + s.slot);
    if (!expectedSet.has(s.slot)) throw new Error('活跃清单出现物化固定全槽之外的题位：' + s.slot);
    mountedSlots.add(s.slot);
  }
  const missing = expected.filter(k => !mountedSlots.has(k));
  const full = missing.length === 0;
  const onlyM2024q8 = missing.length === 1 && missing[0] === 'math/2024/8';
  if (!full && !onlyM2024q8) {
    throw new Error('九卷对账失败：缺失题位既非全档也非仅缺数学 2024/8，实际缺失 ' + missing.length + ' 个：' + missing.join(','));
  }
  if (activeList.length !== 183 - missing.length) throw new Error('活跃清单数量与物化全槽对账不符');
  return { mode: full ? '183' : '182', missing };
}
// <<< SLOT-ACCOUNT-END

const screens = [];
await withChromium(async browser => {
  for (const u of [userA, userB]) {
    const v = await api(u, 'GET', '/me/lessons/item/' + probeId);
    const rst = await api(u, 'POST', '/reset', {}, v.data.revision);
    assert.equal(rst.status, 200);
  }

  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true });
  try {
    await checkLessons(context);
  } finally {
    await context.close();
  }
});

async function checkLessons(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  const unauthorized401 = [];
  const mockedFailureUrls = new Set();
  page.on('pageerror', e => errors.push('pageerror:' + e.name));
  page.on('response', res => {
    if (mockedFailureUrls.has(res.url()) && res.status() === 503) return;
    if (res.status() >= 500) errors.push('http' + res.status());
    if (res.status() === 401) unauthorized401.push(res.url());
  });
  await page.goto(origin + '/subjects');
  await page.evaluate(({ userA, userB }) => {
    localStorage.setItem('zhongkao.demo.v2', userA);
    localStorage.setItem('zhongkao.demo.v2.second', userB);
    localStorage.setItem('zhongkao.active', '1');
  }, { userA, userB });

  // 0) 全局页脚来源说明：不得再宣称练习题为原创；保留本地存储说明并给出通用来源指引
  const footerText = await page.locator('body > footer').innerText();
  assert(!footerText.includes('原创'), '全局页脚仍宣称练习题为原创，与题目实际来源冲突');
  assert(footerText.includes('本地服务保存'), '全局页脚应保留学习记录本地存储说明');
  assert(footerText.includes('来源'), '全局页脚应包含通用题目来源说明');

  // 1) 三科全部从真实卷面点击进入，样例单独入口来回切换
  for (const spec of subjectSamples) {
    await enterViaRealPaper(page, spec);
    const root = page.locator('[data-testid="legacy-lesson"]');
    assert.equal((await root.locator('.ll-badge').first().innerText()).trim(), '真题研习', spec.label + ' 原解析来源短标应为统一“真题研习”');
    assert.equal(await root.locator('[data-current-ask]').count(), 1);
    if (spec.sample.originalExam) {
      const sheets = root.locator('.ll-exam-sheet');
      assert.equal(await sheets.count(), spec.sample.originalExam.images.length);
      await sheets.first().locator('.zoom > button img').waitFor();
      await sheets.first().locator('.zoom > button').click();
      const dialog = sheets.first().locator('dialog[open]');
      await dialog.locator('img').evaluate(img => img.decode());
      assert(await dialog.evaluate(el => el.scrollWidth > el.clientWidth));
      await dialog.getByRole('button', { name: '关闭大图' }).click();
      assert.equal(await root.locator('.ll-practice-stem[open]').count(), 0);
      await root.getByRole('button', { name: /去做分问/ }).click();
      assert.equal(await root.locator('.ll-practice-title:focus').count(), 1);
    } else assert.equal(await root.locator('.ll-exam').count(), 0);
    // 原解析页不得同时宣称“原卷题面未收录/练习与讲解均为自编/本卷使用原创练习”
    const pageText = await page.locator('body').innerText();
    assert(!pageText.includes('原卷题面未收录'), spec.label + ' 原解析页仍出现“原卷题面未收录”矛盾提示');
    assert(!pageText.includes('练习与讲解均为自编'), spec.label + ' 原解析页仍出现“均为自编”矛盾提示');
    assert(!pageText.includes('本卷使用原创练习'), spec.label + ' 原解析页仍出现“本卷使用原创练习”矛盾提示');
    // 首屏头部：技术性来源摘要与长说明收进可展开详情；关键信息仍一眼可见且不用内部术语
    const srcDetails = root.locator('details.ll-source-details');
    assert.equal(await srcDetails.count(), 1, spec.label + ' 原解析首屏缺可展开来源与记录详情');
    assert.equal(await srcDetails.getAttribute('open'), null, '来源与记录详情默认应收起');
    const statusline = root.locator('[data-testid="lesson-statusline"]');
    assert.equal(await statusline.count(), 1, spec.label + ' 首屏缺进度与求助说明行');
    const statusTxt = await statusline.innerText();
    assert(statusTxt.includes('已答对') && statusTxt.includes('求助') && statusTxt.includes('不算'), '首屏进度与“求助不算独立答对”应一眼可见');
    const topTxt = await root.locator('.ll-topline').innerText();
    assert(topTxt.includes('真题') && topTxt.includes('当前：'), '首屏顶部应保留来源提示与当前进度');
    const headRootTxt = await root.innerText();
    assert(!headRootTxt.includes('修订') && !headRootTxt.includes('完成回报') && !headRootTxt.includes('已答对作答单元'), '首屏收起态不应露出技术性摘要或内部术语');
    const detailFirst = srcDetails.locator('[data-source-detail]').first();
    assert.equal(await detailFirst.isVisible(), false, '收起时技术性来源摘要不应可见');
    await srcDetails.locator('summary').click();
    assert.equal(await detailFirst.isVisible(), true, '展开后应可见来源与修订摘要');
    assert.doesNotMatch(await detailFirst.innerText(), /(?:私有|本机)校订/);
    assert((await root.innerText()).includes('修订'), '展开后应出现技术性来源与修订摘要');
    assert((await root.innerText()).includes('拆问或改写'), '展开的来源详情应注明题目可能拆问或改写');
    await srcDetails.locator('summary').click();
    assert.equal(await detailFirst.isVisible(), false, '再次点击应可收起来源详情');
    const summaryH = await srcDetails.locator('summary').evaluate(el => el.getBoundingClientRect().height);
    assert(summaryH >= 43.5, spec.label + ' 来源详情 summary 触控高度不足 44px：' + summaryH);
    if (spec.label === 'math') {
      const legacyNote = page.locator('.mp-paper > [data-lesson-source-note="legacy"]');
      assert.equal(await legacyNote.count(), 1, '数学原解析页应显示来源说明');
      assert.equal(await legacyNote.isVisible(), true, '数学原解析页来源说明不可见');
      assert.equal((await legacyNote.innerText()).trim(), spec.sample.originalExam ? '原卷题面 · 配套分问与解析来自原课件。' : '当前展示配套解析，题面可能经过改写，可切换自编样例。', '数学原解析页来源说明文案不精确');
      if (spec.sample.originalExam) {
        await assertContrastHover(page, legacyNote, '数学原卷来源说明');
        assert.equal(await legacyNote.evaluate(el => {
          const [r, g, b] = getComputedStyle(el).backgroundColor.match(/\d+/g).map(Number);
          return g > r && g > b && g >= 220;
        }), true, '数学原卷来源说明应使用浅绿色背景');
      }
      assert.equal(await legacyNote.evaluate(el => el.nextElementSibling?.matches('[data-testid="legacy-lesson"]') === true), true, '来源说明应为 legacy-lesson 的兄弟节点');
      assert.equal(await root.locator('[data-lesson-source-note]').count(), 0, '来源说明不应嵌套在 legacy-lesson 内');
    }
    await root.getByRole('button', { name: /查看自编样例/ }).click();
    await page.getByText(/自编练习样例/).waitFor();
    if (spec.label === 'math') {
      const sampleNote = page.locator('.mp-paper > [data-lesson-source-note="sample"]');
      assert.equal(await sampleNote.count(), 1, '数学自编样例页应显示来源说明');
      assert.equal(await sampleNote.isVisible(), true, '数学自编样例页来源说明不可见');
      assert.equal((await sampleNote.innerText()).trim(), '当前为自编题（样例，非原题题面）。', '数学自编样例页来源说明文案不精确');
      assert.equal(await page.locator('[data-lesson-source-note="legacy"]').count(), 0, '自编样例页不应残留原解析来源说明');
    }
    await page.getByRole('button', { name: '返回原解析' }).click();
    await page.locator('[data-testid="legacy-lesson"]').waitFor();
    await checkTouchAndOverflow(page, spec.label + '-legacy');
    await snap(page, `1220x814-${spec.label}-legacy.png`, screens);
  }

  // 1b) 数学 2026/23 真题页从真实卷面点击进：无矛盾文案，补充条件选中后求助前可见且不泄步骤
  const m23Id = bySlot('math/2026/23');
  const switches = [];
  const trackSwitch = req => {
    if (req.method() === 'POST' && req.url().includes('/me/lessons/item/')) switches.push(req.url());
  };
  page.on('request', trackSwitch);
  for (const [path, slot, part, key] of [
    ['/solve/2026/23', 'math/2026/23', '2', 'p2'],
    ['/item/paper-physics-2024-19', 'physics/2024/19', 'p2', 'p2'],
    ['/item/paper-chemistry-2024-11', 'chemistry/2024/11', 'p10', 'p10'],
  ]) {
    const view = views.get(bySlot(slot));
    await page.goto(origin + path + '?part=' + part);
    await page.locator('[data-current-part="' + key + '"]').waitFor();
    await selectPartInPlayer(page, view, 'p1');
    const first = slot.startsWith('math/') ? '1' : 'p1';
    await page.waitForURL(u => u.pathname === path && u.searchParams.get('part') === first);
    await page.getByRole('button', { name: /查看自编样例/ }).click();
    await page.getByRole('button', { name: '返回原解析' }).waitFor();
    assert.equal(await page.locator('[data-archive-focus="true"]').count(), 0, '真题分问不能定位到样例');
    await page.goBack();
    await page.locator('[data-current-part="' + key + '"]').waitFor();
    await page.goForward();
    await page.locator('[data-current-part="p1"]').waitFor();
    await page.reload();
    await page.locator('[data-current-part="p1"]').waitFor();
    assert.equal(await page.locator('.ll-explain, .ll-ref-answer').count(), 0);
  }
  page.off('request', trackSwitch);
  assert.deepEqual(switches, [], '切问和历史导航不应写入学档');
  await page.goto(origin + '/solve/2026');
  await page.waitForURL(u => u.pathname === '/solve/2026');
  const link23 = page.locator('.mp-slots a[href="/solve/2026/23"]');
  await link23.first().waitFor();
  await link23.first().click();
  await page.locator('[data-testid="legacy-lesson"]').waitFor();
  assert.equal(new URL(page.url()).pathname, '/solve/2026/23');
  const m23Text = await page.locator('body').innerText();
  assert(!m23Text.includes('原卷题面未收录') && !m23Text.includes('练习与讲解均为自编'), '2026/23 真题页出现自编/未收录矛盾声明');
  const m23View = views.get(m23Id);
  const p2 = m23View.parts.find(p => p.label === '（2）②');
  const p3 = m23View.parts.find(p => p.label === '（2）③');
  assert(p2 && p3, '数学 2026/23 缺少（2）②或（2）③分问');
  await selectPartInPlayer(page, m23View, p2.id);
  await page.locator('[data-extra-conditions]').waitFor();
  const cond2Text = await page.locator('[data-extra-conditions]').innerText();
  assert(cond2Text.trim().length > 0, '（2）② 选中后求助前未显示补充条件');
  assert.equal(await page.locator('.ll-explain').count(), 0, '补充条件显示前不应已展开讲解');
  if (m23View.originalExam) await page.locator('.ll-answer').getByRole('button', { name: '查看参考答案' }).waitFor();
  await selectPartInPlayer(page, m23View, p3.id);
  await page.locator('[data-extra-conditions]').waitFor();
  const cond3Text = await page.locator('[data-extra-conditions]').innerText();
  assert(cond3Text.trim().length > 0 && cond3Text !== cond2Text, '（2）③ 应显示其对应补充条件而非②条件');
  const m23Api = await api(userA, 'GET', '/me/lessons/item/' + m23Id);
  assert.equal(m23Api.data.state[p2.id].unlockedSteps, 0, '未求助却已解锁②步骤');
  assert.equal(m23Api.data.state[p3.id].unlockedSteps, 0, '未求助却已解锁③步骤');

  if (m23View.originalExam) {
    const proof = m23View.parts.find(p => p.id === 'p4');
    assert.equal(proof?.mode, 'explain-only');
    await selectPartInPlayer(page, m23View, proof.id);
    const draft = page.getByRole('textbox', { name: '我的推导（选填）' });
    await draft.fill('独立查看答案前的草稿');
    await selectPartInPlayer(page, m23View, p2.id);
    await page.waitForURL(u => u.searchParams.get('part') === '3');
    await page.getByRole('button', { name: /查看自编样例/ }).click();
    await page.getByRole('button', { name: '返回原解析' }).waitFor();
    assert.equal(await page.locator('[data-testid="legacy-lesson"]').count(), 0);
    assert.equal(await page.locator('.mp-paper').innerText().then(text => text.includes('独立查看答案前的草稿')), false);
    await page.goBack();
    await page.locator('[data-current-part="p4"]').waitFor();
    assert.equal(await draft.inputValue(), '独立查看答案前的草稿');
    await revealReference(page, proof, false);
    assert.equal(await draft.inputValue(), '独立查看答案前的草稿');
    await page.getByRole('button', { name: '展开完整过程' }).click();
    await page.locator('.ll-explain .ll-say').waitFor();
    await page.locator('.ll-explain .ll-ref-answer').waitFor();
    assert.equal(await draft.inputValue(), '独立查看答案前的草稿');
    // 无 part 的旧历史项应回到入题时的分问，再次刷新才读取最新断点。
    await page.goto(origin + '/solve/2026/23');
    await page.locator('[data-current-part="p4"]').waitFor();
    await selectPartInPlayer(page, m23View, 'p1');
    await page.waitForURL(u => u.searchParams.get('part') === '1');
    await revealReference(page, m23View.parts[0], false);
    await page.getByRole('button', { name: /查看自编样例/ }).click();
    await page.getByRole('button', { name: '返回原解析' }).waitFor();
    await page.goBack();
    await page.waitForURL(u => u.pathname === '/solve/2026/23' && !u.searchParams.has('part'));
    await page.locator('[data-current-part="p4"]').waitFor();
    await page.reload();
    await page.locator('[data-current-part="p1"]').waitFor();
  }

  // 2) 非目标分问拦截、真实错答求助、切主问子项与步位保留、刷新恢复
  const pairs = [];
  for (const v of views.values()) {
    if (v.id === subjectSamples[0].sample.id) continue;
    const ans = v.parts.filter(p => p.answerable && typeof p.ask === 'string' && p.ask.trim());
    if (ans.length < 2) continue;
    for (const gT of v.groups.filter(g => g.items.length >= 2)) {
      for (const gi of gT.items) {
        const tp = ans.find(p => p.id === gi.partKey);
        if (!tp) continue;
        const crossOther = ans.find(p => {
          const og = v.groups.find(g => g.items.some(it => it.partKey === p.id));
          return p.id !== tp.id && og && og.main !== gT.main;
        });
        const sameOther = gT.items.map(it => ans.find(p => p.id === it.partKey)).find(p => p && p.id !== tp.id);
        const op = crossOther || sameOther;
        if (op) pairs.push({ view: v, targetPart: tp, otherPart: op, crossGroup: Boolean(crossOther) });
      }
    }
  }
  assert(pairs.length > 0, '找不到满足多子项组+双可答分问的样本');
  pairs.sort((a, b) => Number(b.crossGroup) - Number(a.crossGroup));
  const { view: multi, targetPart, otherPart } = pairs[0];
  const targetGroup = multi.groups.find(g => g.items.some(it => it.partKey === targetPart.id));
  assert(targetGroup && targetGroup.items.length >= 2, 'targetPart 自身必须在多子项组中');
  assert(targetPart.answerable && targetPart.ask && otherPart.answerable && otherPart.ask && otherPart.id !== targetPart.id);

  await openLessonById(page, multi.id);
  await selectPartInPlayer(page, multi, otherPart.id);
  const madeWrongOther = await answerCurrentPartWrong(page, otherPart);
  assert(madeWrongOther, '必须在非目标分问真实产生错答');
  const helpOther = page.waitForResponse(r => r.url().endsWith('/help') && r.request().method() === 'POST');
  await page.getByRole('button', { name: '查看当前问关键步骤' }).click();
  assert.equal((await helpOther).status(), 200);
  await page.locator('.ll-explain').waitFor();
  assert.equal(await page.locator('.ll-step-btn').count(), 1, '首次求助只解锁一步讲解');

  await selectPartInPlayer(page, multi, targetPart.id);
  const midApi = await api(userA, 'GET', '/me/lessons/item/' + multi.id);
  assert.equal(midApi.data.state[targetPart.id].unlockedSteps, 0, '非目标分问被错误解锁');
  assert.equal(await page.locator('.ll-explain').count(), 0, '目标分问不应自动展开讲解');
  assert.equal(await page.locator('[data-current-ask]').count(), 1);

  const madeWrongTarget = await answerCurrentPartWrong(page, targetPart);
  assert(madeWrongTarget, '必须在目标分问真实产生错答');
  const helpTarget = page.waitForResponse(r => r.url().endsWith('/help') && r.request().method() === 'POST');
  await page.getByRole('button', { name: '查看当前问关键步骤' }).click();
  assert.equal((await helpTarget).status(), 200);
  await page.locator('.ll-explain').waitFor();
  await page.getByRole('button', { name: '重试提交' }).waitFor();

  // 切到别的分问再切回：子项 aria-pressed 选中保持，服务端各分问步位记录互不覆盖
  await selectPartInPlayer(page, multi, otherPart.id);
  await selectPartInPlayer(page, multi, targetPart.id);
  const subAfter = page.locator(`[data-sub-key="${targetPart.id}"]`);
  assert.equal(await subAfter.count(), 1);
  assert.equal(await subAfter.getAttribute('aria-pressed'), 'true');

  await page.reload();
  await page.locator('[data-testid="legacy-lesson"]').waitFor();
  const resumed = await api(userA, 'GET', '/me/lessons/item/' + multi.id);
  assert.equal(resumed.data.state[targetPart.id].helped, true, '刷新后目标分问求助记录丢失');
  assert(resumed.data.state[otherPart.id].unlockedSteps >= 1, '刷新后先前解锁记录丢失');

  if (multi.originalExam) {
    const [subject, year, number] = multi.slot.split('/');
    const spec = subjectSamples.find(row => row.subFull === subject);
    const href = spec.itemHrefPrefix + year + (subject === 'math' ? '/' : '-') + number;
    await page.goto(origin + spec.yearListPrefix + year);
    const slot = page.locator(`a[href="${href}"]`).first();
    const text = await slot.innerText();
    assert(text.includes(' / ' + multi.requiredCount + ' 问') && text.includes('已受助'));
    const savedLabel = '上次保存的分问 ' + targetPart.label;
    assert(text.includes(savedLabel));
    await slot.click();
    await page.locator(`[data-sub-key="${targetPart.id}"][aria-pressed="true"]`).waitFor();
    await selectPartInPlayer(page, multi, otherPart.id);
    const part = subject === 'math' ? String(multi.parts.findIndex(p => p.id === otherPart.id) + 1) : otherPart.id;
    await page.waitForURL(url => url.searchParams.get('part') === part);
    await page.reload();
    await page.locator(`[data-current-part="${otherPart.id}"]`).waitFor();
    const switched = await api(userA, 'GET', '/me/lessons/item/' + multi.id);
    assert.deepEqual(switched.data.position, resumed.data.position);
    assert.deepEqual(switched.data.state, resumed.data.state);
    await page.goto(origin + '/archive?msub=math');
    const resume = page.getByTestId('archive-events').locator(`a[href^="${href}?"]`);
    assert.equal(await resume.innerText(), '继续真题');
    assert((await resume.locator('..').innerText()).includes(savedLabel));
    await resume.click();
    await page.locator(`[data-sub-key="${targetPart.id}"][aria-pressed="true"]`).waitFor();
    await page.getByRole('link', { name: /返回学档原位置/ }).click();
    await page.waitForURL(url => url.pathname === '/archive' && url.searchParams.get('msub') === 'math'
      && url.searchParams.get('focus') === 'dynamics');
  }

  // 3) 2025 数学 20：仅 2 主问，无第 3 问
  await openLessonById(page, m20Id);
  assert.equal(await page.locator('.ll-tab').count(), 2);
  const m20Text = await page.locator('[data-testid="legacy-lesson"]').innerText();
  assert(!m20Text.includes('第3问') && !m20Text.includes('第 3 问'));
  await page.locator('.ll-tab').nth(1).click();
  await snap(page, '1220x814-m20-hierarchy.png', screens);

  // 4) 2026 化学 13：6 主问，（3）子项局部①②③
  await openLessonById(page, c13Id);
  assert.equal(await page.locator('.ll-tab').count(), 6);
  // 等两幅题干原始图都出现（分批到达时不漏等），实际完成加载并解码后再切第三主问，
  // 保证后续断言基于落定的布局。
  await page.locator('.ll-stem .ll-figure .zoom > button img.ll-img').nth(1).waitFor();
  const c13StemImgs = await page.evaluate(() => Promise.all(
    [...document.querySelectorAll('.ll-stem .ll-figure .zoom > button img.ll-img')].map(async img => {
      try { await img.decode(); } catch { return false; }
      return Boolean(img.complete && img.naturalWidth > 0);
    })
  ));
  assert.deepEqual(c13StemImgs, [true, true], '化学 2026/13 题干应恰有两幅原始题图且均已加载并解码');
  const tabs = page.getByRole('tablist', { name: '原题主问' }).getByRole('tab');
  for (const [key, index] of [['Home', 0], ['ArrowLeft', 5], ['ArrowRight', 0], ['End', 5]]) {
    await page.locator('.ll-tab[aria-selected=true]').press(key);
    assert.equal(await tabs.nth(index).getAttribute('aria-selected'), 'true');
    assert.ok(await tabs.nth(index).evaluate(el => el === document.activeElement));
    assert.equal(await page.locator('.ll-tab[tabindex="0"]').count(), 1);
  }
  await page.locator('[data-main-group="（3）"]').click();
  await page.locator('.ll-subs .ll-chip').first().waitFor();
  const chips = await page.locator('.ll-subs .ll-chip').allInnerTexts();
  assert(chips.some(t => t.trim().startsWith('①')) && chips.some(t => t.trim().startsWith('③')));
  assert(!chips.some(t => t.includes('第③空') || t.includes('第⑤空')));
  // 截屏前先等切换自带的 rAF 滚动复位完成，再把主问与子项滚到可见区域，断言主问
  // 标签与子项 chips 两行均落在视窗内。
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.locator('[data-main-group="（3）"]').evaluate(el =>
    el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const c13NavIn = await page.evaluate(() => {
    const tab = document.querySelector('[data-main-group="（3）"]');
    const subs = document.querySelector('.ll-subs');
    if (!tab || !subs) return null;
    const bottom = window.innerHeight;
    const within = el => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= bottom;
    };
    return { tab: within(tab), subs: within(subs) };
  });
  assert(c13NavIn?.tab && c13NavIn.subs, '切到（3）后主问标签与子项 chips 未同时落在视窗内');
  await snap(page, '1220x814-c13-hierarchy.png', screens);

  // 5) 非提交讲解单元：真实进入对应分问核对不造作答
  const ep = explainSample.parts.find(p => !p.answerable);
  await openLessonById(page, explainSample.id);
  await selectPartInPlayer(page, explainSample, ep.id);
  assert.equal(await page.locator(`[data-current-part="${ep.id}"]`).count(), 1);
  assert.equal(await page.locator(`[data-part-mode="explain-only"]`).count(), 1);
  assert.equal(await page.locator('.ll-answer button[type="submit"]').count(), 0);
  const proofDraft = page.getByRole('textbox', { name: '我的推导（选填）' });
  assert.equal(await proofDraft.count(), explainSample.originalExam ? 1 : 0);
  if (explainSample.originalExam) {
    await proofDraft.fill('合成推导草稿');
    await page.getByText(/不自动判分，不计入掌握/).waitFor();
    const otherPart = explainSample.parts.find(part => part.id !== ep.id);
    if (otherPart) {
      await selectPartInPlayer(page, explainSample, otherPart.id);
      if (await proofDraft.count()) assert.equal(await proofDraft.inputValue(), '');
      await selectPartInPlayer(page, explainSample, ep.id);
      assert.equal(await proofDraft.inputValue(), '合成推导草稿');
    }
  }
  const helpEp = page.waitForResponse(r => r.url().endsWith('/help') && r.request().method() === 'POST');
  await page.getByRole('button', { name: /逐步看解析|看下一步解析/ }).first().click();
  assert.equal((await helpEp).status(), 200);
  await page.locator('.ll-explain').waitFor();
  if (explainSample.originalExam) {
    await page.locator('.ll-explain-only').getByRole('button', { name: '展开完整过程' }).click();
    await page.locator('.ll-step-btn').nth(ep.totalSteps - 1).waitFor();
    await revealReference(page, ep, true);
    await page.locator('.ll-explain .ll-say').waitFor();
  }
  const apiAfterEp = await api(userA, 'GET', '/me/lessons/item/' + explainSample.id);
  assert.equal(apiAfterEp.data.state[ep.id].solved, false);
  assert(!JSON.stringify(apiAfterEp.data).includes('合成推导草稿'));
  if (explainSample.originalExam) assert.equal(await proofDraft.inputValue(), '合成推导草稿');
  await snap(page, '1220x814-explain-only.png', screens);

  // 6) 全部作图单元逐块真实进入：尺寸、线宽像素、非整块遮挡、text 不描边字号与留边、键盘联动与复位 hover 对比度
  const drawUnits = [];
  for (const v of views.values()) for (const p of v.parts) if (p.mode === 'draw') drawUnits.push({ view: v, part: p });
  assert.equal(drawUnits.length, 7, '作图单元总数应为 7');
  // 作图板可见几何签名：含 .ll-pen transform 与实际线图元几何属性，跳过焦点圈（ll-pen-focus /
  // ll-radius-focus）等临时焦点状态；传期望签名返回布尔，不传返回当前签名。
  const boardSigFn = expected => {
    const GEO = ['d', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'points', 'viewBox'];
    const SKIP = new Set(['ll-pen-focus', 'll-radius-focus']);
    const svg = document.querySelector('.ll-interactive svg.ll-svg');
    if (!svg) return expected === undefined ? 'NO-SVG' : false;
    const rows = [];
    const walk = el => {
      for (const child of el.children) {
        const tokens = (child.getAttribute('class') || '').split(/\s+/).filter(Boolean);
        if (tokens.some(t => SKIP.has(t))) continue;
        let row = child.tagName + '|' + tokens.join(' ') + '|t=' + (child.getAttribute('transform') ?? '');
        for (const a of GEO) {
          const v = child.getAttribute(a);
          if (v !== null) row += '|' + a + '=' + v;
        }
        rows.push(row);
        walk(child);
      }
    };
    walk(svg);
    const cur = rows.join('\n');
    return expected === undefined ? cur : cur === expected;
  };
  // 复位预览识别：body 必须恰有 partKey 与 changes 两个自有键（拒 step 等任何额外键），
  // partKey 匹配当前分问、changes 为空对象。
  const isResetPreview = (body, partKey) => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
    const keys = Object.keys(body);
    if (keys.length !== 2 || !keys.includes('partKey') || !keys.includes('changes')) return false;
    if (body.partKey !== partKey) return false;
    return Boolean(body.changes) && typeof body.changes === 'object' && !Array.isArray(body.changes) &&
      Object.keys(body.changes).length === 0;
  };
  let drawChecked = 0;
  for (let i = 0; i < drawUnits.length; i++) {
    const { view: dv, part: dpart } = drawUnits[i];
    await openLessonById(page, dv.id);
    await selectPartInPlayer(page, dv, dpart.id);
    assert.equal(await page.locator(`[data-current-part="${dpart.id}"]`).count(), 1);
    await page.locator(`[data-part-mode="draw"]`).waitFor();
    await assertBoardLooksClean(page.locator('.ll-interactive svg.ll-svg').first(), '作图板#' + (i + 1));
    await assertContrastHover(page, page.getByRole('button', { name: '复位画板' }).first(), '复位画板#' + (i + 1));
    // 动笔前保存稳定板可见几何签名（复位在途时仍显示移动后预览，截图必须等恢复后拍）
    const stableSig = await page.evaluate(boardSigFn);
    assert(stableSig && stableSig !== 'NO-SVG' && stableSig.includes('ll-pen|'), '作图板#' + (i + 1) + ' 稳定板签名无效');
    const pen = page.locator('.ll-pen').first();
    await pen.waitFor();
    await pen.focus();
    const [prevResp] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/preview') && r.request().method() === 'POST' && r.status() === 200),
      page.keyboard.press('ArrowRight'),
    ]);
    assert.equal(prevResp.status(), 200, '笔点移动联动 preview 必须 200');
    // 复位前注册精确本题复位预览等待：URL 全等本题 item（防串题/跨端口）、POST 200、
    // body 恰为 {partKey, changes:{}}（拒 step 讲解预览等额外键），响应完成后按签名等恢复。
    const resetResp = page.waitForResponse(r => {
      if (r.url() !== origin + '/api/me/lessons/item/' + encodeURIComponent(dv.id) + '/preview') return false;
      if (r.request().method() !== 'POST' || r.status() !== 200) return false;
      let body = null;
      try { body = r.request().postDataJSON(); } catch { body = null; }
      return isResetPreview(body, dpart.id);
    });
    await page.getByRole('button', { name: '复位画板' }).click();
    const resetDone = await resetResp;
    assert.equal(resetDone.status(), 200, '复位画板 preview 必须 200');
    await resetDone.body();
    // 按相同签名精确等候画板恢复（超时失败），再继续与截图
    await page.waitForFunction(boardSigFn, stableSig, { timeout: 10000 });
    if (i === 6) {
      // 第七个作图板（电路图）：图内作图操作指令与实际橙色笔点一致，不再写“深蓝”
      const boardTexts = await page.locator('.ll-interactive svg.ll-svg text').evaluateAll(els =>
        els.map(el => (el.textContent || '').trim()));
      assert(boardTexts.some(t => t.includes('拖动')), '第七个作图板应存在图内作图操作指令文本');
      assert(boardTexts.every(t => !t.includes('深蓝')), '第七个作图板图内指令仍写“深蓝”笔点，未适配为实际橙色笔点');
      assert(boardTexts.some(t => t.includes('拖动') && t.includes('橙色')), '第七个作图板图内指令应与实际橙色笔点一致');
      const penFill = await page.locator('.ll-interactive .ll-pen circle').nth(1).getAttribute('fill');
      assert.equal(penFill, '#ba4509', '作图笔点实际填充色应为橙色 #ba4509');
    }
    drawChecked++;
    if (i === 0 || i === drawUnits.length - 1) await snap(page, `1220x814-draw-${i + 1}.png`, screens);
  }
  assert.equal(drawChecked, 7);

  // 真题作图切到另一问和样例后，恢复预览失败仍应重试原笔位，期间不可提交。
  const multiDraw = drawUnits.find(({ view }) => view.slot === 'physics/2026/21');
  assert(multiDraw);
  const { view: drawView, part: drawPart } = multiDraw;
  const previewUrl = origin + '/api/me/lessons/item/' + encodeURIComponent(drawView.id) + '/preview';
  await page.goto(origin + '/item/paper-physics-2026-21?part=' + drawPart.id);
  const pen = page.locator('.ll-pen').first();
  await pen.waitFor();
  const preMove = await page.evaluate(boardSigFn);
  const move = page.waitForResponse(r => r.url() === previewUrl && r.request().postDataJSON()?.pens);
  await pen.press('ArrowRight');
  const moved = await move;
  assert.equal(moved.status(), 200);
  await page.locator('.ll-answer button[type="submit"]:enabled').waitFor();
  const afterMove = await page.evaluate(boardSigFn);
  assert.notEqual(afterMove, preMove);
  await selectPartInPlayer(page, drawView, 'p2');
  await page.waitForURL(u => u.searchParams.get('part') === 'p2');
  await page.getByRole('button', { name: /查看自编样例/ }).click();
  await page.getByRole('button', { name: '返回原解析' }).waitFor();
  assert.equal(await page.locator('.ll-pen, [data-current-part]').count(), 0);
  await page.keyboard.press('ArrowRight');
  const restoredRequests = [];
  const intercept = async route => {
    restoredRequests.push(route.request().postDataJSON());
    if (restoredRequests.length === 1) {
      mockedFailureUrls.add(previewUrl);
      return route.fulfill({ status: 503, json: { error: 'synthetic-preview-failure' } });
    }
    return route.continue();
  };
  await page.route(previewUrl, intercept);
  try {
    await page.goBack();
    const retry = page.getByRole('button', { name: '重试画板' });
    await retry.waitFor();
    assert.ok(await page.locator('.ll-answer button[type="submit"]').isDisabled());
    assert.deepEqual(restoredRequests[0].pens, moved.request().postDataJSON().pens);
    await retry.click();
    await page.waitForFunction(boardSigFn, afterMove);
    assert.equal(restoredRequests.length, 2);
    assert.deepEqual(restoredRequests[1], restoredRequests[0]);
    await page.locator('.ll-answer button[type="submit"]:enabled').waitFor();
  } finally {
    await page.unroute(previewUrl, intercept);
    mockedFailureUrls.delete(previewUrl);
  }

  // 6b) 讲解当前步画板尺度与 text 校验：先服务端求助解锁整块画板步，再进 UI 展开讲解核对
  const boardStepItem = [...views.values()].find(v => v.parts.some(p => p.answerable && p.mode === 'choice' && p.hasBoard && p.ask));
  assert(boardStepItem, '缺少带板书的讲解步骤样本');
  const bPart = boardStepItem.parts.find(p => p.hasBoard && p.answerable && p.mode === 'choice');
  const bBefore = await api(userA, 'GET', '/me/lessons/item/' + boardStepItem.id);
  const bWrong = await api(userA, 'POST', '/me/lessons/item/' + boardStepItem.id + '/submit',
    { partKey: bPart.id, given: 'ZZ' }, bBefore.data.revision);
  assert.equal(bWrong.status, 200);
  const bHelp = await api(userA, 'POST', '/me/lessons/item/' + boardStepItem.id + '/help',
    { partKey: bPart.id, mode: 'all' }, bWrong.data.revision);
  assert.equal(bHelp.status, 200);
  assert(bHelp.data.state[bPart.id].unlockedSteps >= 1);
  await openLessonById(page, boardStepItem.id);
  await selectPartInPlayer(page, boardStepItem, bPart.id);
  await page.getByRole('button', { name: '展开完整过程' }).click();
  await page.locator('.ll-explain .ll-step-board .ll-svg').first().waitFor();
  await assertBoardLooksClean(page.locator('.ll-explain .ll-step-board .ll-svg').first(), '讲解当前步板书');
  await assertContrastHover(page, page.locator('.ll-explain').getByRole('button', { name: '收起讲解' }).first(), '收起讲解按钮');
  await assertContrastHover(page, page.locator('.ll-explain .ll-step-btn').first(), '讲解步骤按钮');

  // 6c) 来源标注与异常恢复：按活跃清单严格区分两套旧档——183 全档 / 182（仅缺数学 2024/8）。
  // 九卷题位集合精确对账（多缺、错缺、重复、越界、数量不符均拒）；清单、年卷索引、单题徽标三处一致；
  // 无样例有原解析的化学 2026/1 在驾驶舱直出原解析且无虚假样例按钮（两套都验，见下）。
  const yearsBySubject = new Map();
  const yearViewByVolume = new Map();
  const yearBadgeBySlot = new Map();
  const nineVolSlots = [];
  for (const [subFull, listPath] of [['math', '/me/solve'], ['physics', '/me/solve/physics'], ['chemistry', '/me/solve/chem']]) {
    const listRes = await api(userA, 'GET', listPath);
    assert.equal(listRes.status, 200, subFull + ' 年卷清单非 200');
    const years = (listRes.data.years || []).map(y => y.year);
    yearsBySubject.set(subFull, years);
    for (const year of years) {
      const yearRes = await api(userA, 'GET', (subFull === 'math' ? '/me/solve/' : listPath + '/') + year);
      assert.equal(yearRes.status, 200, subFull + ' ' + year + ' 年卷索引非 200');
      const slots = yearRes.data.slots || [];
      assert(slots.length > 0, subFull + ' ' + year + ' 年卷题位不应为空');
      yearViewByVolume.set(subFull + '/' + year, slots);
      for (const s of slots) {
        const key = subFull + '/' + year + '/' + s.number;
        assert(!nineVolSlots.includes(key), '九卷出现重复题位：' + key);
        nineVolSlots.push(key);
        if (s.legacyLesson) yearBadgeBySlot.set(key, s.legacyLesson);
      }
    }
  }
  assert.equal(yearsBySubject.get('math').length + yearsBySubject.get('physics').length + yearsBySubject.get('chemistry').length,
    9, '年卷总数应为九卷');
  assert.equal(nineVolSlots.length, 183, '九卷题位总数应为 183');
  const { mode: mountedMode } = slotAccount(activeList, nineVolSlots);

  // 清单 ↔ 年卷索引 ↔ 单题徽标：每个挂载题位的标识与来源状态三处一致。
  for (const s of activeList) {
    const badge = yearBadgeBySlot.get(s.slot);
    assert(badge, '年卷索引缺该题位徽标：' + s.slot);
    assert.equal(badge.originalExam, s.originalExam, '年卷标记与清单不一致');
    assert.equal(badge.id, s.id, '年卷索引徽标标识与清单不一致：' + s.slot);
    assert.equal(badge.sourceShort, s.sourceShort, '年卷索引徽标来源与清单不一致：' + s.slot);
    assert.equal(badge.exactTranscript, s.exactTranscript, '年卷索引徽标照录状态与清单不一致：' + s.slot);
    assert.deepEqual(badge.flagLabels, s.flagLabels, '年卷索引徽标溯源标记与清单不一致：' + s.slot);
    const slotRes = await api(userA, 'GET', '/me/lessons/slot/' + s.slot);
    assert.equal(slotRes.status, 200, '单题徽标查询非 200：' + s.slot);
    assert.equal(slotRes.data.originalExam, s.originalExam, '单题原卷标记与清单不一致');
    assert.equal(slotRes.data.id, s.id, '单题徽标标识与清单不一致：' + s.slot);
    assert.equal(slotRes.data.sourceShort, s.sourceShort, '单题徽标来源与清单不一致：' + s.slot);
    assert.equal(slotRes.data.exactTranscript, s.exactTranscript, '单题徽标照录状态与清单不一致：' + s.slot);
    assert.deepEqual(slotRes.data.flagLabels, s.flagLabels, '单题徽标溯源标记与清单不一致：' + s.slot);
  }

  // 物理：九卷中物理全量题位必须有原解析（两套模式都验），共 72 题位。
  let physicsSlotCount = 0;
  for (const year of yearsBySubject.get('physics')) {
    const slots = yearViewByVolume.get('physics/' + year);
    assert(slots.every(s => s.legacyLesson?.id), '物理全部题位都应有原解析：' + year);
    physicsSlotCount += slots.length;
  }
  assert.equal(physicsSlotCount, 72, '物理全库题位应为 72');

  // 数学 2024/8：两套都核单题接口徽标与可作答性；182 缺原解析（自编），183 恢复原解析。
  const math2024Slots = yearViewByVolume.get('math/2024');
  const m8Entry = activeList.find(s => s.slot === 'math/2024/8') ?? null;
  const m8Id = m8Entry ? m8Entry.id : null;
  const m8Detail = await api(userA, 'GET', '/me/solve/2024/8');
  assert.equal(m8Detail.status, 200, '数学 2024/8 单题接口非 200');
  const m8Badge = m8Detail.data.legacyLesson ?? null;
  assert.equal(m8Badge ? m8Badge.id : null, m8Id, '数学 2024/8 单题徽标标识与活跃清单不一致');
  if (m8Entry) {
    assert.equal(m8Badge.sourceShort, m8Entry.sourceShort, '数学 2024/8 单题徽标来源与清单不一致');
    assert.equal(m8Badge.exactTranscript, m8Entry.exactTranscript, '数学 2024/8 单题徽标照录状态与清单不一致');
    assert.deepEqual(m8Badge.flagLabels, m8Entry.flagLabels, '数学 2024/8 单题徽标溯源标记与清单不一致');
  }
  assert.notEqual(m8Detail.data.input, 'display', '数学 2024 第 8 题应为可作答题位而非纯展示');
  if (mountedMode === '182') {
    assert.equal(m8Id, null, '182 模式不应挂载数学 2024/8 旧解析');
    assert.equal(m8Detail.data.legacyLesson, undefined, '182 模式数学 2024/8 不应有原解析徽标');
    assert.equal((await api(userA, 'GET', '/me/lessons/slot/math/2024/8')).status, 404, '182 模式数学 2024/8 单题徽标查询应 404');
    const nonLegacyRows = math2024Slots.filter(s => !s.legacyLesson);
    assert.equal(nonLegacyRows.length, 1, '数学 2024 应只有唯一无原解析题位');
    assert.equal(nonLegacyRows[0].number, 8, '全库唯一无原解析题位应为数学 2024 第 8 题');
    await page.goto(origin + '/solve/2024');
    await page.waitForURL(u => u.pathname === '/solve/2024');
    const sLink = page.locator('.mp-slots a[href="/solve/2024/8"]');
    await sLink.first().waitFor();
    assert.equal(await page.locator('.mp-slots li#q8[data-has-legacy]').count(), 0, '182 模式第 8 题位不应带原解析徽标');
    await sLink.first().click();
    await page.waitForURL(u => u.pathname === '/solve/2024/8');
    const selfNote = page.locator('.mp-paper > [data-lesson-source-note="selfmade"]');
    await selfNote.waitFor();
    assert.equal(await selfNote.isVisible(), true, '无原解析自编题位来源说明不可见');
    assert.equal((await selfNote.innerText()).trim(), '原卷题面未收录，练习与讲解均为自编。', '无原解析自编题位来源说明不精确');
    assert.equal(await page.locator('[data-testid="legacy-lesson"]').count(), 0);
  } else {
    await page.goto(origin + '/solve/2024');
    await page.waitForURL(u => u.pathname === '/solve/2024');
    const s8Link = page.locator('.mp-slots li#q8[data-has-legacy="1"] a[href="/solve/2024/8"]');
    await s8Link.first().waitFor();
    assert.equal(await s8Link.count(), 1, '183 模式第 8 题位应带原解析徽标且链接唯一');
    assert((await s8Link.first().innerText()).includes(m8Badge.originalExam ? '真题 · 配套解析' : '旧版题面与解析'), '183 模式第 8 题列表应标注旧版题面与解析');
    await s8Link.first().click();
    await page.waitForURL(u => u.pathname === '/solve/2024/8');
    const legacyNote8 = page.locator('.mp-paper > [data-lesson-source-note="legacy"]');
    await legacyNote8.waitFor();
    assert.equal((await legacyNote8.innerText()).trim(), m8Badge.originalExam ? '原卷题面 · 配套分问与解析来自原课件。' : '当前展示配套解析，题面可能经过改写，可切换自编样例。', '恢复后第 8 题来源说明文案不精确');
    const legacyRoot8 = page.locator('[data-testid="legacy-lesson"]');
    await legacyRoot8.waitFor();
    assert.equal(await legacyRoot8.getAttribute('data-lesson-id'), m8Id, '恢复后第 8 题旧解析标识与清单不一致');
    await legacyRoot8.getByRole('button', { name: /查看自编样例/ }).click();
    const sampleNote8 = page.locator('.mp-paper > [data-lesson-source-note="sample"]');
    await sampleNote8.waitFor();
    assert.equal((await sampleNote8.innerText()).trim(), '当前为自编题（样例，非原题题面）。', '第 8 题样例态来源说明文案不精确');
    assert.equal(await page.locator('[data-lesson-source-note="legacy"]').count(), 0, '样例态不应残留原解析来源说明');
    await page.getByRole('button', { name: '返回原解析' }).click();
    await legacyRoot8.waitFor();
    assert.equal(await legacyRoot8.getAttribute('data-lesson-id'), m8Id, '返回后第 8 题旧解析标识丢失');
  }

  // 独立页：无样例的化学 2026/1 不应出现空白样例入口；有样例的原解析保留单独入口功能。
  const chemLesson = activeList.find(x => x.slot === 'chemistry/2026/1');
  assert(chemLesson, '课片清单应包含化学 2026 第 1 题原解析');
  const chemView = await api(userA, 'GET', '/me/lessons/item/' + chemLesson.id);
  assert.equal(chemView.status, 200);
  assert.equal(chemView.data.paperSample, false, '化学 2026 第 1 题应无驾驶舱样例');
  await openLessonById(page, chemLesson.id);
  await page.locator('[data-testid="legacy-lesson"]').waitFor();
  assert.equal(await page.getByRole('button', { name: /查看自编样例/ }).count(), 0, '无样例原解析独立页不得显示虚假样例按钮');
  assert.equal(await page.locator('[data-testid="lesson-sample-panel"]').count(), 0);
  const sampleLessonId = m23Id;
  const sampleView = await api(userA, 'GET', '/me/lessons/item/' + sampleLessonId);
  assert.equal(sampleView.data.paperSample, true, '有样例原解析应保留样例标识');
  const samplePrompt = await api(userA, 'GET', '/me/papers/math/2026/23');
  assert.equal(samplePrompt.status, 200);
  await openLessonById(page, sampleLessonId);
  await page.getByRole('button', { name: /查看自编样例/ }).click();
  await page.locator('[data-testid="lesson-sample-panel"]').waitFor();
  await page.locator('[data-testid="lesson-sample-panel"]').getByText(samplePrompt.data.title, { exact: false }).waitFor();
  assert((await page.locator('[data-testid="lesson-sample-panel"]').innerText()).includes(samplePrompt.data.stem.slice(0, 4)), '独立页样例入口应展示实际样例题面');
  await page.getByRole('button', { name: '返回原解析' }).click();
  await page.locator('[data-testid="legacy-lesson"]').waitFor();

  // 驾驶舱年卷入口：页面不主动请求 /me/lessons（无库时因此不会有 404），中性说明准确
  let lessonsListRequests = 0;
  const paperRequests = [];
  const onReq = req => {
    if (req.url().endsWith('/api/me/lessons') || req.url().includes('/api/me/lessons?')) lessonsListRequests++;
    if (req.url().includes('/api/me/papers/')) paperRequests.push(req.url());
  };
  page.on('request', onReq);

  // 驾驶舱与做题共用年卷列表。单题样例来自年卷接口，不能误用驾驶舱微练习。
  await page.goto(origin + '/subject/chemistry');
  const chemYearLink = page.locator('.ck-papers a.ck-light').filter({ hasText: /^2026 年/ });
  await chemYearLink.click();
  await page.waitForURL(u => u.pathname === '/solve/chem/2026');
  const chemSlot = page.locator('.science-slot a[href="/item/paper-chemistry-2026-1"]');
  await chemSlot.waitFor();
  assert.equal(await chemSlot.count(), 1);
  assert.equal((await chemSlot.locator('span').innerText()).trim(),
    chemLesson.originalExam ? '真题 · 配套解析' : '仅配套解析 · 旧版题面与解析');
  await assertPaperLinksFit(page);
  await chemSlot.click();
  await page.waitForURL(u => u.pathname === '/item/paper-chemistry-2026-1');
  const chemPlayer = page.locator('.science-question [data-testid="legacy-lesson"]');
  await chemPlayer.waitFor();
  assert.equal(await chemPlayer.getAttribute('data-lesson-id'), chemLesson.id);
  assert.equal(await page.locator('.ck-drawer, .paper-practice, [data-source-kind]').count(), 0);
  assert.equal(paperRequests.some(u => u.includes('/api/me/papers/chemistry/2026/1')), false);
  const backLink = page.locator('.science-question > a.back');
  assert.equal(await backLink.count(), 1);
  assert((await backLink.evaluate(el => el.getBoundingClientRect().height)) >= 43.5);
  await backLink.click();
  await page.waitForURL(u => u.pathname === '/solve/chem/2026' && u.hash === '#q=1');
  const chemYearView = await api(userA, 'GET', '/me/solve/chem/2026');
  assert.equal(chemYearView.status, 200);
  await page.locator('.science-slots').waitFor();
  assert.equal(await page.locator('.science-slot').count(), (chemYearView.data.slots || []).length, '返回卷面应显示完整题位列表');

  // 从做题年卷再次进入同一题，核对独立年卷样例。
  await page.goto(origin + '/solve');
  await page.goto(origin + '/solve/chem/2026');
  await page.waitForURL(u => u.pathname === '/solve/chem/2026');
  const c1Link = page.locator('.science-slots a[href="/item/paper-chemistry-2026-1"]');
  await c1Link.first().waitFor();
  assert.equal(await c1Link.count(), 1, '化学 2026 年卷面第 1 题链接应唯一');
  await c1Link.click();
  await page.locator('[data-testid="legacy-lesson"]').waitFor();
  const c1SampleBtn = page.getByRole('button', { name: /查看自编样例/ });
  await c1SampleBtn.first().waitFor();
  assert.equal(await c1SampleBtn.count(), 1, '年卷页理化单题应保留样例切换入口');
  await c1SampleBtn.click();
  await page.getByText('自编练习样例（单独入口，非原题旧解析）').waitFor();
  const c1SampleStem = await page.locator('.science-stem').innerText();
  assert(c1SampleStem.trim().length > 0, '化学 2026/1 年卷样例未展示实际样例题面');
  await page.getByRole('button', { name: '返回原解析' }).click();
  await page.locator('[data-testid="legacy-lesson"]').waitFor();

  // 182 缺题验证中性错误态与真实重试，183 验证解析与样例切换。
  await page.goto(origin + '/subject/math');
  await page.locator('.ck-papers a.ck-light').filter({ hasText: /^2024 年/ }).click();
  await page.waitForURL(u => u.pathname === '/solve/2024');
  const slotSec = page.locator('.mp-slots a[href="/solve/2024/8"]');
  await slotSec.waitFor();
  assert.equal(await slotSec.count(), 1);
  const docNote = await page.locator('.mp-year > small').last().innerText();
  assert.match(docNote, /样例进度单独记录/);
  assert(!docNote.includes('均为自编'));
  const mathCockpit = await api(userA, 'GET', '/me/subjects/math/cockpit');
  assert.equal(mathCockpit.status, 200, '数学驾驶舱卷面接口非 200');
  const m8Slot = (mathCockpit.data.papers || []).find(p => p.year === 2024)?.slots.find(s => s.number === 8);
  assert(m8Slot, '数学驾驶舱缺 2024 第 8 题位');
  const m8BtnText = (await slotSec.locator('span').first().innerText()).trim();
  if (mountedMode === '182') {
    assert.equal(m8Slot.legacyLesson?.id ?? null, null, '182 模式驾驶舱第 8 题位不应带原解析徽标');
    assert.equal(m8BtnText, String(m8Slot.sample ?? '题面整理中') + (m8Slot.hasFig ? ' · 原题有图' : ''), '未挂载题位按钮应保持原样例标题或原卷题位');
  } else {
    assert(m8Slot.legacyLesson?.id, '183 模式驾驶舱第 8 题位应带原解析徽标');
    assert(m8Slot.sample, '183 模式数学 2024/8 应有自编样例');
    assert.equal(m8BtnText, m8Badge.originalExam ? '真题 · 配套解析' : '仅配套解析 · 旧版题面与解析', '全档题位按钮应中性标注原解析可切换样例，不得显示样例名');
  }
  await assertPaperLinksFit(page);
  if (mountedMode === '182') {
    let failPapers = true;
    const routePattern = '**/api/me/solve/2024/8';
    await page.route(routePattern, route => {
      if (failPapers) {
        mockedFailureUrls.add(route.request().url());
        return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"synthetic-source-fail"}' });
      }
      return route.continue();
    });
    await slotSec.click();
    const failure = page.locator('.mp-paper[role="alert"]');
    await failure.waitFor();
    assert.doesNotMatch(await failure.innerText(), /均为自编|自编题/);
    failPapers = false;
    await failure.getByRole('button', { name: '重试' }).click();
    await page.locator('[data-lesson-source-note="selfmade"]').waitFor();
    await page.locator('.mp-stem').waitFor();
    assert.equal(await failure.count(), 0);
    assert.equal(await page.locator('.mp-paper[role="status"]').count(), 0);
    await page.unroute(routePattern);
  } else {
    const response = page.waitForResponse(r => r.url().endsWith('/api/me/solve/2024/8') && r.request().method() === 'GET');
    await slotSec.click();
    assert.equal((await response).status(), 200, '单题和独立样例必须读取真实年卷接口');
    const player = page.locator('.mp-paper [data-testid="legacy-lesson"]');
    await player.waitFor();
    assert.equal(await player.getAttribute('data-lesson-id'), m8Id);
    assert.equal(await page.locator('.ck-drawer, [data-lesson-source-note="selfmade"]').count(), 0);
    assert.equal(paperRequests.some(u => u.includes('/api/me/papers/math/2024/8')), false);
    await player.getByRole('button', { name: /查看自编样例/ }).click();
    await page.locator('[data-lesson-source-note="sample"]').waitFor();
    assert.equal((await page.locator('.mp-title').innerText()).trim(), m8Slot.sample);
    await page.getByRole('button', { name: '返回原解析' }).click();
    await player.waitFor();
    assert.equal(await player.getAttribute('data-lesson-id'), m8Id);
  }
  page.off('request', onReq);
  assert.equal(lessonsListRequests, 0, '年卷列表不应主动请求 /me/lessons');

  // 7) 资产图鉴权渲染：naturalWidth > 0 且页面零 401
  await openLessonById(page, assetSample.id);
  await page.locator('.ll-figure .ll-img[data-asset-status="ready"]').first().waitFor();
  await page.waitForFunction(() => !document.querySelector('[data-asset-status="loading"]'));
  await page.locator('.ll-img').evaluateAll(imgs => Promise.all(imgs.map(img => img.decode())));
  const imgOk = await page.evaluate(() => [...document.querySelectorAll('.ll-img')].every(img => img.complete && img.naturalWidth > 0));
  assert(imgOk, '题图 naturalWidth 未大于 0（裂图）');
  assert.equal(await page.locator('[data-asset-status="unauthorized"]').count(), 0);
  assert.deepEqual(unauthorized401, [], '浏览器发出了 401 资产请求');

  // 8) 物理 21/22 标记与禁止“无答案提示”
  for (const [id, mustHave] of [[phys21Id, '串题改编'], [phys22Id, '材料疑点']]) {
    await openLessonById(page, id);
    const txt = await page.locator('[data-testid="legacy-lesson"]').innerText();
    assert(txt.includes(mustHave));
    assert(txt.includes('非精确照录'));
    if (views.get(id).originalExam) {
      const root = page.locator('[data-testid="legacy-lesson"]');
      assert.equal(await root.locator('.ll-topline .ll-badge-flag').innerText(), '配套练习 · ' + mustHave);
      assert.equal(await root.locator('.ll-statusline .ll-flag-note').innerText(), '配套练习非精确照录');
      await root.locator('.ll-source-details summary').click();
      assert((await root.locator('.ll-source-details .ll-flag-note').innerText()).includes('配套练习非精确照录（' + mustHave + '）'));
      assert.equal((await root.locator('.ll-source-details').innerText()).includes('配套练习为真题改编'), id === phys21Id);
    }
    assert(!txt.includes('无答案提示'));
  }

  // 8b) 图选项专项验收（通用渲染抽验样本：物理 2026/4）：4 选项 4 图横屏并排可比较、
  // 题干不重复渲染选项已引用图、选项可切换、缺 alt 时带选项字母的可访问描述、答后回看恢复题干图。
  const p4Id = bySlot('physics/2026/4');
  const p4 = views.get(p4Id);
  const p4Part = p4.parts.find(p => p.mode === 'choice' && (p.options ?? []).length === 4 &&
    (p.options ?? []).every(o => o.figure));
  assert(p4Part, '物理 2026/4 应有四个图选项的选择单元');
  await openLessonById(page, p4Id);
  await selectPartInPlayer(page, p4, p4Part.id);
  const figWraps = page.locator('.ll-options .ll-opt-wrap');
  assert.equal(await figWraps.count(), 4, '四个图选项应各自独立成块');
  for (let k = 0; k < 4; k++) {
    const w = figWraps.nth(k);
    assert.equal(await w.locator('.ll-opt').count(), 1, '每个图选项块应恰有一个作答控件');
    assert.equal(await w.locator('.ll-figure').count(), 1, '每个图选项块应恰有一张图（一图对应一按钮）');
    const desc = await w.evaluate(el => {
      const img = el.querySelector('.ll-figure img');
      if (img) return img.getAttribute('alt') || '';
      const svg = el.querySelector('.ll-figure svg');
      return svg ? (svg.getAttribute('aria-label') || '') : '';
    });
    assert(desc.trim().length > 0, '第 ' + (k + 1) + ' 个图选项缺可访问描述');
    assert((await w.innerText()).includes('点图可放大'), '图选项应保留放大入口');
  }
  const figBoxes = await figWraps.evaluateAll(els => els.map(el => {
    const r = el.getBoundingClientRect();
    return { top: r.top, width: r.width, height: r.height };
  }));
  assert(Math.max(...figBoxes.map(b => b.top)) - Math.min(...figBoxes.map(b => b.top)) < 30, '四个图选项未横屏并排（不在同一行）');
  assert(figBoxes.every(b => b.width >= 180 && b.height >= 44), '图选项块尺寸过小，不利比较');
  // 禁用提交必须可读：不得用透明度淡化，白底上实际对比度 ≥4.5
  const submitBtn = page.locator('.ll-answer button[type="submit"]');
  await submitBtn.waitFor();
  const disabledState = await submitBtn.evaluate(el => {
    const cs = getComputedStyle(el);
    const parseRgb = s => (s.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(Number);
    const bgOf = node => {
      let cur = node;
      while (cur) {
        const c = getComputedStyle(cur);
        if (c.backgroundColor && !c.backgroundColor.endsWith(', 0)') && c.backgroundColor !== 'rgba(0, 0, 0, 0)') return parseRgb(c.backgroundColor);
        cur = cur.parentElement;
      }
      return [255, 255, 255];
    };
    const lum = rgb => {
      const c = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const fg = parseRgb(cs.color), bg = bgOf(el);
    const l1 = lum(fg), l2 = lum(bg);
    return { disabled: el.disabled, opacity: parseFloat(cs.opacity), ratio: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05) };
  });
  assert.equal(disabledState.disabled, true, '图选项未选择时提交应为禁用态');
  assert.equal(disabledState.opacity, 1, '禁用提交不得用透明度淡化文字');
  assert(disabledState.ratio >= 4.5, '禁用提交文字实际对比度不足 4.5：' + disabledState.ratio);
  assert.equal(await page.locator('.ll-root .ll-figure').count(), 4, '题干与选项重复渲染同一批图，未去重');
  await figWraps.nth(1).locator('.ll-opt').click();
  const radios = figWraps.getByRole('radio');
  assert.equal(await radios.count(), 4);
  assert.ok(await radios.nth(1).isChecked(), '图选项切换后选中态应清晰');
  await radios.nth(1).press('ArrowDown');
  assert.ok(await radios.nth(2).isChecked());
  assert.ok(await radios.nth(2).evaluate(el => el === document.activeElement));
  await page.keyboard.press('ArrowUp');
  assert.ok(await radios.nth(1).isChecked());
  await figWraps.nth(2).locator('.ll-opt').click();
  assert.equal(await radios.nth(1).isChecked(), false);
  assert.ok(await radios.nth(2).isChecked());
  await checkTouchAndOverflow(page, 'phys-2026-4-fig-options');
  if (!p4Part.multi) {
    const p4Opts = figWraps.locator('.ll-opt');
    for (let k = 0; k < 4 && await page.locator('.ll-done-box').count() === 0; k++) {
      await p4Opts.nth(k % 4).click();
      await Promise.all([
        page.waitForResponse(r => r.url().includes('/submit') && r.request().method() === 'POST', { timeout: 10000 }),
        page.locator('.ll-answer button[type="submit"]').click(),
      ]);
      await page.waitForFunction(() => Boolean(document.querySelector('.ll-done-box, .ll-wrong-note')), null, { timeout: 5000 });
    }
    if (await page.locator('.ll-done-box').count()) {
      const renderable = p4.stem.figures.filter(f => f.kind === 'scene' ? f.frame : f.assetRef).length;
      assert.equal(await page.locator('.ll-root .ll-figure').count(), renderable, '答对收起选项后应恢复题干图供回看');
    }
  }

  // 9) 切账户隔离（UI select）与 reset 清理
  const isoSample = subjectSamples[0].sample;
  await openLessonById(page, isoSample.id);
  const pIso = isoSample.parts[0];
  const vAi = await api(userA, 'GET', '/me/lessons/item/' + isoSample.id);
  await api(userA, 'POST', '/me/lessons/item/' + isoSample.id + '/submit', { partKey: pIso.id, given: 'ZZ' }, vAi.data.revision);
  assert.equal((await api(userB, 'GET', '/me/lessons/item/' + isoSample.id)).data.state[pIso.id].attempts, 0);
  await page.goto(origin + '/subjects');
  const sel = page.getByLabel('本机学档').first();
  await sel.waitFor();
  await sel.selectOption('2');
  await page.waitForFunction(() => localStorage.getItem('zhongkao.active') === '2');
  await openLessonById(page, isoSample.id);
  assert.equal((await api(userB, 'GET', '/me/lessons/item/' + isoSample.id)).data.state[pIso.id].attempts, 0, '切到学习者 2 看到学习者 1 记录');
  const rva = (await api(userA, 'GET', '/me/lessons/item/' + isoSample.id)).data.revision;
  assert.equal((await api(userA, 'POST', '/reset', {}, rva)).status, 200);
  assert((await api(userA, 'GET', '/me/lessons/item/' + isoSample.id)).data.parts.every(p => !p.stepsUnlocked));

  // 10) 返回键回原页
  await openLessonById(page, isoSample.id);
  await page.goto(origin + '/solve');
  await page.goBack();
  await page.locator('[data-testid="legacy-lesson"]').waitFor();
  assert.deepEqual(unauthorized401, [], '全程浏览器出现 401 请求');
  assert.deepEqual(errors, [], '运行期间页面或服务异常');

  console.log(JSON.stringify({ ok: true, mounted: mountedMode, viewport: [width, height], screenshotsWritten: screens.length, screens }, null, 2));
}
