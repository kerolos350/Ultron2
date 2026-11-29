'use strict';
// F010 Token and cost counter: sum usage per model and expose session totals.
const PRICING = {
  'gemini-2.5-pro': { in: 1.25, out: 10 },
  'gemini-2.5-flash': { in: 0.3, out: 2.5 },
  'anthropic/claude-3.5-sonnet': { in: 3, out: 15 },
  'openrouter/auto': { in: 1, out: 3 },
  'nvidia/llama-3.1-nemotron-70b-instruct': { in: 0.2, out: 0.6 },
  'ultron-local': { in: 0, out: 0 },
  default: { in: 3, out: 15 },
};

function priceFor(model) {
  return PRICING[model] || PRICING.default;
}

function trackUsage(ctx, args = {}) {
  const model = args.model || ctx.settings().get('model', 'ultron-local');
  const count = (value) => { const n = Number(value); return Number.isFinite(n) ? Math.max(0, n) : 0; };
  const inputTokens = count(args.inputTokens);
  const outputTokens = count(args.outputTokens);
  const price = priceFor(model);
  const cost = (inputTokens / 1e6) * price.in + (outputTokens / 1e6) * price.out;
  const store = ctx.store('usage');
  const stats = store.get('stats', { inputTokens: 0, outputTokens: 0, cost: 0, turns: 0, byModel: {} });
  stats.byModel = stats.byModel || {};
  stats.inputTokens += inputTokens;
  stats.outputTokens += outputTokens;
  stats.cost += cost;
  stats.turns += 1;
  const per = stats.byModel[model] || { inputTokens: 0, outputTokens: 0, cost: 0, turns: 0 };
  per.inputTokens += inputTokens;
  per.outputTokens += outputTokens;
  per.cost += cost;
  per.turns += 1;
  stats.byModel[model] = per;
  store.set('stats', stats);
  ctx.emit('usage:updated', stats);
  return { status: 'ok', model, inputTokens, outputTokens, cost, stats: { ...stats } };
}

function getUsage(ctx) {
  return { status: 'ok', stats: ctx.store('usage').get('stats', { inputTokens: 0, outputTokens: 0, cost: 0, turns: 0, byModel: {} }) };
}

function resetUsage(ctx) {
  ctx.store('usage').set('stats', { inputTokens: 0, outputTokens: 0, cost: 0, turns: 0, byModel: {} });
  return { status: 'reset' };
}

function formatCost(ctx) {
  const { stats } = getUsage(ctx);
  const tokens = (Number(stats.inputTokens) || 0) + (Number(stats.outputTokens) || 0);
  const cost = Number(stats.cost) || 0;
  const turns = Number(stats.turns) || 0;
  return { status: 'ok', text: `${tokens} tokens · $${cost.toFixed(4)} · ${turns} turns` };
}

module.exports = {
  id: 'F010',
  name: 'Token and cost counter',
  part: 1,
  description: 'Per-model token accounting and cost estimate shown in the footer.',
  functions: ['trackUsage'],
  actions: { trackUsage, getUsage, resetUsage, formatCost },
  async selftest(ctx) {
    resetUsage(ctx);
    trackUsage(ctx, { model: 'gemini-2.5-pro', inputTokens: 100, outputTokens: 50 });
    trackUsage(ctx, { model: 'gemini-2.5-pro', inputTokens: 10, outputTokens: 5 });
    const { stats } = getUsage(ctx);
    return { ok: stats.inputTokens === 110 && stats.outputTokens === 55 && stats.turns === 2 && stats.cost > 0, detail: `in=${stats.inputTokens} out=${stats.outputTokens} cost=${stats.cost}` };
  },
};