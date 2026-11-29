'use strict';
// F025 Notebook edit tool: edit .ipynb cells while keeping valid JSON.
const fs = require('fs');

function toolNotebookEdit(ctx, args = {}) {
  const abs = ctx.sandbox.assertWritable(ctx.sandbox.resolve(args.path || args.filePath));
  if (!fs.existsSync(abs)) return { status: 'error', code: 'ENOENT', detail: `Notebook not found: ${abs}` };
  let notebook;
  try {
    notebook = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (error) {
    return { status: 'error', code: 'EBADJSON', detail: `Not a valid notebook: ${error.message}` };
  }
  if (!Array.isArray(notebook.cells)) return { status: 'error', code: 'EBADNOTEBOOK', detail: 'Notebook has no cells array' };
  const index = Number(args.cellIndex ?? args.index ?? 0);
  const action = args.action || 'replace';
  const source = String(args.newContent ?? args.content ?? '');
  if (action === 'insert') {
    notebook.cells.splice(index, 0, { cell_type: args.cellType || 'code', metadata: {}, source: source.split('\n'), outputs: [], execution_count: null });
  } else if (action === 'delete') {
    notebook.cells.splice(index, 1);
  } else {
    if (index < 0 || index >= notebook.cells.length) return { status: 'error', code: 'ERANGE', detail: `Cell ${index} out of range (0..${notebook.cells.length - 1})` };
    notebook.cells[index] = { ...notebook.cells[index], source: source.split('\n') };
    if (args.cellType) notebook.cells[index].cell_type = args.cellType;
  }
  if (!args.dryRun) fs.writeFileSync(abs, JSON.stringify(notebook, null, 1) + '\n');
  const verified = JSON.parse(fs.existsSync(abs) && !args.dryRun ? fs.readFileSync(abs, 'utf8') : JSON.stringify(notebook));
  return { status: 'ok', path: abs, relativePath: ctx.sandbox.relative(abs), action, cellIndex: index, cells: verified.cells.length, validJson: true };
}

module.exports = {
  id: 'F025',
  name: 'Notebook edit tool',
  part: 1,
  description: 'Edits, inserts and deletes .ipynb cells and re-validates the JSON.',
  functions: ['toolNotebookEdit'],
  actions: { toolNotebookEdit },
  async selftest(ctx) {
    const rel = '.ultron-test/nb.ipynb';
    const nb = { cells: [{ cell_type: 'code', source: ['print(1)'] }, { cell_type: 'markdown', source: ['hi'] }], metadata: {}, nbformat: 4, nbformat_minor: 5 };
    await ctx.invoke('F014', 'toolWrite', { path: rel, content: JSON.stringify(nb), force: true });
    const edit = toolNotebookEdit(ctx, { path: rel, cellIndex: 1, newContent: '# changed' });
    const inserted = toolNotebookEdit(ctx, { path: rel, action: 'insert', cellIndex: 0, newContent: 'x = 1' });
    const disk = JSON.parse(fs.readFileSync(ctx.sandbox.resolve(rel), 'utf8'));
    fs.rmSync(ctx.sandbox.resolve('.ultron-test'), { recursive: true, force: true });
    return { ok: edit.validJson && inserted.cells === 3 && disk.cells[2].source.join('') === '# changed', detail: `cells=${inserted.cells} editedCell=${disk.cells[2].source.join('')}` };
  },
};