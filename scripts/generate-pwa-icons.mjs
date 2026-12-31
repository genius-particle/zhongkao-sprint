import { repoPath } from './paths.mjs';
// 生成 PWA PNG 图标（纯 Node，无第三方依赖）。沿用站点绿色上升箭头标志。
// 用法：在项目根目录执行 `node scripts/generate-pwa-icons.mjs`（默认写入 public/icons/），
// 也可传入自定义输出目录：`node scripts/generate-pwa-icons.mjs <输出目录>`。
// 生成文件：icon-192.png、icon-512.png、icon-maskable-192.png、icon-maskable-512.png、apple-touch-icon.png（180x180）。
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Script } from 'node:vm';

const BACKGROUND = [0x16, 0x4d, 0x42, 255];
const FOREGROUND = [0xd8, 0xfb, 0xa1, 255];
const SEGMENTS = [
  [7, 22, 14, 14],
  [14, 14, 19, 18],
  [19, 18, 27, 8],
  [19, 8, 27, 8],
  [27, 8, 27, 16],
];

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type, 'ascii');
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length, 0);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([name, data])), 0);
  return Buffer.concat([head, name, data, tail]);
}

export function encodePng(width, height, rgba) {
  if (rgba.length !== width * height * 4) throw new Error('像素缓冲区尺寸不符');
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const start = y * stride;
    rgba.copy(raw, y * (stride + 1) + 1, start, start + stride);
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function segmentDistance(px, py, [x1, y1, x2, y2]) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lengthSquared));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function roundedRectInside(x, y, radius) {
  const half = 17;
  const qx = Math.abs(x - half) - (half - radius);
  const qy = Math.abs(y - half) - (half - radius);
  const sdf = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
  return sdf <= 0;
}

function drawIcon({ size, arrowScale = 1, rounded = false }) {
  const rgba = Buffer.alloc(size * size * 4);
  const halfStroke = 1.5;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let bgHits = 0;
      let fgHits = 0;
      for (const ox of [0.25, 0.75]) {
        for (const oy of [0.25, 0.75]) {
          const vx = ((px + ox) / size) * 34;
          const vy = ((py + oy) / size) * 34;
          if (!rounded || roundedRectInside(vx, vy, 10)) bgHits++;
          const sx = 17 + (vx - 17) / arrowScale;
          const sy = 17 + (vy - 17) / arrowScale;
          if (SEGMENTS.some(segment => segmentDistance(sx, sy, segment) <= halfStroke)) fgHits++;
        }
      }
      if (bgHits === 0 && fgHits === 0) continue;
      const alpha = Math.max(bgHits, fgHits) / 4;
      const fg = fgHits / Math.max(1, bgHits);
      const offset = (py * size + px) * 4;
      for (let channel = 0; channel < 3; channel++) {
        rgba[offset + channel] = Math.round(BACKGROUND[channel] * (1 - fg) + FOREGROUND[channel] * fg);
      }
      rgba[offset + 3] = Math.round(alpha * 255);
    }
  }
  return encodePng(size, size, rgba);
}

export function buildIcons() {
  return {
    'icon-192.png': drawIcon({ size: 192, rounded: true }),
    'icon-512.png': drawIcon({ size: 512, rounded: true }),
    'icon-maskable-192.png': drawIcon({ size: 192, arrowScale: 0.76 }),
    'icon-maskable-512.png': drawIcon({ size: 512, arrowScale: 0.76 }),
    'apple-touch-icon.png': drawIcon({ size: 180, arrowScale: 0.88 }),
  };
}

const PUBLIC_DIR = repoPath('public');

// 清单、离线页和图标共同决定缓存版本。文本统一使用 LF。
export function computeCacheVersion(manifestText, icons, offlineHtml = readFileSync(join(PUBLIC_DIR, 'offline.html'), 'utf8')) {
  const hash = createHash('sha256');
  for (const text of [manifestText, offlineHtml]) {
    hash.update(text.replace(/\r\n?/g, '\n'), 'utf8').update('\0');
  }
  for (const name of Object.keys(icons).sort()) {
    hash.update(name + '\n', 'utf8').update(icons[name]);
  }
  return hash.digest('hex').slice(0, 16);
}

// 仅编译，不执行 SW。追加同名声明应产生冲突，移除真正的顶层声明后冲突才会消失。
// 这样注释、模板字符串和局部作用域中的示例不会被当成版本行。
function parses(source) {
  try {
    new Script(source);
    return true;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return false;
  }
}

export function cacheDeclaration(source) {
  const probe = '\n;let CACHE_VERSION;';
  if (parses(source) && !parses(source + probe)) {
    for (const match of source.matchAll(/^const CACHE_VERSION = '([a-zA-Z0-9-]{4,64})';$/gm)) {
      const end = match.index + match[0].length;
      if (parses(source.slice(0, match.index) + ';' + source.slice(end) + probe)) {
        return { version: match[1], start: match.index, end };
      }
    }
  }
  throw new Error('sw.js 缓存版本声明 CACHE_VERSION 缺失、重复或无效');
}

export function stampCacheVersion(source, version) {
  if (typeof version !== 'string' || !/^[a-z0-9-]{4,64}$/i.test(version)) throw new Error('缓存版本标识非法');
  const { start, end } = cacheDeclaration(source);
  return source.slice(0, start) + "const CACHE_VERSION = '" + version + "';" + source.slice(end);
}

export function writeIcons(outDir = join(PUBLIC_DIR, 'icons'), { swFile = join(PUBLIC_DIR, 'sw.js') } = {}) {
  const icons = buildIcons();
  const manifestText = readFileSync(join(PUBLIC_DIR, 'manifest.webmanifest'), 'utf8');
  const version = computeCacheVersion(manifestText, icons);
  const source = swFile && readFileSync(swFile, 'utf8');
  const next = swFile && stampCacheVersion(source, version);
  mkdirSync(outDir, { recursive: true });
  const written = [];
  for (const [name, bytes] of Object.entries(icons)) {
    const file = join(outDir, name);
    writeFileSync(file, bytes);
    written.push(file);
  }
  if (next !== source) writeFileSync(swFile, next);
  return { written, version };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outDir = process.argv[2] ? resolve(process.argv[2]) : undefined;
  const { written, version } = writeIcons(outDir);
  for (const file of written) console.log('已生成 ' + file);
  console.log('PWA 缓存版本 ' + version);
}
