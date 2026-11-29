'use strict';
// F009 Context management: estimate tokens and compact old turns when near the limit.
const { tokenize } = require('../core/util');

function countTokens(ctx, args = {}) {
  const text = typeof args === 'string' ? args : args.text || args.messages || '';
  const serialized = typeof text === 'string' ? text : JSON.stringify(text);
  const tokens = tokenize(serialized);
  return { status: 'ok', tokens, chars: serialized.length };
}

function summarize(messages) {
  const userTurns = messages.filter((m) => m.role === 'user').length;
  const assistantTurns = messages.filter((m) => m.role === 'assistant').length;
  const topics = messages
    .filter((m) => m.role === 'user')
    .slice(0, 5)
    .map((m) => String(m.content || '').slice(0, 80).replace(/\s+/g, ' '));
  return {
    role: 'system',
    content: `[compacted] ${userTurns} user turns and ${assistantTurns} assistant turns. Earlier topics: ${topics.join(' | ') || 'none'}`,
  };
}

async function compactHistory(ctx, args = {}) {
  const messages = Array.isArray(args.messages) ? args.messages : [];
  const maxTokens = Number(args.maxTokens || 4000);
  const keepRecent = Math.max(2, Number(args.keepRecent || 6));
  const before = tokenize(JSON.stringify(messages));
  if (before <= maxTokens) return { status: 'unchanged', messages, before, after: before, compacted: false };

  let cut = Math.max(0, messages.length - keepRecent);
  // Never cut inside a tool call/result pair: move cut forward to a user boundary.
  while (cut < messages.length && messages[cut].role === 'tool') cut++;
  const head = messages.slice(0, cut);
  const tail = messages.slice(cut);

  let summary;
  if (typeof args.callModel === 'function') {
    // Opencode-style: ask the model to summarize older turns into a useful
    // narrative instead of a deterministic count. If the model call fails,
    // fall back to the deterministic summary so compaction never breaks.
    try {
      const summaryMessages = [
        { role: 'system', content: 'Summarize the conversation below into a concise, useful summary. Capture what the user asked for, key decisions and conclusions, important files or technical details, and what remains open. Keep it under 200 words. Output only the summary text, no preamble.' },
        ...head,
      ];
      const result = await args.callModel({ messages: summaryMessages, tools: [] });
      summary = result && typeof result.content === 'string' ? result.content : String(result);
    } catch {
      summary = summarize(head);
    }
  } else {
    summary = summarize(head);
  }

  let compacted = [{ role: 'system', content: `[compacted] ${summary}` }, ...tail];

  let after = tokenize(JSON.stringify(compacted));
  while (after > maxTokens && compacted.length > 2) {
    compacted = [compacted[0], ...compacted.slice(2)];
    after = tokenize(JSON.stringify(compacted));
  }
  ctx.emit('context:compacted', { before, after, removed: head.length });
  return { status: 'compacted', messages: compacted, before, after, removed: head.length, compacted: true };
}

function usage(ctx, args = {}) {
  const maxTokens = Number(args.maxTokens || 4000);
  const tokens = tokenize(JSON.stringify(args.messages || []));
  return { status: 'ok', tokens, maxTokens, percent: Math.round((tokens / maxTokens) * 100) };
}

module.exports = {
  id: 'F009',
  name: 'Context management',
  part: 1,
  description: 'Token estimation and deterministic history compaction that keeps recent turns.',
  functions: ['countTokens', 'compactHistory'],
  actions: { countTokens, compactHistory, usage },
  async selftest(ctx) {
    const long = [];
    for (let i = 0; i < 40; i++) long.push({ role: i % 2 ? 'assistant' : 'user', content: `turn ${i} ` + 'x'.repeat(200) });
    const result = await compactHistory(ctx, { messages: long, maxTokens: 800, keepRecent: 6 });
    const lastKept = result.messages[result.messages.length - 1].content.includes('turn 39');
    return { ok: result.compacted && result.after < result.before && lastKept, detail: `before=${result.before} after=${result.after} lastKept=${lastKept}` };
  },
};