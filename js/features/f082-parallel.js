'use strict';
// F082 Parallel tools: run independent tool calls concurrently with a concurrency cap.
async function runParallel(ctx, args = {}) {
  const calls = Array.isArray(args.calls) ? args.calls : [];
  const limit = Math.max(1, Number(args.concurrency || args.limit || calls.length || 1));
  const started = Date.now();
  const results = new Array(calls.length);
  let cursor = 0;
  let peak = 0;
  let active = 0;

  async function worker() {
    while (cursor < calls.length) {
      const index = cursor++;
      const call = calls[index] || {};
      active++;
      peak = Math.max(peak, active);
      const callStart = Date.now();
      try {
        const value = typeof call.run === 'function' ? await call.run(ctx, call.args || {}) : await execute(ctx, call);
        results[index] = { status: 'ok', name: call.name || call.tool || `call-${index}`, ms: Date.now() - callStart, value };
      } catch (error) {
        results[index] = { status: 'error', name: call.name || call.tool || `call-${index}`, ms: Date.now() - callStart, error: error.message };
      } finally {
        active--;
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, calls.length || 1) }, () => worker()));
  const elapsedMs = Date.now() - started;
  const failed = results.filter((r) => r.status === 'error');
  const sequentialMs = results.reduce((n, r) => n + (r.ms || 0), 0);
  return {
    status: failed.length ? 'partial' : 'ok',
    results,
    ok: results.filter((r) => r.status === 'ok').length,
    failed: failed.length,
    concurrency: limit,
    peakConcurrency: peak,
    elapsedMs,
    sequentialMs,
    speedup: elapsedMs ? Math.round((sequentialMs / elapsedMs) * 100) / 100 : 1,
  };
}

async function execute(ctx, call) {
  if (typeof call.action === 'string' && ctx.features.has(call.feature)) return ctx.invoke(call.feature, call.action, call.args || {});
  if (typeof call.fn === 'function') return call.fn();
  return { status: 'skipped', detail: 'call has no run function' };
}

function batchTools(ctx, args = {}) {
  const calls = (args.calls || []).map((call, index) => ({ ...call, name: call.name || call.tool || `tool-${index}` }));
  return runParallel(ctx, { ...args, calls });
}

module.exports = {
  id: 'F082',
  name: 'Parallel tools',
  part: 3,
  description: 'Promise-based concurrent tool execution with a concurrency cap, timing and speedup stats.',
  functions: ['runParallel'],
  actions: { runParallel, batchTools, execute },
  async selftest(ctx) {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const started = Date.now();
    const result = await runParallel(ctx, {
      concurrency: 4,
      calls: [
        { name: 'sleep-a', run: async () => { await sleep(120); return 'a'; } },
        { name: 'sleep-b', run: async () => { await sleep(120); return 'b'; } },
        { name: 'fail', run: async () => { throw new Error('boom'); } },
      ],
    });
    const wall = Date.now() - started;
    const both = result.results.filter((r) => r.status === 'ok');
    const failed = result.results.find((r) => r.status === 'error');
    return {
      ok: both.length === 2 && failed && failed.error === 'boom' && wall < 220 && result.peakConcurrency >= 2 && result.elapsedMs < 220,
      detail: `wall=${wall}ms elapsed=${result.elapsedMs}ms sequential=${result.sequentialMs}ms peak=${result.peakConcurrency} ok=${result.ok} failed=${result.failed}`,
    };
  },
};