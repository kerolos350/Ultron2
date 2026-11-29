'use strict';
// F086 Visual comparison: dependency-free PNG decode + pixel similarity scoring.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8 || !buffer.slice(0, 8).equals(SIGNATURE)) {
    throw new Error('Not a PNG file');
  }
  let offset = 8;
  let header = null;
  const idat = [];
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.slice(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === 'IHDR') {
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        compression: data[10],
        filter: data[11],
        interlace: data[12],
      };
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  if (!header) throw new Error('PNG has no IHDR');
  if (header.bitDepth !== 8) throw new Error(`Unsupported bit depth ${header.bitDepth}`);
  if (header.interlace !== 0) throw new Error('Interlaced PNG is not supported');
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[header.colorType];
  if (!channels) throw new Error(`Unsupported PNG color type ${header.colorType}`);

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = channels;
  const stride = header.width * bpp;
  const pixels = Buffer.alloc(header.width * header.height * 4);
  let prev = Buffer.alloc(stride);
  let cursor = 0;

  for (let y = 0; y < header.height; y++) {
    const filter = raw[cursor++];
    const line = Buffer.from(raw.slice(cursor, cursor + stride));
    cursor += stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? line[x - bpp] : 0;
      const b = prev[x] || 0;
      const c = x >= bpp ? prev[x - bpp] : 0;
      if (filter === 1) line[x] = (line[x] + a) & 255;
      else if (filter === 2) line[x] = (line[x] + b) & 255;
      else if (filter === 3) line[x] = (line[x] + Math.floor((a + b) / 2)) & 255;
      else if (filter === 4) line[x] = (line[x] + paeth(a, b, c)) & 255;
    }
    for (let x = 0; x < header.width; x++) {
      const src = x * bpp;
      const dst = (y * header.width + x) * 4;
      if (channels >= 3) {
        pixels[dst] = line[src];
        pixels[dst + 1] = line[src + 1];
        pixels[dst + 2] = line[src + 2];
        pixels[dst + 3] = channels === 4 ? line[src + 3] : 255;
      } else if (channels === 1) {
        pixels[dst] = pixels[dst + 1] = pixels[dst + 2] = line[src];
        pixels[dst + 3] = 255;
      } else {
        pixels[dst] = pixels[dst + 1] = pixels[dst + 2] = line[src];
        pixels[dst + 3] = line[src + 1];
      }
    }
    prev = line;
  }
  return { width: header.width, height: header.height, channels, pixels };
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([length, typeBuf, data, crc]);
}

function encodePng({ width, height, pixels }) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function compareBuffers(a, b, options = {}) {
  const first = decodePng(a);
  const second = decodePng(b);
  const tolerance = Number(options.tolerance || 0);
  if (first.width !== second.width || first.height !== second.height) {
    return {
      status: 'ok',
      sameSize: false,
      score: 0,
      width: first.width,
      height: first.height,
      other: { width: second.width, height: second.height },
      differingPixels: first.width * first.height,
      totalPixels: first.width * first.height,
    };
  }
  const total = first.width * first.height;
  let differing = 0;
  let sumDiff = 0;
  const regions = [];
  for (let y = 0; y < first.height; y++) {
    for (let x = 0; x < first.width; x++) {
      const i = (y * first.width + x) * 4;
      const diff = Math.max(
        Math.abs(first.pixels[i] - second.pixels[i]),
        Math.abs(first.pixels[i + 1] - second.pixels[i + 1]),
        Math.abs(first.pixels[i + 2] - second.pixels[i + 2]),
        Math.abs(first.pixels[i + 3] - second.pixels[i + 3])
      );
      sumDiff += diff;
      if (diff > tolerance) {
        differing++;
        if (regions.length < Number(options.maxRegions || 10)) regions.push({ x, y, diff });
      }
    }
  }
  const score = Math.max(0, Math.min(100, Math.round((1 - differing / total) * 10000) / 100));
  return {
    status: 'ok',
    sameSize: true,
    width: first.width,
    height: first.height,
    totalPixels: total,
    differingPixels: differing,
    meanChannelDiff: Math.round((sumDiff / total) * 100) / 100,
    score,
    regions,
    matches: differing === 0,
  };
}

function compareShots(ctx, args = {}) {
  const first = args.a || args.expected || args.baseline;
  const second = args.b || args.actual || args.shot;
  if (!first || !second) return { status: 'error', code: 'EEMPTY', detail: 'Two PNG paths are required (a, b)' };
  const absA = ctx.sandbox.resolve(first);
  const absB = ctx.sandbox.resolve(second);
  if (!fs.existsSync(absA) || !fs.existsSync(absB)) return { status: 'error', code: 'ENOENT', detail: 'Screenshot file missing', a: absA, b: absB };
  try {
    const result = compareBuffers(fs.readFileSync(absA), fs.readFileSync(absB), args);
    const threshold = Number(args.threshold || 90);
    const report = {
      generatedAt: new Date().toISOString(),
      a: absA,
      b: absB,
      threshold,
      passed: result.score >= threshold,
      ...result,
    };
    if (args.write) {
      const dir = path.join(ctx.dataDir, 'visual');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `compare-${Date.now()}.json`);
      fs.writeFileSync(file, JSON.stringify(report, null, 2));
      report.report = file;
    }
    ctx.emit('visual:compared', { score: report.score, passed: report.passed });
    return report;
  } catch (error) {
    return { status: 'error', code: 'EPNG', detail: error.message };
  }
}

function makeSolid(width, height, rgba) {
  const pixels = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    pixels[i * 4] = rgba[0];
    pixels[i * 4 + 1] = rgba[1];
    pixels[i * 4 + 2] = rgba[2];
    pixels[i * 4 + 3] = rgba[3] === undefined ? 255 : rgba[3];
  }
  return { width, height, pixels };
}

module.exports = {
  id: 'F086',
  name: 'Visual comparison',
  part: 3,
  description: 'Decodes PNG screenshots, scores pixel similarity and reports diff regions for REA-driven visual fixes.',
  functions: ['compareShots'],
  actions: { compareShots, compareBuffers, decodePng, encodePng, makeSolid },
  async selftest(ctx) {
    const base = encodePng(makeSolid(4, 4, [10, 20, 30, 255]));
    const same = encodePng(makeSolid(4, 4, [10, 20, 30, 255]));
    const changedPixels = makeSolid(4, 4, [10, 20, 30, 255]);
    changedPixels.pixels[0] = 200;
    const changed = encodePng(changedPixels);
    const other = encodePng(makeSolid(3, 4, [10, 20, 30, 255]));
    const identical = compareBuffers(base, same);
    const diff = compareBuffers(base, changed);
    const size = compareBuffers(base, other);
    const dir = ctx.sandbox.resolve('.ultron-test');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${dir}/a.png`, base);
    fs.writeFileSync(`${dir}/b.png`, changed);
    const scored = compareShots(ctx, { a: '.ultron-test/a.png', b: '.ultron-test/b.png', threshold: 90 });
    fs.rmSync(dir, { recursive: true, force: true });
    return {
      ok: identical.score === 100 && diff.score === 93.75 && diff.differingPixels === 1 && size.sameSize === false && size.score === 0 && scored.passed === true && scored.score === 93.75,
      detail: `identical=${identical.score} onePixelDiff=${diff.score}% regions=${diff.regions.length} sizeMismatch=${size.sameSize} thresholdPass=${scored.passed}`,
    };
  },
};