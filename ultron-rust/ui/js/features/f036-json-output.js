'use strict';
// F036 JSON output modes: stable machine-readable result and event-stream encoders.
function emitJson(ctx, args = {}) {
  const result = args.result === undefined ? null : args.result;
  const envelope = {
    type: 'result',
    subtype: args.subtype || 'success',
    is_error: Boolean(args.isError),
    result: typeof result === 'string' ? result : JSON.stringify(result),
    data: result,
    turns: args.turns || 0,
    usage: args.usage || null,
    session_id: args.sessionId || null,
    duration_ms: args.durationMs || 0,
    timestamp: new Date().toISOString(),
  };
  return { status: 'ok', json: JSON.stringify(envelope), envelope };
}

function emitStream(ctx, args = {}) {
  const events = Array.isArray(args.events) ? args.events : [];
  const lines = events.map((event) => JSON.stringify({ type: event.type || 'event', ...event, timestamp: event.timestamp || new Date().toISOString() }));
  return { status: 'ok', lines, count: lines.length, text: lines.join('\n') };
}

function parseStreamOutput(ctx, args = {}) {
  const events = [];
  for (const line of String(args.text || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try { events.push(JSON.parse(trimmed)); } catch { events.push({ type: 'text', text: trimmed }); }
  }
  return { status: 'ok', events, count: events.length };
}

module.exports = {
  id: 'F036',
  name: 'JSON output modes',
  part: 1,
  description: '--output-format json/stream-json encoders plus a tolerant stream parser.',
  functions: ['emitJson', 'emitStream'],
  actions: { emitJson, emitStream, parseStreamOutput },
  async selftest(ctx) {
    const one = emitJson(ctx, { result: 'hello', turns: 1, usage: { inputTokens: 3 } });
    const parsed = JSON.parse(one.json);
    const stream = emitStream(ctx, { events: [{ type: 'assistant', content: 'a' }, { type: 'tool', name: 'read' }] });
    const round = parseStreamOutput(ctx, { text: stream.text });
    return { ok: parsed.type === 'result' && parsed.result === 'hello' && stream.count === 2 && round.count === 2, detail: `jsonResult=${parsed.result} streamEvents=${round.count}` };
  },
};