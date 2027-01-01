import approvedBindings from './exam-bindings.json' with { type: 'json' };
import contents from '../../catalog/contents.json' with { type: 'json' };

// 保留九卷来源摘要供课片逐题绑定，仓库不提供整卷 PDF。
export const paperHashes = Object.freeze({
  'chemistry/2024': 'd3de749fae5cfe8b8ccd336ab300454465af7093b41040c3a35d1af8b14258ba',
  'chemistry/2025': 'f24073868f6facd5df46db851230ae3c47a33151ca64e03c65771b68996ffb58',
  'chemistry/2026': '63d4c605775de540de41c6d4cda96300be56cd9618fee2487040931b83c3ab26',
  'math/2024': '0d5b4747cfe18dacdaff3ae50bd5c22df2058b08efccc608620d54899daa917a',
  'math/2025': '1a22993556768e10092ade2bd1f98c4f13a3e73833cc39cc7c0273e361b6a9aa',
  'math/2026': 'd42ee072e28a8c9deee3888b5cde95d436b8ad26ebbd13049bf369d01a8325e3',
  'physics/2024': '3a518d3a4ce848c23f1e8153513ac02ceb621d20790206846c1b6318a90548db',
  'physics/2025': '35028698d72a6cb032c22485431974d7f0f108de7feb75f9ff9b14a7c099f464',
  'physics/2026': '47e333379f32e580629196d1ea0e136a59784bb2b23266d6f70d11842dd55cf1'
});
Object.freeze(approvedBindings);
const slots = new Map(contents.map(row => [row.slot, row]));
const referenceSlots = new Map(contents.flatMap(row => row.items.map(id => [id, row.slot])));
const exact = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj)
  && Object.keys(obj).length === keys.length && keys.every(key => Object.hasOwn(obj, key));

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let j = 0; j < 8; j++) i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0);
  return i;
});

// 不依赖浏览器解码器。检查分块边界和校验码，拒绝截断、伪装、动画及尾随数据。
function pngSize(bytes) {
  if (bytes.length < 57 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
  let size, dataLength = 0;
  for (let i = 8; i + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(i);
    const end = i + 8 + length;
    if (end + 4 > bytes.length) return null;
    let crc = 0xffffffff;
    for (let j = i + 4; j < end; j++) crc = crcTable[(crc ^ bytes[j]) & 255] ^ (crc >>> 8);
    if (((crc ^ 0xffffffff) >>> 0) !== bytes.readUInt32BE(end)) return null;
    const type = bytes.toString('latin1', i + 4, i + 8);
    if (i === 8) {
      if (type !== 'IHDR' || length !== 13) return null;
      const width = bytes.readUInt32BE(i + 8), height = bytes.readUInt32BE(i + 12);
      const depths = { 0: [1,2,4,8,16], 2: [8,16], 3: [1,2,4,8], 4: [8,16], 6: [8,16] };
      if (!width || !height || width * height > 64000000 || !depths[bytes[i + 17]]?.includes(bytes[i + 16])
          || bytes[i + 18] || bytes[i + 19] || bytes[i + 20] > 1) return null;
      size = { width, height };
    } else if (type === 'IDAT') dataLength += length;
    else if (type === 'IEND') return dataLength && !length && end + 4 === bytes.length ? size : null;
    else if (type === 'acTL' || type === 'IHDR' || !/^[A-Za-z]{4}$/.test(type)) return null;
    i = end + 4;
  }
  return null;
}

// 仅允许调用方显式传入独立的测试登记，绝不从待验清单读取。
export function originalExamIndex({ originals, assets, assetsByRef, sha256Hex, fail }, bindings = approvedBindings) {
  const pending = new Map();
  const seen = new Set();
  for (const [key, bytes] of Object.entries(assets)) {
    if (!key.replace(/^\.\//, '').startsWith('content/assets/exam-')) continue;
    pending.set(key, Buffer.from(bytes));
  }
  return {
    attach(id, slot, subject, progressKey, originalId, rawSha256) {
      if (!Object.hasOwn(originals, id)) return { progressKey };
      const exam = originals[id];
      const row = slots.get(slot);
      for (const key of [id, originalId]) {
        if (referenceSlots.has(key) && referenceSlots.get(key) !== slot) fail();
      }
      if (!row || !/^[a-z0-9-]+$/.test(id) || subject !== slot.split('/')[0]
          || !exact(exam, ['paperSha256', 'images']) || exam.paperSha256 !== paperHashes[slot.slice(0, slot.lastIndexOf('/'))]
          || !Array.isArray(exam.images) || !exam.images.length || exam.images.length > 12) fail();
      const binding = [slot, exam.paperSha256];
      const images = [];
      for (const [i, image] of exam.images.entries()) {
        if (!exact(image, ['src', 'sha256', 'alt'])) fail();
        const { src, sha256, alt } = image;
        if (src !== 'content/assets/exam-' + slot.replaceAll('/', '-') + '/q-' + (i + 1) + '.png'
            || typeof alt !== 'string' || !alt.trim() || alt.length > 120
            || /[\p{Cc}\p{Cf}<>\u2028\u2029]|\]\(|content\/assets\/|:\/\//u.test(alt)) fail();
        const bytes = pending.get(src);
        if (!bytes || sha256Hex(bytes) !== sha256 || seen.has(sha256)) fail();
        const size = pngSize(bytes);
        if (!size) fail();
        pending.delete(src);
        seen.add(sha256);
        const assetRef = 'ra-' + sha256.slice(0, 24);
        if (assetsByRef.has(assetRef)) fail();
        assetsByRef.set(assetRef, { bytes, mime: 'image/png', sha256, byteLength: bytes.length });
        images.push({ assetRef, alt, ...size });
        binding.push([src, sha256, alt]);
      }
      // 此处课片与每张裁片均已逐字节验过摘要。登记还固定了题位、配对关系和阅读顺序。
      const digest = sha256Hex([slot, rawSha256, ...exam.images.map(image => image.sha256)].join('|'));
      const expected = digest.match(/.{8}/g).join('-');
      if (!bindings || !Object.hasOwn(bindings, slot) || bindings[slot] !== expected) fail();
      return {
        originalExam: { images }, score: row.score,
        matchesPublicBinding: approvedBindings[slot] === expected,
        progressKey: sha256Hex(progressKey + '|originalExam|' + JSON.stringify(binding)),
      };
    },
    finish(lessons, slotIndex) {
      if (pending.size) fail();
      for (const id of Object.keys(originals)) {
        const lesson = lessons.get(id);
        if (!lesson?.originalExam || slotIndex.get(lesson.slot)?.length !== 1) fail();
      }
    },
  };
}
