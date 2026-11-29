'use strict';
// F054 Project memory: ULTRON.md / AGENTS.md read into the prompt and edited from the UI.
const fs = require('fs');
const path = require('path');

function memoryFiles(ctx) {
  return {
    project: path.join(ctx.root, 'ULTRON.md'),
    agents: path.join(ctx.root, 'AGENTS.md'),
    user: path.join(ctx.dataDir, 'ULTRON.md'),
  };
}

function loadMemory(ctx, args = {}) {
  const files = memoryFiles(ctx);
  const entries = [];
  for (const [scope, file] of Object.entries(files)) {
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8').trim();
    entries.push({ scope, file, text, lines: text ? text.split('\n').length : 0 });
  }
  const text = entries.map((e) => `# ${e.scope} (${path.basename(e.file)})\n${e.text}`).join('\n\n');
  return { status: 'ok', entries, text, files, chars: text.length };
}

function editMemory(ctx, args = {}) {
  const scope = args.scope || 'project';
  const files = memoryFiles(ctx);
  const file = files[scope];
  if (!file) return { status: 'error', code: 'EBADSCOPE', detail: 'scope must be project, agents or user' };
  const action = args.action || 'set';
  let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';

  if (action === 'set') text = String(args.text || '');
  else if (action === 'add') {
    const line = String(args.text || '').trim();
    if (!line) return { status: 'error', code: 'EEMPTY', detail: 'text is required' };
    text = text.trimEnd() + (text.trim() ? '\n' : '') + `- ${line.replace(/^[-*]\s*/, '')}\n`;
  } else if (action === 'remove') {
    const needle = String(args.text || '').trim();
    // `String.includes('')` is always true, so an empty needle would wipe the file.
    if (!needle) return { status: 'error', code: 'EEMPTY', detail: 'text is required to remove a line' };
    text = text.split('\n').filter((l) => !l.includes(needle)).join('\n');
  } else return { status: 'error', code: 'EBADACTION', detail: 'action must be set, add or remove' };

  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  ctx.emit('memory:updated', { scope, file });
  return { status: 'ok', scope, file, text, lines: text.split('\n').length };
}

function memoryPrompt(ctx) {
  const memory = loadMemory(ctx);
  return { status: 'ok', prompt: memory.text ? `Project memory:\n${memory.text}` : '', entries: memory.entries.length };
}

/* One tool surface for both the agent loop and the desktop renderer. `read`
 * inspects memory without changing it; `add`/`set`/`remove` edit one scope. */
function memoryTool(ctx, args = {}) {
  const action = String(args.action || 'read').toLowerCase();
  if (action === 'read' || action === 'show' || action === 'list') return loadMemory(ctx);
  const mapped = action === 'set' ? 'set' : action === 'remove' ? 'remove' : 'add';
  return editMemory(ctx, { scope: args.scope || 'project', action: mapped, text: args.text });
}

module.exports = {
  id: 'F054',
  name: 'Project memory',
  part: 2,
  description: 'Reads and edits ULTRON.md/AGENTS.md memory that is injected into the system prompt.',
  functions: ['loadMemory', 'editMemory', 'memoryTool'],
  actions: { loadMemory, editMemory, memoryPrompt, memoryTool },
  async selftest(ctx) {
    editMemory(ctx, { scope: 'user', action: 'set', text: '' });
    const added = editMemory(ctx, { scope: 'user', action: 'add', text: 'Remember the feature file rule' });
    const loaded = loadMemory(ctx);
    const prompt = memoryPrompt(ctx);
    const toolRead = memoryTool(ctx, { action: 'read' });
    const toolAdd = memoryTool(ctx, { action: 'add', scope: 'user', text: 'Tool memory rule' });
    const toolLoaded = memoryTool(ctx, { action: 'read' });
    const toolRemove = memoryTool(ctx, { action: 'remove', scope: 'user', text: 'Tool memory rule' });
    editMemory(ctx, { scope: 'user', action: 'set', text: '' });
    return { ok: added.status === 'ok' && loaded.text.includes('Remember the feature file rule') && prompt.prompt.includes('Project memory') && toolRead.status === 'ok' && toolAdd.status === 'ok' && toolLoaded.text.includes('Tool memory rule') && toolRemove.status === 'ok', detail: `entries=${loaded.entries.length} chars=${loaded.chars} tool=${toolAdd.status}` };
  },
};