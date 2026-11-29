'use strict';
// F016 MultiEdit tool: many edits in one atomic write, all or nothing.
const fs = require('fs');
const { unidiff } = require('../core/util');

function toolMultiEdit(ctx, args = {}) {
  const abs = ctx.sandbox.assertWritable(ctx.sandbox.resolve(args.path || args.filePath));
  if (!fs.existsSync(abs)) return { status: 'error', code: 'ENOENT', detail: `File not found: ${abs}` };
  const edits = Array.isArray(args.edits) ? args.edits : [];
  if (!edits.length) return { status: 'error', code: 'EEMPTY', detail: 'edits array is required' };
  const before = fs.readFileSync(abs, 'utf8');
  let working = before;
  const applied = [];

  for (let i = 0; i < edits.length; i++) {
    const edit = edits[i];
    const oldString = String(edit.oldString ?? edit.old ?? '');
    const newString = String(edit.newString ?? edit.new ?? '');
    if (!oldString) return { status: 'error', code: 'EEMPTY', detail: `Edit ${i + 1}: oldString is required`, appliedBefore: applied.length };
    const occurrences = working.split(oldString).length - 1;
    if (occurrences === 0) return { status: 'error', code: 'ENOTFOUND', detail: `Edit ${i + 1}: oldString not found`, appliedBefore: applied.length };
    if (occurrences > 1 && !edit.replaceAll) return { status: 'error', code: 'EAMBIGUOUS', detail: `Edit ${i + 1}: oldString occurs ${occurrences} times`, appliedBefore: applied.length };
    working = edit.replaceAll ? working.split(oldString).join(newString) : working.replace(oldString, () => newString);
    applied.push(i);
  }

  if (args.dryRun) return { status: 'ok', dryRun: true, applied, ...unidiff(before, working, ctx.sandbox.relative(abs)) };
  fs.writeFileSync(abs, working);
  const diff = unidiff(before, working, ctx.sandbox.relative(abs));
  ctx.emit('file:changed', { path: abs, added: diff.added, removed: diff.removed });
  return { status: 'ok', path: abs, relativePath: ctx.sandbox.relative(abs), editsApplied: applied.length, added: diff.added, removed: diff.removed, patch: diff.patch };
}

module.exports = {
  id: 'F016',
  name: 'MultiEdit tool',
  part: 1,
  description: 'Applies an ordered list of edits in one atomic write and rolls back on any failure.',
  functions: ['toolMultiEdit'],
  actions: { toolMultiEdit },
  async selftest(ctx) {
    const rel = '.ultron-test/multi.txt';
    ctx.invoke('F014', 'toolWrite', { path: rel, content: 'one\ntwo\nthree\n', force: true });
    const ok = toolMultiEdit(ctx, { path: rel, edits: [{ oldString: 'one', newString: '1' }, { oldString: 'three', newString: '3' }] });
    const bad = toolMultiEdit(ctx, { path: rel, edits: [{ oldString: 'two', newString: '2' }, { oldString: 'missing', newString: 'x' }] });
    const disk = fs.readFileSync(ctx.sandbox.resolve(rel), 'utf8');
    fs.rmSync(ctx.sandbox.resolve('.ultron-test'), { recursive: true, force: true });
    return { ok: ok.editsApplied === 2 && bad.code === 'ENOTFOUND' && disk.includes('two') && !disk.includes('2\n'), detail: `applied=${ok.editsApplied} rollback=${bad.code}` };
  },
};