'use strict';
// F017 Glob tool: recursive pattern matching sorted by most recently changed.
const fs = require('fs');
const path = require('path');
const { globToRegExp, walk } = require('../core/util');

function toolGlob(ctx, args = {}) {
  const pattern = String(args.pattern || '*');
  const base = ctx.sandbox.resolve(args.cwd || '.');
  if (!fs.existsSync(base)) return { status: 'error', code: 'ENOENT', detail: `Directory not found: ${base}` };
  const all = walk(base, { maxFiles: Number(args.maxFiles || 20000) });
  const regex = globToRegExp(pattern);
  const matches = all.filter((file) => {
    const rel = path.relative(base, file.path).replace(/\\/g, '/');
    if (regex.test(rel) || regex.test(file.path.replace(/\\/g, '/'))) return true;
    return regex.test(path.basename(file.path));
  });
  const limit = Math.max(1, Number(args.limit || 200));
  const files = matches
    .map((file) => {
      let stat = null;
      try { stat = fs.statSync(file.path); } catch {}
      return { path: file.path, rel: path.relative(ctx.root, file.path).replace(/\\/g, '/'), size: stat ? stat.size : 0, mtimeMs: stat ? stat.mtimeMs : 0 };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, limit);
  return { status: 'ok', pattern, cwd: base, count: files.length, totalMatches: matches.length, files };
}

module.exports = {
  id: 'F017',
  name: 'Glob tool',
  part: 1,
  description: 'Recursive glob with ** support and recent-change ordering.',
  functions: ['toolGlob'],
  actions: { toolGlob },
  async selftest(ctx) {
    const js = toolGlob(ctx, { pattern: '**/*.js', cwd: ctx.root, limit: 500 });
    const docs = toolGlob(ctx, { pattern: '*.md', cwd: ctx.root, limit: 500 });
    const sorted = js.files.every((f, i) => i === 0 || js.files[i - 1].mtimeMs >= f.mtimeMs);
    return { ok: js.count >= 20 && docs.count >= 5 && sorted && js.files.some((f) => f.rel.endsWith('f001-agent-loop.js')), detail: `js=${js.count} md=${docs.count} sorted=${sorted}` };
  },
};