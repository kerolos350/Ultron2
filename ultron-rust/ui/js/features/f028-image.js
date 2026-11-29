'use strict';
// F028 Image read: validate images, read dimensions and return a data URL for the chat pane.
const fs = require('fs');
const path = require('path');

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.svg': 'image/svg+xml' };

function dimensions(buffer, ext) {
  try {
    if (ext === '.png' && buffer.length > 24) {
      return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), format: 'png' };
    }
    if (ext === '.gif' && buffer.length > 10) {
      return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8), format: 'gif' };
    }
    if ((ext === '.jpg' || ext === '.jpeg') && buffer.length > 4) {
      let i = 2;
      while (i < buffer.length - 9) {
        if (buffer[i] !== 0xff) { i++; continue; }
        const marker = buffer[i + 1];
        const len = buffer.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { width: buffer.readUInt16BE(i + 7), height: buffer.readUInt16BE(i + 5), format: 'jpeg' };
        }
        i += 2 + len;
      }
    }
    if (ext === '.webp' && buffer.length > 30) {
      const kind = buffer.toString('ascii', 12, 16);
      if (kind === 'VP8X') return { width: 1 + buffer.readUIntLE(24, 3), height: 1 + buffer.readUIntLE(27, 3), format: 'webp' };
      if (kind === 'VP8 ') return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff, format: 'webp' };
    }
    if (ext === '.svg') {
      const text = buffer.toString('utf8', 0, Math.min(buffer.length, 4000));
      const w = /width="(\d+)/.exec(text);
      const h = /height="(\d+)/.exec(text);
      return { width: w ? Number(w[1]) : 0, height: h ? Number(h[1]) : 0, format: 'svg' };
    }
  } catch {}
  return { width: 0, height: 0, format: ext.replace('.', '') };
}

function readImage(ctx, args = {}) {
  const abs = ctx.sandbox.resolve(args.path || args.filePath);
  if (!fs.existsSync(abs)) return { status: 'error', code: 'ENOENT', detail: `Image not found: ${abs}` };
  const ext = path.extname(abs).toLowerCase();
  if (!MIME[ext]) return { status: 'error', code: 'EFORMAT', detail: `Unsupported image format: ${ext}` };
  const buffer = fs.readFileSync(abs);
  if (buffer.length > Number(args.maxBytes || 20 * 1024 * 1024)) return { status: 'error', code: 'ETOOLARGE', detail: 'Image exceeds 20 MB' };
  const dim = dimensions(buffer, ext);
  return {
    status: 'ok',
    path: abs,
    relativePath: ctx.sandbox.relative(abs),
    mime: MIME[ext],
    bytes: buffer.length,
    ...dim,
    dataUrl: `data:${MIME[ext]};base64,${buffer.toString('base64')}`,
  };
}

module.exports = {
  id: 'F028',
  name: 'Image read',
  part: 1,
  description: 'Validates images, parses dimensions and returns thumbnails as data URLs.',
  functions: ['readImage'],
  actions: { readImage, dimensions },
  async selftest(ctx) {
    const png = Buffer.alloc(32);
    png.writeUInt32BE(0x89504e47, 0);
    png.writeUInt32BE(0x0d0a1a0a, 4);
    png.writeUInt32BE(13, 8);
    png.write('IHDR', 12, 'ascii');
    png.writeUInt32BE(64, 16);
    png.writeUInt32BE(32, 20);
    const rel = '.ultron-test/pixel.png';
    const abs = ctx.sandbox.resolve(rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, png);
    const result = readImage(ctx, { path: rel });
    fs.rmSync(ctx.sandbox.resolve('.ultron-test'), { recursive: true, force: true });
    return { ok: result.status === 'ok' && result.width === 64 && result.height === 32 && result.dataUrl.startsWith('data:image/png;base64,'), detail: `${result.width}x${result.height} bytes=${result.bytes}` };
  },
};