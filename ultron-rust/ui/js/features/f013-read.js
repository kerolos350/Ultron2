'use strict';
// F013 Read tool: line-numbered reads with offset/limit, sandbox confinement.
const fs = require('fs');
const path = require('path');

function toolRead(ctx, args = {}) {
  const abs = ctx.sandbox.resolve(args.path || args.filePath);
  if (!fs.existsSync(abs)) return { status: 'error', code: 'ENOENT', detail: `File not found: ${abs}` };
  const stat = fs.statSync(abs);
  if (!stat.isFile()) return { status: 'error', code: 'EISDIR', detail: `Not a file: ${abs}` };
  const maxBytes = Number(args.maxBytes || 512 * 1024);
  if (stat.size > maxBytes && !args.allowLarge) {
    return { status: 'error', code: 'ETOOLARGE', detail: `File is ${stat.size} bytes (limit ${maxBytes}); pass allowLarge=true` };
  }
  const text = fs.readFileSync(abs, 'utf8');
  const all = text.split('\n');
  const offset = Math.max(1, Number(args.offset || 1));
  const limit = args.limit === undefined ? all.length : Math.max(0, Number(args.limit));
  const slice = all.slice(offset - 1, offset - 1 + limit);
  const lines = slice.map((content, i) => ({ n: offset + i, content }));
  const marks = ctx.store('read-marks');
  const key = ctx.sandbox.relative(abs);
  const map = marks.get('files', {});
  map[key] = { mtimeMs: stat.mtimeMs, size: stat.size, at: Date.now() };
  // Keep the read-marks store bounded; it otherwise grows for every file read.
  const keys = Object.keys(map);
  if (keys.length > 2000) {
    keys.sort((a, b) => (map[a].at || 0) - (map[b].at || 0));
    for (const stale of keys.slice(0, keys.length - 2000)) delete map[stale];
  }
  marks.set('files', map);

  return {
    status: 'ok',
    path: abs,
    relativePath: key,
    totalLines: all.length,
    offset,
    limit,
    truncated: offset - 1 + limit < all.length,
    content: slice.join('\n'),
    lines,
    bytes: Buffer.byteLength(slice.join('\n')),
  };
}

function readRange(ctx, args = {}) {
  const res = toolRead(ctx, args);
  if (res.status !== 'ok') return res;
  return { status: 'ok', path: res.path, text: res.content, numbered: res.lines.map((l) => `${l.n}: ${l.content}`).join('\n') };
}

module.exports = {
  id: 'F013',
  name: 'Read tool',
  part: 1,
  description: 'Reads files inside the sandbox with line numbers, offsets and size guards.',
  functions: ['toolRead'],
  actions: { toolRead, readRange },
  async selftest(ctx) {
    const res = toolRead(ctx, { path: 'SPEC.md', offset: 1, limit: 3 });
    const blocked = (() => { try { toolRead(ctx, { path: '/etc/passwd' }); return false; } catch (e) { return e.code === 'ESANDBOX'; } })();
    return { ok: res.status === 'ok' && res.lines[0].n === 1 && res.lines.length === 3 && blocked, detail: `lines=${res.lines.length} first="${res.lines[0].content.slice(0, 30)}" sandbox=${blocked}` };
  },
};