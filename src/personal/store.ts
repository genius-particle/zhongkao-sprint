// 个人拍照题的本机持久层（#32）：IndexedDB 保存，按学档隔离，演示档绝不联网。
// 元数据与原图分库存放；换档、旧回包与同名新档用会话令牌加核心会话双重
// 隔离。存储位置只在本浏览器，重连不补传；清档与删除只影响本档。
import { createPersonalCore, normalizeImageSize, resolvePersonalProfile } from '../../shared/runtime/personal-core.mjs'
import { identity, selectedKey, StudyConnectionError } from '../Identity'

const DB_NAME = 'zhongkao-personal'
const DB_VERSION = 1
const META = 'records'
const IMAGES = 'images'
export const PERSONAL_CHANGED_KEY = 'zhongkao.personal.changed'

export type PersonalMeta = { id: string, text: string, createdAt: string, updatedAt: string, width?: number, height?: number }
export type PersonalProfile = { key: string, label: string, slot: string, kind: 'demo' | 'member' }
export type PersonalDraft = { text: string, confirmed: boolean }
export type PreparedImage = { blob: Blob, mime: string, width: number, height: number }
export type PersonalPanel = { id: string, label: string, ask: string, required?: boolean }
export type PersonalView = {
  id: string, text: string, panels: PersonalPanel[],
  blob: Blob, width: number, height: number, createdAt: string, updatedAt: string,
}

export class PersonalStorageError extends Error {}
export type PersonalAccessReason = 'out' | 'member'
export class PersonalAccessError extends Error {
  readonly reason: PersonalAccessReason
  constructor(reason: PersonalAccessReason, message: string) {
    super(message)
    this.name = 'PersonalAccessError'
    this.reason = reason
  }
}
export class PersonalSessionError extends Error {
  constructor() { super('学档已切换'); this.name = 'PersonalSessionError' }
}

// 演示学档沿用 identity() 的本机键，邀请学档只在联网核实后使用服务端账号 id。
// 三类取值空间互不重叠，学档切换即整体隔离。演示档离线只读本机标识。
function ensureDemoId(slot: string): string {
  const storageKey = slot === '2' ? 'zhongkao.demo.v2.second' : 'zhongkao.demo.v2'
  let id = localStorage.getItem(storageKey)
  if (!id) {
    id = crypto.randomUUID()
    localStorage.setItem(storageKey, id)
  }
  return id
}

function activeKey(): string {
  return localStorage.getItem(selectedKey) ?? '1'
}

function notifyPersonalChange() {
  try {
    localStorage.setItem(PERSONAL_CHANGED_KEY, Date.now().toString(36) + ':' + Math.random().toString(36).slice(2))
  } catch {}
}

function storageFailure(cause: unknown, message: string): Error {
  return cause instanceof DOMException && cause.name === 'QuotaExceededError'
    ? new PersonalStorageError('本机存储空间不足，请删除部分个人题或清理浏览器空间后重试。')
    : new PersonalStorageError(message)
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(META)) {
        const records = db.createObjectStore(META, { keyPath: 'key' })
        records.createIndex('byProfile', 'profile', { unique: false })
      }
      if (!db.objectStoreNames.contains(IMAGES)) db.createObjectStore(IMAGES)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(new PersonalStorageError('无法打开本机个人题库，请检查浏览器存储设置。'))
  })
}

function outcome<T>(request: IDBRequest<T>, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(storageFailure(request.error, message))
  })
}

function transactionOutcome(tx: IDBTransaction, message: string): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(storageFailure(tx.error, message))
    tx.onabort = () => reject(storageFailure(tx.error, message))
  })
}

type MetaRow = PersonalMeta & { key: string, profile: string }

export class PersonalLibrary {
  readonly profile: PersonalProfile
  private db: IDBDatabase
  private core: ReturnType<typeof createPersonalCore>
  private session: ReturnType<ReturnType<typeof createPersonalCore>['enter']>
  private rows: Map<string, PersonalMeta>
  private token = 0

