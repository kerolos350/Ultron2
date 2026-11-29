'use strict';
// F066 Custom providers: any OpenAI-compatible endpoint, plus the two other
// dominant LLM protocols — Anthropic Messages and Google Gemini generateContent.
// Each provider stores its own encrypted key; the protocol selects how requests
// are shaped and how replies are parsed.
const http = require('http');
const { createCircuitBreaker } = require('../core/circuit-breaker');
const { createRateLimiter } = require('../core/rate-limiter');

// Per-provider resilience: circuit breakers trip after repeated failures,
// rate limiters cap requests per minute to protect quotas and budgets.
const breakers = new Map();
const limiters = new Map();

function breakerFor(providerId) {
  let b = breakers.get(providerId);
  if (!b) {
    b = createCircuitBreaker({ failureThreshold: 5, windowMs: 60000, coolDownMs: 30000 });
    breakers.set(providerId, b);
  }
  return b;
}

function limiterFor(providerId) {
  let l = limiters.get(providerId);
  if (!l) {
    l = createRateLimiter({ defaultRpm: 60, burst: 10 });
    limiters.set(providerId, l);
  }
  return l;
}

// The three protocols that cover almost every hosted and local LLM today:
//   openai    POST /chat/completions           (OpenAI, NVIDIA NIM, Groq, Together,
//                                                Mistral, DeepSeek, xAI, Ollama, vLLM…)
//   anthropic POST /v1/messages                (Claude; x-api-key + anthropic-version)
//   gemini    POST /v1beta/models/{m}:generateContent (Google; x-goog-api-key)
const PROTOCOLS = ['openai', 'anthropic', 'gemini'];

function normalizeProtocol(value) {
  const p = String(value || 'openai').toLowerCase();
  return PROTOCOLS.includes(p) ? p : 'openai';
}

/* Model ids returned by a provider may be bare ids (OpenAI), prefixed names
 * (Gemini's `models/...`) or plain strings. Normalise all three, dropping any
 * duplicates and empty entries. */
