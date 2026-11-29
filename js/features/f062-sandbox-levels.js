'use strict';
// F062 Codex-style sandbox levels: read-only, workspace, full.
const LEVELS = {
  'read-only': { allowWrite: false, allowBash: false, allowNetwork: false, outsideWorkspace: false },
  workspace: { allowWrite: true, allowBash: true, allowNetwork: true, outsideWorkspace: false },
  full: { allowWrite: true, allowBash: true, allowNetwork: true, outsideWorkspace: true },
};

function setSandbox(ctx, args = {}) {
  const level = String(args.level || args.sandbox || '');
  if (!LEVELS[level]) return { status: 'error', code: 'EBADLEVEL', detail: `Level must be one of ${Object.keys(LEVELS).join(', ')}` };
  ctx.settings().set('sandbox', level);
  ctx.emit('sandbox:changed', { level });
  return { status: 'ok', level, policy: LEVELS[level], levels: Object.keys(LEVELS) };
}

function getSandbox(ctx) {
  const level = ctx.settings().get('sandbox', 'workspace');
  return { status: 'ok', level, policy: LEVELS[level] || LEVELS.workspace };
}

function checkTool(ctx, args = {}) {
  const level = ctx.settings().get('sandbox', 'workspace');
  const policy = LEVELS[level] || LEVELS.workspace;
  const tool = String(args.tool || '');
  const writeTools = ['write', 'edit', 'multiedit', 'notebook', 'patch'];
  if (!policy.allowWrite && writeTools.includes(tool)) return { status: 'ok', allowed: false, reason: 'read-only sandbox blocks file writes', level };
  if (!policy.allowBash && tool === 'bash') return { status: 'ok', allowed: false, reason: 'read-only sandbox blocks shell commands', level };
  if (!policy.allowNetwork && ['webfetch', 'websearch'].includes(tool)) return { status: 'ok', allowed: false, reason: 'read-only sandbox blocks network tools', level };
  if (!policy.outsideWorkspace && args.path) {
    try { ctx.sandbox.resolve(args.path); } catch { return { status: 'ok', allowed: false, reason: 'path outside workspace', level }; }
  }
  return { status: 'ok', allowed: true, level, policy };
}

module.exports = {
  id: 'F062',
  name: 'Codex-style sandbox levels',
  part: 2,
  description: 'read-only / workspace / full policies gating writes, shell, network and paths.',
  functions: ['setSandbox'],
  actions: { setSandbox, getSandbox, checkTool, LEVELS },
  async selftest(ctx) {
    setSandbox(ctx, { level: 'read-only' });
    const roWrite = checkTool(ctx, { tool: 'write', path: 'a' });
    const roBash = checkTool(ctx, { tool: 'bash' });
    const roRead = checkTool(ctx, { tool: 'read', path: 'a' });
    setSandbox(ctx, { level: 'workspace' });
    const wsWrite = checkTool(ctx, { tool: 'write', path: 'a' });
    const wsOutside = checkTool(ctx, { tool: 'read', path: '/etc/passwd' });
    setSandbox(ctx, { level: 'full' });
    const fullOutside = checkTool(ctx, { tool: 'read', path: '/etc/passwd' });
    setSandbox(ctx, { level: 'workspace' });
    return { ok: !roWrite.allowed && !roBash.allowed && roRead.allowed && wsWrite.allowed && !wsOutside.allowed && fullOutside.allowed, detail: `roWrite=${roWrite.allowed} roBash=${roBash.allowed} wsOutside=${wsOutside.allowed} fullOutside=${fullOutside.allowed}` };
  },
};