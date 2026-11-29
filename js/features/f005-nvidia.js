'use strict';
// F005 NVIDIA adapter: OpenAI-style endpoint at NVIDIA build catalog.
// The catalogue only lists models verified against the configured key, so the
// conversation model is one a real account can actually call.
const https = require('https');
const { createCircuitBreaker } = require('../core/circuit-breaker');
const { createRateLimiter } = require('../core/rate-limiter');

const NV_MODELS = [
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
];
const NV_DEFAULT_MODEL = NV_MODELS[0];
const NV_CATALOG_TTL = 15 * 60 * 1000;

// Per-provider resilience for NVIDIA calls.
const nvBreaker = createCircuitBreaker({ failureThreshold: 5, windowMs: 60000, coolDownMs: 30000 });
const nvLimiter = createRateLimiter({ defaultRpm: 60, burst: 10 });

/* NVIDIA retires models (HTTP 410) while leaving older ids in code and chat
 * history. Fetching /v1/models with the stored key keeps the picker on models
 * the account can call today; the static list is only an offline fallback. */
function fetchNvCatalog(key) {
  return new Promise((resolve) => {
    const req = https.request({
      hostname: 'integrate.api.nvidia.com',
      path: '/v1/models',
      method: 'GET',
      headers: { authorization: `Bearer ${key}`, accept: 'application/json' },
      timeout: 8000,
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) return resolve({ status: 'error', httpStatus: res.statusCode, models: [] });
        try {
          const json = JSON.parse(data);
          const models = (Array.isArray(json.data) ? json.data : Array.isArray(json.models) ? json.models : Array.isArray(json) ? json : [])
            .map((entry) => String(typeof entry === 'string' ? entry : entry.id || entry.name || '').trim())
            .filter(Boolean);
          resolve({ status: models.length ? 'ok' : 'error', models });
        } catch {
          resolve({ status: 'error', models: [] });
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('catalogue request timed out')));
    req.on('error', () => resolve({ status: 'error', models: [] }));
    req.end();
  });
}

/* A stored NVIDIA key may live under the adapter name (`nvidia`) or the
 * custom-provider name (`provider:nvidia`, written when NVIDIA is added from
 * Settings). Accept both instead of silently falling back to a simulated
 * reply. */
function nvKey(ctx) {
  for (const name of ['nvidia', 'provider:nvidia']) {
    try {
      const key = ctx.keys.load(name);
      if (key) return key;
    } catch {}
  }
  return null;
}

async function nvCatalog(ctx, args = {}) {
  const cached = ctx.store('models').get('nvidia', null);
  if (cached && !args.refresh && Array.isArray(cached.models) && cached.models.length && Date.now() - cached.at < NV_CATALOG_TTL) {
    return { status: 'ok', models: cached.models, source: 'cache' };
  }
  const key = nvKey(ctx);
  if (!key) return { status: 'ok', models: NV_MODELS, source: 'catalog' };
  const live = await fetchNvCatalog(key);
  if (live.status === 'ok' && live.models.length) {
    ctx.store('models').set('nvidia', { at: Date.now(), models: live.models });
    return { status: 'ok', models: live.models, source: 'live' };
  }
  return { status: 'ok', models: NV_MODELS, source: 'catalog', httpStatus: live.httpStatus };
}

/* Custom-provider model ids are `<provider>:<model>` (e.g.
 * `nvidia:deepseek-ai/deepseek-v4.1-flash`); the NVIDIA API expects the bare
 * model id. Vendor namespaces such as `nvidia/nemotron…` keep their slash. */
function nvModelName(model) {
  return String(model || NV_DEFAULT_MODEL).replace(/^nvidia:/i, '');
}

/* The chat-completions body, shared by the streaming and the single-request
 * paths so both send exactly the same thing. */
function nvBody(model, args = {}) {
  return {
    model,
    messages: (args.messages || []).map((m) => {
      if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId || 'call', content: String(m.content || '') };
      const message = { role: m.role, content: String(m.content || '') };
      if (m.toolCalls && m.toolCalls.length) message.tool_calls = m.toolCalls.map((call) => ({
        id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args || {}) },
      }));
      return message;
    }),
    ...(args.tools && args.tools.length ? { tools: args.tools.map((tool) => typeof tool === 'string'
      ? { type: 'function', function: { name: tool, description: tool, parameters: { type: 'object', properties: {} } } }
      : (tool.type === 'function' ? tool : { type: 'function', function: tool })) } : {}),
    temperature: Number(args.temperature ?? 0.4),
    max_tokens: Number(args.maxTokens || 1024),
  };
}

