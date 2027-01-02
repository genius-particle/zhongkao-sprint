// 个人拍照题本机校对核心（#32）：草稿、确认、保存、隔离与删除的纯逻辑。
// 存储无关：默认全部驻留内存，浏览器端由 src/personal/store.ts 用 IndexedDB
// 持久化，Node 测试用内存副本。个人题没有可信标答，因此没有提交、判分、
// 讲解或排程动作；换图或修改题面一律撤销已确认标记。
import { panelsFor } from './player.mjs';
import { personalParts } from './player-ref.mjs';

const defaultNow = () => new Date().toISOString();
let sequence = 0;
const defaultNewId = () => 'personal-' + Date.now().toString(36) + '-' + (++sequence).toString(36);

// 原图处理后的有效宽高：仅收正有限数并取整；任一维缺失或非法都视为无有效尺寸按 0 兼容。
export function normalizeImageSize(width, height) {
  const size = value => typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
  const w = size(width);
  const h = size(height);
  return w > 0 && h > 0 ? { width: w, height: h } : { width: 0, height: 0 };
}

// 本机归属裁决（对照真实生命周期）：out 已退出不可读个人题，绝不回落到演示学档；
// 邀请学档只报槽位，必须联网核实身份后才拿到可读的 key；演示学档保留离线重开。
// ids 为两个演示学档的本机标识（缺键时由浏览器适配层生成并回写）。
export function resolvePersonalOwner(active) {
  if (active === 'out') return { kind: 'out', slot: 'out' };
  if (typeof active === 'string' && /^member-/.test(active)) return { kind: 'member', slot: active };
  if (active === '2') return { kind: 'demo', slot: '2' };
  return { kind: 'demo', slot: '1' };
}

// 打开前的最小权限裁决：演示档不联网直接可用；邀请档必须先经 verify 核实账号，
// 且核实期间槽位变化即作废（stale），核实失败或账号不一致都返回 unverified，
// 调用方在 unverified/out/stale 下不得读取任何本机旧记录。
/**
 * @param {string | null | undefined} active
 * @param {{
 *   verify?: (slot: string, current: () => boolean) => Promise<{ id: string } | undefined> | { id: string } | undefined,
 *   demoKey?: (slot: string) => string | undefined,
 *   current?: () => boolean,
 * }} [options]
 * @returns {Promise<
 *   | { state: 'out' }
 *   | { state: 'stale' }
 *   | { state: 'unverified', cause?: unknown }
 *   | { state: 'ready', profile: { kind: 'demo' | 'member', slot: string, key: string, label: string } }
 * >}
 */
export async function resolvePersonalProfile(active, { verify, demoKey, current = () => true } = {}) {
  const owner = resolvePersonalOwner(active);
  if (owner.kind === 'out') return { state: 'out' };
  if (!current()) return { state: 'stale' };
  if (owner.kind === 'member') {
    if (typeof verify !== 'function') return { state: 'unverified' };
    let verified;
    try {
      verified = await verify(owner.slot, current);
    } catch (cause) {
      return current() ? { state: 'unverified', cause } : { state: 'stale' };
    }
    if (!current()) return { state: 'stale' };
    if (!verified || typeof verified.id !== 'string' || verified.id !== owner.slot) return { state: 'unverified' };
    return { state: 'ready', profile: { kind: 'member', slot: owner.slot, key: verified.id, label: '邀请学档' } };
  }
  const key = typeof demoKey === 'function' ? demoKey(owner.slot) : undefined;
  if (typeof key !== 'string' || !key) throw new Error('缺少演示学档标识');
  return {
    state: 'ready',
    profile: { kind: 'demo', slot: owner.slot, key, label: owner.slot === '2' ? '本机演示学档 2' : '本机演示学档 1' },
  };
}

