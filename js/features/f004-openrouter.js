'use strict';
// F004 OpenRouter adapter: OpenAI-style chat endpoint with tool call support.
const OR_MODELS = ['openrouter/auto', 'anthropic/claude-3.5-sonnet', 'openai/gpt-4o', 'meta-llama/llama-3.1-70b-instruct', 'google/gemini-2.0-flash'];

function toOpenAI(messages = [], tools = []) {
  return {
    messages: messages.map((m) => {
      if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId || 'call', content: String(m.content || '') };
      const out = { role: m.role, content: m.content || '' };
      if (m.toolCalls && m.toolCalls.length) {
        out.tool_calls = m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args || {}) } }));
        out.content = out.content || null;
      }
      return out;
    }),
    tools: (tools || []).map((tool) => {
      if (typeof tool === 'string') return { type: 'function', function: { name: tool, description: tool, parameters: { type: 'object', properties: {} } } };
      if (tool && tool.type === 'function') return tool;
      return { type: 'function', function: tool || {} };
    }),
  };
}

function fromOpenAI(json) {
  const choice = (json.choices && json.choices[0]) || {};
  const msg = choice.message || {};
  const toolCalls = (msg.tool_calls || []).map((c) => {
    let parsed = {};
    try { parsed = JSON.parse(c.function.arguments || '{}'); } catch { parsed = { raw: c.function.arguments }; }
    return { id: c.id, name: c.function.name, args: parsed };
  });
  return {
    content: msg.content || '',
    toolCalls,
    usage: { inputTokens: (json.usage && json.usage.prompt_tokens) || 0, outputTokens: (json.usage && json.usage.completion_tokens) || 0 },
    finishReason: choice.finish_reason || 'stop',
  };
}

async function orChat(ctx, args = {}) {
  const model = args.model || 'openrouter/auto';
  const key = ctx.keys.load('openrouter');
  const body = toOpenAI(args.messages, args.tools);
  if (key && !args.offline) {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'HTTP-Referer': 'https://ultron.local', 'X-Title': 'Ultron' },
      body: JSON.stringify({ model, ...body }),
      signal: AbortSignal.timeout(Number(args.timeoutMs || 60000)),
    });
    if (!res.ok) throw new Error(`OpenRouter HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return { status: 'ok', provider: 'openrouter', model, ...fromOpenAI(await res.json()) };
  }
  const last = (args.messages || []).filter((m) => m.role === 'user').pop();
  return {
    status: 'ok', provider: 'openrouter', simulated: true, model,
    content: `OpenRouter (${model}) simulated reply to: ${String((last && last.content) || 'hello').slice(0, 120)}`,
    toolCalls: [], usage: { inputTokens: 58, outputTokens: 22 }, finishReason: 'stop',
  };
}

function orModels(ctx) {
  const custom = ctx.store('providers').get('list', []);
  return { status: 'ok', provider: 'openrouter', models: OR_MODELS.map((m) => ({ id: m, label: m, provider: 'openrouter' })), custom: custom.length };
}

module.exports = {
  id: 'F004',
  name: 'OpenRouter adapter',
  part: 1,
  description: 'OpenAI-compatible OpenRouter chat with tool calls, plus custom provider models.',
  functions: ['orChat', 'orModels'],
  actions: { orChat, orModels, toOpenAI, fromOpenAI },
  async selftest(ctx) {
    const mapped = toOpenAI([{ role: 'user', content: 'hi' }], ['read']);
    const reply = await orChat(ctx, { offline: true, model: 'openrouter/auto', messages: [{ role: 'user', content: 'hi' }] });
    const parsed = fromOpenAI({ choices: [{ message: { content: 'ok', tool_calls: [{ id: 'x', function: { name: 'read', arguments: '{"path":"a"}' } }] } }] });
    return {
      ok: mapped.tools[0].function.name === 'read' && parsed.toolCalls[0].args.path === 'a' && reply.provider === 'openrouter',
      detail: `toolMapping=${mapped.tools.length} parsedArgs=${parsed.toolCalls[0].args.path}`,
    };
  },
};