function normalizeModelList(values) {
  const out = [];
  for (const value of values || []) {
    if (!value) continue;
    const id = String(typeof value === 'string' ? value : (value.id || value.name || value.model || ''))
      .replace(/^models\//i, '')
      .trim();
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/* Candidate catalogue endpoints. A base URL that already carries an API
 * version is used as-is; otherwise both `/models` and `/v1/models` are tried
 * because providers disagree about where the version segment lives. */
function modelEndpoints(provider) {
  const base = String(provider.baseUrl || '').replace(/\/+$/, '');
  if (!base) return [];
  const urls = [];
  const push = (url) => { if (url && !urls.includes(url)) urls.push(url); };
  if (/\/v\d+[a-z]*$/i.test(base)) push(`${base}/models`);
  else {
    push(`${base}/models`);
    push(`${base}/v1/models`);
  }
  return urls;
}

function modelHeaders(provider, key) {
  const protocol = normalizeProtocol(provider.protocol);
  const headers = { accept: 'application/json', ...(provider.headers || {}) };
  if (!key) return headers;
  if (protocol === 'anthropic') {
    headers['x-api-key'] = key;
    headers['anthropic-version'] = headers['anthropic-version'] || '2023-06-01';
  } else if (protocol === 'gemini') headers['x-goog-api-key'] = key;
  else headers.authorization = `Bearer ${key}`;
  return headers;
}

function modelsFromPayload(protocol, json) {
  if (!json) return [];
  if (Array.isArray(json)) return normalizeModelList(json);
  if (protocol === 'gemini' || Array.isArray(json.models)) return normalizeModelList(json.models || []);
  if (Array.isArray(json.data)) return normalizeModelList(json.data);
  return normalizeModelList([json.id || json.name || json.model].filter(Boolean));
}

/* After a key is stored, ask the provider which models it actually serves.
 * This is what keeps a freshly added provider usable without the user having
 * to copy model ids by hand. Failure is non-fatal: callers fall back to the
 * configured model, or to the provider's own default. */
async function discoverModels(ctx, provider, args = {}) {
  const key = args.apiKey || providerKey(ctx, provider);
  const endpoints = modelEndpoints(provider);
  if (!endpoints.length) return { status: 'error', code: 'EEMPTY', detail: 'baseUrl is required', models: [] };
  let last = null;
  for (const url of endpoints) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Number(args.timeoutMs || 8000));
      let response;
      try {
        response = await fetch(url, { method: 'GET', headers: modelHeaders(provider, key), signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
      if (response.status === 401 || response.status === 403) {
        return { status: 'error', code: 'EAUTH', httpStatus: response.status, detail: `Authentication failed (HTTP ${response.status})`, models: [] };
      }
      if (!response.ok) { last = { status: 'error', code: 'EHTTP', httpStatus: response.status, detail: `HTTP ${response.status} from ${url}`, models: [] }; continue; }
      let json;
      try { json = await response.json(); } catch { last = { status: 'error', code: 'EBADJSON', detail: 'Provider did not return JSON', models: [] }; continue; }
      const models = modelsFromPayload(normalizeProtocol(provider.protocol), json);
      if (models.length) return { status: 'ok', models, endpoint: url, source: 'live' };
      last = { status: 'error', code: 'ENOMODELS', detail: `No models listed at ${url}`, models: [] };
    } catch (error) {
      last = { status: 'error', code: error.name === 'AbortError' ? 'ETIMEOUT' : 'ENETWORK', detail: error.name === 'AbortError' ? 'Timed out waiting for the model list' : error.message, models: [] };
    }
  }
  return last || { status: 'error', code: 'ENOMODELS', detail: 'Provider did not list any models', models: [] };
}

/* A provider's key can live under its own keyName, under the plain provider id
 * (`nvidia`) or under the `provider:<id>` convention. Accept all three, so a
 * key stored by one code path is never reported as missing by another. */
function providerKeyNames(provider) {
  if (!provider) return [];
  return [...new Set([provider.keyName, provider.id, `provider:${provider.id}`].filter(Boolean))];
}

function providerKey(ctx, provider) {
  for (const name of providerKeyNames(provider)) {
    try {
      const key = ctx.keys.load(name);
      if (key) return key;
    } catch {}
  }
  return null;
}

function providerHasKey(ctx, provider) {
  return providerKeyNames(provider).some((name) => {
    try { return ctx.keys.has(name); } catch { return false; }
  });
}

function listProviders(ctx) {
  const providers = ctx.store('providers').get('list', []).map((p) => ({
    ...p,
    key: providerKey(ctx, p) ? ctx.keys.maskStored(providerKeyNames(p).find((name) => ctx.keys.has(name)) || p.keyName) : null,
    hasKey: providerHasKey(ctx, p),
  }));
  return { status: 'ok', providers, count: providers.length };
}

async function addProvider(ctx, args = {}) {
  const name = String(args.name || args.id || '').trim();
  if (!name) return { status: 'error', code: 'EEMPTY', detail: 'name is required' };
  if (!args.baseUrl && !args.endpoint) return { status: 'error', code: 'EEMPTY', detail: 'baseUrl is required' };
  const id = String(args.id || name).toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
  const keyName = `provider:${id}`;
  const apiKey = args.apiKey ? String(args.apiKey) : '';
  if (apiKey) ctx.keys.save(keyName, apiKey);
  let models = normalizeModelList(Array.isArray(args.models) ? args.models : args.model ? [String(args.model)] : []);
  const provider = {
    id,
    name,
    protocol: normalizeProtocol(args.protocol),
    baseUrl: String(args.baseUrl || args.endpoint).replace(/\/+$/, ''),
    models,
    defaultModel: args.model || models[0] || null,
    // Point at the name the key really is stored under, so the provider works
    // whether the key came from here or from the built-in key store.
    keyName: ctx.keys.has(keyName) ? keyName : (ctx.keys.has(id) ? id : null),
    headers: args.headers || {},
    createdAt: new Date().toISOString(),
  };

  // The key was checked when it was stored. Now ask the provider for its real
  // catalogue so adding a key alone is enough: no hand-typed model ids.
  let discovery = null;
  if (!models.length && args.discover !== false) {
    discovery = await discoverModels(ctx, provider, { apiKey });
    if (discovery.status === 'ok' && discovery.models.length) {
      models = discovery.models.slice(0, 500);
      provider.models = models;
      provider.defaultModel = models[0] || null;
      provider.discoveredAt = new Date().toISOString();
    }
  }
  if (!provider.defaultModel) provider.defaultModel = args.model || models[0] || null;

  const list = ctx.store('providers').get('list', []).filter((p) => p.id !== id);
  list.push(provider);
  ctx.store('providers').set('list', list);
  ctx.emit('providers:changed', { providers: list.map((p) => p.id) });
  invalidateModelCache(ctx);
  return {
    status: 'ok',
    provider: { ...provider, keyName: undefined },
    discovered: Boolean(discovery && discovery.status === 'ok' && discovery.models.length),
    discovery: discovery ? { status: discovery.status, count: (discovery.models || []).length, detail: discovery.detail || null, endpoint: discovery.endpoint || null } : null,
    count: list.length,
  };
}

function removeProvider(ctx, args = {}) {
  const id = String(args.id || args.name || '');
  const list = ctx.store('providers').get('list', []).filter((p) => p.id !== id);
  ctx.store('providers').set('list', list);
  ctx.keys.remove(`provider:${id}`);
  ctx.emit('providers:changed', { providers: list.map((p) => p.id) });
  invalidateModelCache(ctx);
  return { status: 'ok', removed: id, count: list.length };
}


/* The picker caches the merged catalogue. Any provider/model mutation makes
 * that cache stale, so clear it and let the next listModels rebuild it. */
function invalidateModelCache(ctx) {
  try { ctx.store('models').set('cache', null); } catch { /* no cache store yet */ }
}

function providerIndex(list, id) {
  return list.findIndex((p) => p.id === id || p.name === id);
}

/* Edit an existing provider in place: rename it, move it to another endpoint or
 * protocol, rotate its key, or replace its model list. A changed key without an
 * explicit model list re-runs discovery so the catalogue stays truthful. */
async function updateProvider(ctx, args = {}) {
  const id = String(args.id || args.provider || '');
  if (!id) return { status: 'error', code: 'EEMPTY', detail: 'provider id is required' };
  const list = ctx.store('providers').get('list', []);
  const index = providerIndex(list, id);
  if (index < 0) return { status: 'error', code: 'ENOTFOUND', detail: `No provider ${id}`, providers: list.map((p) => p.id) };
  const current = list[index];
  const next = { ...current };

  if (args.name) next.name = String(args.name).trim() || current.name;
  if (args.protocol) next.protocol = normalizeProtocol(args.protocol);
  if (args.baseUrl || args.endpoint) next.baseUrl = String(args.baseUrl || args.endpoint).replace(/\/+$/, '');
  if (args.headers && typeof args.headers === 'object') next.headers = args.headers;

  let keyRotated = false;
  if (args.apiKey) {
    const keyName = `provider:${current.id}`;
    ctx.keys.save(keyName, String(args.apiKey));
    next.keyName = keyName;
    keyRotated = true;
  }

  let models = Array.isArray(current.models) ? [...current.models] : [];
  let explicitModels = false;
  if (Array.isArray(args.models)) {
    models = normalizeModelList(args.models);
    explicitModels = true;
  } else if (args.model) {
    models = normalizeModelList([args.model]);
    explicitModels = true;
  }
  next.models = models;

  if (args.defaultModel !== undefined) next.defaultModel = args.defaultModel || null;
  else if (args.model) next.defaultModel = args.model;
  if (!next.defaultModel || (next.models.length && !next.models.includes(next.defaultModel))) {
    next.defaultModel = next.models[0] || args.model || null;
  }

  let discovery = null;
  if (!explicitModels && (keyRotated || args.discover)) {
    discovery = await discoverModels(ctx, next, { apiKey: args.apiKey });
    if (discovery.status === 'ok' && discovery.models.length) {
      next.models = discovery.models.slice(0, 500);
      if (!next.defaultModel || !next.models.includes(next.defaultModel)) next.defaultModel = next.models[0] || null;
      next.discoveredAt = new Date().toISOString();
    }
  }

  next.updatedAt = new Date().toISOString();
  list[index] = next;
  ctx.store('providers').set('list', list);
  ctx.emit('providers:changed', { providers: list.map((p) => p.id) });
  invalidateModelCache(ctx);
  return {
    status: 'ok',
    provider: { ...next, keyName: undefined, hasKey: Boolean(next.keyName && ctx.keys.has(next.keyName)) },
    discovery: discovery ? { status: discovery.status, count: (discovery.models || []).length, detail: discovery.detail || null, endpoint: discovery.endpoint || null } : null,
    count: list.length,
  };
}

function editable(ctx, args = {}) {
  const id = String(args.id || args.provider || args.providerId || '');
  if (!id) return { error: { status: 'error', code: 'EEMPTY', detail: 'provider id is required' } };
  const list = ctx.store('providers').get('list', []);
  const index = providerIndex(list, id);
  if (index < 0) {
    // Built-in catalogues are owned by their adapters (F003/F004/F005); only
    // custom providers keep an editable model list in the providers store.
    const builtin = ['nvidia', 'gemini', 'openrouter', 'anthropic'].includes(id);
    return {
      error: {
        status: 'error',
        code: builtin ? 'EBUILTIN' : 'ENOTFOUND',
        detail: builtin
          ? `${id} is a built-in provider; its catalogue comes from the adapter. Add a custom provider to manage models.`
          : `No provider ${id}`,
        providers: list.map((p) => p.id),
      },
    };
  }
  return { list, index, provider: list[index] };
}

function saveModels(ctx, list, index, provider, extra = {}) {
  provider.updatedAt = new Date().toISOString();
  list[index] = provider;
  ctx.store('providers').set('list', list);
  ctx.emit('providers:changed', { providers: list.map((p) => p.id) });
  invalidateModelCache(ctx);
  return { status: 'ok', provider: { ...provider, keyName: undefined }, count: (provider.models || []).length, ...extra };
}

/* Model CRUD operates on the stored catalogue. Adding a model by hand is the
 * escape hatch for providers whose /models endpoint is not implemented. */
function addModel(ctx, args = {}) {
  const found = editable(ctx, args);
  if (found.error) return found.error;
  const model = String(args.model || args.value || args.name || '').trim();
  if (!model) return { status: 'error', code: 'EEMPTY', detail: 'model id is required' };
  const provider = found.provider;
  const models = Array.isArray(provider.models) ? [...provider.models] : [];
  const existed = models.includes(model);
  if (!existed) models.push(model);
  provider.models = models;
  if (!provider.defaultModel) provider.defaultModel = model;
  if (args.default === true || args.default === 'true') provider.defaultModel = model;
  return saveModels(ctx, found.list, found.index, provider, { model, existed });
}

function updateModel(ctx, args = {}) {
  const found = editable(ctx, args);
  if (found.error) return found.error;
  const from = String(args.from || args.old || args.model || '').trim();
  const to = String(args.to || args.newModel || args.value || '').trim();
  if (!from || !to) return { status: 'error', code: 'EEMPTY', detail: 'old and new model ids are required' };
  const provider = found.provider;
  const models = Array.isArray(provider.models) ? [...provider.models] : [];
  const at = models.indexOf(from);
  if (at < 0) return { status: 'error', code: 'ENOTFOUND', detail: `No model ${from} on ${provider.id}`, models };
  if (models.includes(to) && to !== from) return { status: 'error', code: 'EEXISTS', detail: `Model ${to} already exists on ${provider.id}` };
  models[at] = to;
  provider.models = models;
  if (provider.defaultModel === from) provider.defaultModel = to;
  return saveModels(ctx, found.list, found.index, provider, { from, model: to });
}

function removeModel(ctx, args = {}) {
  const found = editable(ctx, args);
  if (found.error) return found.error;
  const model = String(args.model || args.value || args.name || '').trim();
  if (!model) return { status: 'error', code: 'EEMPTY', detail: 'model id is required' };
  const provider = found.provider;
  const models = (provider.models || []).filter((m) => m !== model);
  if (models.length === (provider.models || []).length) {
    return { status: 'error', code: 'ENOTFOUND', detail: `No model ${model} on ${provider.id}`, models: provider.models || [] };
  }
  provider.models = models;
  if (provider.defaultModel === model) provider.defaultModel = models[0] || null;
  return saveModels(ctx, found.list, found.index, provider, { removed: model });
}

function setDefaultModel(ctx, args = {}) {
  const found = editable(ctx, args);
  if (found.error) return found.error;
  const model = String(args.model || args.value || args.name || '').trim();
  if (!model) return { status: 'error', code: 'EEMPTY', detail: 'model id is required' };
  const provider = found.provider;
  const models = Array.isArray(provider.models) ? provider.models : [];
  if (!models.includes(model)) return { status: 'error', code: 'ENOTFOUND', detail: `No model ${model} on ${provider.id}`, models };
  provider.defaultModel = model;
  return saveModels(ctx, found.list, found.index, provider, { defaultModel: model });
}

function findProvider(ctx, args) {
  const id = args.id || args.provider;
  const list = ctx.store('providers').get('list', []);
  const provider = list.find((p) => p.id === id || p.name === id);
  if (!provider) return null;
  return provider;
}

function textOf(message) {
  return String((message && message.content) || '');
}

function openAITools(tools = []) {
  return tools.map((tool) => {
    if (typeof tool === 'string') return { type: 'function', function: { name: tool, description: tool, parameters: { type: 'object', properties: {} } } };
    if (tool && tool.type === 'function') return tool;
    return { type: 'function', function: tool || {} };
  });
}

function toGeminiTools(tools = []) {
  return [{ functionDeclarations: tools.map((tool) => {
    const fn = tool && tool.type === 'function' ? tool.function : tool;
    return {
      name: fn.name,
      description: fn.description || fn.name,
      parameters: fn.parameters || { type: 'object', properties: {} },
    };
  }) }];
}

/* Shape a chat request for the provider's protocol. Kept pure so it can be
 * tested without a network round trip. */
function buildRequest(provider, { model, messages = [], key, tools = [] }) {
  const protocol = normalizeProtocol(provider.protocol);
  const base = String(provider.baseUrl || '').replace(/\/+$/, '');
  const extra = provider.headers || {};

  if (protocol === 'anthropic') {
    const system = messages.filter((m) => m.role === 'system').map(textOf).filter(Boolean).join('\n');
    const turns = messages.filter((m) => m.role !== 'system').map((m) => {
      if (m.role === 'tool') return { role: 'user', content: [{ type: 'tool_result', tool_use_id: m.toolCallId, content: textOf(m) }] };
      return {
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: [
          ...(textOf(m) ? [{ type: 'text', text: textOf(m) }] : []),
          ...((m.toolCalls || []).map((call) => ({ type: 'tool_use', id: call.id, name: call.name, input: call.args || {} }))),
        ],
      };
    });
    const body = { model, max_tokens: 1024, messages: turns };
    if (tools.length) body.tools = tools.map((tool) => {
      const fn = tool && tool.type === 'function' ? tool.function : tool;
      return { name: fn.name, description: fn.description || fn.name, input_schema: fn.parameters || { type: 'object', properties: {} } };
    });
    if (system) body.system = system;
    return {
      protocol,
      url: base + (base.endsWith('/messages') ? '' : '/messages'),
      headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', ...(key ? { 'x-api-key': key } : {}), ...extra },
      body,
    };
  }

  if (protocol === 'gemini') {
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => {
        if (m.role === 'tool') {
          let result = textOf(m);
          try { result = JSON.parse(result); } catch {}
          return { role: 'user', parts: [{ functionResponse: { name: m.tool || 'websearch', response: { result } } }] };
        }
        return {
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [
            ...(textOf(m) ? [{ text: textOf(m) }] : []),
            ...((m.toolCalls || []).map((call) => ({ functionCall: { name: call.name, args: call.args || {} } }))),
          ],
        };
      });
    const systemParts = messages.filter((m) => m.role === 'system').map(textOf).filter(Boolean);
    const body = { contents };
    if (systemParts.length) body.systemInstruction = { parts: systemParts.map((text) => ({ text })) };
    if (tools.length) body.tools = toGeminiTools(tools);
    return {
      protocol,
      url: `${base}/models/${encodeURIComponent(model)}:generateContent`,
      headers: { 'content-type': 'application/json', ...(key ? { 'x-goog-api-key': key } : {}), ...extra },
      body,
    };
  }

  // OpenAI Chat Completions (the de-facto standard for most providers).
  return {
    protocol: 'openai',
    url: base + (base.endsWith('/chat/completions') ? '' : '/chat/completions'),
    headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}), ...extra },
    body: {
      model,
      messages: messages.map((m) => {
        if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId || 'call', content: textOf(m) };
        const message = { role: m.role, content: textOf(m) };
        if (m.toolCalls && m.toolCalls.length) message.tool_calls = m.toolCalls.map((call) => ({
          id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args || {}) },
        }));
        return message;
      }),
      ...(tools.length ? { tools: openAITools(tools) } : {}),
      stream: false,
    },
  };
}

