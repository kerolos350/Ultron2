'use strict';
// F105 Live thinking: stream the provider answer so the chat shows what the
// model is thinking *while* it thinks.
//
// OpenAI-compatible endpoints (NVIDIA NIM, OpenRouter, vLLM, Ollama, LM Studio)
// answer with Server-Sent Events when the request asks for `stream: true`.
// This module reads that stream, emits a delta event for every reasoning and
// content fragment, and returns the assembled reply. The renderer fills the
// thought chain live, so the user can expand it and read what the model is
// thinking in real time.
//
// Nothing here is provider-specific: the SSE shape (`data: {json}`) is the
// OpenAI Chat Completions format every compatible endpoint speaks.

const http = require('http');
const https = require('https');

/* One SSE block -> the JSON payload it carries (or null for comments/[DONE]).
 *
 * The feature registry invokes actions as fn(ctx, args), so the SSE block
 * text travels in args.block. A direct call (selftest, internal use) passes
 * the block string as the first argument. Both forms are supported. */
function parseEvent(ctx, args = {}) {
  let block = '';
  if (args && typeof args === 'object' && 'block' in args) block = args.block;
  else if (typeof ctx === 'string') block = ctx;
  else if (typeof args === 'string') block = args;
  const text = String(block || '').trim();
  if (!text || text.startsWith(':')) return null;
  const data = text
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trim())
    .join('\n');
  if (!data) return null;
  if (data === '[DONE]') return { done: true };
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

/* One streamed chunk -> the parts we care about. Reasoning lives in
 * `reasoning_content` (or `reasoning`) on the delta. */
function deltaOf(chunk) {
  if (!chunk || typeof chunk !== 'object') return { reasoning: '', content: '' };
  const choice = (Array.isArray(chunk.choices) && chunk.choices[0]) || {};
  const delta = choice.delta || choice.message || {};
  const reasoning = String(delta.reasoning_content || delta.reasoning || '');
  const content = typeof delta.content === 'string'
    ? delta.content
    : (Array.isArray(delta.content) ? delta.content.map((part) => part.text || '').join('') : '');
  return {
    reasoning,
    content,
    finishReason: choice.finish_reason || '',
    toolCalls: Array.isArray(delta.tool_calls) ? delta.tool_calls : [],
    usage: chunk.usage || null,
  };
}

/* Merge streamed tool-call fragments (they arrive split across chunks). */
function mergeToolCalls(into, fragments) {
  for (const call of fragments) {
    const index = Number(call && call.index) || 0;
    const current = into[index] || { id: '', name: '', args: '' };
    if (call.id) current.id = call.id;
    if (call.function && call.function.name) current.name = call.function.name;
    if (call.function && typeof call.function.arguments === 'string') current.args += call.function.arguments;
    into[index] = current;
  }
  return into;
}

function toolCallList(merged) {
  return Object.keys(merged)
    .sort((a, b) => Number(a) - Number(b))
    .map((key) => {
      const call = merged[key];
      let args = {};
      try { args = JSON.parse(call.args || '{}'); } catch { args = {}; }
      return { id: call.id || `call-${key}`, name: call.name || 'tool', args };
    })
    .filter((call) => call.name);
}

/* Stream one OpenAI-compatible chat completion.
 *
 * `body` is the request object (the caller sets `stream: true`). Every
 * reasoning and content fragment is emitted as an event so the UI can follow
 * the answer live; the assembled reply is returned as well. */
