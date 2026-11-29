'use strict';
// F014 Write tool: create/overwrite files with the read-before-write guard.
const fs = require('fs');
const path = require('path');
const { unidiff } = require('../core/util');

function wasRead(ctx, rel, stat) {
  const map = ctx.store('read-marks').get('files', {});
  const mark = map[rel];
  return Boolean(mark && mark.mtimeMs === stat.mtimeMs && mark.size === stat.size);
}

function toolWrite(ctx, args = {}) {
  const abs = ctx.sandbox.assertWritable(ctx.sandbox.resolve(args.path || args.filePath));
  const exists = fs.existsSync(abs);
  const before = exists ? fs.readFileSync(abs, 'utf8') : '';
  const rel = ctx.sandbox.relative(abs);

  if (exists && !args.force && args.readBeforeWrite !== false) {
    if (!wasRead(ctx, rel, fs.statSync(abs))) {
      return { status: 'error', code: 'EREADFIRST', detail: `Read ${rel} before overwriting it (or pass force=true)` };
    }
  }
  if (args.dryRun) {
    return { status: 'ok', dryRun: true, path: abs, relativePath: rel, ...unidiff(before, String(args.content ?? ''), rel) };
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, String(args.content ?? ''));
  const diff = unidiff(before, String(args.content ?? ''), rel);
  const marks = ctx.store('read-marks');
  const map = marks.get('files', {});
  const stat = fs.statSync(abs);
  map[rel] = { mtimeMs: stat.mtimeMs, size: stat.size, at: Date.now() };
  marks.set('files', map);
  ctx.emit('file:changed', { path: abs, relativePath: rel, added: diff.added, removed: diff.removed });
  return { status: 'ok', path: abs, relativePath: rel, created: !exists, bytes: stat.size, added: diff.added, removed: diff.removed, patch: diff.patch };
}

module.exports = {
  id: 'F014',
  name: 'Write tool',
  part: 1,
  description: 'Writes or creates files, emits a diff and enforces read-before-write.',
  functions: ['toolWrite'],
  actions: { toolWrite },
  async selftest(ctx) {
    const rel = '.ultron-test/write.txt';
    const abs = ctx.sandbox.resolve(rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, 'preexisting\n');
    const blocked = toolWrite(ctx, { path: rel, content: 'changed\n' });
    await ctx.invoke('F013', 'toolRead', { path: rel });
    const first = toolWrite(ctx, { path: rel, content: 'one\ntwo\n', force: true });
    await ctx.invoke('F013', 'toolRead', { path: rel });
    const second = toolWrite(ctx, { path: rel, content: 'one\ntwo\nthree\n' });
    const disk = fs.readFileSync(abs, 'utf8');
    fs.rmSync(path.dirname(abs), { recursive: true, force: true });
    return { ok: blocked.code === 'EREADFIRST' && first.created === false && second.added >= 1 && disk.includes('three'), detail: `created=${first.created} guarded=${blocked.code} added=${second.added}` };
  },
};