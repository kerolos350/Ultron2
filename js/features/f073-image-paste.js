'use strict';
// F073 Image paste: turn clipboard image data into a stored attachment with a thumbnail.
const fs = require('fs');
const path = require('path');
const { id } = require('../core/util');

const ALLOWED = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp'];

function pastedDir(ctx) {
  const dir = path.join(ctx.dataDir, 'pasted');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function parseDataUrl(dataUrl) {
  const match = /^data:([^;,]+);base64,([\s\S]+)$/.exec(String(dataUrl || ''));
  if (!match) return null;
  return { mime: match[1], buffer: Buffer.from(match[2], 'base64') };
}

function pasteImage(ctx, args = {}) {
  let mime = String(args.mime || args.type || '').toLowerCase();
  let buffer = null;

  if (args.dataUrl) {
    const parsed = parseDataUrl(args.dataUrl);
    if (!parsed) return { status: 'error', code: 'EBADDATAURL', detail: 'Expected a base64 data URL' };
    mime = parsed.mime;
    buffer = parsed.buffer;
  } else if (args.base64) {
    buffer = Buffer.from(String(args.base64), 'base64');
    if (!mime) mime = 'image/png';
  } else if (args.path) {
    const abs = ctx.sandbox.resolve(args.path);
    if (!fs.existsSync(abs)) return { status: 'error', code: 'ENOENT', detail: `Image not found: ${args.path}` };
    buffer = fs.readFileSync(abs);
    mime = mime || ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }[path.extname(abs).toLowerCase()] || 'image/png');
  } else if (Buffer.isBuffer(args.buffer)) {
    buffer = args.buffer;
    mime = mime || 'image/png';
  } else {
    return { status: 'error', code: 'EEMPTY', detail: 'Paste dataUrl, base64, path or buffer' };
  }

  if (!ALLOWED.includes(mime)) return { status: 'error', code: 'EFORMAT', detail: `Unsupported image type: ${mime}`, allowed: ALLOWED };
  const maxBytes = Number(args.maxBytes || 10 * 1024 * 1024);
  if (buffer.length > maxBytes) return { status: 'error', code: 'ETOOLARGE', detail: `Image is ${buffer.length} bytes (limit ${maxBytes})` };

  const ext = mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1];
  const name = `${id('paste')}.${ext}`;
  const file = path.join(pastedDir(ctx), name);
  fs.writeFileSync(file, buffer);

  let dimensions = { width: 0, height: 0 };
  if (ctx.features.has('F028')) {
    try {
      const read = ctx.features.get('F028').actions.readImage(ctx, { path: file });
      if (read.status === 'ok') dimensions = { width: read.width, height: read.height, format: read.format };
    } catch {}
  }
  const thumbnail = `data:${mime};base64,${buffer.toString('base64')}`;
  ctx.emit('image:pasted', { file, name, bytes: buffer.length });
  return {
    status: 'ok',
    id: name,
    name,
    file,
    mime,
    bytes: buffer.length,
    width: dimensions.width || 0,
    height: dimensions.height || 0,
    ...dimensions,
    thumbnail,
    thumbnailBytes: thumbnail.length,
    attachment: { id: name, name, path: file, mime, bytes: buffer.length, width: dimensions.width || 0, height: dimensions.height || 0 },
  };
}

function clipboardImages(ctx, args = {}) {
  const items = Array.isArray(args.items) ? args.items : [];
  const images = items.filter((item) => String(item.type || item.mime || '').startsWith('image/') || item.dataUrl);
  if (!images.length) return { status: 'empty', images: [], detail: 'Clipboard has no images' };
  const pasted = images.map((item) => pasteImage(ctx, item));
  return { status: 'ok', images: pasted.filter((p) => p.status === 'ok'), count: pasted.filter((p) => p.status === 'ok').length };
}

function cleanupPastes(ctx, args = {}) {
  const dir = pastedDir(ctx);
  const maxAgeMs = Number(args.maxAgeMs || 7 * 24 * 60 * 60 * 1000);
  const removed = [];
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    const stat = fs.statSync(file);
    if (Date.now() - stat.mtimeMs > maxAgeMs) {
      fs.rmSync(file, { force: true });
      removed.push(name);
    }
  }
  return { status: 'ok', removed, count: removed.length };
}

module.exports = {
  id: 'F073',
  name: 'Image paste',
  part: 3,
  description: 'Stores clipboard images as attachments with dimensions, thumbnails and cleanup.',
  functions: ['pasteImage'],
  actions: { pasteImage, clipboardImages, cleanupPastes, parseDataUrl },
  async selftest(ctx) {
    const png = Buffer.alloc(32);
    png.writeUInt32BE(0x89504e47, 0);
    png.writeUInt32BE(0x0d0a1a0a, 4);
    png.writeUInt32BE(13, 8);
    png.write('IHDR', 12, 'ascii');
    png.writeUInt32BE(120, 16);
    png.writeUInt32BE(80, 20);
    const dataUrl = `data:image/png;base64,${png.toString('base64')}`;
    const pasted = pasteImage(ctx, { dataUrl });
    const fromClipboard = clipboardImages(ctx, { items: [{ type: 'text/plain' }, { type: 'image/png', dataUrl }] });
    const bad = pasteImage(ctx, { base64: png.toString('base64'), mime: 'image/tiff' });
    if (pasted.file) fs.rmSync(pasted.file, { force: true });
    if (fromClipboard.images && fromClipboard.images[0] && fromClipboard.images[0].file) fs.rmSync(fromClipboard.images[0].file, { force: true });
    return {
      ok: pasted.status === 'ok' && pasted.width === 120 && pasted.height === 80 && pasted.thumbnail.startsWith('data:image/png;base64,') && fromClipboard.count === 1 && bad.code === 'EFORMAT',
      detail: `pasted=${pasted.width}x${pasted.height} bytes=${pasted.bytes} clipboard=${fromClipboard.count} rejected=${bad.code}`,
    };
  },
};