/* Normalise each protocol's response into { content, finishReason, usage }. */
function parseReply(protocol, json) {
  if (protocol === 'anthropic') {
    const blocks = Array.isArray(json.content) ? json.content : [];
    const content = blocks.filter((b) => b && b.type === 'text').map((b) => b.text).join('');
    const toolCalls = blocks.filter((b) => b && b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, args: b.input || {} }));
    return {
      content,
      toolCalls,
      finishReason: json.stop_reason || 'stop',
      usage: { inputTokens: (json.usage && json.usage.input_tokens) || 0, outputTokens: (json.usage && json.usage.output_tokens) || 0 },
    };
  }
  if (protocol === 'gemini') {
    const candidate = (json.candidates && json.candidates[0]) || {};
    const parts = (candidate.content && candidate.content.parts) || [];
    const content = parts.filter((p) => p && typeof p.text === 'string').map((p) => p.text).join('');
    const toolCalls = parts.filter((p) => p && p.functionCall).map((p, index) => ({ id: `gem-${index}`, name: p.functionCall.name, args: p.functionCall.args || {} }));
    return {
      content,
      toolCalls,
      finishReason: candidate.finishReason || 'STOP',
      usage: {
        inputTokens: (json.usageMetadata && json.usageMetadata.promptTokenCount) || 0,
        outputTokens: (json.usageMetadata && json.usageMetadata.candidatesTokenCount) || 0,
      },
    };
  }
  const choice = (json.choices && json.choices[0]) || {};
  const message = choice.message || {};
  const toolCalls = (message.tool_calls || []).map((call) => {
    let args = {};
    try { args = JSON.parse((call.function && call.function.arguments) || '{}'); } catch { args = {}; }
    return { id: call.id, name: call.function && call.function.name, args };
  });
  return {
    content: message.content || '',
    toolCalls,
    finishReason: choice.finish_reason || 'stop',
    usage: {
      inputTokens: (json.usage && json.usage.prompt_tokens) || 0,
      outputTokens: (json.usage && json.usage.completion_tokens) || 0,
    },
  };
}

