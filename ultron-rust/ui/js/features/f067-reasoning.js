'use strict';
// F067 Reasoning display: parse reasoning/thinking deltas and render a collapsible block.
function extractReasoning(delta) {
  if (!delta) return '';
  if (typeof delta === 'string') return '';
  const direct = String(
    delta.reasoning_content ||
      delta.reasoning ||
      (delta.delta && (delta.delta.reasoning_content || delta.delta.reasoning)) ||
      (delta.message && delta.message.reasoning) ||
      ''
  );
  if (direct) return direct;
  if (Array.isArray(delta.choices) && delta.choices.length) {
    const choice = delta.choices[0] || {};
    return extractReasoning(choice.delta || choice.message || {});
  }
  return '';
}

function extractText(delta) {
  if (!delta) return '';
  if (typeof delta === 'string') return delta;
  if (typeof delta.content === 'string') return delta.content;
  if (Array.isArray(delta.content)) return delta.content.map((part) => part.text || '').join('');
  if (delta.delta && typeof delta.delta.content === 'string') return delta.delta.content;
  if (delta.choices) return extractText(delta.choices[0] && (delta.choices[0].delta || delta.choices[0].message));
  return '';
}

function parseStream(chunks = []) {
  const reasoning = [];
  const text = [];
  for (const chunk of chunks) {
    const think = extractReasoning(chunk);
    if (think) reasoning.push(think);
    const content = extractText(chunk);
    if (content) text.push(content);
  }
  return { reasoning: reasoning.join(''), text: text.join(''), reasoningChunks: reasoning.length, textChunks: text.length };
}

function renderThinking(ctx, args = {}) {
  const reasoning = String(args.reasoning || args.text || '');
  const collapsed = args.collapsed !== false;
  const seconds = Number(args.seconds || 0);
  const block = {
    type: 'thinking',
    collapsed,
    label: seconds ? `Thought for ${seconds}s` : `Thought ${reasoning.length} chars`,
    reasoning,
    chars: reasoning.length,
    tokens: Math.max(0, Math.round(reasoning.length / 4)),
  };
  ctx.emit('reasoning:rendered', { chars: block.chars, collapsed });
  return { status: 'ok', block, html: thinkingHtml(block) };
}

function thinkingHtml(block) {
  const escaped = String(block.reasoning)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<details class="thinking"${block.collapsed ? '' : ' open'}><summary>${block.label}</summary><pre>${escaped}</pre></details>`;
}

function streamWithReasoning(ctx, args = {}) {
  const chunks = Array.isArray(args.chunks) ? args.chunks : [];
  const parsed = parseStream(chunks);
  const rendered = renderThinking(ctx, { reasoning: parsed.reasoning, seconds: args.seconds });
  return { status: 'ok', ...parsed, block: rendered.block, html: rendered.html };
}

module.exports = {
  id: 'F067',
  name: 'Reasoning display',
  part: 2,
  description: 'Separates reasoning_content/thinking deltas from answer text and renders a collapsible block.',
  functions: ['renderThinking'],
  actions: { renderThinking, parseStream, extractReasoning, extractText, streamWithReasoning },
  async selftest(ctx) {
    const chunks = [
      { choices: [{ delta: { reasoning_content: 'Let me check the files. ' } }] },
      { choices: [{ delta: { reasoning_content: 'Then answer.' } }] },
      { choices: [{ delta: { content: 'The answer is 42.' } }] },
    ];
    const streamed = streamWithReasoning(ctx, { chunks, seconds: 2 });
    return {
      ok: streamed.reasoning === 'Let me check the files. Then answer.' && streamed.text === 'The answer is 42.' && streamed.reasoningChunks === 2 && streamed.block.label === 'Thought for 2s' && streamed.html.includes('<details') && !streamed.html.includes('42'),
      detail: `reasoning=${streamed.reasoningChunks} chunks text=${streamed.textChunks} label="${streamed.block.label}" collapsed=${streamed.block.collapsed}`,
    };
  },
};