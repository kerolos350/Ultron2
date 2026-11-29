'use strict';
// F018 Grep tool: regex search over files or directories with context and count modes.
const fs = require('fs');
const path = require('path');
const { walk, globToRegExp } = require('../core/util');

function searchFile(abs, regex, options) {
  let text;
  try {
    const stat = fs.statSync(abs);
    if (stat.size > Number(options.maxBytes || 2 * 1024 * 1024)) return []; // skip huge/binary files
    text = fs.readFileSync(abs, 'utf8');
  } catch {
    return []; // unreadable file (permissions, vanished) must not abort the search
  }
  const lines = text.split('\n');
  const hits = [];
  for (let i = 0; i < lines.length; i++) {
    regex.lastIndex = 0;
    if (!regex.test(lines[i])) continue;
    const context = Math.max(0, Number(options.context || 0));
    hits.push({
      lineNumber: i + 1,
      line: lines[i],
      before: lines.slice(Math.max(0, i - context), i),
      after: lines.slice(i + 1, i + 1 + context),
    });
    if (hits.length >= options.maxResults) break;
  }
  return hits;
}

function toolGrep(ctx, args = {}) {
  const pattern = String(args.pattern || '');
  if (!pattern) return { status: 'error', code: 'EEMPTY', detail: 'pattern is required' };
  let regex;
  try {
    regex = new RegExp(pattern, args.caseSensitive === false ? 'i' : '');
  } catch (error) {
    return { status: 'error', code: 'EBADREGEX', detail: error.message };
  }
  const target = ctx.sandbox.resolve(args.path || args.filePath || '.');
  if (!fs.existsSync(target)) return { status: 'error', code: 'ENOENT', detail: `Not found: ${target}` };
  const maxResults = Math.max(1, Number(args.maxResults || 100));
  const typeFilter = args.type ? globToRegExp(`*.${String(args.type).replace(/^\./, '')}`) : null;
  const stat = fs.statSync(target);
  const files = stat.isFile()
    ? [target]
    : walk(target, { maxFiles: Number(args.maxFiles || 5000) })
        .map((f) => f.path)
        .filter((f) => !typeFilter || typeFilter.test(f) || typeFilter.test(path.basename(f)));

  const results = [];
  let total = 0;
  for (const file of files) {
    const hits = searchFile(file, regex, { context: args.context, maxResults: maxResults - total });
    total += hits.length;
    if (hits.length) results.push({ file: path.relative(ctx.root, file).replace(/\\/g, '/'), path: file, hits });
    if (total >= maxResults) break;
  }
  if (args.countOnly) return { status: 'ok', pattern, count: total, files: results.length };
  return { status: 'ok', pattern, totalMatches: total, files: results.length, results };
}

module.exports = {
  id: 'F018',
  name: 'Grep tool',
  part: 1,
  description: 'Regex content search with context lines, type filters and count mode.',
  functions: ['toolGrep'],
  actions: { toolGrep },
  async selftest(ctx) {
    const res = toolGrep(ctx, { pattern: 'Agent loop', path: ctx.root, type: 'md', context: 1, maxResults: 5 });
    const count = toolGrep(ctx, { pattern: 'ipcMain', path: ctx.root, type: 'js', countOnly: true });
    const hit = res.results.find((r) => r.file === 'SPEC.md');
    return { ok: res.totalMatches >= 1 && Boolean(hit) && hit.hits[0].lineNumber > 0 && count.count >= 1, detail: `matches=${res.totalMatches} files=${res.files} count=${count.count}` };
  },
};