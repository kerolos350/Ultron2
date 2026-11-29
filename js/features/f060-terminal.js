'use strict';
// F060 Terminal panel: persistent shell processes with streamed output.
const { spawn } = require('child_process');
const { id } = require('../core/util');
const { loginShell } = require('../core/shell');

const terminals = new Map();
const MAX_TERMINALS = 16;
const CLOSED_TTL = 10 * 60 * 1000;

function pruneTerminals(now = Date.now()) {
  for (const [key, term] of terminals) {
    if (term.closed && term.endedAt && now - term.endedAt > CLOSED_TTL) terminals.delete(key);
  }
  if (terminals.size <= MAX_TERMINALS) return;
  const closed = [...terminals.entries()].filter(([, term]) => term.closed).sort((a, b) => (a[1].endedAt || 0) - (b[1].endedAt || 0));
  for (const [key] of closed) {
    if (terminals.size <= MAX_TERMINALS) break;
    terminals.delete(key);
  }
}

function openTerminal(ctx, args = {}) {
  pruneTerminals();
  const termId = args.id || id('term');
  const existing = terminals.get(termId);
  if (existing && !existing.closed) return { status: 'error', code: 'EEXISTS', detail: 'Terminal already open' };
  if (existing) terminals.delete(termId);
  if (terminals.size >= MAX_TERMINALS) return { status: 'error', code: 'ELIMIT', detail: `At most ${MAX_TERMINALS} terminals; close one first` };
  const sh = loginShell(args.shell);
  const child = spawn(sh.shell, sh.args, { cwd: args.cwd ? ctx.sandbox.resolve(args.cwd) : ctx.root, env: { ...process.env, ...(args.env || {}) }, stdio: ['pipe', 'pipe', 'pipe'] });
  const term = { id: termId, child, output: [], bytes: 0, closed: false, endedAt: null, startedAt: Date.now() };
  const maxBytes = Number(args.maxBytes || 4 * 1024 * 1024);
  const push = (stream) => (data) => {
    const text = data.toString();
    term.output.push({ stream, text, at: Date.now() });
    term.bytes += text.length;
    while (term.output.length > 5000 || (term.bytes > maxBytes && term.output.length > 1)) {
      term.bytes -= term.output.shift().text.length;
    }
    ctx.emit('terminal:output', { id: termId, stream, text });
  };
  child.stdout.on('data', push('stdout'));
  child.stderr.on('data', push('stderr'));
  // A write to a shell that already exited raises EPIPE on stdin; without a
  // listener that would crash the host process.
  child.stdin.on('error', () => {});
  child.on('close', (code) => { term.closed = true; term.code = code; term.endedAt = Date.now(); });
  child.on('error', (error) => { term.closed = true; term.code = -1; term.endedAt = Date.now(); term.error = error.message; });
  terminals.set(termId, term);
  return { status: 'ok', id: termId, pid: child.pid, cwd: args.cwd || ctx.root };
}

function writeTerminal(ctx, args = {}) {
  const term = terminals.get(args.id);
  if (!term || term.closed) return { status: 'error', code: 'ENOENT', detail: 'Terminal not running' };
  const input = String(args.input || '');
  try {
    term.child.stdin.write(input + (args.newline === false ? '' : '\n'));
  } catch (error) {
    term.closed = true;
    term.endedAt = Date.now();
    return { status: 'error', code: 'EWRITE', detail: error.message };
  }
  return { status: 'ok', id: args.id, written: input.length };
}

function readTerminal(ctx, args = {}) {
  pruneTerminals();
  const term = terminals.get(args.id);
  if (!term) return { status: 'error', code: 'ENOENT', detail: 'Terminal not found' };
  const since = Math.max(0, Number(args.since || 0) || 0);
  const chunks = term.output.slice(since);
  return { status: term.closed ? 'closed' : 'ok', id: args.id, output: chunks.map((c) => c.text).join(''), chunks: chunks.length, next: since + chunks.length, closed: term.closed };
}

function closeTerminal(ctx, args = {}) {
  const term = terminals.get(args.id);
  if (!term) return { status: 'error', code: 'ENOENT', detail: 'Terminal not found' };
  try { term.child.stdin.end(); } catch {}
  try { term.child.kill('SIGTERM'); } catch {}
  term.closed = true;
  term.endedAt = Date.now();
  terminals.delete(args.id);
  return { status: 'ok', closed: args.id };
}

function listTerminals() {
  pruneTerminals();
  return { status: 'ok', terminals: [...terminals.values()].map((t) => ({ id: t.id, pid: t.child.pid, closed: t.closed, startedAt: t.startedAt })) };
}

module.exports = {
  id: 'F060',
  name: 'Terminal panel',
  part: 2,
  description: 'Persistent shell tabs with write/read/close and streamed output.',
  functions: ['openTerminal'],
  actions: { openTerminal, writeTerminal, readTerminal, closeTerminal, listTerminals },
  async selftest(ctx) {
    const opened = openTerminal(ctx, {});
    writeTerminal(ctx, { id: opened.id, input: 'echo ultron-terminal' });
    let read = readTerminal(ctx, { id: opened.id });
    for (let i = 0; i < 40 && !read.output.includes('ultron-terminal'); i++) {
      await new Promise((r) => setTimeout(r, 50));
      read = readTerminal(ctx, { id: opened.id });
    }
    closeTerminal(ctx, { id: opened.id });
    return { ok: opened.status === 'ok' && read.output.includes('ultron-terminal') && listTerminals().terminals.length === 0, detail: `output="${read.output.trim().split('\n').pop()}"` };
  },
};