/* The picker stores `<providerId>:<model>` ids, and F001 also forwards the bare
 * name as `model`. Whichever arrives, the provider must send the model the user
 * actually chose — falling back to `defaultModel` only when no model was given.
 * Previously `defaultModel` won over `args.model`, so every turn silently used
 * the provider's first catalogue entry (NVIDIA's starcoder, HTTP 404). */
function resolveModel(provider, args = {}) {
  const strip = (value) => {
    const text = String(value || '').trim();
    if (!text) return '';
    const prefix = `${provider.id}:`;
    return text.toLowerCase().startsWith(prefix.toLowerCase()) ? text.slice(prefix.length) : text;
  };
  const candidates = [args.modelName, args.model].map(strip).filter(Boolean);
  const listed = Array.isArray(provider.models) ? provider.models : [];
  const chosen = candidates.find((name) => !listed.length || listed.includes(name)) || candidates[0];
  return chosen || provider.defaultModel || listed[0] || 'default';
}

/* Retired or unserved model ids answer 404/410. Retry once with another model
 * the provider actually catalogues so the turn still completes; embedding and
 * safety models are skipped because they cannot answer a chat request. */
function pickFallbackModel(provider, current) {
  const listed = Array.isArray(provider.models) ? provider.models : [];
  const usable = listed.filter((name) => name && name !== current && !/embed|rerank|guard|clip|detector|safety|translate/i.test(name));
  return usable[0] || listed.find((name) => name && name !== current) || null;
}

/* ---- speech input -------------------------------------------------------
 * Electron builds ship without Google's speech keys, so the browser's cloud
 * recognizer is unavailable there. Record a short clip in the renderer and
 * transcribe it through a provider the user already configured: OpenAI-style
 * `/audio/transcriptions` (OpenAI, Groq, local whisper servers, NVIDIA NIM)
 * or Gemini's inline-audio `generateContent`. */

