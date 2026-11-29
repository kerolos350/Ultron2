'use strict';
// F015 Edit tool: exact string replacement with uniqueness enforcement.
const fs = require('fs');
const { unidiff } = require('../core/util');

function countOccurrences(haystack, needle) {
  if (!needle) return 0;
  let count = 0;
  let i = 0;
  while ((i = haystack.indexOf(needle, i)) !== -1) {
    count++;
    i += needle.length;
  }
  return count;
}

function toolEdit(ctx, args = {}) {
  const abs = ctx.sandbox.assertWritable(ctx.sandbox.resolve(args.path || args.filePath));
  if (!fs.existsSync(abs)) return { status: 'error', code: 'ENOENT', detail: `File not found: ${abs}` };
  const before = fs.readFileSync(abs, 'utf8');
  const oldString = String(args.oldString ?? args.old ?? '');
  const newString = String(args.newString ?? args.new ?? '');
  if (!oldString) return { status: 'error', code: 'EEMPTY', detail: 'oldString is required' };
  const occurrences = countOccurrences(before, oldString);
  if (occurrences === 0) return { status: 'error', code: 'ENOTFOUND', detail: 'oldString was not found in the file' };
  if (occurrences > 1 && !args.replaceAll) {
    return { status: 'error', code: 'EAMBIGUOUS', detail: `oldString occurs ${occurrences} times; add context or set replaceAll=true` };
  }
  // A function replacement keeps `$&`, `$1`, `$'` etc. literal; passing the
  // string directly makes String.replace expand them and corrupt the file.
  const after = args.replaceAll ? before.split(oldString).join(newString) : before.replace(oldString, () => newString);
  if (args.dryRun) return { status: 'ok', dryRun: true, ...unidiff(before, after, ctx.sandbox.relative(abs)) };
  fs.writeFileSync(abs, after);
  const diff = unidiff(before, after, ctx.sandbox.relative(abs));
  ctx.emit('file:changed', { path: abs, added: diff.added, removed: diff.removed });
  return { status: 'ok', path: abs, relativePath: ctx.sandbox.relative(abs), replaced: occurrences, added: diff.added, removed: diff.removed, patch: diff.patch };
}

module.exports = {
  id: 'F015',
  name: 'Edit tool',
  part: 1,
  description: 'Exact unique-string replace with ambiguity errors, replaceAll and unified diff output.',
  functions: ['toolEdit'],
  actions: { toolEdit, countOccurrences },
  async selftest(ctx) {
    const rel = '.ultron-test/edit.txt';
    ctx.invoke('F014', 'toolWrite', { path: rel, content: 'alpha\nbeta\ngamma\n', force: true });
    const ambiguous = toolEdit(ctx, { path: rel, oldString: 'a', newString: 'A' });
    const ok = toolEdit(ctx, { path: rel, oldString: 'beta', newString: 'BETA' });
    const text = fs.readFileSync(ctx.sandbox.resolve(rel), 'utf8');
    fs.rmSync(ctx.sandbox.resolve('.ultron-test'), { recursive: true, force: true });
    return { ok: ambiguous.code === 'EAMBIGUOUS' && ok.status === 'ok' && text.includes('BETA'), detail: `ambiguous=${ambiguous.code} replaced=${ok.replaced}` };
  },
};