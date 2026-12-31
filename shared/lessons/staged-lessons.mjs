// 显式离线暂存输入的纯装载器：只认调用方传入的清单对象（Node fs 或 Worker 专用 import.meta.glob），
// 本模块不读文件系统、不含旧库路径、不联网；清单缺省返回 null（默认无旧解析材料）。
import { importLegacyLessons, LessonImportError } from './legacy-lessons.mjs';

export const LESSON_STAGE_SCHEMA = 'private-lessons-stage/1';

export function base64ToBytes(b64) {
  if (typeof b64 !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) {
    throw new LessonImportError('E_STAGE', '资产 base64 编码无效');
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function createStagedLessonStore(manifest, examBindings) {
  if (manifest === undefined || manifest === null) return null;
  if (typeof manifest !== 'object' || Array.isArray(manifest) || manifest.schema !== LESSON_STAGE_SCHEMA ||
      !Array.isArray(manifest.entries)) {
    throw new LessonImportError('E_STAGE', '暂存材料清单格式不符');
  }
  const rawById = {}, expectedSha256 = {}, slotById = {}, historyById = {}, extraConditionsById = {}, attributionById = {}, assets = {};
  const originalExamById = Object.create(null);
  const supplementalFiguresById = Object.create(null);
  const seenEntryIds = new Set();
  const attributionSeenIds = new Set();
  for (const entry of manifest.entries) {
    if (!entry || typeof entry.id !== 'string' || typeof entry.raw !== 'string' || typeof entry.sha256 !== 'string') {
      throw new LessonImportError('E_STAGE', '暂存条目缺少 id/raw/sha256');
    }
    // 同 ID 重复条目一旦涉及署名登记（任一条声明 attribution，含 null 等损坏值）一律拒绝：
    // 质检层按 E-ENTRY-DUP 报致命，装载层不得混用或覆盖放行；完全未登记的旧清单保持旧行为。
    if (seenEntryIds.has(entry.id) &&
        (entry.attribution !== undefined || attributionSeenIds.has(entry.id))) {
      throw new LessonImportError('E_STAGE', '暂存条目 id 重复且涉及署名登记');
    }
    if (seenEntryIds.has(entry.id) && (entry.originalExam !== undefined || Object.hasOwn(originalExamById, entry.id))) {
      throw new LessonImportError('E_ORIGINAL_EXAM', '原卷题目重复');
    }
    if (entry.originalExam !== undefined) originalExamById[entry.id] = entry.originalExam;
    seenEntryIds.add(entry.id);
    if (entry.attribution !== undefined) attributionSeenIds.add(entry.id);
    rawById[entry.id] = entry.raw;
    expectedSha256[entry.id] = entry.sha256;
    if (entry.slot) slotById[entry.id] = entry.slot;
    if (entry.history) historyById[entry.id] = entry.history;
    if (entry.extraConditions !== undefined) extraConditionsById[entry.id] = entry.extraConditions;
    if (entry.supplementalFigures !== undefined) supplementalFiguresById[entry.id] = entry.supplementalFigures;
    // 独立原题署名登记投影：原样转交装载层逐字绑定校验（{slot,id,sha256,author}）。
    if (entry.attribution !== undefined) attributionById[entry.id] = entry.attribution;
  }
  for (const [key, b64] of Object.entries(manifest.assets ?? {})) {
    assets[key] = base64ToBytes(b64);
  }
  return importLegacyLessons({ rawById, expectedSha256, slotById, historyById, extraConditionsById, supplementalFiguresById, originalExamById, attributionById, assets }, examBindings);
}
