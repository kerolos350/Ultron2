'use strict';
// F063 Patch tool: apply a unified-style patch across multiple files atomically.
const fs = require('fs');
const path = require('path');
const { unidiff } = require('../core/util');

function parseSections(patch) {
  const text = String(patch || '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const sections = [];
  let current = null;
  for (const line of lines) {
    if (line.startsWith('--- ')) {
      current = { oldLabel: line.slice(4).trim().replace(/^[ab]\//, ''), lines: [] };
      continue;
    }
    if (line.startsWith('+++ ') && current) {
      current.newLabel = line.slice(4).trim().replace(/^[ab]\//, '');
      sections.push(current);
      continue;
    }
    if (!current) continue;
    // Keep hunk headers out of the body; the applier only needs +/-/space lines.
    if (line.startsWith('@@')) continue;
    current.lines.push(line);
  }
  return sections.filter((s) => s.lines.length || s.newLabel);
}

/* Apply one hunk. Context and removal lines must match the file: silently
 * deleting whatever happens to sit at the cursor is how a mis-applied patch
 * corrupts a file instead of failing loudly. */
function applySection(source, rawLines, options = {}) {
  const src = String(source ?? '').split('\n');
  const out = [];
  let cursor = 0;
  let added = 0;
  let removed = 0;
  let index = 0;
  const fail = (kind, expected, at) => ({
    error: {
      code: 'ECONTEXT',
      detail: `Patch does not match the file at line ${at + 1}: expected ${JSON.stringify(expected)} for a ${kind} line, found ${JSON.stringify(src[at] === undefined ? '<end of file>' : src[at])}`,
      line: at + 1,
    },
  });
  for (const line of rawLines) {
    index++;
    if (line === '') continue;
    const tag = line[0];
    const body = line.slice(1);
    if (tag === ' ') {
      if (cursor >= src.length) return fail('context', body, cursor);
      if (src[cursor] !== body && !options.lenient) return fail('context', body, cursor);
      out.push(src[cursor]);
      cursor++;
    } else if (tag === '-') {
      if (cursor >= src.length) return fail('removal', body, cursor);
      if (src[cursor] !== body && !options.lenient) return fail('removal', body, cursor);
      cursor++;
      removed++;
    } else if (tag === '+') {
      out.push(body);
      added++;
    } else if (tag === '\\') {
      // "\ No newline at end of file" marker.
      continue;
    } else if (options.lenient) {
      // Lenient mode: lines without a tag are context.
      if (cursor < src.length) out.push(src[cursor]);
      cursor++;
    } else {
      return { error: { code: 'EBADPATCH', detail: `Patch line ${index} has an unknown prefix: ${JSON.stringify(line.slice(0, 20))}`, line: index } };
    }
  }
  while (cursor < src.length) out.push(src[cursor++]);
  return { text: out.join('\n'), added, removed };
}

function toolPatch(ctx, args = {}) {
  const target = args.path || args.filePath || null;
  const sections = target
    ? [{ oldLabel: target, newLabel: target, lines: String(args.patch || args.diff || '').split('\n').filter((l) => !l.startsWith('@@') && !l.startsWith('---') && !l.startsWith('+++')) }]
    : parseSections(args.patch || args.diff);
  if (!sections.length) return { status: 'error', code: 'EEMPTY', detail: 'No patch sections found' };

  const planned = [];
  for (const section of sections) {
    const rel = String(section.newLabel || section.oldLabel || '').trim();
    if (!rel) return { status: 'error', code: 'EBADSECTION', detail: 'Patch section has no file name' };
    const abs = ctx.sandbox.assertWritable(ctx.sandbox.resolve(rel));
    if (!fs.existsSync(abs) && !args.create) {
      return { status: 'error', code: 'ENOENT', detail: `File not found: ${rel} (pass create=true to add it)` };
    }
    const before = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
    const applied = applySection(before, section.lines, { lenient: Boolean(args.lenient) });
    if (applied.error) return { status: 'error', ...applied.error, path: rel };
    planned.push({ rel, abs, before, after: applied.text, added: applied.added, removed: applied.removed, created: !fs.existsSync(abs) });
  }

  if (args.dryRun) {
    return {
      status: 'ok',
      dryRun: true,
      files: planned.map((p) => ({ path: p.rel, created: p.created, added: p.added, removed: p.removed, patch: unidiff(p.before, p.after, p.rel).patch })),
      count: planned.length,
    };
  }

  const written = [];
  for (const item of planned) {
    fs.mkdirSync(path.dirname(item.abs), { recursive: true });
    fs.writeFileSync(item.abs, item.after);
    written.push({ path: item.rel, created: item.created, added: item.added, removed: item.removed, patch: unidiff(item.before, item.after, item.rel).patch });
    ctx.emit('file:changed', { path: item.abs, relativePath: item.rel, added: item.added, removed: item.removed });
  }
  return {
    status: 'ok',
    files: written,
    count: written.length,
    added: written.reduce((n, f) => n + f.added, 0),
    removed: written.reduce((n, f) => n + f.removed, 0),
  };
}

function generatePatch(ctx, args = {}) {
  const rel = String(args.path || args.filePath || '');
  const abs = ctx.sandbox.resolve(rel);
  if (!fs.existsSync(abs)) return { status: 'error', code: 'ENOENT', detail: `File not found: ${rel}` };
  const before = args.before ?? fs.readFileSync(abs, 'utf8');
  const after = String(args.after ?? '');
  const diff = unidiff(before, after, rel);
  return { status: 'ok', patch: diff.patch, added: diff.added, removed: diff.removed };
}

module.exports = {
  id: 'F063',
  name: 'Patch tool',
  part: 2,
  description: 'Applies unified diff sections to one or many files and reports per-file hunks.',
  functions: ['toolPatch'],
  actions: { toolPatch, generatePatch, parseSections, applySection },
  async selftest(ctx) {
    const a = '.ultron-test/patch-a.txt';
    const b = '.ultron-test/patch-b.txt';
    fs.mkdirSync(path.dirname(ctx.sandbox.resolve(a)), { recursive: true });
    fs.writeFileSync(ctx.sandbox.resolve(a), 'alpha\nbeta\ngamma\n');
    fs.writeFileSync(ctx.sandbox.resolve(b), 'one\ntwo\n');
    const gitStyle = [
      '--- a/.ultron-test/patch-a.txt',
      '+++ b/.ultron-test/patch-a.txt',
      '@@ -1,3 +1,3 @@',
      ' alpha',
      '-beta',
      '+BETA',
      ' gamma',
      '--- a/.ultron-test/patch-b.txt',
      '+++ b/.ultron-test/patch-b.txt',
      '@@ -1,2 +1,3 @@',
      ' one',
      ' two',
      '+three',
    ].join('\n');
    const result = toolPatch(ctx, { patch: gitStyle });
    const aText = fs.readFileSync(ctx.sandbox.resolve(a), 'utf8');
    const bText = fs.readFileSync(ctx.sandbox.resolve(b), 'utf8');
    fs.rmSync(ctx.sandbox.resolve('.ultron-test'), { recursive: true, force: true });
    return {
      ok: result.count === 2 && aText.includes('BETA') && !aText.includes('beta') && bText.includes('three'),
      detail: `files=${result.count} +${result.added}/-${result.removed} a="${aText.trim().replace(/\n/g, '|')}"`,
    };
  },
};