  private constructor(profile: PersonalProfile, db: IDBDatabase, records: MetaRow[]) {
    this.profile = profile
    this.db = db
    this.rows = new Map(records.map(row => {
      const size = normalizeImageSize(row.width, row.height)
      const meta: PersonalMeta = {
        id: row.id, text: row.text, createdAt: row.createdAt, updatedAt: row.updatedAt,
        ...(size.width > 0 && size.height > 0 ? size : {}),
      }
      return [row.id, meta]
    }))
    this.core = createPersonalCore({
      retainImages: false,
      recordsFor: () => [...this.rows.values()].map(meta => [meta.id, {
        id: meta.id, text: meta.text, createdAt: meta.createdAt, updatedAt: meta.updatedAt,
        ...(meta.width && meta.height ? { width: meta.width, height: meta.height } : {}),
      }]),
    })
    this.session = this.core.enter(profile.key)
  }

  static async open(isCurrent?: () => boolean): Promise<PersonalLibrary> {
    const active = activeKey()
    const current = () => (!isCurrent || isCurrent()) && activeKey() === active
    const resolved = await resolvePersonalProfile(active, {
      current,
      verify: (slot: string, live: () => boolean) => identity(slot, live),
      demoKey: (slot: string) => ensureDemoId(slot === '2' ? '2' : '1'),
    })
    if (resolved.state === 'stale') throw new PersonalSessionError()
    if (resolved.state === 'out') {
      throw new PersonalAccessError('out', '已退出学档，本机个人题不可读取。请重新登录或选择本机学档。')
    }
    if (resolved.state === 'unverified') {
      const offline = resolved.cause instanceof StudyConnectionError || resolved.cause instanceof TypeError
      throw new PersonalAccessError('member', offline
        ? '邀请学档需要联网核实身份后才能查看个人题；未核实前不会显示本机旧内容。'
        : '邀请学档身份未通过验证，请重新登录后再查看本机个人题。')
    }
    const profile = resolved.profile as PersonalProfile
    if (!current()) throw new PersonalSessionError()
    const db = await openDb()
    try {
      const rows: Array<Pick<MetaRow, 'key' | 'profile' | 'id' | 'text' | 'createdAt' | 'updatedAt' | 'width' | 'height'>> = await outcome(
        db.transaction(META).objectStore(META).index('byProfile').getAll(profile.key),
        '无法读取本机个人题库，请重试。')
      const records: MetaRow[] = rows.map(row => ({ ...row }))
      if (!current()) throw new PersonalSessionError()
      return new PersonalLibrary(profile, db, records)
    } catch (cause) {
      db.close()
      throw cause
    }
  }

  // 只读取本对象当前会话；界面在每次异步回包后核对 version 防止旧会话回写。
  get version(): number {
    return this.token
  }

  // 换档、重置或离开页面时作废旧会话；此后旧对象上的操作（含在途回包）一律失败。
  leave() {
    this.token++
    this.core.leave()
  }

  close() {
    this.leave()
    this.db.close()
  }

  private guard(started: number) {
    if (started !== this.token) throw new PersonalSessionError()
  }

  private resetSession() {
    this.core.leave()
    this.session = this.core.enter(this.profile.key)
  }

  list(): PersonalMeta[] {
    return this.session.list()
  }

  draft(): PersonalDraft | null {
    const state = this.session.review()
    return state && { text: state.text, confirmed: state.confirmed }
  }

  start(image: PreparedImage, text: string) {
    this.session.start(image.blob, text, normalizeImageSize(image.width, image.height))
  }

  replaceImage(image: PreparedImage) {
    this.session.replaceImage(image.blob, normalizeImageSize(image.width, image.height))
  }

  edit(text: string) {
    this.session.edit(text)
  }

  confirm() {
    this.session.confirm()
  }

  // 放弃草稿：换新会话，旧草稿随核心会话一并撤销；已保存记录从 this.rows 重建不丢失。
  abandonDraft() {
    this.leave()
    this.session = this.core.enter(this.profile.key)
  }