/**
 * @param {{
 *   now?: () => string,
 *   newId?: () => string,
 *   cloneImage?: (image: unknown) => unknown,
 *   retainImages?: boolean,
 *   recordsFor?: (profile: string) => Iterable<[string, {
 *     id: string, text: string, createdAt: string, updatedAt: string,
 *     width?: number, height?: number,
 *   }]>,
 * }} [options]
 */

export function createPersonalCore({
  now = defaultNow,
  newId = defaultNewId,
  cloneImage = image => image,
  // 浏览器适配层把原图存进 IndexedDB 后不驻留内存；默认 true 供内存/测试环境完整语义。
  retainImages = true,
  // 首次进入某学档时播种既有元数据（如从 IndexedDB 读回的记录）。
  recordsFor,
} = {}) {
  const profiles = new Map();
  const images = new Map();
  let active;
  let draft;

  function leave() {
    active = undefined;
    draft = undefined;
  }

  function enter(profile) {
    leave();
    if (typeof profile !== 'string' || !profile) throw new Error('缺少学档标识');
    if (!profiles.has(profile)) profiles.set(profile, new Map(recordsFor?.(profile) ?? []));
    const session = Symbol();
    active = session;
    const imageKey = id => profile + '/' + id;
    function current() {
      if (active !== session) throw new Error('学档已切换');
      return profiles.get(profile);
    }
    function requireDraft() {
      current();
      if (!draft) throw new Error('请先选择图片');
      return draft;
    }
    return {
      start(image, transcription, size) {
        current();
        if (!image) throw new Error('请先选择图片');
        const dimensions = normalizeImageSize(size?.width, size?.height);
        draft = {
          image: cloneImage(image), text: String(transcription ?? '').trim(), confirmed: false,
          width: dimensions.width, height: dimensions.height,
        };
      },
      replaceImage(image, size) {
        if (!image) throw new Error('请先选择图片');
        const dimensions = normalizeImageSize(size?.width, size?.height);
        requireDraft().image = cloneImage(image);
        draft.width = dimensions.width;
        draft.height = dimensions.height;
        draft.confirmed = false;
      },
      review() {
        current();
        return draft && { ...draft, image: cloneImage(draft.image) };
      },
      edit(text) {
        requireDraft().text = String(text ?? '').trim();
        draft.confirmed = false;
      },
      confirm() {
        if (!requireDraft().text) throw new Error('题面为空');
        draft.confirmed = true;
      },
      save() {
        const records = current();
        if (!draft?.confirmed) throw new Error('请先校对确认');
        const id = newId();
        const record = { id, text: draft.text, createdAt: now(), updatedAt: now() };
        // 旧记录与未提供尺寸的调用不额外写入字段；仅保存有效宽高，数据库结构无需升级。
        if (draft.width > 0 && draft.height > 0) {
          record.width = draft.width;
          record.height = draft.height;
        }
        records.set(id, record);
        if (retainImages) images.set(imageKey(id), draft.image);
        draft = undefined;
        return id;
      },
      open(id) {
        const record = current().get(id);
        if (!record) return null;
        const stem = { text: record.text };
        const size = normalizeImageSize(record.width, record.height);
        return {
          source: 'personal', id, stem,
          image: retainImages ? cloneImage(images.get(imageKey(id))) : undefined,
          panels: panelsFor({ stem, parts: personalParts }),
          width: size.width, height: size.height,
          createdAt: record.createdAt, updatedAt: record.updatedAt,
        };
      },
      list() {
        return [...current().values()]
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .map(record => ({ ...record }));
      },
      remove(id) {
        const records = current();
        if (!records.has(id)) return false;
        records.delete(id);
        images.delete(imageKey(id));
        return true;
      },
      clearProfile() {
        current();
        profiles.set(profile, new Map());
        for (const key of [...images.keys()]) {
          if (key.startsWith(profile + '/')) images.delete(key);
        }
      },
      eraseProfile() {
        current();
        profiles.delete(profile);
        for (const key of [...images.keys()]) {
          if (key.startsWith(profile + '/')) images.delete(key);
        }
        leave();
      },
    };
  }
  return { enter, leave };
}
