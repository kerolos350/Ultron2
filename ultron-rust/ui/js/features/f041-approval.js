'use strict';
// F041 Approval dialog: pause a tool, show allow-once / always / deny, persist "always".
const { id } = require('../core/util');

const pending = new Map();

function askApproval(ctx, args = {}) {
  const requestId = args.requestId || id('approve');
  const tool = String(args.tool || '');
  const payload = { requestId, tool, args: args.args || {}, reason: args.reason || 'Tool requires approval', choices: ['allow-once', 'always', 'deny'] };
  ctx.emit('approval:request', payload);
  if (args.autoApprove) return Promise.resolve({ status: 'approved', requestId, tool, decision: 'allow-once', auto: true });

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      resolve({ status: 'timeout', requestId, tool, decision: 'deny', reason: 'approval timed out' });
    }, Math.max(100, Number(args.timeoutMs || 120000)));
    pending.set(requestId, { resolve, timer, payload });
  });
}

function resolveApproval(ctx, args = {}) {
  const entry = pending.get(args.requestId);
  if (!entry) return { status: 'error', code: 'ENOENT', detail: `No approval request ${args.requestId}` };
  clearTimeout(entry.timer);
  pending.delete(args.requestId);
  const decision = args.decision || (args.approved === false ? 'deny' : 'allow-once');
  if (decision === 'always' && ctx.features.has('F040')) {
    ctx.features.get('F040').actions.saveRule(ctx, { tool: entry.payload.tool, action: 'allow', note: `always allowed via approval ${args.requestId}` });
  }
  const result = { status: decision === 'deny' ? 'denied' : 'approved', requestId: args.requestId, tool: entry.payload.tool, decision };
  ctx.emit('approval:resolved', result);
  entry.resolve(result);
  return { status: 'ok', ...result };
}

function pendingApprovals() {
  return { status: 'ok', requests: [...pending.values()].map((p) => p.payload) };
}

function clearApprovals(ctx) {
  for (const { resolve, timer, payload } of pending.values()) {
    clearTimeout(timer);
    resolve({ status: 'denied', requestId: payload.requestId, tool: payload.tool, decision: 'deny' });
  }
  pending.clear();
  return { status: 'cleared' };
}

module.exports = {
  id: 'F041',
  name: 'Approval dialog',
  part: 2,
  description: 'Approve-once / always / deny dialog that pauses tool execution and can persist rules.',
  functions: ['askApproval'],
  actions: { askApproval, resolveApproval, pendingApprovals, clearApprovals },
  async selftest(ctx) {
    if (ctx.features.has('F040')) ctx.features.get('F040').actions.clearRules(ctx);
    const promise = askApproval(ctx, { tool: 'write', args: { path: 'x' }, timeoutMs: 1000 });
    const pendingList = pendingApprovals();
    const req = pendingList.requests[0];
    resolveApproval(ctx, { requestId: req.requestId, decision: 'always' });
    const result = await promise;
    const rules = ctx.features.has('F040') ? ctx.features.get('F040').actions.listRules(ctx).rules : [];
    if (ctx.features.has('F040')) ctx.features.get('F040').actions.clearRules(ctx);
    return { ok: result.status === 'approved' && result.decision === 'always' && rules.some((r) => r.tool === 'write'), detail: `decision=${result.decision} persistedRules=${rules.length}` };
  },
};