function audioParts(value) {
  const text = String(value || '');
  const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(text);
  const mime = String((match && match[1]) || 'audio/webm').toLowerCase();
  const base64 = match ? match[3] : text;
  const buffer = Buffer.from(base64, 'base64');
  return { buffer, mime };
}

function audioExtension(mime) {
  if (/ogg|opus/i.test(mime)) return 'ogg';
  if (/mp4|m4a|aac/i.test(mime)) return 'm4a';
  if (/wav/i.test(mime)) return 'wav';
  if (/mpeg|mp3/i.test(mime)) return 'mp3';
  return 'webm';
}

function multipartAudio(fields, audio) {
  const boundary = `----ultron${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const chunks = [];
  for (const [name, value] of Object.entries(fields)) {
    if (value == null || value === '') continue;
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="voice.${audioExtension(audio.mime)}"\r\nContent-Type: ${audio.mime}\r\n\r\n`));
  chunks.push(audio.buffer);
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return { boundary, body: Buffer.concat(chunks) };
}

function requestBuffer(url, { method = 'POST', headers = {}, body, timeoutMs = 60000 } = {}) {
  return new Promise((resolve) => {
    const target = new URL(url);
    const lib = target.protocol === 'https:' ? require('https') : http;
    const payload = Buffer.isBuffer(body) ? body : Buffer.from(String(body || ''));
    const req = lib.request(target, {
      method,
      headers: { ...headers, 'content-length': payload.length },
      timeout: Number(timeoutMs || 60000),
    }, (res) => {
      let chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      const finish = () => resolve({ status: res.statusCode || 0, data: Buffer.concat(chunks) });
      res.on('end', finish);
      res.on('close', finish);
      res.on('error', (error) => resolve({ status: res.statusCode || 0, data: Buffer.concat(chunks), error: error.message }));
    });
    req.on('timeout', () => req.destroy(new Error('transcription request timed out')));
    req.on('error', (error) => resolve({ status: 0, data: Buffer.alloc(0), error: error.message }));
    req.write(payload);
    req.end();
  });
}

