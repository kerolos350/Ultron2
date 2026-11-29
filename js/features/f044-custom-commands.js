'use strict';
// F044 Custom slash commands: markdown files with argument templating.
const fs = require('fs');
const path = require('path');
const { parseFrontMatter, safeSegment, isWithin } = require('../core/util');

function dirs(ctx) {
  return [path.join(ctx.root, '.ultron', 'commands'), path.join(ctx.dataDir, 'commands'), path.join(ctx.root, '.claude', 'commands')];
}

/* Walk a commands directory. A file at `sub/name.md` becomes the namespaced
 * command `sub:name`, matching how Claude Code groups commands into folders. */
function walk(dir, prefix, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, prefix ? `${prefix}:${entry.name}` : entry.name, out);
      continue;
    }
    if (!entry.name.endsWith('.md')) continue;
    const parsed = parseFrontMatter(fs.readFileSync(full, 'utf8'));
    const base = entry.name.replace(/\.md$/, '');
    out.push({
      name: parsed.data.name || (prefix ? `${prefix}:${base}` : base),
      description: parsed.data.description || '',
      argumentHint: parsed.data['argument-hint'] || parsed.data.argumentHint || '',
      allowedTools: parsed.data['allowed-tools'] || parsed.data.allowedTools || null,
      file: full,
      template: parsed.body.trim(),
    });
  }
}

function loadCommands(ctx) {
  const commands = [];
  for (const dir of dirs(ctx)) walk(dir, '', commands);
  return { status: 'ok', commands, count: commands.length };
}

function expand(template, argsText) {
  const parts = String(argsText || '').split(/\s+/).filter(Boolean);
  return String(template)
    .replace(/\$ARGUMENTS/g, argsText || '')
    .replace(/\$\{ARGUMENTS\}/g, argsText || '')
    .replace(/\$([1-9])/g, (_, n) => parts[Number(n) - 1] || '');
}

function runCustom(ctx, args = {}) {
  const name = String(args.name || args.command || '').replace(/^\//, '');
  const loaded = loadCommands(ctx);
  const command = loaded.commands.find((c) => c.name === name);
  if (!command) return { status: 'error', code: 'ENOENT', detail: `Custom command not found: ${name}`, available: loaded.commands.map((c) => c.name) };
  const prompt = expand(command.template, args.args || args.arguments || '');
  ctx.emit('command:run', { name, prompt });
  return { status: 'ok', name, description: command.description, prompt, allowedTools: command.allowedTools, file: command.file };
}

function saveCommand(ctx, args = {}) {
  const name = safeSegment(args.name);
  if (!name) return { status: 'error', code: 'EBADNAME', detail: 'name must be a single file name' };
  const dir = path.join(ctx.root, '.ultron', 'commands');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.md`);
  const header = `---\nname: ${name}\ndescription: ${args.description || 'Custom command'}\nargument-hint: ${args.argumentHint || ''}\n---\n`;
  fs.writeFileSync(file, header + String(args.template || ''));
  ctx.emit('command:saved', { name, file });
  return { status: 'ok', name, file };
}

/* Edit an existing command. Renaming removes the old file so a command is never
 * listed twice; the name is validated the same way as on create. */
function updateCommand(ctx, args = {}) {
  const name = safeSegment(args.name);
  if (!name) return { status: 'error', code: 'EBADNAME', detail: 'name must be a single file name' };
  const previous = args.previousName ? String(args.previousName) : '';
  if (previous && previous !== name) {
    const removed = removeCommand(ctx, { name: previous });
    if (removed.status !== 'ok' && removed.code !== 'ENOENT') return removed;
  }
  const saved = saveCommand(ctx, args);
  if (saved.status === 'ok') ctx.emit('command:updated', { name, previous });
  return saved;
}

function removeCommand(ctx, args = {}) {
  const name = String(args.name || args.command || '').replace(/^\//, '');
  if (!name) return { status: 'error', code: 'EBADNAME', detail: 'name is required' };
  const command = loadCommands(ctx).commands.find((c) => c.name === name);
  if (!command) return { status: 'error', code: 'ENOENT', detail: `Custom command not found: ${name}` };
  // Only files the loader discovered inside its own directories are deletable.
  if (!dirs(ctx).some((dir) => isWithin(dir, command.file))) {
    return { status: 'error', code: 'EPATH', detail: `Refusing to delete outside the command folders: ${command.file}` };
  }
  fs.rmSync(command.file, { force: true });
  ctx.emit('command:removed', { name, file: command.file });
  return { status: 'ok', name, file: command.file };
}

module.exports = {
  id: 'F044',
  name: 'Custom slash commands',
  part: 2,
  description: 'Reads markdown command files and expands $ARGUMENTS / $1..$9 placeholders.',
  functions: ['loadCommands'],
  actions: { loadCommands, runCustom, saveCommand, updateCommand, removeCommand, expand },
  async selftest(ctx) {
    const saved = saveCommand(ctx, { name: 'selftest-cmd', description: 'demo', template: 'Review $1 with focus $2. All: $ARGUMENTS' });
    const nested = path.join(ctx.root, '.ultron', 'commands', 'rea');
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(path.join(nested, 'trace_crash.md'), '---\ndescription: Trace a crash\n---\nTrace crash $1\n');
    const loaded = loadCommands(ctx);
    const ran = runCustom(ctx, { name: 'selftest-cmd', args: 'src tests' });
    const ns = runCustom(ctx, { name: 'rea:trace_crash', args: 'core.123' });
    const renamed = updateCommand(ctx, { name: 'selftest-renamed', previousName: 'selftest-cmd', description: 'demo', template: 'Renamed $ARGUMENTS' });
    const afterRename = loadCommands(ctx);
    const duplicate = afterRename.commands.filter((c) => c.name === 'selftest-cmd').length;
    const removed = removeCommand(ctx, { name: 'selftest-renamed' });
    const afterRemove = loadCommands(ctx);
    const missing = removeCommand(ctx, { name: 'selftest-renamed' });
    fs.rmSync(path.join(ctx.root, '.ultron', 'commands'), { recursive: true, force: true });
    const ok = saved.status === 'ok'
      && loaded.commands.some((c) => c.name === 'selftest-cmd')
      && loaded.commands.some((c) => c.name === 'rea:trace_crash')
      && ran.prompt.includes('Review src') && ran.prompt.includes('All: src tests')
      && ns.status === 'ok' && ns.prompt.includes('Trace crash core.123')
      && renamed.status === 'ok' && duplicate === 0 && afterRemove.commands.every((c) => c.name !== 'selftest-renamed')
      && removed.status === 'ok' && missing.code === 'ENOENT';
    return { ok, detail: `commands=${loaded.count} ns=${ns.name} renamed=${renamed.name} removed=${removed.status} missing=${missing.code}` };
  },
};