  async save(image: PreparedImage): Promise<{ id: string }> {
    const started = this.token
    const id = this.session.save()
    const record = this.session.list().find(row => row.id === id)
    const size = normalizeImageSize(record?.width ?? image.width, record?.height ?? image.height)
    const meta: PersonalMeta = {
      id, text: record?.text ?? '', createdAt: record?.createdAt ?? new Date().toISOString(),
      updatedAt: record?.updatedAt ?? record?.createdAt ?? new Date().toISOString(),
      ...(size.width > 0 && size.height > 0 ? size : {}),
    }
    const row: MetaRow = {
      key: this.profile.key + '/' + id, profile: this.profile.key, ...meta,
    }
    try {
      const tx = this.db.transaction([META, IMAGES], 'readwrite')
      tx.objectStore(META).put(row)
      tx.objectStore(IMAGES).put(image.blob, row.key)
      await transactionOutcome(tx, '保存个人题失败，请重试。')
    } catch (cause) {
      this.session.remove(id)
      throw cause
    }
    this.guard(started)
    this.rows.set(id, meta)
    notifyPersonalChange()
    return { id }
  }

  async openView(id: string): Promise<PersonalView | null> {
    const started = this.token
    const view = this.session.open(id)
    if (!view) return null
    const blob: Blob | undefined = await outcome(
      this.db.transaction(IMAGES).objectStore(IMAGES).get(this.profile.key + '/' + id), '无法读取这张个人题的原图。')
    this.guard(started)
    if (!blob) throw new PersonalStorageError('原图在本机缺失，这条个人题已不完整，可删除后重新拍照。')
    const size = normalizeImageSize(view.width, view.height)
    return {
      id, text: view.stem.text, panels: view.panels,
      blob, width: size.width, height: size.height, createdAt: view.createdAt, updatedAt: view.updatedAt,
    }
  }

  async remove(id: string): Promise<boolean> {
    const started = this.token
    if (!this.session.remove(id)) return false
    const key = this.profile.key + '/' + id
    const tx = this.db.transaction([META, IMAGES], 'readwrite')
    tx.objectStore(META).delete(key)
    tx.objectStore(IMAGES).delete(key)
    try {
      await transactionOutcome(tx, '删除个人题失败，请重试。')
    } catch (cause) {
      this.resetSession()
      throw cause
    }
    this.guard(started)
    this.rows.delete(id)
    notifyPersonalChange()
    return true
  }

  // 清空本档个人题，其他学档不受影响；数据库事务成功前不改内存与本档会话。
  async clear(): Promise<void> {
    const started = this.token
    this.session.list()
    const keys = await outcome<IDBValidKey[]>(
      this.db.transaction(META).objectStore(META).index('byProfile').getAllKeys(this.profile.key),
      '清空个人题失败，请重试。')
    const tx = this.db.transaction([META, IMAGES], 'readwrite')
    for (const key of keys) {
      tx.objectStore(META).delete(key)
      tx.objectStore(IMAGES).delete(key)
    }
    await transactionOutcome(tx, '清空个人题失败，请重试。')
    this.guard(started)
    this.session.clearProfile()
    this.rows.clear()
    notifyPersonalChange()
  }

  async estimate(): Promise<string> {
    if (!navigator.storage?.estimate) return ''
    const { usage, quota } = await navigator.storage.estimate()
    if (!quota) return ''
    const used = usage ? Math.max(1, Math.round(usage / 1048576)) : 0
    return `本机站点存储约已用 ${used} MB，配额约 ${Math.round(quota / 1048576)} MB。个人题存在这里，不联网上传。`
  }
}

// 学档重置后的衔接：只清本档个人题记录，其他学档不受影响；失败向上抛出，
// 由调用方明确提示，不静默吞掉；成功后通知已打开的个人题页刷新会话。
export async function clearPersonalProfile(profileId: string): Promise<void> {
  const db = await openDb()
  try {
    const keys = await outcome<IDBValidKey[]>(
      db.transaction(META).objectStore(META).index('byProfile').getAllKeys(profileId),
      '清理本档个人题失败。')
    if (keys.length) {
      const tx = db.transaction([META, IMAGES], 'readwrite')
      for (const key of keys) {
        tx.objectStore(META).delete(key)
        tx.objectStore(IMAGES).delete(key)
      }
      await transactionOutcome(tx, '清理本档个人题失败。')
    }
  } finally {
    db.close()
  }
  notifyPersonalChange()
}
