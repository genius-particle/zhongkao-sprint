import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import {
  collectErrors, collectInteractionErrors, collectPageErrors, forEachTabletPage,
  isValidPort, localOrigin, tabletViewports, withChromium, withTouchPage,
} from '../../scripts/browser/common.mjs';
import { verifyHosts } from '../../scripts/browser/dual-host.mjs';

test('回环地址保留入口传入的端口和旧课可选主机', () => {
  assert.equal(localOrigin(4328), 'http://127.0.0.1:4328');
  assert.equal(localOrigin('4390'), 'http://127.0.0.1:4390');
  assert.equal(localOrigin(4317, 'localhost'), 'http://localhost:4317');
  assert.throws(() => localOrigin(4317, '0.0.0.0'), /回环/);
});

test('端口接受整数及规范十进制字符串，包含上下界', () => {
  for (const port of [1, '1', 4317, '4328', 65535, '65535']) {
    assert.equal(isValidPort(port), true);
    assert.equal(localOrigin(port), 'http://127.0.0.1:' + port);
    assert.equal(localOrigin(port, 'localhost'), 'http://localhost:' + port);
  }
});

test('端口拒绝隐式转换、空白、非十进制写法、越界值和地址片段', () => {
  for (const port of [
    undefined, null, false, true, [], [4317], {}, 1n, Symbol(), { valueOf: () => 4317 },
    0, -1, 1.5, NaN, Infinity, 65536, '', ' ', ' 1', '1 ', '1\n', '1\t', '0', '00',
    '01', '-1', '+1', '1.0', '1.5', '1e3', '0x10', 'NaN', '65536', '100000', '４３１７',
    '4317/path', '4317?x', '4317#x', '4317@localhost',
  ]) {
    assert.equal(isValidPort(port), false);
    assert.throws(() => localOrigin(port), /端口无效/);
    assert.throws(() => localOrigin(port, 'localhost'), /端口无效/);
    assert.throws(() => verifyHosts(['--node-port', '4317', '--worker-port', port], assert.fail), /两个不同的回环端口/);
  }
});

test('双宿主比较实际端口，子进程始终接收十进制字符串', () => {
  assert.throws(() => verifyHosts(['--node-port', 4317, '--worker-port', '4317'], assert.fail), /两个不同的回环端口/);
  const calls = [];
  verifyHosts(['--node-port', 1, '--worker-port', '65535'], (_, args) => {
    calls.push(args.at(-1));
    return { status: 0 };
  });
  assert.deepEqual(calls, ['1', '65535']);
});

test('横竖屏依次使用独立触控页面，视口和异常列表不跨页共享', async () => {
  const events = [];
  const pages = new Set();
  const browser = {
    async newPage({ viewport, hasTouch }) {
      assert.equal(hasTouch, true);
      events.push([viewport.width, viewport.height]);
      const page = new EventEmitter();
      page.close = async () => events.push('关闭');
      return page;
    },
  };
  await forEachTabletPage(browser, async (page, viewport) => {
    pages.add(page);
    const errors = collectErrors(page);
    page.emit('pageerror', Error(String(viewport.width)));
    assert.deepEqual(errors, [String(viewport.width)]);
    viewport.width = 0;
  });
  assert.equal(pages.size, 2);
  assert.deepEqual(events, [[1220, 814], '关闭', [814, 1220], '关闭']);
  assert.equal(tabletViewports()[0].width, 1220);
});

test('创建、执行、关闭页面失败均向上传递并释放浏览器', async () => {
  for (const failure of ['创建', '执行', '关闭页面', '关闭浏览器', null]) {
    const events = [];
    const step = name => {
      events.push(name);
      if (failure === name) throw Error(name);
    };
    const chromium = {
      async launch() {
        step('启动');
        return {
          async newPage() {
            step('创建');
            return { async close() { step('关闭页面'); } };
          },
          async close() { step('关闭浏览器'); },
        };
      },
    };
    const result = withChromium(browser => withTouchPage(browser, tabletViewports()[0], async () => {
      step('执行');
      return 42;
    }), chromium);
    if (failure) await assert.rejects(result, { message: failure });
    else assert.equal(await result, 42);
    assert.deepEqual(events, failure === '创建'
      ? ['启动', '创建', '关闭浏览器']
      : ['启动', '创建', '执行', '关闭页面', '关闭浏览器']);
  }
});

function emitErrors(page) {
  page.emit('pageerror', Error('脚本'));
  for (const type of ['warning', 'error']) {
    page.emit('console', { type: () => type, text: () => '控制台' });
  }
  for (const status of [399, 400, 503]) {
    page.emit('response', { status: () => status, url: () => '/api/study' });
  }
  for (const errorText of ['net::ERR_ABORTED', 'ERR_ABORTED', 'ERR_FAILED', null]) {
    page.emit('requestfailed', { failure: () => errorText && { errorText }, url: () => '/' + errorText });
  }
}

test('保留 HTTP 状态边界、今日页 503 文本和三种取消请求处理规则', () => {
  const page = new EventEmitter();
  const normal = collectErrors(page);
  const interaction = collectInteractionErrors(page);
  const navigation = collectErrors(page, { response: res => res.url(), ignoreFailure: () => false });
  emitErrors(page);
  assert.deepEqual(normal, ['脚本', '控制台', '400 /api/study', '503 /api/study', '/ERR_FAILED', '/null']);
  assert.deepEqual(interaction, ['脚本', '控制台', [400, '/api/study'], [503, '/api/study'],
    '/ERR_ABORTED', '/ERR_FAILED', '/null']);
  assert.deepEqual(navigation, ['脚本', '控制台', '/api/study', '/api/study',
    '/net::ERR_ABORTED', '/ERR_ABORTED', '/ERR_FAILED', '/null']);
});

test('存档仅在预期离线期间暂停收集，恢复后按原格式记录', () => {
  const page = new EventEmitter();
  let offline = true;
  const errors = collectErrors(page, {
    ignore: () => offline,
    pageError: e => 'pageerror: ' + e.message,
    consoleError: m => 'console: ' + m.text(),
    requestFailed: r => 'reqfail ' + r.url(),
  });
  emitErrors(page);
  assert.deepEqual(errors, []);
  offline = false;
  emitErrors(page);
  assert.deepEqual(errors, ['pageerror: 脚本', 'console: 控制台', '400 /api/study',
    '503 /api/study', 'reqfail /ERR_FAILED', 'reqfail /null']);
});

test('独立页只收脚本错误，多页回放可显式共用本次记录', () => {
  const a = new EventEmitter();
  const b = new EventEmitter();
  const errors = collectPageErrors(a);
  collectPageErrors(b, errors);
  emitErrors(a);
  b.emit('pageerror', Error('另一页'));
  assert.deepEqual(errors, ['脚本', '另一页']);
});
