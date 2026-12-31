function supportsFixture(item, attempt, mode) {
  const answer = item.model.answer;
  if (item.id !== 'math-mt8b-ch23-002-slope-next' ||
      item.stem?.text !== '一次函数满足 $f(2)=1$，$f(6)=-7$。当 $x$ 增大时，函数值怎样变化？' ||
      answer?.kind !== 'choice' || answer.key !== 'B' ||
      !answer.options?.some(o => o.key === 'A' && o.text === '增大') ||
      !answer.options.some(o => o.key === 'B' && o.text === '减小')) return false;

  return mode === 'hint' || (attempt?.result === 'wrong' && attempt.given === 'A');
}

function renderFixture(response, mode) {
  if (!response || Object.getPrototypeOf(response) !== Object.prototype ||
      Reflect.ownKeys(response).length !== 1) return;
  const kind = Object.getOwnPropertyDescriptor(response, 'kind')?.value;
  if (mode === 'hint' && kind === 'compare-points') {
    return { source: 'fixture', steps: ['从左到右看这两个点：当 $x$ 从 $2$ 变到 $6$，纵坐标怎样变化？'] };
  }
  if (mode === 'step' && kind === 'negative-slope') {
    return {
      source: 'fixture',
      reason: '你选了“增大”。横坐标在增大，纵坐标却从 $1$ 降到了 $-7$。',
      steps: [
        '横坐标增加了 $6-2=4$，纵坐标的变化量是 $-7-1=-8$。',
        '斜率为 $(-8)\\div 4=-2$。它是负数，所以函数值随 $x$ 增大而减小。',
      ],
      next: '试着说一说，横坐标每增加 $1$，纵坐标会怎样变化？',
    };
  }
}

// 调用方负责核对可见性、作答归属和阶段，并在展示后记录求助。
// generate 是模型适配层：只收到可信的最小请求 { mode, provider? }；
// limit 为本次进程内生成额度（成本限额），超限、超时与异常均降级到标准讲解，不改判分。
export function createExplainer({ enabled = false, generate, provider, timeoutMs = 1000,
  limit = Infinity, onUsage } = {}) {
  let remaining = limit === Infinity || Number.isSafeInteger(limit) ? limit : 0;
  const configured = provider === undefined ||
    (typeof provider === 'string' && /^[a-z][a-z0-9.-]{0,47}$/.test(provider));
  return async ({ item, part, attempt, mode }) => {
    if (mode !== 'hint' && mode !== 'step') throw new TypeError('未知讲解模式');
    const { steps } = (part ?? item).model;
    const standard = {
      source: 'standard',
      steps: mode === 'hint' ? [steps[0].say] : steps.map(step => step.say),
    };
    if (enabled !== true || !configured || typeof generate !== 'function' || part ||
        !supportsFixture(item, attempt, mode) || !Number.isFinite(timeoutMs) || timeoutMs <= 0 ||
        !(remaining >= 1)) return standard;

    let timer;
    try {
      remaining -= 1;
      const request = { mode, ...(provider && { provider }) };
      const controller = new AbortController();
      const timeout = new Promise(resolve => {
        timer = setTimeout(() => { controller.abort(); resolve(); }, timeoutMs);
      });
      async function run() {
        if (onUsage !== undefined) await onUsage({ ...request });
        if (!controller.signal.aborted) return generate(request);
      }
      const response = await Promise.race([run(), timeout]);
      return renderFixture(response, mode) ?? standard;
    } catch {
      return standard;
    } finally {
      clearTimeout(timer);
    }
  };
}
