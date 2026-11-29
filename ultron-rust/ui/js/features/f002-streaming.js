'use strict';
// F002 Streaming output: split a reply into chunks and push each delta to the UI immediately.
const { sleep } = require('../core/util');

async function streamTokens(ctx, args = {}) {
  const text = String(args.text || '');
  const size = Math.max(1, Number(args.chunkSize || 12));
  const delay = Math.max(0, Number(args.delayMs || 0));
  const started = Date.now();
  const chunks = [];
  let firstChunkMs = null;

  for (let i = 0; i < text.length; i += size) {
    const chunk = text.slice(i, i + size);
    chunks.push(chunk);
    if (firstChunkMs === null) firstChunkMs = Date.now() - started;
    ctx.emit('stream:chunk', { chunk, index: chunks.length - 1, fullText: text });
    if (delay) await sleep(delay);
  }
  const elapsedMs = Date.now() - started;
  ctx.emit('stream:end', { fullText: text, chunks: chunks.length, elapsedMs });
  return { status: 'streamed', chunks, text: chunks.join(''), firstChunkMs: firstChunkMs || 0, elapsedMs };
}

function renderDelta(state, chunk) {
  const next = { text: (state && state.text ? state.text : '') + String(chunk || '') };
  return next;
}

async function streamReply(ctx, args = {}) {
  const result = await streamTokens(ctx, args);
  let state = { text: '' };
  for (const chunk of result.chunks) state = renderDelta(state, chunk);
  return { status: 'rendered', text: state.text, chunks: result.chunks.length, firstChunkMs: result.firstChunkMs };
}

module.exports = {
  id: 'F002',
  name: 'Streaming output',
  part: 1,
  description: 'Chunked token streaming with first-paint latency measurement.',
  functions: ['streamTokens', 'renderDelta'],
  actions: { streamTokens, renderDelta, streamReply },
  async selftest(ctx) {
    const words = Array.from({ length: 50 }, (_, i) => `w${i}`).join(' ');
    const chunks = [];
    const off = ctx.events.on('stream:chunk', (p) => chunks.push(p));
    const result = await streamTokens(ctx, { text: words, chunkSize: 8 });
    off();
    return {
      ok: result.text === words && chunks.length === result.chunks.length && result.firstChunkMs < 100,
      detail: `chunks=${result.chunks.length} firstPaint=${result.firstChunkMs}ms exact=${result.text === words}`,
    };
  },
};