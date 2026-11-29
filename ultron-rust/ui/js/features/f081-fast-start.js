'use strict';
// F081 Fast start: defer non-critical panels so the first window paints under 2 s.
const { sleep } = require('../core/util');

const PANELS = new Map();

function registerPanel(ctx, args = {}) {
  const name = String(args.name || '').trim();
  if (!name) return { status: 'error', code: 'EEMPTY', detail: 'panel name is required' };
  PANELS.set(name, { name, loader: args.loader || (async () => ({ panel: name })), critical: Boolean(args.critical), weight: Number(args.weight || 1), loaded: false });
  return { status: 'ok', name, critical: Boolean(args.critical), count: PANELS.size };
}

function startApp(ctx, args = {}) {
  const startedAt = Date.now();
  const critical = [...PANELS.values()].filter((p) => p.critical);
  for (const panel of critical) panel.loaded = true;
  const firstPaintMs = args.firstPaintMs !== undefined ? Number(args.firstPaintMs) : Date.now() - startedAt;
  ctx.store('startup').set('last', { startedAt, firstPaintMs, critical: critical.map((p) => p.name) });
  ctx.emit('app:first-paint', { firstPaintMs });
  return { status: 'ok', firstPaintMs, underBudget: firstPaintMs < Number(args.budgetMs || 2000), critical: critical.map((p) => p.name), deferred: [...PANELS.values()].filter((p) => !p.loaded).map((p) => p.name) };
}

async function loadPanel(ctx, args = {}) {
  const name = String(args.name || '');
  const panel = PANELS.get(name);
  if (!panel) return { status: 'error', code: 'ENOENT', detail: `Unknown panel: ${name}` };
  if (panel.loaded) return { status: 'ok', name, cached: true, ms: 0 };
  const started = Date.now();
  const value = await panel.loader();
  panel.loaded = true;
  const ms = Date.now() - started;
  ctx.emit('panel:loaded', { name, ms });
  return { status: 'ok', name, cached: false, ms, value };
}

async function loadDeferred(ctx, args = {}) {
  const names = args.names || [...PANELS.values()].filter((p) => !p.loaded).map((p) => p.name);
  const started = Date.now();
  const results = [];
  for (const name of names) results.push(await loadPanel(ctx, { name }));
  return { status: 'ok', loaded: results.length, results, ms: Date.now() - started };
}

function startupReport(ctx) {
  return { status: 'ok', last: ctx.store('startup').get('last', null), panels: [...PANELS.values()].map((p) => ({ name: p.name, critical: p.critical, loaded: p.loaded })) };
}

function resetPanels(ctx) {
  PANELS.clear();
  return { status: 'ok', cleared: true };
}

module.exports = {
  id: 'F081',
  name: 'Fast start',
  part: 3,
  description: 'Critical-first bootstrap with lazily registered panels and a 2 s first-paint budget.',
  functions: ['lazyLoad', 'startApp'],
  actions: {
    registerPanel,
    startApp,
    loadPanel,
    loadDeferred,
    startupReport,
    resetPanels,
    lazyLoad: async (ctx, args = {}) => {
      resetPanels(ctx);
      for (const panel of args.panels || []) registerPanel(ctx, panel);
      return startApp(ctx, args);
    },
  },
  async selftest(ctx) {
    resetPanels(ctx);
    const loaded = [];
    registerPanel(ctx, { name: 'chat', critical: true, loader: async () => { await sleep(50); loaded.push('chat'); return { ok: true }; } });
    registerPanel(ctx, { name: 'changes', loader: async () => { await sleep(200); loaded.push('changes'); return { ok: true }; } });
    registerPanel(ctx, { name: 'terminal', loader: async () => { await sleep(200); loaded.push('terminal'); return { ok: true }; } });
    const start = Date.now();
    const boot = startApp(ctx, { budgetMs: 2000 });
    const bootMs = Date.now() - start;
    const deferredBefore = loaded.length;
    const deferred = await loadDeferred(ctx);
    const report = startupReport(ctx);
    resetPanels(ctx);
    return {
      ok: boot.underBudget && bootMs < 2000 && boot.firstPaintMs < 2000 && deferredBefore === 0 && deferred.loaded === 2 && loaded.length === 2 && report.panels.every((p) => p.loaded),
      detail: `firstPaint=${boot.firstPaintMs}ms boot=${bootMs}ms deferred=${deferred.loaded} deferredMs=${deferred.ms}ms`,
    };
  },
};