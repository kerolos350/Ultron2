'use strict';
// F003 Gemini adapter: maps Ultron messages to the Gemini generateContent API and back.
const GEMINI_MODELS = [
  'gemini-2.5-pro',
  'gemini-2.5-flash',
  'gemini-2.0-pro',
  'gemini-1.5-pro',
  'gemini-1.5-flash',
];

function toGemini(messages = [], tools = []) {
  const contents = [];
  const systemParts = [];
  for (const message of messages) {
    if (message.role === 'system') {
      systemParts.push({ text: String(message.content || '') });
      continue;
    }
    if (message.role === 'tool') {
      let result = String(message.content || '');
      try { result = JSON.parse(result); } catch {}
      contents.push({ role: 'user', parts: [{ functionResponse: { name: message.tool || 'websearch', response: { result } } }] });
      continue;
    }
    const role = message.role === 'assistant' ? 'model' : 'user';
    const parts = [];
    if (message.content) parts.push({ text: String(message.content) });
    for (const call of message.toolCalls || []) {
      parts.push({ functionCall: { name: call.name, args: call.args || {} } });
    }
    if (parts.length) contents.push({ role, parts });
  }
  const payload = { contents };
  if (systemParts.length) payload.systemInstruction = { parts: systemParts };
  if (tools.length) payload.tools = [{ functionDeclarations: tools.map((tool) => {
    const fn = tool && tool.type === 'function' ? tool.function : tool;
    return { name: fn.name, description: fn.description || fn.name, parameters: fn.parameters || { type: 'object', properties: {} } };
  }) }];
  return payload;
}

function fromGemini(json) {
  const candidate = (json.candidates && json.candidates[0]) || {};
  const parts = (candidate.content && candidate.content.parts) || [];
  const texts = [];
  const toolCalls = [];
  for (const part of parts) {
    if (part.text) texts.push(part.text);
    if (part.functionCall) toolCalls.push({ id: `gem-${toolCalls.length}`, name: part.functionCall.name, args: part.functionCall.args || {} });
  }
  const usage = json.usageMetadata || {};
  return {
    content: texts.join(''),
    toolCalls,
    usage: { inputTokens: usage.promptTokenCount || 0, outputTokens: usage.candidatesTokenCount || 0 },
    finishReason: candidate.finishReason || 'STOP',
  };
}

async function liveGeminiModels(key, timeoutMs) {
  if (!key) return [];
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
      headers: { 'x-goog-api-key': key },
      signal: AbortSignal.timeout(Number(timeoutMs || 15000)),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter(Boolean);
  } catch {
    return [];
  }
}

/* A catalogue entry can be retired while the cache still lists it. Google
 * answers 404 ("no longer available to new users"), so retry once on a live
 * model instead of failing the whole turn. */
function pickGeminiFallback(model, live) {
  if (!live.length) return null;
  const preferred = ['gemini-2.5-flash', 'gemini-3.1-flash-preview', 'gemini-3.1-pro-preview', 'gemini-2.5-pro'];
  for (const candidate of preferred) {
    if (live.includes(candidate) && candidate !== model) return candidate;
  }
  return live.find((id) => id !== model) || null;
}

async function geminiChat(ctx, args = {}) {
  const model = args.model || ctx.settings().get('model', 'gemini-2.5-flash');
  const key = ctx.keys.load('gemini');
  const payload = toGemini(args.messages, args.tools || []);
  if (key && !args.offline) {
    const ask = async (name) => {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(name)}:generateContent`;
      // Send the key in a header, not the query string: URLs leak into proxy and
      // server logs.
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(payload), signal: AbortSignal.timeout(Number(args.timeoutMs || 60000)) });
      return { res, text: res.ok ? null : (await res.text()).slice(0, 300) };
    };
    let { res, text } = await ask(model);
    let used = model;
    if ((res.status === 404 || res.status === 410) && !args.strictModel) {
      const live = await liveGeminiModels(key, args.timeoutMs);
      const fallback = pickGeminiFallback(model, live);
      if (fallback) {
        const retry = await ask(fallback);
        if (retry.res.ok) {
          used = fallback;
          res = retry.res;
          text = null;
          ctx.log('warn', `gemini model ${model} retired; retried with ${fallback}`);
        } else {
          throw new Error(`Gemini HTTP ${retry.res.status}: ${retry.text}`);
        }
      }
    }
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${text}`);
    return { status: 'ok', provider: 'gemini', model: used, ...(used !== model ? { fallbackFrom: model } : {}), ...fromGemini(await res.json()) };
  }
  const last = (args.messages || []).filter((m) => m.role === 'user').pop();
  return {
    status: 'ok',
    provider: 'gemini',
    simulated: true,
    model,
    content: `Gemini (${model}) simulated reply to: ${String((last && last.content) || 'hello').slice(0, 120)}`,
    toolCalls: [],
    usage: { inputTokens: 64, outputTokens: 32 },
    finishReason: 'STOP',
  };
}

async function geminiModels(ctx, args = {}) {
  const key = ctx.keys.load('gemini');
  const live = await liveGeminiModels(key, args.timeoutMs);
  // The live catalogue is the source of truth; the hardcoded list only stands in
  // when no key is stored or the network is unavailable.
  const ids = live.length ? live : GEMINI_MODELS;
  return {
    status: 'ok',
    provider: 'gemini',
    models: ids.map((id) => ({ id, label: id, provider: 'gemini' })),
    source: live.length ? 'live' : (key ? 'catalog-fallback' : 'catalog'),
  };
}

module.exports = {
  id: 'F003',
  name: 'Gemini adapter',
  part: 1,
  description: 'Gemini request/response mapping with degrade-to-simulation when no key is stored.',
  functions: ['geminiChat', 'geminiModels'],
  actions: { geminiChat, geminiModels, toGemini, fromGemini },
  async selftest(ctx) {
    const mapped = toGemini([{ role: 'system', content: 'be brief' }, { role: 'user', content: 'hi' }], [{ name: 'read', description: 'read file' }]);
    const reply = await geminiChat(ctx, { offline: true, model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'hi' }] });
    const models = await geminiModels(ctx, { timeoutMs: 1 });
    // A retired id must resolve to a live one, never to itself.
    const fallback = pickGeminiFallback('gemini-2.5-pro', ['gemini-2.5-pro', 'gemini-2.5-flash']);
    const noFallback = pickGeminiFallback('gemini-2.5-flash', ['gemini-2.5-flash']);
    return {
      ok: mapped.systemInstruction && mapped.contents.length === 1 && reply.content.includes('simulated') && reply.provider === 'gemini'
        && models.models.length > 0 && fallback === 'gemini-2.5-flash' && noFallback === null,
      detail: `systemInstruction=${Boolean(mapped.systemInstruction)} reply=${reply.content.slice(0, 40)} models=${models.models.length}(${models.source}) fallback=${fallback}`,
    };
  },
};