async function nvChat(ctx, args = {}) {
  const model = nvModelName(args.model);
  const key = nvKey(ctx);

  // Rate limit: protect NVIDIA quota and budget.
  const limitCheck = nvLimiter.check('nvidia');
  if (!limitCheck.allowed) {
    return {
      status: 'error',
      code: 'ERATELIMIT',
      detail: `NVIDIA is rate limited. Retry after ${limitCheck.retryAfterMs}ms.`,
      provider: 'nvidia',
      retryAfterMs: limitCheck.retryAfterMs,
    };
  }

  // Circuit breaker: fail fast when NVIDIA is repeatedly failing.
  return nvBreaker.run(async () => {
    // Streaming: NVIDIA NIM speaks the OpenAI SSE format, so the chat can show
    // the reasoning live (see F105).
    if (args.stream && key && !args.offline && ctx.features.has('F105')) {
      const streamed = await ctx.invoke('F105', 'streamOpenAi', {
        url: 'https://integrate.api.nvidia.com/v1/chat/completions',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: nvBody(model, args),
        tag: args.streamTag,
        timeoutMs: args.timeoutMs,
      });
      if (streamed && streamed.status === 'ok') {
        return {
          status: 'ok', provider: 'nvidia', model,
          content: streamed.content || '',
          reasoning: streamed.reasoning || '',
          toolCalls: streamed.toolCalls || [],
          usage: { inputTokens: (streamed.usage && streamed.usage.inputTokens) || 0, outputTokens: (streamed.usage && streamed.usage.outputTokens) || 0 },
          streamed: true,
        };
      }
      ctx.log('warn', `NVIDIA streaming unavailable (${(streamed && streamed.detail) || 'unknown'}); using a single request`);
    }
    const body = nvBody(model, args);
    if (key && !args.offline) {
      const res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(Number(args.timeoutMs || 60000)),
      });
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 300);
        // A retired model answers 404/410. Refresh the account catalogue and
        // retry once with a live model instead of dead-ending the turn.
        if ((res.status === 404 || res.status === 410) && !args.retriedModel) {
          const catalog = await nvCatalog(ctx, { refresh: true });
          const next = (catalog.models || []).find((candidate) => candidate && candidate !== model);
          if (next) {
            ctx.log('warn', `NVIDIA model ${model} is retired (HTTP ${res.status}); retrying with ${next}`);
            return nvChat(ctx, { ...args, model: next, retriedModel: true });
          }
        }
        throw new Error(`NVIDIA HTTP ${res.status}: ${detail}`);
      }
      const json = await res.json();
      const choice = (json.choices && json.choices[0]) || {};
      const msg = choice.message || {};
      const toolCalls = (msg.tool_calls || []).map((call) => {
        let args = {};
        try { args = JSON.parse(call.function.arguments || '{}'); } catch { args = {}; }
        return { id: call.id, name: call.function.name, args };
      });
      return {
        status: 'ok', provider: 'nvidia', model,
        content: msg.content || '',
        toolCalls,
        usage: { inputTokens: (json.usage && json.usage.prompt_tokens) || 0, outputTokens: (json.usage && json.usage.completion_tokens) || 0 },
      };
    }
    const last = (args.messages || []).filter((m) => m.role === 'user').pop();
    return {
      status: 'ok', provider: 'nvidia', simulated: true, model,
      content: `NVIDIA (${model}) simulated reply to: ${String((last && last.content) || 'hello').slice(0, 120)}`,
      toolCalls: [], usage: { inputTokens: 44, outputTokens: 20 },
    };
  });
}

async function nvModels(ctx, args = {}) {
  const catalog = await nvCatalog(ctx, args);
  return {
    status: 'ok',
    provider: 'nvidia',
    models: catalog.models.map((m) => ({ id: m, label: m, provider: 'nvidia' })),
    source: catalog.source || (nvKey(ctx) ? 'live-ready' : 'catalog'),
    httpStatus: catalog.httpStatus || null,
    detail: catalog.httpStatus ? `NVIDIA rejected the key (HTTP ${catalog.httpStatus})` : null,
  };
}

module.exports = {
  id: 'F005',
  name: 'NVIDIA adapter',
  part: 1,
  description: 'NVIDIA build.nvidia.com chat completions adapter with live model discovery.',
  functions: ['nvChat', 'nvModels'],
  actions: { nvChat, nvModels, nvCatalog },
  async selftest(ctx) {
    const reply = await nvChat(ctx, { offline: true, messages: [{ role: 'user', content: 'hello' }] });
    // Custom-provider ids carry a `nvidia:` prefix that must not reach the API.
    const prefixed = await nvChat(ctx, { offline: true, model: 'nvidia:deepseek-ai/deepseek-v4.1-flash', messages: [{ role: 'user', content: 'hello' }] });
    // No key in the verify harness, so the catalogue must stay a usable
    // offline fallback instead of attempting a network call.
    const models = await nvModels(ctx);
    return { ok: reply.provider === 'nvidia' && reply.content.includes('simulated') && prefixed.model === 'deepseek-ai/deepseek-v4.1-flash' && models.models.length >= 1, detail: `${models.models.length} models (${models.source}), reply=${reply.content.slice(0, 50)}, prefixed=${prefixed.model}` };
  },
};