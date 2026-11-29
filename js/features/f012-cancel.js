'use strict';
// F012 Cancel turn: abort an in-flight model stream or tool loop at once.
const { id } = require('../core/util');

const turns = new Map();
// Finished turns are remembered briefly so isCancelled() can tell a completed
// turn (false) from a cancelled one (true) instead of treating both as cancelled.
const finished = new Map();
const FINISHED_TTL = 5 * 60 * 1000;

function remember(turnId, cancelled) {
  finished.set(turnId, { cancelled, at: Date.now() });
  if (finished.size > 500) {
    const cutoff = Date.now() - FINISHED_TTL;
    for (const [key, value] of finished) if (value.at < cutoff) finished.delete(key);
  }
}

function createTurn(ctx, args = {}) {
  const turnId = args.turnId || id('turn');
  const controller = new AbortController();
  turns.set(turnId, { controller, startedAt: Date.now(), cancelled: false });
  ctx.emit('turn:started', { turnId });
  return { status: 'started', turnId, signal: controller.signal };
}

function abortTurn(ctx, args = {}) {
  const turnId = args.turnId;
  const turn = turns.get(turnId);
  if (!turn) return { status: 'not-found', turnId };
  turn.cancelled = true;
  turn.controller.abort();
  turns.delete(turnId);
  remember(turnId, true);
  ctx.emit('turn:cancelled', { turnId });
  return { status: 'cancelled', turnId, elapsedMs: Date.now() - turn.startedAt };
}

function isCancelled(ctx, args = {}) {
  const record = finished.get(args.turnId);
  return { status: 'ok', turnId: args.turnId, cancelled: Boolean(record && record.cancelled), known: Boolean(record) || turns.has(args.turnId) };
}

async function runCancellable(ctx, args = {}) {
  const created = createTurn(ctx, args);
  const signal = created.signal;
  const steps = Math.max(1, Number(args.steps || 20));
  const delayMs = Math.max(1, Number(args.delayMs || 10));
  const values = [];
  for (let i = 0; i < steps; i++) {
    if (signal.aborted) return { status: 'cancelled', turnId: created.turnId, steps: i, values };
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    values.push(i);
    ctx.emit('turn:progress', { turnId: created.turnId, step: i });
  }
  turns.delete(created.turnId);
  remember(created.turnId, false);
  return { status: 'completed', turnId: created.turnId, steps, values };
}

module.exports = {
  id: 'F012',
  name: 'Cancel turn',
  part: 1,
  description: 'AbortController-backed cancellation for streaming and tool execution.',
  functions: ['abortTurn'],
  actions: { createTurn, abortTurn, isCancelled, runCancellable },
  async selftest(ctx) {
    const promise = runCancellable(ctx, { steps: 50, delayMs: 10 });
    await new Promise((r) => setTimeout(r, 25));
    const active = [...turns.keys()][0];
    const aborted = abortTurn(ctx, { turnId: active });
    const result = await promise;
    return { ok: aborted.status === 'cancelled' && result.status === 'cancelled' && result.steps < 50, detail: `stoppedAfter=${result.steps} steps` };
  },
};