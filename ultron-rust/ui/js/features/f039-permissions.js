'use strict';
// F039 Permission modes: gate every tool call by ask / accept-edits / plan / bypass / auto.
const MODES = ['ask', 'accept-edits', 'plan', 'bypass', 'auto'];
const EDIT_TOOLS = new Set(['write', 'edit', 'multiedit', 'notebook', 'patch', 'notebookedit']);
const RISKY = /(^|\s)(rm\s+-rf|sudo|mkfs|dd\s|shutdown|reboot|chmod\s+777|curl.*\|\s*(sh|bash))/i;

function setMode(ctx, args = {}) {
  const mode = String(args.mode || '').trim();
  if (!MODES.includes(mode)) return { status: 'error', code: 'EBADMODE', detail: `Mode must be one of ${MODES.join(', ')}` };
  ctx.settings().set('mode', mode);
  ctx.emit('mode:changed', { mode });
  return { status: 'ok', mode, modes: MODES };
}

function getMode(ctx) {
  return { status: 'ok', mode: ctx.settings().get('mode', 'ask'), modes: MODES };
}

function checkPerm(ctx, args = {}) {
  const mode = args.mode || ctx.settings().get('mode', 'ask');
  const tool = String(args.tool || '');
  const call = args.args || {};
  const decision = { tool, mode, argSummary: JSON.stringify(call).slice(0, 200) };

  let rule = null;
  if (ctx.features.has('F040') && typeof ctx.features.get('F040').actions.matchRule === 'function') {
    rule = ctx.features.get('F040').actions.matchRule(ctx, { tool, args: call });
  }
  if (rule && rule.action === 'deny') return { status: 'ok', decision: 'deny', reason: `deny rule ${rule.id}`, rule, ...decision };

  // Hard safety gates run before any allow rule. A saved allow rule must never
  // unlock plan mode or a read-only sandbox — deny wins over allow.
  if (mode === 'plan' && (EDIT_TOOLS.has(tool) || tool === 'bash')) {
    return { status: 'ok', decision: 'deny', reason: 'plan mode is read-only', ...decision };
  }
  if (ctx.settings().get('sandbox', 'workspace') === 'read-only' && (EDIT_TOOLS.has(tool) || tool === 'bash')) {
    return { status: 'ok', decision: 'deny', reason: 'read-only sandbox', ...decision };
  }

  if (rule && rule.action === 'allow') return { status: 'ok', decision: 'allow', reason: `allow rule ${rule.id}`, rule, ...decision };
  // An explicit ask rule narrows broader modes (including bypass) rather than
  // being silently overridden by them.
  if (rule && rule.action === 'ask') return { status: 'ok', decision: 'ask', reason: `ask rule ${rule.id}`, rule, ...decision };
  if (mode === 'bypass') return { status: 'ok', decision: 'allow', reason: 'bypass mode', ...decision };
  if (mode === 'accept-edits' && EDIT_TOOLS.has(tool)) return { status: 'ok', decision: 'allow', reason: 'accept-edits auto-approves file edits', ...decision };
  if (mode === 'auto') {
    const risky = tool === 'bash' && RISKY.test(String(call.command || '')) || tool === 'bash' && /rm\s/.test(String(call.command || ''));
    return risky
      ? { status: 'ok', decision: 'ask', reason: 'auto classifier flagged a risky command', ...decision }
      : { status: 'ok', decision: 'allow', reason: 'auto classifier approved', ...decision };
  }
  return { status: 'ok', decision: 'ask', reason: `${mode} mode requires approval`, ...decision };
}

async function requirePerm(ctx, args = {}) {
  const checked = checkPerm(ctx, args);
  if (checked.decision !== 'ask') return checked;
  if (!ctx.features.has('F041')) return { ...checked, decision: 'deny', reason: 'no approval dialog available' };
  return ctx.invoke('F041', 'askApproval', { tool: args.tool, args: args.args, reason: checked.reason, timeoutMs: args.timeoutMs });
}

module.exports = {
  id: 'F039',
  name: 'Permission modes',
  part: 2,
  description: 'Gates tools by ask/accept-edits/plan/bypass/auto and the active sandbox level.',
  functions: ['setMode', 'checkPerm'],
  actions: { setMode, checkPerm, getMode, requirePerm },
  async selftest(ctx) {
    let askRule = null;
    if (ctx.features.has('F040')) {
      const rules = ctx.features.get('F040').actions;
      rules.saveRule(ctx, { tool: 'bash', pattern: 'echo', action: 'ask' });
      askRule = checkPerm(ctx, { mode: 'bypass', tool: 'bash', args: { command: 'echo hi' } }).decision;
      rules.clearRules(ctx);
    }
    const results = {
      askWrite: checkPerm(ctx, { mode: 'ask', tool: 'write', args: {} }).decision,
      planWrite: checkPerm(ctx, { mode: 'plan', tool: 'write', args: {} }).decision,
      acceptEdit: checkPerm(ctx, { mode: 'accept-edits', tool: 'edit', args: {} }).decision,
      bypass: checkPerm(ctx, { mode: 'bypass', tool: 'bash', args: { command: 'rm -rf /' } }).decision,
      autoRead: checkPerm(ctx, { mode: 'auto', tool: 'read', args: {} }).decision,
      autoRisky: checkPerm(ctx, { mode: 'auto', tool: 'bash', args: { command: 'rm -rf build' } }).decision,
    };
    return { ok: results.askWrite === 'ask' && results.planWrite === 'deny' && results.acceptEdit === 'allow' && results.bypass === 'allow' && results.autoRead === 'allow' && results.autoRisky === 'ask' && (askRule === null || askRule === 'ask'), detail: JSON.stringify({ ...results, askRule }) };
  },
};