function isLoopbackBase(baseUrl) {
  try {
    const host = new URL(baseUrl).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch { return false; }
}

function transcriptionProviderId(ctx, args = {}) {
  if (args.providerId || args.provider) return String(args.providerId || args.provider);
  const model = String(ctx.settings().get('model', '') || '');
  const match = /^([a-z0-9][a-z0-9_-]*):(.+)$/i.exec(model);
  if (match && !/^(https?|file|data|mailto)$/i.test(match[1])) return match[1];
  return '';
}

/* Ordered candidates. Custom providers are preferred (the user chose their
 * endpoint and model), then the built-in Gemini key, then NVIDIA's NIM. */
function transcriptionCandidates(ctx, args = {}) {
  const stored = ctx.store('providers').get('list', []).filter((entry) => entry && entry.baseUrl);
  const hasKey = (entry) => providerHasKey(ctx, entry);
  const usable = (entry) => hasKey(entry) || isLoopbackBase(entry.baseUrl);
  const out = [];
  const push = (entry) => { if (entry && usable(entry) && !out.some((item) => item.id === entry.id)) out.push(entry); };
  const explicit = transcriptionProviderId(ctx, args);
  if (explicit) push(stored.find((entry) => entry.id === explicit || entry.name === explicit));
  const model = String(ctx.settings().get('model', '') || '');
  const prefix = /^([a-z0-9][a-z0-9_-]*):(.+)$/i.exec(model);
  if (prefix) push(stored.find((entry) => entry.id === prefix[1]));
  for (const protocol of ['openai', 'gemini']) {
    for (const entry of stored) if (normalizeProtocol(entry.protocol) === protocol) push(entry);
  }
  if (ctx.keys.has('gemini')) {
    push({
      id: 'gemini', name: 'Gemini', protocol: 'gemini', builtIn: true,
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      keyName: 'gemini', audioModel: 'gemini-2.5-flash',
    });
  }
  if (ctx.keys.has('nvidia')) {
    push({
      id: 'nvidia', name: 'NVIDIA', protocol: 'openai', builtIn: true,
      baseUrl: 'https://integrate.api.nvidia.com/v1',
      keyName: 'nvidia', audioModel: 'nvidia/parakeet-tdt-0.6b-v2',
    });
  }
  return out;
}

function transcriptionModel(provider, args = {}) {
  const configured = String(ctxSettingsValue(args.settings, 'voiceModel') || '').trim();
  if (args.model) return String(args.model);
  if (provider.audioModel) return provider.audioModel;
  if (configured) return configured;
  if (normalizeProtocol(provider.protocol) === 'gemini') return 'gemini-2.5-flash';
  if (provider.id === 'nvidia') return 'nvidia/parakeet-tdt-0.6b-v2';
  return 'whisper-1';
}

function ctxSettingsValue(settings, key) {
  try { return settings && typeof settings.get === 'function' ? settings.get(key) : ''; } catch { return ''; }
}

function transcriptText(body) {
  const text = String(body || '').trim();
  if (!text) return '';
  try {
    const json = JSON.parse(text);
    return String(json.text || json.transcript || (json.results && json.results[0] && json.results[0].transcript) || '').trim();
  } catch {
    return text;
  }
}

async function transcribeWithOpenAI(ctx, provider, audio, args = {}) {
  const base = String(provider.baseUrl || '').replace(/\/+$/, '');
  const url = /\/audio\/transcriptions$/i.test(base) ? base : `${base}/audio/transcriptions`;
  const model = transcriptionModel(provider, { ...args, settings: ctx.settings() });
  const key = providerKey(ctx, provider);
  const form = multipartAudio({
    model,
    language: args.language ? String(args.language).split('-')[0] : '',
    response_format: 'json',
  }, audio);
  const response = await requestBuffer(url, {
    headers: {
      ...(provider.headers || {}),
      'content-type': `multipart/form-data; boundary=${form.boundary}`,
      ...(key ? { authorization: `Bearer ${key}` } : {}),
    },
    body: form.body,
    timeoutMs: args.timeoutMs,
  });
  if (!response.status || response.error) {
    return { status: 'error', code: 'ENETWORK', detail: response.error || 'Provider did not answer', provider: provider.id, model };
  }
  if (response.status < 200 || response.status >= 300) {
    return { status: 'error', code: 'EHTTP', httpStatus: response.status, detail: response.data.toString('utf8').slice(0, 300), provider: provider.id, model };
  }
  return { status: 'ok', text: transcriptText(response.data.toString('utf8')), provider: provider.id, model };
}

async function transcribeWithGemini(ctx, provider, audio, args = {}) {
  const base = String(provider.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
  const model = transcriptionModel(provider, { ...args, settings: ctx.settings() });
  const key = providerKey(ctx, provider);
  const body = {
    contents: [{
      role: 'user',
      parts: [
        { text: 'Transcribe the speech in this audio. Return only the transcript with normal punctuation, or an empty string when there is no speech.' },
        { inlineData: { mimeType: audio.mime || 'audio/webm', data: audio.buffer.toString('base64') } },
      ],
    }],
    generationConfig: { temperature: 0, maxOutputTokens: 1024 },
  };
  const response = await requestBuffer(`${base}/models/${encodeURIComponent(model)}:generateContent`, {
    headers: {
      ...(provider.headers || {}),
      'content-type': 'application/json',
      ...(key ? { 'x-goog-api-key': key } : {}),
    },
    body: JSON.stringify(body),
    timeoutMs: args.timeoutMs,
  });
  if (!response.status || response.error) {
    return { status: 'error', code: 'ENETWORK', detail: response.error || 'Provider did not answer', provider: provider.id, model };
  }
  if (response.status < 200 || response.status >= 300) {
    return { status: 'error', code: 'EHTTP', httpStatus: response.status, detail: response.data.toString('utf8').slice(0, 300), provider: provider.id, model };
  }
  let json = {};
  try { json = JSON.parse(response.data.toString('utf8')); } catch {}
  const parts = (json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts) || [];
  const text = parts.map((part) => (part && typeof part.text === 'string' ? part.text : '')).join(' ').trim();
  return { status: 'ok', text, provider: provider.id, model };
}

async function transcribeAudio(ctx, args = {}) {
  const audio = audioParts(args.audio || args.data);
  if (!audio.buffer.length) return { status: 'error', code: 'EEMPTY', detail: 'No audio was recorded' };
  if (audio.buffer.length > 24 * 1024 * 1024) {
    return { status: 'error', code: 'ETOOLARGE', detail: 'Recording is too long for transcription' };
  }
  const candidates = transcriptionCandidates(ctx, args);
  if (!candidates.length) {
    return {
      status: 'error', code: 'ENOPROVIDER',
      detail: 'Add an API key in Settings → Models & keys (or a Gemini key) to use voice input.',
    };
  }
  const failures = [];
  for (const provider of candidates.slice(0, 3)) {
    const protocol = normalizeProtocol(provider.protocol);
    if (protocol === 'anthropic') {
      failures.push({ provider: provider.id, code: 'EUNSUPPORTED', detail: 'Anthropic endpoints cannot transcribe audio' });
      continue;
    }
    const result = protocol === 'gemini'
      ? await transcribeWithGemini(ctx, provider, audio, args)
      : await transcribeWithOpenAI(ctx, provider, audio, args);
    if (result.status === 'ok' && result.text) return result;
    if (result.status === 'ok' && !result.text) {
      failures.push({ ...result, code: 'EEMPTY', detail: 'No speech detected' });
      continue;
    }
    failures.push(result);
  }
  return {
    status: 'error',
    code: (failures[0] && failures[0].code) || 'EFAILED',
    detail: (failures[0] && failures[0].detail) || 'Transcription failed',
    attempts: failures,
  };
}

async function chatWithProvider(ctx, args = {}) {
  const provider = findProvider(ctx, args);
  if (!provider) return { status: 'error', code: 'ENOENT', detail: `Unknown provider: ${args.id || args.provider}` };
  const model = resolveModel(provider, args);
  const key = providerKey(ctx, provider);
  const request = buildRequest(provider, { model, messages: args.messages || [], key, tools: args.tools || [] });
  // Streaming: OpenAI-compatible endpoints answer with Server-Sent Events, so
  // the chat can show the reasoning and the answer while the model works.
  if (args.stream && request.protocol === 'openai' && ctx.features.has('F105')) {
    const streamed = await ctx.invoke('F105', 'streamOpenAi', {
      url: request.url,
      headers: request.headers,
      body: request.body,
      tag: args.streamTag,
      timeoutMs: args.timeoutMs,
    });
    if (streamed && streamed.status === 'ok') {
      return {
        status: 'ok',
        provider: provider.id,
        protocol: request.protocol,
        model,
        content: streamed.content || '',
        reasoning: streamed.reasoning || '',
        toolCalls: streamed.toolCalls || [],
        finishReason: streamed.finishReason,
        usage: streamed.usage,
        streamed: true,
      };
    }
    // The endpoint did not stream: fall back to one ordinary request so the
    // turn still completes (and reports the real error if there is one).
    ctx.log('warn', `${provider.id}: streaming unavailable (${(streamed && streamed.detail) || 'unknown'}); using a single request`);
  }
  const body = JSON.stringify(request.body);
  const url = new URL(request.url);
  const maxBytes = Number(args.maxBytes || 8 * 1024 * 1024);

  // Rate limit: protect provider quotas and budgets.
  const limitCheck = limiterFor(provider.id).check(provider.id);
  if (!limitCheck.allowed) {
    return {
      status: 'error',
      code: 'ERATELIMIT',
      detail: `Provider ${provider.id} is rate limited. Retry after ${limitCheck.retryAfterMs}ms.`,
      provider: provider.id,
      retryAfterMs: limitCheck.retryAfterMs,
    };
  }

  // Circuit breaker: fail fast when a provider is repeatedly failing.
  const response = await breakerFor(provider.id).run(() => new Promise((resolve, reject) => {
    const isHttps = url.protocol === 'https:';
    const lib = isHttps ? require('https') : http;
    const req = lib.request(url, { method: 'POST', headers: request.headers, timeout: Number(args.timeoutMs || 60000) }, (res) => {
      let data = '';
      let tooLarge = false;
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        if (tooLarge) return;
        data += chunk;
        // A hostile or broken endpoint must not be able to exhaust memory.
        if (Buffer.byteLength(data) > maxBytes) {
          tooLarge = true;
          data = data.slice(0, maxBytes);
          res.destroy();
        }
      });
      res.on('end', () => resolve({ status: res.statusCode, data, tooLarge }));
      res.on('close', () => resolve({ status: res.statusCode, data, tooLarge }));
      res.on('error', (error) => resolve({ status: res.statusCode || 0, data, tooLarge, error: error.message }));
    });
    req.on('timeout', () => req.destroy(new Error('provider request timed out')));
    req.on('error', reject);
    req.write(body);
    req.end();
  }));
  if (response.tooLarge) {
    return { status: 'error', code: 'ETOOLARGE', detail: `Provider response exceeded ${maxBytes} bytes`, provider: provider.id };
  }
  if (response.error && !response.status) {
    return { status: 'error', code: 'ENETWORK', detail: response.error, provider: provider.id };
  }
  if (response.status < 200 || response.status >= 300) {
    // A retired catalogue id (NVIDIA retires models without changing the list)
    // answers 404 "page not found". Swap in another catalogued model once.
    if ((response.status === 404 || response.status === 410) && !args.retriedModel) {
      const next = pickFallbackModel(provider, model);
      if (next) {
        ctx.log('warn', `${provider.id}: model ${model} answered HTTP ${response.status}; retrying with ${next}`);
        return chatWithProvider(ctx, { ...args, id: provider.id, modelName: next, model: next, retriedModel: true });
      }
    }
    return { status: 'error', code: 'EHTTP', httpStatus: response.status, detail: response.data.slice(0, 400), provider: provider.id, model };
  }
  let json;
  try {
    json = JSON.parse(response.data);
  } catch {
    return { status: 'error', code: 'EBADJSON', detail: 'Provider did not return JSON', provider: provider.id };
  }
  const parsed = parseReply(request.protocol, json);
  return {
    status: 'ok',
    provider: provider.id,
    protocol: request.protocol,
    model,
    content: parsed.content,
    toolCalls: parsed.toolCalls || [],
    finishReason: parsed.finishReason,
    usage: parsed.usage,
  };
}

