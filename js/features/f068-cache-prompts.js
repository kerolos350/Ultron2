'use strict';
// F068 Cache-friendly prompts: keep the prompt prefix byte-identical between turns so provider caches hit.
const { sha256 } = require('../core/util');

function buildPrefix(ctx, args = {}) {
  const settings = ctx.settings();
  const cwd = args.cwd || ctx.root;
  const agent = args.agent || settings.get('agent', 'build');
  const style = args.style || settings.get('style', 'concise');
  const tools = args.tools || ['read', 'write', 'edit', 'glob', 'grep', 'bash', 'todo', 'task', 'ask'];
  const sections = [
    'You are Ultron, a coding agent. Work directly in the workspace and verify changes.',
    `Workspace: ${cwd}`,
    `Agent: ${agent}`,
    `Output style: ${style}`,
    `Tools (stable order): ${[...tools].sort().join(', ')}`,
  ];
  if (args.memory) sections.push(`Project memory:\n${String(args.memory).trim()}`);
  if (args.agentsMd) sections.push(`Project instructions:\n${String(args.agentsMd).trim()}`);
  const prefix = sections.join('\n');
  return { prefix, sections, hash: sha256(prefix), bytes: Buffer.byteLength(prefix), tools: [...tools].sort() };
}

function buildTurn(ctx, args = {}) {
  const cached = ctx.store('prompt-cache').get('prefix', null);
  const built = buildPrefix(ctx, args);
  const reused = Boolean(cached && cached.hash === built.hash);
  if (!reused) {
    ctx.store('prompt-cache').set('prefix', { hash: built.hash, bytes: built.bytes, at: Date.now() });
    ctx.emit('prompt:prefix-changed', { hash: built.hash });
  }
  const volatile = [
    `Current date: ${args.date || new Date().toISOString().slice(0, 10)}`,
    `User message:\n${String(args.prompt || '')}`,
  ];
  if (args.history) volatile.unshift(`History:\n${String(args.history)}`);
  return {
    status: 'ok',
    stablePrefix: built.prefix,
    volatile: volatile.join('\n\n'),
    prompt: `${built.prefix}\n\n${volatile.join('\n\n')}`,
    hash: built.hash,
    bytes: built.bytes,
    prefixReused: reused,
  };
}

function cacheStats(ctx) {
  const cached = ctx.store('prompt-cache').get('prefix', null);
  return { status: 'ok', cached, valid: Boolean(cached) };
}

function invalidate(ctx) {
  ctx.store('prompt-cache').set('prefix', null);
  return { status: 'ok', invalidated: true };
}

module.exports = {
  id: 'F068',
  name: 'Cache-friendly prompts',
  part: 2,
  description: 'Splits prompts into a stable hashed prefix and a volatile tail so provider prompt caches stay warm.',
  functions: ['stablePrefix', 'buildTurn'],
  actions: { buildPrefix, buildTurn, stablePrefix: buildPrefix, cacheStats, invalidate },
  async selftest(ctx) {
    invalidate(ctx);
    const tools = ['write', 'read', 'bash', 'grep'];
    const first = buildTurn(ctx, { prompt: 'first question', tools, memory: 'rule one' });
    const second = buildTurn(ctx, { prompt: 'second question', tools: [...tools].reverse(), memory: 'rule one' });
    const different = buildTurn(ctx, { prompt: 'third question', tools, memory: 'changed memory' });
    const prefixEqual = first.stablePrefix === second.stablePrefix && first.hash === second.hash;
    const volatileDiffers = first.volatile !== second.volatile;
    return {
      ok: prefixEqual && second.prefixReused === true && first.prefixReused === false && volatileDiffers && different.hash !== first.hash,
      detail: `prefixEqual=${prefixEqual} reused=${second.prefixReused} bytes=${first.bytes} changedHash=${different.hash !== first.hash}`,
    };
  },
};