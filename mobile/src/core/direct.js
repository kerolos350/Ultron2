// Direct provider mode: the phone talks to Gemini, OpenRouter, NVIDIA or a
// custom endpoint with its own stored key. No tools run here.
import {
  buildRequest,
  parseReply,
  parseStreamEvent,
  providerKeyName,
  resolveModel,
} from './providers.js';
import { getJson, postJson, postSse, networkMessage, HttpError } from './transport.js';

function withKey(provider, key) {
  return { ...provider, key: key || '' };
}

export async function chatDirect({
  messages,
  model,
  system,
  settings,
  keyStore,
  signal,
  onEvent = () => {},
}) {
  const resolved = resolveModel(model, settings.customProviders || []);
  if (!resolved) throw new Error(`No provider matches model "${model || 'none'}". Pick a model in Settings → Models.`);
  const keyName = providerKeyName(resolved.provider);
  const key = await keyStore.get(keyName);
  if (!key) throw new Error(`No API key stored for ${resolved.provider.name}. Add one in Settings → Providers.`);
  const provider = withKey(resolved.provider, key);
  const stream = Boolean(settings.stream);

  onEvent({ type: 'start', mode: 'direct', model: resolved.model, provider: provider.id, providerName: provider.name });

  const request = buildRequest(provider, {
    model: resolved.model,
    messages,
    system,
    stream,
  });

  let content = '';
  let reasoning = '';
  let usage = { inputTokens: 0, outputTokens: 0 };
  let firstDelta = false;

  if (stream) {
    try {
      const result = await postSse({
        url: request.url,
        headers: request.headers,
        body: request.body,
        signal,
        onEvent: (event) => {
          const parsed = parseStreamEvent(provider, event);
          if (parsed.error) throw new Error(parsed.error);
          if (parsed.delta) {
            firstDelta = true;
            content += parsed.delta;
            onEvent({ type: 'delta', text: parsed.delta });
          }
          if (parsed.reasoning) {
            reasoning += parsed.reasoning;
            onEvent({ type: 'reasoning', text: parsed.reasoning });
          }
          if (parsed.usage) usage = parsed.usage;
        },
      });
      if (!result.streamed) {
        const parsed = parseReply(provider, result.json);
        content = parsed.content;
        reasoning = parsed.reasoning || '';
        usage = parsed.usage || usage;
        if (content) onEvent({ type: 'delta', text: content });
      }
    } catch (error) {
      // A provider may reject stream:true before sending anything. Retry once
      // as a normal JSON request so chat still works.
      if (firstDelta || signal?.aborted || (error instanceof HttpError && error.status < 500)) throw error;
      if (error.name === 'NetworkError' && /did not reach/.test(error.message)) throw error;
      onEvent({ type: 'notice', text: 'Streaming was refused; retrying without it.' });
      const json = await postJson({ url: request.url, headers: request.headers, body: { ...request.body, stream: false }, signal });
      const parsed = parseReply(provider, json);
      content = parsed.content;
      reasoning = parsed.reasoning || '';
      usage = parsed.usage || usage;
      if (content) onEvent({ type: 'delta', text: content });
    }
  } else {
    const json = await postJson({ url: request.url, headers: request.headers, body: request.body, signal });
    const parsed = parseReply(provider, json);
    content = parsed.content;
    reasoning = parsed.reasoning || '';
    usage = parsed.usage || usage;
    if (content) onEvent({ type: 'delta', text: content });
  }

  if (!String(content).trim()) throw new Error(`${provider.name} returned an empty reply.`);
  onEvent({ type: 'usage', usage });
  return {
    content,
    reasoning,
    usage,
    model: resolved.model,
    provider: provider.id,
    providerName: provider.name,
    mode: 'direct',
  };
}

export async function testProvider({ provider, key, signal }) {
  const base = String(provider.baseUrl || '').replace(/\/+$/, '');
  if (provider.protocol === 'gemini') {
    const json = await getJson({
      url: `${base}/models?pageSize=1`,
      headers: { 'x-goog-api-key': key || '' },
      signal,
    });
    return { ok: true, detail: `${(json.models || []).length} model(s) visible` };
  }
  const headers = provider.protocol === 'anthropic'
    ? {
      'x-api-key': key || '',
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    }
    : { Authorization: `Bearer ${key || ''}` };
  const json = await getJson({ url: `${base}/models`, headers, signal });
  const count = (json.data || json.models || []).length;
  return { ok: true, detail: `${count} model(s) visible` };
}

export { networkMessage };