function streamOpenAi(ctx, args = {}) {
  const url = String(args.url || '');
  if (!url) return Promise.resolve({ status: 'error', code: 'EEMPTY', detail: 'url is required' });
  const body = JSON.stringify({ ...(args.body || {}), stream: true });
  const tag = args.tag == null ? null : args.tag;
  const timeoutMs = Number(args.timeoutMs || 120000);

  return new Promise((resolve) => {
    let target;
    try {
      target = new URL(url);
    } catch (error) {
      resolve({ status: 'error', code: 'EURL', detail: error.message });
      return;
    }
    const lib = target.protocol === 'https:' ? https : http;
    let buffer = '';
    let content = '';
    let reasoning = '';
    let finishReason = '';
    let usage = { inputTokens: 0, outputTokens: 0 };
    const merged = {};
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve({
        status: 'ok',
        content,
        reasoning,
        finishReason: finishReason || 'stop',
        usage,
        toolCalls: toolCallList(merged),
        streamed: true,
        ...(result || {}),
      });
    };

    const req = lib.request(target, {
      method: 'POST',
      headers: { ...(args.headers || {}), 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), accept: 'text/event-stream' },
      timeout: timeoutMs,
    }, (res) => {
      const status = res.statusCode || 0;
      if (status < 200 || status >= 300) {
        let detail = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { if (detail.length < 400) detail += chunk; });
        res.on('end', () => finish({ status: 'error', code: 'EHTTP', httpStatus: status, detail: detail.slice(0, 400) }));
        return;
      }
      // A provider that ignores `stream` answers with one JSON document.
      const contentType = String(res.headers['content-type'] || '');
      if (contentType.includes('application/json')) {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          try {
            const json = JSON.parse(raw);
            const choice = (json.choices && json.choices[0]) || {};
            const message = choice.message || {};
            content = String(message.content || '');
            reasoning = String(message.reasoning_content || message.reasoning || '');
            finishReason = choice.finish_reason || 'stop';
            usage = {
              inputTokens: (json.usage && json.usage.prompt_tokens) || 0,
              outputTokens: (json.usage && json.usage.completion_tokens) || 0,
            };
            if (content) ctx.emit('content:delta', { tag, text: content, delta: content });
            if (reasoning) ctx.emit('reasoning:delta', { tag, text: reasoning, delta: reasoning });
          } catch {
            finish({ status: 'error', code: 'EBADJSON', detail: 'Provider did not return JSON' });
          }
        });
        return;
      }

      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        let split = buffer.indexOf('\n\n');
        while (split >= 0) {
          const block = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          const event = parseEvent(block);
          if (event && event.done) {
            finish();
            return;
          }
          if (event) {
            const delta = deltaOf(event);
            if (delta.reasoning) {
              reasoning += delta.reasoning;
              ctx.emit('reasoning:delta', { tag, text: reasoning, delta: delta.reasoning });
            }
            if (delta.content) {
              content += delta.content;
              ctx.emit('content:delta', { tag, text: content, delta: delta.content });
            }
            if (delta.toolCalls.length) mergeToolCalls(merged, delta.toolCalls);
            if (delta.finishReason) finishReason = delta.finishReason;
            if (delta.usage) {
              usage = {
                inputTokens: delta.usage.prompt_tokens || usage.inputTokens,
                outputTokens: delta.usage.completion_tokens || usage.outputTokens,
              };
            }
          }
          split = buffer.indexOf('\n\n');
        }
      });
      res.on('end', () => finish());
      res.on('error', (error) => finish({ status: 'error', code: 'ENETWORK', detail: error.message }));
    });
    req.on('timeout', () => req.destroy(new Error('provider stream timed out')));
    req.on('error', (error) => finish({ status: 'error', code: 'ENETWORK', detail: error.message }));
    req.write(body);
    req.end();
  });
}

module.exports = {
  id: 'F105',
  name: 'Live thinking',
  part: 3,
  description: 'Streams the provider answer so the chat can show the reasoning live in an expandable thought chain.',
  functions: ['streamOpenAi', 'parseEvent'],
  actions: { streamOpenAi, parseEvent, deltaOf, mergeToolCalls, toolCallList },
  async selftest(ctx) {
    const parsed = parseEvent('data: {"choices":[{"delta":{"reasoning_content":"think"},"finish_reason":null}]}');
    const done = parseEvent('data: [DONE]');
    const delta = deltaOf(parsed);
    const merged = mergeToolCalls({}, [
      { index: 0, id: 'c1', function: { name: 'read', arguments: '{"pa' } },
      { index: 0, function: { arguments: 'th":"a.md"}' } },
    ]);
    const calls = toolCallList(merged);
    return {
      ok: parsed !== null && done && done.done === true && delta.reasoning === 'think' && calls.length === 1 && calls[0].name === 'read' && calls[0].args.path === 'a.md',
      detail: `reasoning=${delta.reasoning} calls=${calls.length} tool=${calls[0] && calls[0].name}`,
    };
  },
};
