import { progress } from './progress.mjs';

export function isValidPort(value) {
  if (typeof value === 'string') {
    if (!/^[1-9]\d{0,4}$/.test(value)) return false;
    value = Number(value);
  }
  return Number.isInteger(value) && value >= 1 && value <= 65535;
}

export function localOrigin(port, host = '127.0.0.1') {
  if (!isValidPort(port)) throw Error('端口无效，请指定 1–65535 的十进制整数');
  if (host === 'localhost') return 'http://localhost:' + Number(port);
  if (host !== '127.0.0.1') throw Error('--host 仅支持本机回环地址');
  return 'http://127.0.0.1:' + Number(port);
}

export function tabletViewports() {
  return [{ width: 1220, height: 814 }, { width: 814, height: 1220 }];
}

// 仅实际启动浏览器时加载开发依赖，纯检查和单测不依赖 Playwright。
export async function withChromium(run, chromium) {
  chromium ??= (await import('playwright-core')).chromium;
  const browser = await chromium.launch();
  try {
    return await run(browser);
  } finally {
    await browser.close();
  }
}

// browser.newPage 每次创建独立上下文，关闭页面时一并释放。
export async function withTouchPage(browser, viewport, run) {
  progress('页面', viewport.width);
  const page = await browser.newPage({ viewport, hasTouch: true });
  try {
    return await run(page, viewport);
  } finally {
    await page.close();
  }
}

export async function forEachTabletPage(browser, run) {
  for (const viewport of tabletViewports()) await withTouchPage(browser, viewport, run);
}

export function collectPageErrors(page, errors = []) {
  page.on('pageerror', error => errors.push(error.message));
  return errors;
}

export function collectErrors(page, {
  ignore = () => false,
  pageError = error => error.message,
  consoleError = message => message.text(),
  response = res => res.status() + ' ' + res.url(),
  requestFailed = req => req.url(),
  ignoreFailure = req => req.failure()?.errorText.includes('ERR_ABORTED'),
} = {}) {
  const errors = [];
  page.on('pageerror', error => {
    if (!ignore()) errors.push(pageError(error));
  });
  page.on('console', message => {
    if (message.type() === 'error' && !ignore()) errors.push(consoleError(message));
  });
  page.on('response', res => {
    if (res.status() >= 400 && !ignore()) errors.push(response(res));
  });
  page.on('requestfailed', req => {
    if (!ignore() && !ignoreFailure(req)) errors.push(requestFailed(req));
  });
  return errors;
}

export function collectInteractionErrors(page) {
  return collectErrors(page, {
    response: res => [res.status(), res.url()],
    ignoreFailure: req => req.failure()?.errorText === 'net::ERR_ABORTED',
  });
}
