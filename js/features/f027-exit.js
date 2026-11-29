'use strict';
// F027 Plan-mode exit tool: present a plan and wait for approval before writes unlock.
const { id } = require('../core/util');

const plans = new Map();

function toolExitPlan(ctx, args = {}) {
  const plan = String(args.plan || args.content || '');
  if (!plan) return { status: 'error', code: 'EEMPTY', detail: 'plan is required' };
  const planId = args.planId || id('plan');
  plans.set(planId, { planId, plan, status: 'pending', createdAt: Date.now() });
  ctx.settings().set('mode', 'plan');
  ctx.emit('plan:request', { planId, plan, actions: args.actions || [] });
  return { status: 'pending-approval', planId, plan, mode: 'plan' };
}

function approvePlan(ctx, args = {}) {
  const entry = plans.get(args.planId);
  if (!entry) return { status: 'error', code: 'ENOENT', detail: `Unknown plan ${args.planId}` };
  entry.status = args.approved === false ? 'rejected' : 'approved';
  if (entry.status === 'approved') ctx.settings().set('mode', args.nextMode || 'accept-edits');
  ctx.emit('plan:resolved', { planId: entry.planId, status: entry.status });
  return { status: entry.status, planId: entry.planId, mode: ctx.settings().get('mode', 'ask') };
}

function getPlan(ctx, args = {}) {
  const entry = plans.get(args.planId);
  if (!entry) return { status: 'error', code: 'ENOENT', detail: 'Unknown plan' };
  return { status: 'ok', ...entry };
}

module.exports = {
  id: 'F027',
  name: 'Plan-mode exit tool',
  part: 1,
  description: 'Shows a plan card, waits for approval and switches permission mode on approval.',
  functions: ['toolExitPlan'],
  actions: { toolExitPlan, approvePlan, getPlan },
  async selftest(ctx) {
    const plan = toolExitPlan(ctx, { plan: '1. read\n2. edit\n3. test' });
    const pendingMode = ctx.settings().get('mode');
    const approved = approvePlan(ctx, { planId: plan.planId });
    const result = getPlan(ctx, { planId: plan.planId });
    ctx.settings().set('mode', 'ask');
    return { ok: plan.status === 'pending-approval' && pendingMode === 'plan' && approved.status === 'approved' && result.status === 'approved', detail: `modeWhilePending=${pendingMode} after=${approved.mode}` };
  },
};