function startFakeServer(reply = 'hello from custom provider') {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      // A small but realistic pair of endpoints: the catalogue the add flow
      // probes after a key is stored, and chat completions.
      if (/\/models$/i.test(req.url || '')) {
        if (!/^bearer\s+sk-/i.test(String(req.headers.authorization || ''))) {
          res.writeHead(401, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'bad key' } }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'fake-model' }, { id: 'fake-model-2' }] }));
        return;
      }
      let body = '';
      const raw = [];
      req.on('data', (c) => { body += c; raw.push(Buffer.from(c)); });
      req.on('end', () => {
        // Speech input posts multipart audio; answer with the OpenAI shape.
        if (/\/audio\/transcriptions$/i.test(req.url || '')) {
          if (!/^bearer\s+sk-/i.test(String(req.headers.authorization || ''))) {
            res.writeHead(401, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: { message: 'bad key' } }));
            return;
          }
          const payload = Buffer.concat(raw).toString('latin1');
          const model = /name="model"\r\n\r\n([^\r]+)/.exec(payload);
          const language = /name="language"\r\n\r\n([^\r]+)/.exec(payload);
          const hasFile = /name="file"; filename="voice\./i.test(payload);
          res.writeHead(hasFile ? 200 : 400, { 'content-type': 'application/json' });
          res.end(JSON.stringify(hasFile
            ? { text: 'voice-ok', model: model ? model[1] : '', language: language ? language[1] : '', bytes: Buffer.concat(raw).length }
            : { error: { message: 'audio file missing' } }));
          return;
        }
        let parsed = {};
        try { parsed = JSON.parse(body); } catch {}
        // Gemini inline-audio transcription.
        if (/\/models\/[^/]+:generateContent$/i.test(req.url || '')) {
          const parts = (parsed.contents && parsed.contents[0] && parsed.contents[0].parts) || [];
          const inline = parts.find((part) => part && part.inlineData);
          res.writeHead(inline && inline.inlineData.data ? 200 : 400, { 'content-type': 'application/json' });
          res.end(JSON.stringify(inline && inline.inlineData.data
            ? { candidates: [{ content: { parts: [{ text: 'gemini voice-ok' }] } }] }
            : { error: { message: 'inline audio missing' } }));
          return;
        }
        // A retired catalogue id, like NVIDIA's starcoder entries: the model is
        // still listed but the endpoint answers 404 "page not found".
        if (parsed.model === 'fake-retired') {
          res.writeHead(404, { 'content-type': 'text/plain' });
          res.end('404 page not found');
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          id: 'chatcmpl-fake',
          model: parsed.model || 'fake-model',
          choices: [{ index: 0, message: { role: 'assistant', content: `${reply}: ${(parsed.messages || []).map((m) => m.content).join(' ') || ''}`.trim() }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 12, completion_tokens: 7 },
        }));
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

