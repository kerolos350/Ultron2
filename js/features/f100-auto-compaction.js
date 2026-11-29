'use strict';
// F100 Chat auto-compaction: when a conversation grows past a token budget the
// older turns are replaced with a short deterministic summary before the next
// model call. The full transcript stays on disk and in the UI; only the context
// sent to the provider is compacted, which cuts input tokens and cost without
// losing the visible history.

const { tokenize } = require('../core/util');

const DEFAULTS = {
  enabled: true,
  maxTokens: 6000,
  keepRecent: 6,
};

function store(ctx) {
  return ctx.store('compaction');
}

function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

function readSettings(ctx) {
  const saved = store(ctx).get('settings', {}) || {};
  return {
    enabled: saved.enabled !== false,
    maxTokens: clampInt(saved.maxTokens, 500, 200000, DEFAULTS.maxTokens),
    keepRecent: clampInt(saved.keepRecent, 2, 50, DEFAULTS.keepRecent),
  };
}

function readStats(ctx) {
  const saved = store(ctx).get('stats', {}) || {};
  return {
    compactions: Math.max(0, Number(saved.compactions) || 0),
    beforeTokens: Math.max(0, Number(saved.beforeTokens) || 0),
    afterTokens: Math.max(0, Number(saved.afterTokens) || 0),
    lastSaved: Math.max(0, Number(saved.lastSaved) || 0),
  };
}

function status(ctx) {
  return {
    status: 'ok',
    ...readSettings(ctx),
    stats: readStats(ctx),
  };
}

function configure(ctx, args = {}) {
  const current = readSettings(ctx);
  const next = {
    enabled: args.enabled == null ? current.enabled : Boolean(args.enabled),
    maxTokens: args.maxTokens == null ? current.maxTokens : clampInt(args.maxTokens, 500, 200000, current.maxTokens),
    keepRecent: args.keepRecent == null ? current.keepRecent : clampInt(args.keepRecent, 2, 50, current.keepRecent),
  };
  store(ctx).set('settings', next);
  return { status: 'ok', ...next, stats: readStats(ctx) };
}

function resetStats(ctx) {
  store(ctx).set('stats', { compactions: 0, beforeTokens: 0, afterTokens: 0, lastSaved: 0 });
  return { status: 'ok', ...readSettings(ctx), stats: readStats(ctx) };
}

function estimate(ctx, args = {}) {
  const messages = Array.isArray(args.messages) ? args.messages : [];
  return { status: 'ok', tokens: tokenize(JSON.stringify(messages)), messages: messages.length };
}

/* Called right before a turn. Returns the message list to send, which is the
 * original list unless compaction actually saved tokens. */
async function maybeCompact(ctx, args = {}) {
  const settings = readSettings(ctx);
  const messages = Array.isArray(args.messages) ? args.messages : [];
  if (!settings.enabled) return { status: 'disabled', messages, before: tokenize(JSON.stringify(messages)), after: tokenize(JSON.stringify(messages)), compacted: false };
  if (messages.length <= settings.keepRecent + 2) return { status: 'unchanged', messages, before: 0, after: 0, compacted: false };

  const maxTokens = settings.maxTokens;
  const before = tokenize(JSON.stringify(messages));
  if (before <= maxTokens) return { status: 'unchanged', messages, before, after: before, compacted: false };

  const context = ctx.features.get('F009');
  if (!context) return { status: 'unavailable', messages, before, after: before, compacted: false };
  const result = await context.actions.compactHistory(ctx, {
    messages,
    maxTokens,
    keepRecent: settings.keepRecent,
  });
  if (!result || result.status !== 'compacted' || !Array.isArray(result.messages)) {
    return { status: 'unchanged', messages, before, after: before, compacted: false };
  }

  const saved = Math.max(0, result.before - result.after);
  const stats = readStats(ctx);
  store(ctx).set('stats', {
    compactions: stats.compactions + 1,
    beforeTokens: stats.beforeTokens + result.before,
    afterTokens: stats.afterTokens + result.after,
    lastSaved: saved,
  });
  return {
    status: 'compacted',
    messages: result.messages,
    before: result.before,
    after: result.after,
    removed: result.removed || 0,
    saved,
    compacted: true,
  };
}

module.exports = {
  id: 'F100',
  name: 'Chat auto-compaction',
  part: 3,
  description: 'Compacts older conversation turns into a short summary before a model call when the context passes a token budget, lowering input tokens and cost.',
  functions: ['status', 'configure', 'maybeCompact', 'estimate', 'resetStats'],
  actions: { status, configure, maybeCompact, estimate, resetStats },
  async selftest(ctx) {
    const previous = store(ctx).get('settings', null);
    const previousStats = store(ctx).get('stats', null);
    try {
      configure(ctx, { enabled: true, maxTokens: 800, keepRecent: 6 });
      const long = [];
      for (let i = 0; i < 40; i++) long.push({ role: i % 2 ? 'assistant' : 'user', content: `turn ${i} ` + 'y'.repeat(220) });
      const compacted = await maybeCompact(ctx, { messages: long });
      const keptLast = Array.isArray(compacted.messages) && String(compacted.messages[compacted.messages.length - 1].content).includes('turn 39');
      const fresh = await maybeCompact(ctx, { messages: long.slice(0, 3) });
      configure(ctx, { enabled: false });
      const disabled = await maybeCompact(ctx, { messages: long });
      const state = status(ctx);
      const ok = compacted.status === 'compacted'
        && compacted.after < compacted.before
        && compacted.saved > 0
        && keptLast
        && fresh.status !== 'compacted'
        && disabled.status === 'disabled'
        && state.stats.compactions >= 1;
      return { ok, detail: `before=${compacted.before} after=${compacted.after} saved=${compacted.saved} keptLast=${keptLast}` };
    } finally {
      if (previous == null) store(ctx).set('settings', undefined);
      else store(ctx).set('settings', previous);
      if (previousStats == null) store(ctx).set('stats', undefined);
      else store(ctx).set('stats', previousStats);
    }
  },
};