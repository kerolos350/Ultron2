// Model providers and protocol shaping for the mobile app. Three built-in
// providers mirror the desktop catalogues; custom providers can speak OpenAI,
// Anthropic or Gemini. All shaping/parsing functions are pure so tests can run
// them without a network or a WebView.

export const BUILTIN_PROVIDERS = {
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    protocol: 'gemini',
    keyName: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    models: [
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
      { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
      { id: 'gemini-2.0-flash-lite', label: 'Gemini 2.0 Flash Lite' },
      { id: 'gemini-1.5-pro', label: 'Gemini 1.5 Pro' },
      { id: 'gemini-1.5-flash', label: 'Gemini 1.5 Flash' },
    ],
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    protocol: 'openai',
    keyName: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openrouter/auto',
    models: [
      { id: 'openrouter/auto', label: 'OpenRouter Auto' },
      { id: 'anthropic/claude-sonnet-4', label: 'Claude Sonnet 4' },
      { id: 'openai/gpt-4.1', label: 'GPT-4.1' },
      { id: 'google/gemini-2.5-pro', label: 'Gemini 2.5 Pro (OpenRouter)' },
      { id: 'meta-llama/llama-3.3-70b-instruct', label: 'Llama 3.3 70B' },
      { id: 'mistralai/mistral-large', label: 'Mistral Large' },
      { id: 'deepseek/deepseek-chat', label: 'DeepSeek Chat' },
      { id: 'x-ai/grok-4', label: 'Grok 4' },
    ],
  },
  nvidia: {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    protocol: 'openai',
    keyName: 'nvidia',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    defaultModel: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    models: [
      { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', label: 'Nemotron 3 Nano Omni' },
      { id: 'nvidia/llama-3.3-nemotron-super-49b-v1', label: 'Llama 3.3 Nemotron Super 49B' },
      { id: 'meta/llama-3.3-70b-instruct', label: 'Llama 3.3 70B (NVIDIA)' },
      { id: 'deepseek-ai/deepseek-r1', label: 'DeepSeek R1 (NVIDIA)' },
    ],
  },
};

export const PROTOCOLS = ['openai', 'anthropic', 'gemini'];

const MODEL_LIMIT = 4096;

export function providerKeyName(provider) {
  return provider.keyName || (provider.custom ? `provider:${provider.id}` : provider.id);
}

export function normalizeProtocol(value) {
  const protocol = String(value || 'openai').toLowerCase();
  return PROTOCOLS.includes(protocol) ? protocol : 'openai';
}

export function normalizeCustomProvider(input = {}) {
  const name = String(input.name || input.id || '').trim();
  const id = String(input.id || name).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return {
    id: id || 'provider',
    name: name || id || 'Custom provider',
    custom: true,
    protocol: normalizeProtocol(input.protocol),
    baseUrl: String(input.baseUrl || '').replace(/\/+$/, ''),
    models: Array.isArray(input.models) ? input.models.map((model) => String(model).trim()).filter(Boolean) : [],
    defaultModel: String(input.defaultModel || (Array.isArray(input.models) ? input.models[0] : '') || '').trim(),
    keyName: `provider:${id}`,
    createdAt: input.createdAt || new Date().toISOString(),
  };
}

export function resolveModel(modelId, customProviders = []) {
  const id = String(modelId || '').trim();
  const custom = customProviders.find((provider) => id.startsWith(`${provider.id}:`));
  if (custom) {
    return { provider: { ...custom, custom: true }, model: id.slice(custom.id.length + 1), custom: true };
  }
  if (id.startsWith('gemini')) return { provider: BUILTIN_PROVIDERS.gemini, model: id, custom: false };
  if (id.startsWith('nvidia/')) return { provider: BUILTIN_PROVIDERS.nvidia, model: id, custom: false };
  if (id.includes('/')) return { provider: BUILTIN_PROVIDERS.openrouter, model: id, custom: false };
  return null;
}

export function availableModels({ keys = {}, customProviders = [] } = {}) {
  const list = [];
  for (const provider of Object.values(BUILTIN_PROVIDERS)) {
    if (!keys[provider.keyName]) continue;
    for (const model of provider.models) {
      list.push({ id: model.id, label: model.label, provider: provider.id, providerName: provider.name, custom: false });
    }
  }
  for (const provider of customProviders) {
    const models = provider.models && provider.models.length ? provider.models : (provider.defaultModel ? [provider.defaultModel] : []);
    for (const model of models) {
      list.push({
        id: `${provider.id}:${model}`,
        label: `${model} · ${provider.name}`,
        provider: provider.id,
        providerName: provider.name,
        custom: true,
      });
    }
  }
  return list;
}

export function defaultModelFor({ keys = {}, customProviders = [] } = {}) {
  const models = availableModels({ keys, customProviders });
  return models.length ? models[0].id : '';
}

export function findModel(models, modelId) {
  return models.find((model) => model.id === modelId) || null;
}

export function attachmentText(message) {
  const parts = [];
  if (message.content) parts.push(String(message.content));
  for (const attachment of message.attachments || []) {
    if (attachment.kind === 'text') {
      parts.push(`[Attached file: ${attachment.name}]\n\`\`\`\n${String(attachment.text || '').slice(0, 60000)}\n\`\`\``);
    }
  }
  return parts.join('\n\n');
}

export function imagesOf(message) {
  return (message.attachments || []).filter((attachment) => attachment.kind === 'image' && attachment.dataUrl);
}

export function parseDataUrl(dataUrl) {
  const match = /^data:([^;]+);base64,(.*)$/s.exec(String(dataUrl || ''));
  if (!match) return null;
  return { mime: match[1], data: match[2] };
}

/* ------------------------------------------------------------- openai ---- */

export function openAIMessages(messages = []) {
  return messages.map((message) => {
    const text = attachmentText(message);
    const images = imagesOf(message);
    if (!images.length) return { role: message.role, content: text };
    return {
      role: message.role,
      content: [
        ...(text ? [{ type: 'text', text }] : []),
        ...images.map((image) => ({ type: 'image_url', image_url: { url: image.dataUrl } })),
      ],
    };
  });
}

export function buildOpenAIRequest(provider, { model, messages, system, stream }) {
  const body = {
    model,
    messages: [
      ...(system ? [{ role: 'system', content: system }] : []),
      ...openAIMessages(messages),
    ],
    stream: Boolean(stream),
  };
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${provider.key || ''}`,
  };
  if (provider.id === 'openrouter') {
    headers['HTTP-Referer'] = 'https://ultron.local';
    headers['X-Title'] = 'Ultron Mobile';
  }
  return {
    url: `${String(provider.baseUrl || '').replace(/\/+$/, '')}/chat/completions`,
    headers,
    body,
  };
}

export function parseOpenAI(json) {
  const choice = (json && json.choices && json.choices[0]) || {};
  const message = choice.message || {};
  return {
    content: String(message.content || ''),
    reasoning: message.reasoning || message.reasoning_content || '',
    finishReason: choice.finish_reason || 'stop',
    usage: {
      inputTokens: Number((json && json.usage && json.usage.prompt_tokens) || 0),
      outputTokens: Number((json && json.usage && json.usage.completion_tokens) || 0),
    },
  };
}

/* ---------------------------------------------------------- anthropic ---- */

export function anthropicMessages(messages = []) {
  return messages.map((message) => {
    const text = attachmentText(message);
    const images = imagesOf(message).map((image) => {
      const parsed = parseDataUrl(image.dataUrl);
      if (!parsed) return null;
      return {
        type: 'image',
        source: { type: 'base64', media_type: parsed.mime, data: parsed.data },
      };
    }).filter(Boolean);
    const content = [
      ...(text ? [{ type: 'text', text }] : []),
      ...images,
    ];
    return { role: message.role === 'assistant' ? 'assistant' : 'user', content: content.length ? content : [{ type: 'text', text: '' }] };
  });
}

export function buildAnthropicRequest(provider, { model, messages, system, stream }) {
  return {
    url: `${String(provider.baseUrl || '').replace(/\/+$/, '')}/messages`,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': provider.key || '',
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: {
      model,
      max_tokens: Number(provider.maxTokens || MODEL_LIMIT),
      ...(system ? { system } : {}),
      messages: anthropicMessages(messages),
      stream: Boolean(stream),
    },
  };
}

export function parseAnthropic(json) {
  const blocks = (json && json.content) || [];
  const content = blocks.filter((block) => block.type === 'text').map((block) => block.text).join('');
  return {
    content,
    reasoning: blocks.filter((block) => block.type === 'thinking').map((block) => block.thinking).join(''),
    finishReason: (json && json.stop_reason) || 'end_turn',
    usage: {
      inputTokens: Number((json && json.usage && json.usage.input_tokens) || 0),
      outputTokens: Number((json && json.usage && json.usage.output_tokens) || 0),
    },
  };
}

/* ------------------------------------------------------------- gemini ---- */

export function geminiParts(message) {
  const text = attachmentText(message);
  const parts = [];
  if (text) parts.push({ text });
  for (const image of imagesOf(message)) {
    const parsed = parseDataUrl(image.dataUrl);
    if (parsed) parts.push({ inlineData: { mimeType: parsed.mime, data: parsed.data } });
  }
  return parts.length ? parts : [{ text: '' }];
}

export function buildGeminiRequest(provider, { model, messages, system, stream }) {
  const base = String(provider.baseUrl || '').replace(/\/+$/, '');
  const method = stream ? 'streamGenerateContent' : 'generateContent';
  const url = `${base}/models/${encodeURIComponent(model)}:${method}${stream ? '?alt=sse' : ''}`;
  const body = {
    contents: messages.map((message) => ({
      role: message.role === 'assistant' ? 'model' : 'user',
      parts: geminiParts(message),
    })),
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  return {
    url,
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': provider.key || '',
    },
    body,
  };
}

export function parseGemini(json) {
  const candidate = (json && json.candidates && json.candidates[0]) || {};
  const parts = (candidate.content && candidate.content.parts) || [];
  const usage = (json && json.usageMetadata) || {};
  return {
    content: parts.map((part) => part.text || '').join(''),
    reasoning: '',
    finishReason: candidate.finishReason || 'STOP',
    usage: {
      inputTokens: Number(usage.promptTokenCount || 0),
      outputTokens: Number(usage.candidatesTokenCount || 0),
    },
  };
}

/* --------------------------------------------------------- requests ------ */

export function buildRequest(provider, options) {
  const protocol = normalizeProtocol(provider.protocol);
  if (protocol === 'anthropic') return buildAnthropicRequest(provider, options);
  if (protocol === 'gemini') return buildGeminiRequest(provider, options);
  return buildOpenAIRequest(provider, options);
}

export function parseReply(provider, json) {
  const protocol = normalizeProtocol(provider.protocol);
  if (protocol === 'anthropic') return parseAnthropic(json);
  if (protocol === 'gemini') return parseGemini(json);
  return parseOpenAI(json);
}

/* ------------------------------------------------------------- stream ---- */

export function createSSEParser(onEvent) {
  let buffer = '';
  function emitBlock(block) {
    if (!block.trim()) return;
    let event = 'message';
    const data = [];
    for (const line of block.split(/\r?\n/)) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    if (!data.length) return;
    const payload = data.join('\n');
    onEvent({ event, data: payload });
  }
  return {
    push(chunk) {
      buffer += chunk;
      let index;
      while ((index = buffer.search(/\r?\n\r?\n/)) >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index).replace(/^\r?\n\r?\n/, '');
        emitBlock(block);
      }
    },
    flush() {
      if (buffer.trim()) emitBlock(buffer);
      buffer = '';
    },
  };
}

// Turn one provider stream event into a normalised delta.
export function parseStreamEvent(provider, { event, data }) {
  if (data === '[DONE]') return { done: true };
  let json;
  try {
    json = JSON.parse(data);
  } catch {
    return {};
  }
  const protocol = normalizeProtocol(provider.protocol);
  if (protocol === 'gemini') {
    const parsed = parseGemini(json);
    return { delta: parsed.content, usage: parsed.usage, finishReason: parsed.finishReason };
  }
  if (protocol === 'anthropic') {
    if (json.type === 'content_block_delta') {
      return { delta: json.delta?.text || json.delta?.thinking || '' };
    }
    if (json.type === 'message_delta') {
      return {
        usage: {
          inputTokens: Number(json.usage?.input_tokens || 0),
          outputTokens: Number(json.usage?.output_tokens || 0),
        },
        finishReason: json.delta?.stop_reason,
      };
    }
    if (json.type === 'message_stop') return { done: true };
    if (json.type === 'error') return { error: json.error?.message || 'Provider stream error' };
    if (event === 'error') return { error: data };
    return {};
  }
  const choice = (json.choices && json.choices[0]) || {};
  const delta = choice.delta || {};
  return {
    delta: delta.content || '',
    reasoning: delta.reasoning || delta.reasoning_content || '',
    finishReason: choice.finish_reason,
    usage: json.usage ? {
      inputTokens: Number(json.usage.prompt_tokens || 0),
      outputTokens: Number(json.usage.completion_tokens || 0),
    } : undefined,
  };
}

/* -------------------------------------------------------------- models --- */

export async function fetchRemoteModels(provider, key, { signal } = {}) {
  const base = String(provider.baseUrl || '').replace(/\/+$/, '');
  let url = `${base}/models`;
  const headers = {};
  if (provider.id === 'gemini') {
    url = `${base}/models?pageSize=100`;
    headers['x-goog-api-key'] = key || '';
  } else {
    headers.Authorization = `Bearer ${key || ''}`;
  }
  const res = await fetch(url, { headers, signal });
  if (!res.ok) throw new Error(`HTTP ${res.status} while listing models`);
  const json = await res.json();
  if (provider.id === 'gemini') {
    return (json.models || [])
      .filter((model) => (model.supportedGenerationMethods || []).includes('generateContent'))
      .map((model) => String(model.name || '').replace(/^models\//, ''))
      .filter(Boolean);
  }
  return (json.data || json.models || [])
    .map((model) => (typeof model === 'string' ? model : model.id))
    .filter(Boolean);
}
