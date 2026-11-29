'use strict';
// F096 Cross-session messages: Code sessions can leave a message for another
// Code session with `@session-name text`. The message waits in a small local
// queue and is folded into the target session the next time it is opened, so
// parallel threads can hand work to each other without sharing a live session.

function queues(ctx) {
  const store = ctx.store('sessionMessages');
  const value = store.get('queues', {});
  return value && typeof value === 'object' ? value : {};
}

function persist(ctx, value) {
  ctx.store('sessionMessages').set('queues', value);
}

function clean(value, max = 4000) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function send(ctx, args = {}) {
  const from = clean(args.from, 120);
  const to = clean(args.to, 120);
  const text = clean(args.text);
  if (!from) return { status: 'error', code: 'EFROM', detail: 'A sending session is required' };
  if (!to) return { status: 'error', code: 'ETO', detail: 'A target session is required' };
  if (!text) return { status: 'error', code: 'EEMPTY', detail: 'A message is required' };
  if (from === to) return { status: 'error', code: 'ESELF', detail: 'A session cannot message itself' };
  const all = queues(ctx);
  const queue = Array.isArray(all[to]) ? all[to] : [];
  const message = {
    id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    from,
    fromName: clean(args.fromName, 120) || from,
    to,
    text,
    at: Date.now(),
  };
  queue.push(message);
  // Bound a queue so a misbehaving loop cannot grow the settings file forever.
  all[to] = queue.slice(-50);
  persist(ctx, all);
  ctx.emit('session:message', { from, to, id: message.id });
  return { status: 'ok', message, queued: all[to].length };
}

function pending(ctx, args = {}) {
  const to = clean(args.sessionId || args.to, 120);
  if (!to) return { status: 'error', code: 'ETO', detail: 'A session is required' };
  const queue = queues(ctx)[to];
  return { status: 'ok', sessionId: to, messages: Array.isArray(queue) ? queue.slice() : [], count: Array.isArray(queue) ? queue.length : 0 };
}

/* Return and clear the target session's queue. The renderer folds these into
 * the transcript before the next turn, so they behave like a message that
 * arrived while the session was closed. */
function drain(ctx, args = {}) {
  const to = clean(args.sessionId || args.to, 120);
  if (!to) return { status: 'error', code: 'ETO', detail: 'A session is required' };
  const all = queues(ctx);
  const messages = Array.isArray(all[to]) ? all[to].slice() : [];
  if (Object.prototype.hasOwnProperty.call(all, to)) {
    delete all[to];
    persist(ctx, all);
  }
  return { status: 'ok', sessionId: to, messages, count: messages.length };
}

function list(ctx) {
  const all = queues(ctx);
  return {
    status: 'ok',
    queues: Object.entries(all).map(([sessionId, messages]) => ({
      sessionId,
      count: Array.isArray(messages) ? messages.length : 0,
      messages: Array.isArray(messages) ? messages.slice() : [],
    })),
  };
}

module.exports = {
  id: 'F096',
  name: 'Cross-session messages',
  part: 3,
  description: 'Queues @session-name messages between Code sessions and folds them into the target transcript when it opens.',
  functions: ['send', 'pending', 'drain'],
  actions: { send, pending, drain, list },
  async selftest(ctx) {
    // Start from a clean queue so repeated runs are deterministic.
    persist(ctx, {});
    const sent = send(ctx, { from: 'alpha', to: 'beta', text: 'please run the checks' });
    const second = send(ctx, { from: 'alpha', to: 'beta', text: 'and send the diff' });
    const waiting = pending(ctx, { sessionId: 'beta' });
    const self = send(ctx, { from: 'beta', to: 'beta', text: 'nope' });
    const drained = drain(ctx, { sessionId: 'beta' });
    const after = pending(ctx, { sessionId: 'beta' });
    const ok = sent.status === 'ok'
      && second.queued === 2
      && waiting.count === 2
      && waiting.messages[0].text.includes('checks')
      && self.code === 'ESELF'
      && drained.count === 2
      && after.count === 0;
    return { ok, detail: `queued=${waiting.count} drained=${drained.count} self=${self.code}` };
  },
};