'use strict';
// Ultron — token usage ledger (shell side).
//
// F010 tracks aggregate input/output/cost per model but has no cached-token
// field and no per-turn request count. This module records a per-turn ledger
// so the Usage dashboard can show:
//   total requests, input tokens, cached tokens, output tokens, est. cost,
//   per-provider and per-model usage.
//
// Persistence uses localStorage (renderer-side shell state); the F010 feature
// store remains the source of truth for model cost. This module is pure shell
// code and never touches Electron APIs directly.

(function () {
  const STORE_KEY = 'ultron.usage.v1';

  const PRICING = {
    'gemini-2.5-pro': { in: 1.25, out: 10, cached: 0.625 },
    'gemini-2.5-flash': { in: 0.3, out: 2.5, cached: 0.15 },
    'anthropic/claude-3.5-sonnet': { in: 3, out: 15, cached: 1.5 },
    'openrouter/auto': { in: 1, out: 3, cached: 0.5 },
    'nvidia/llama-3.1-nemotron-70b-instruct': { in: 0.2, out: 0.6, cached: 0.1 },
    'ultron-local': { in: 0, out: 0, cached: 0 },
    default: { in: 3, out: 15, cached: 1.5 },
  };

  function priceFor(model) {
    return PRICING[model] || PRICING.default;
  }

  function providerFor(model) {
    if (!model) return 'local';
    if (model.indexOf('/') !== -1) return model.split('/')[0];
    if (model.indexOf(':') !== -1) return model.split(':')[0];
    if (model.startsWith('gemini')) return 'gemini';
    if (model.startsWith('openrouter')) return 'openrouter';
    if (model.startsWith('nvidia')) return 'nvidia';
    if (model === 'ultron-local') return 'local';
    return 'local';
  }

  function defaultTotals() {
    return {
      requests: 0,
      inputTokens: 0,
      cachedTokens: 0,
      outputTokens: 0,
      cost: 0,
      byProvider: {},
      byModel: {},
    };
  }

  function defaultRecord() {
    return { requests: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, cost: 0 };
  }

  function ensure(entry, def) {
    for (const k of Object.keys(def)) if (!(k in entry)) entry[k] = def[k];
    return entry;
  }

  function costFor(model, input, cached, output) {
    const p = priceFor(model);
    return ((input - cached) / 1e6) * p.in + (cached / 1e6) * p.cached + (output / 1e6) * p.out;
  }

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return { totals: defaultTotals(), ledger: [] };
      const parsed = JSON.parse(raw);
      return {
        totals: ensure(parsed.totals || defaultTotals(), defaultTotals()),
        ledger: Array.isArray(parsed.ledger) ? parsed.ledger : [],
      };
    } catch {
      return { totals: defaultTotals(), ledger: [] };
    }
  }

  function saveStore(store) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch {}
  }

  const UltronUsage = {
    record(args = {}) {
      const model = String(args.model || 'ultron-local');
      const inputTokens = Math.max(0, Number(args.inputTokens || 0));
      const cachedTokens = Math.max(0, Number(args.cachedTokens || 0));
      const outputTokens = Math.max(0, Number(args.outputTokens || 0));
      const cost = costFor(model, inputTokens, cachedTokens, outputTokens);
      const provider = providerFor(model);

      const store = loadStore();
      const totals = store.totals;
      totals.requests += 1;
      totals.inputTokens += inputTokens;
      totals.cachedTokens += cachedTokens;
      totals.outputTokens += outputTokens;
      totals.cost += cost;

      const p = ensure(totals.byProvider[provider] || {}, defaultRecord());
      p.requests += 1; p.inputTokens += inputTokens; p.cachedTokens += cachedTokens; p.outputTokens += outputTokens; p.cost += cost;
      totals.byProvider[provider] = p;

      const m = ensure(totals.byModel[model] || {}, defaultRecord());
      m.requests += 1; m.inputTokens += inputTokens; m.cachedTokens += cachedTokens; m.outputTokens += outputTokens; m.cost += cost;
      totals.byModel[model] = m;

      store.ledger.unshift({ at: Date.now(), model, provider, inputTokens, cachedTokens, outputTokens, cost });
      if (store.ledger.length > 500) store.ledger.length = 500;
      saveStore(store);
      return { status: 'ok', model, provider, inputTokens, cachedTokens, outputTokens, cost, totals };
    },

    getUsage() {
      const store = loadStore();
      return { status: 'ok', totals: store.totals, ledger: store.ledger };
    },

    reset() {
      saveStore({ totals: defaultTotals(), ledger: [] });
      return { status: 'reset' };
    },

    providerFor,
  };

  window.UltronUsage = UltronUsage;
})();