module.exports = {
  id: 'F066',
  name: 'Custom providers',
  part: 2,
  description: 'Adds OpenAI-compatible, Anthropic Messages and Google Gemini endpoints with encrypted keys, models, chat calls and desktop voice transcription.',
  functions: ['addProvider', 'updateProvider', 'chatWithProvider', 'transcribeAudio'],
  actions: {
    addProvider, updateProvider, listProviders, removeProvider,
    addModel, updateModel, removeModel, setDefaultModel,
    chatWithProvider, transcribeAudio, discoverModels, startFakeServer, buildRequest, parseReply, normalizeProtocol, PROTOCOLS,
  },
  async selftest(ctx) {
    const server = await startFakeServer('custom-ok');
    const port = server.address().port;
    const added = await addProvider(ctx, { name: 'selftest-provider', baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'sk-custom-123456', models: ['fake-model'] });
    const reply = await chatWithProvider(ctx, { id: added.provider.id, messages: [{ role: 'user', content: 'ping' }] });
    // Adding only a key must discover the provider catalogue.
    const discovered = await addProvider(ctx, { name: 'selftest-discovered', baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'sk-custom-123456' });
    // No key and no catalogue: fall back to the provider's default model.
    const fallback = await addProvider(ctx, { name: 'selftest-fallback', baseUrl: `http://127.0.0.1:${port}/v1`, model: 'default-model' });
    const listed = listProviders(ctx);

    // Protocol shaping/parsing is exercised without a network call.
    const ant = buildRequest({ protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' }, { model: 'claude-sonnet-5', key: 'k', messages: [{ role: 'system', content: 'be brief' }, { role: 'user', content: 'hi' }] });
    const anthropicReply = parseReply('anthropic', { content: [{ type: 'text', text: 'pong' }], stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 2 } });
    const gem = buildRequest({ protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' }, { model: 'gemini-2.5-flash', key: 'k', messages: [{ role: 'user', content: 'hi' }] });
    const geminiReply = parseReply('gemini', { candidates: [{ content: { parts: [{ text: 'pong' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 1 } });
    const protocolsOk = ant.url.endsWith('/messages') && ant.body.system === 'be brief' && ant.headers['x-api-key'] === 'k'
      && anthropicReply.content === 'pong' && anthropicReply.usage.outputTokens === 2
      && gem.url.includes(':generateContent') && gem.body.contents[0].role === 'user' && gem.headers['x-goog-api-key'] === 'k'
      && geminiReply.content === 'pong' && geminiReply.usage.inputTokens === 4;

    const visible = listed.providers.find((p) => p.id === added.provider.id);
    const discoveryOk = discovered.status === 'ok' && discovered.discovered === true
      && discovered.provider.models.includes('fake-model') && discovered.provider.models.includes('fake-model-2')
      && discovered.provider.defaultModel === 'fake-model';
    const fallbackOk = fallback.status === 'ok' && fallback.discovered === false
      && fallback.provider.defaultModel === 'default-model' && fallback.provider.models.includes('default-model');

    /* The model the user picked must be the model that reaches the wire — the
     * old code preferred `defaultModel`, so every turn hit starcoder and 404'd.
     * `<provider>:<model>` ids and bare names both have to resolve. */
    const picked = await chatWithProvider(ctx, { id: discovered.provider.id, model: `${discovered.provider.id}:fake-model-2`, messages: [{ role: 'user', content: 'pick' }] });
    const pickedBare = await chatWithProvider(ctx, { id: discovered.provider.id, modelName: 'fake-model-2', messages: [{ role: 'user', content: 'pick' }] });
    const routingOk = picked.status === 'ok' && picked.model === 'fake-model-2' && picked.content.includes('custom-ok')
      && pickedBare.status === 'ok' && pickedBare.model === 'fake-model-2';

    // A retired id still in the catalogue answers 404; the turn retries once
    // with a live model instead of dead-ending.
    const retired = await addProvider(ctx, { name: 'selftest-retired', baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'sk-custom-123456', models: ['fake-retired', 'fake-model'] });
    const retiredReply = await chatWithProvider(ctx, { id: retired.provider.id, model: `${retired.provider.id}:fake-retired`, messages: [{ role: 'user', content: 'retire' }] });
    const retiredOk = retiredReply.status === 'ok' && retiredReply.model === 'fake-model' && retiredReply.content.includes('custom-ok');

    /* Voice input in Electron records a clip and asks F066 to transcribe it:
     * the provider must receive a real multipart audio upload and hand back
     * the transcript text. */
    const voice = await transcribeAudio(ctx, {
      providerId: discovered.provider.id,
      language: 'en-US',
      audio: `data:audio/webm;base64,${Buffer.from('fake-audio-bytes').toString('base64')}`,
      mime: 'audio/webm',
    });
    const voiceOk = voice.status === 'ok' && voice.text === 'voice-ok' && voice.model === 'whisper-1' && voice.provider === discovered.provider.id;

    // Gemini takes the audio inline instead of a multipart upload.
    const geminiVoiceProvider = await addProvider(ctx, {
      name: 'selftest-speech-gemini',
      baseUrl: `http://127.0.0.1:${port}/v1beta`,
      protocol: 'gemini',
      apiKey: 'gk-selftest-123',
      models: ['gemini-2.5-flash'],
      discover: false,
    });
    const geminiVoice = await transcribeAudio(ctx, {
      providerId: geminiVoiceProvider.provider.id,
      audio: `data:audio/webm;base64,${Buffer.from('fake-audio-bytes').toString('base64')}`,
      mime: 'audio/webm',
    });
    const geminiVoiceOk = geminiVoice.status === 'ok' && geminiVoice.text === 'gemini voice-ok'
      && geminiVoice.model === 'gemini-2.5-flash' && geminiVoice.provider === geminiVoiceProvider.provider.id;

    // Provider and model editing back the CLI manage commands.
    const edited = await updateProvider(ctx, { id: fallback.provider.id, name: 'Selftest Renamed' });
    const addedModel = addModel(ctx, { id: fallback.provider.id, model: 'extra-model', default: true });
    const renamedModel = updateModel(ctx, { id: fallback.provider.id, from: 'extra-model', to: 'renamed-model' });
    const defaultModel = setDefaultModel(ctx, { id: fallback.provider.id, model: 'default-model' });
    const removedModel = removeModel(ctx, { id: fallback.provider.id, model: 'renamed-model' });
    const manageOk = edited.status === 'ok' && edited.provider.name === 'Selftest Renamed' && edited.provider.id === fallback.provider.id
      && addedModel.status === 'ok' && addedModel.provider.defaultModel === 'extra-model'
      && renamedModel.status === 'ok' && renamedModel.provider.models.includes('renamed-model')
      && defaultModel.status === 'ok' && defaultModel.provider.defaultModel === 'default-model'
      && removedModel.status === 'ok' && !removedModel.provider.models.includes('renamed-model');

    await new Promise((r) => server.close(r));
    for (const id of [added.provider.id, discovered.provider.id, fallback.provider.id, retired.provider.id, geminiVoiceProvider.provider.id]) removeProvider(ctx, { id });
    return {
      ok: added.status === 'ok' && reply.status === 'ok' && reply.content.includes('custom-ok') && reply.content.includes('ping') && visible.hasKey && visible.key.includes('...') && protocolsOk && discoveryOk && fallbackOk && manageOk && routingOk && retiredOk && voiceOk && geminiVoiceOk,
      detail: `provider=${added.provider.id} reply="${reply.content}" maskedKey=${visible.key} protocols=${protocolsOk} discovered=${discovered.provider.models.length} fallback=${fallback.provider.defaultModel} manage=${manageOk} routing=${routingOk} retiredFallback=${retiredOk} voice=${voiceOk} geminiVoice=${geminiVoiceOk}`,
    };
  },
};