'use strict';
// F006 Real Claude Code option: spawn the installed Claude Code CLI and bridge its JSON event stream.
const { spawn, spawnSync } = require('child_process');

const CANDIDATES = ['claude-desktop-unofficial', 'claude', 'claude-code'];

function findClaude() {
  const tool = process.platform === 'win32' ? 'where' : 'which';
  for (const bin of CANDIDATES) {
    const which = spawnSync(tool, [bin], { encoding: 'utf8' });
    const found = String(which.stdout || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)[0];
    if (which.status === 0 && found) return found;
  }
  return null;
}

function bridgeEvents(ctx, args = {}) {
  const raw = String(args.stream || '');
  const events = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      events.push(JSON.parse(trimmed));
    } catch {
      events.push({ type: 'text', text: trimmed });
    }
  }
  for (const event of events) ctx.emit('claude-code:event', event);
  return { status: 'ok', events, count: events.length };
}

function buildClaudeArgs(args = {}) {
  const cmd = ['-p', String(args.prompt || ''), '--output-format', args.outputFormat || 'stream-json'];
  // Carry the same unified instructions the other adapters get as a system
  // message, so the answer quality does not depend on the engine.
  if (args.system) cmd.push('--append-system-prompt', String(args.system));
  return cmd;
}

async function spawnClaudeCode(ctx, args = {}) {
  const bin = args.bin || findClaude();
  if (!bin) {
    return { status: 'unavailable', detail: 'Claude Code CLI not found on PATH', events: [] };
  }
  if (args.prompt) {
    const child = spawn(bin, buildClaudeArgs(args), { cwd: args.cwd || ctx.root, stdio: ['ignore', 'pipe', 'pipe'] });
    const maxBytes = Number(args.maxBytes || 8 * 1024 * 1024);
    let out = '';
    let err = '';
    let truncated = false;
    child.stdout.on('data', (d) => {
      if (truncated) return;
      out += d.toString();
      if (Buffer.byteLength(out) > maxBytes) {
        out = out.slice(0, maxBytes);
        truncated = true;
      }
    });
    // stderr is piped: without a listener the pipe buffer fills and the child
    // blocks forever, so drain (and keep the tail for error messages).
    child.stderr.on('data', (d) => { err = (err + d.toString()).slice(-4096); });
    const done = new Promise((resolve) => {
      let settled = false;
      const finish = (result) => { if (!settled) { settled = true; resolve(result); } };
      child.on('error', (error) => finish({ status: 'error', detail: error.message }));
      child.on('close', (code, signal) => finish({
        status: code === 0 ? 'ok' : 'error',
        code,
        signal: signal || undefined,
        output: out,
        stderr: err.trim() || undefined,
        truncated: truncated || undefined,
      }));
    });
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, Number(args.timeoutMs || 120000));
    const result = await done;
    clearTimeout(timer);
    const bridged = bridgeEvents(ctx, { stream: result.output || '' });
    return { ...result, bin, events: bridged.events };
  }
  let version = '';
  try {
    version = String(spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 10000 }).stdout || '').trim();
  } catch {}
  return { status: 'available', bin, version };
}

async function claudeTurn(ctx, args = {}) {
  const result = await spawnClaudeCode(ctx, { prompt: args.prompt, cwd: args.cwd, system: args.system });
  if (result.status === 'ok') {
    const text = result.events.filter((e) => e.type === 'text' || e.type === 'assistant').map((e) => e.text || (e.message && e.message.content) || '').join(' ').trim();
    return { content: text || result.output || '', toolCalls: [], usage: { inputTokens: 0, outputTokens: 0 }, provider: 'claude-code' };
  }
  if (result.status === 'available') {
    return { content: `Claude Code is available at ${result.bin}.`, toolCalls: [], usage: { inputTokens: 0, outputTokens: 0 }, provider: 'claude-code' };
  }
  const last = (args.messages || []).filter((m) => m.role === 'user').pop();
  return { content: `Claude Code simulated reply (CLI unavailable) to: ${String((last && last.content) || '').slice(0, 100)}`, toolCalls: [], usage: { inputTokens: 0, outputTokens: 0 }, provider: 'claude-code', simulated: true };
}

module.exports = {
  id: 'F006',
  name: 'Real Claude Code option',
  part: 1,
  description: 'Spawns the installed claude CLI and renders its JSONL event stream in the same UI.',
  functions: ['spawnClaudeCode', 'bridgeEvents'],
  actions: { spawnClaudeCode, bridgeEvents, claudeTurn, findClaude, buildClaudeArgs },
  async selftest(ctx) {
    const bridged = bridgeEvents(ctx, { stream: '{"type":"text","text":"hi"}\nnot-json\n{"type":"done"}' });
    const found = findClaude();
    const argv = buildClaudeArgs({ prompt: 'go', system: 'RULES' });
    const withSystem = argv.includes('--append-system-prompt') && argv[argv.indexOf('--append-system-prompt') + 1] === 'RULES';
    const withoutSystem = !buildClaudeArgs({ prompt: 'go' }).includes('--append-system-prompt');
    return { ok: bridged.count === 3 && bridged.events[1].type === 'text' && Boolean(found) && withSystem && withoutSystem, detail: `events=${bridged.count} bin=${found || 'missing'} systemFlag=${withSystem}` };
  },
};