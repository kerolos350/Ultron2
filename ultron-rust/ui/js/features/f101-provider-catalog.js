'use strict';
// F101 OpenCode provider catalogue. OpenCode discovers its provider list from
// https://models.dev/api.json, so Ultron reads the same catalogue: 300+ hosted
// providers with the env vars that hold their key, the AI-SDK package that talks
// to them, an API base URL, a docs link and a full model list (context window,
// price and capabilities included). Adding one is a single call that turns a
// catalogue entry into a F066 custom provider, so it shows up everywhere a
// provider already does: the model picker, Settings → Models & keys, the CLI and
// the slash commands.
const fs = require('fs');
const path = require('path');

const CATALOG_URL = 'https://models.dev/api.json';
const CATALOG_TTL = 24 * 60 * 60 * 1000;
const DEFAULT_LIMIT = 50;

/* Providers the catalogue identifies by SDK package rather than by `api`. The
 * base URL is the SDK's own default endpoint. A catalogue entry with an
 * explicit `api` always wins over this table. */
const NPM_BASE = {
  '@ai-sdk/openai': 'https://api.openai.com/v1',
  '@ai-sdk/anthropic': 'https://api.anthropic.com/v1',
  '@ai-sdk/google': 'https://generativelanguage.googleapis.com/v1beta',
  '@ai-sdk/xai': 'https://api.x.ai/v1',
  '@ai-sdk/groq': 'https://api.groq.com/openai/v1',
  '@ai-sdk/mistral': 'https://api.mistral.ai/v1',
  '@ai-sdk/cerebras': 'https://api.cerebras.ai/v1',
  '@ai-sdk/togetherai': 'https://api.together.xyz/v1',
  '@ai-sdk/deepinfra': 'https://api.deepinfra.com/v1/openai',
  '@ai-sdk/perplexity': 'https://api.perplexity.ai',
  '@openrouter/ai-sdk-provider': 'https://openrouter.ai/api/v1',
};

/* A few catalogue ids whose endpoint is not in `api` and whose SDK package is
 * shared with many providers (`@ai-sdk/openai-compatible`). */
const ID_BASE = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta',
  xai: 'https://api.x.ai/v1',
  groq: 'https://api.groq.com/openai/v1',
  mistral: 'https://api.mistral.ai/v1',
  deepseek: 'https://api.deepseek.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  githubcopilot: 'https://api.githubcopilot.com',
};

/* Providers Ultron's three protocols cannot carry. They stay visible in the
 * catalogue so nothing silently disappears, but an install reports why. */
const UNSUPPORTED = [
  { match: /amazon-bedrock/i, reason: 'Amazon Bedrock needs AWS SigV4 credentials, which Ultron does not manage.' },
  { match: /google-vertex/i, reason: 'Vertex AI needs a Google service account, which Ultron does not manage.' },
  { match: /@ai-sdk\/azure/i, reason: 'Azure OpenAI needs a resource name and api-version; add it as a custom OpenAI-compatible provider.' },
  { match: /cohere/i, reason: 'Cohere uses a bespoke /v2/chat protocol; add it as a custom provider when it speaks OpenAI.' },
];

const NON_CHAT = ['image', 'transcription', 'embedding', 'audio', 'video', 'speech', 'rerank', 'moderation'];

/* The protocol Ultron uses to reach this provider. Anthropic and Google keep
 * their own wire format; everything else is OpenAI Chat Completions. */
function protocolFor(entry = {}) {
  const npm = String(entry.npm || '').toLowerCase();
  const api = String(entry.api || '').toLowerCase();
  const id = String(entry.id || '').toLowerCase();
  if (npm.includes('anthropic') || /anthropic/.test(api) || /anthropic/.test(id)) return 'anthropic';
  if (npm.includes('google') || /generativelanguage|vertex|gemini/.test(api) || id === 'google' || id === 'google-vertex' || /gemini/.test(id)) return 'gemini';
  return 'openai';
}

function isAbsoluteUrl(value) {
  const text = String(value || '').trim();
  return /^https?:\/\//i.test(text) && !text.includes('${');
}

/* Where to send requests. The catalogue's own `api` wins, then a known default
 * for the SDK package or the provider id, then nothing (unsupported). */
function baseUrlFor(entry = {}) {
  if (isAbsoluteUrl(entry.api)) return String(entry.api).replace(/\/+$/, '');
  const npm = String(entry.npm || '').toLowerCase();
  if (NPM_BASE[npm]) return NPM_BASE[npm];
  const id = String(entry.id || '').toLowerCase();
  if (ID_BASE[id]) return ID_BASE[id];
  return null;
}

function unsupportedReason(entry = {}) {
  const haystack = `${entry.id || ''} ${entry.npm || ''} ${entry.api || ''}`;
  const hit = UNSUPPORTED.find((rule) => rule.match.test(haystack));
  if (hit) return hit.reason;
  if (!baseUrlFor(entry)) return 'The catalogue lists no OpenAI-compatible API base URL for this provider.';
  return null;
}

function isChatModel(model = {}) {
  const type = String(model.type || 'chat').toLowerCase();
  if (NON_CHAT.includes(type)) return false;
  const output = model.modalities && model.modalities.output;
  if (Array.isArray(output) && output.length && !output.includes('text')) return false;
  return true;
}

/* Every chat-capable model on the entry, richest first: tool-capable models,
 * then newest, so the default choice is a working function-calling model. */
function catalogModels(entry = {}) {
  const models = Object.values(entry.models || {}).filter(isChatModel);
  const rank = (m) => (m.tool_call ? 0 : 1);
  models.sort((a, b) => rank(a) - rank(b)
    || String(b.release_date || b.last_updated || '').localeCompare(String(a.release_date || a.last_updated || ''))
    || String(a.id).localeCompare(String(b.id)));
  return models.map((m) => ({
    id: m.id,
    name: m.name || m.id,
    context: (m.limit && (m.limit.context || m.limit.input)) || null,
    maxOutput: (m.limit && m.limit.output) || null,
    toolCall: Boolean(m.tool_call),
    reasoning: Boolean(m.reasoning),
    cost: m.cost || null,
    releaseDate: m.release_date || m.last_updated || null,
  }));
}

/* The full install plan for one catalogue entry: protocol, endpoint, key env
 * vars, chat models and whether Ultron can talk to it at all. */
function planProvider(entry = {}, args = {}) {
  const reason = unsupportedReason(entry);
  const models = catalogModels(entry);
  const defaultModel = args.model || (models[0] && models[0].id) || null;
  return {
    id: String(entry.id || ''),
    name: entry.name || entry.id || '',
    protocol: protocolFor(entry),
    baseUrl: baseUrlFor(entry),
    env: Array.isArray(entry.env) ? entry.env : [],
    npm: entry.npm || null,
    api: entry.api || null,
    doc: entry.doc || null,
    supported: !reason,
    reason: reason || null,
    models,
    modelCount: models.length,
    defaultModel,
  };
}

/* A light summary for a 300-row list — no sorting, no per-model shaping. */
function summarize(entry = {}) {
  const reason = unsupportedReason(entry);
  const models = Object.values(entry.models || {});
  const chat = models.filter(isChatModel).length;
  return {
    id: String(entry.id || ''),
    name: entry.name || entry.id || '',
    protocol: protocolFor(entry),
    baseUrl: baseUrlFor(entry),
    env: Array.isArray(entry.env) ? entry.env : [],
    npm: entry.npm || null,
    doc: entry.doc || null,
    supported: !reason,
    reason: reason || null,
    models: models.length,
    chatModels: chat,
  };
}

function catalogCacheFile(ctx) {
  const dir = path.join(ctx.dataDir, 'catalog');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'models.dev.json');
}

async function fetchCatalog(url, timeoutMs) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'ultron-provider-catalog', Accept: 'application/json' },
      signal: AbortSignal.timeout(Number(timeoutMs || 20000)),
    });
    if (!res.ok) return { ok: false, code: 'EHTTP', detail: `HTTP ${res.status} from ${url}` };
    const json = await res.json();
    if (!json || typeof json !== 'object' || Array.isArray(json)) return { ok: false, code: 'EBADJSON', detail: 'Catalogue was not an object keyed by provider id' };
    return { ok: true, providers: json };
  } catch (error) {
    const code = error && error.name === 'TimeoutError' ? 'ETIMEOUT' : 'ENETWORK';
    return { ok: false, code, detail: (error && error.message) || 'Could not reach the catalogue' };
  }
}

function readJsonFile(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/* Read the catalogue from cache, a local file or the network. `refresh` forces a
 * network read; a cached copy is still served when the network is down. */
async function loadCatalog(ctx, args = {}) {
  const file = catalogCacheFile(ctx);
  const cached = readJsonFile(file);
  const ttl = Number(args.ttlMs || CATALOG_TTL);
  const hasCache = Boolean(cached && cached.providers && typeof cached.providers === 'object');

  if (args.path || args.dir) {
    const abs = ctx.sandbox.resolve(args.path || args.dir);
    const providers = readJsonFile(abs);
    if (!providers || typeof providers !== 'object' || Array.isArray(providers)) {
      return { status: 'error', code: 'EBADJSON', detail: `Not a provider catalogue: ${abs}` };
    }
    fs.writeFileSync(file, JSON.stringify({ at: Date.now(), source: abs, providers }));
    return { status: 'ok', providers, count: Object.keys(providers).length, at: Date.now(), source: abs, fromCache: false };
  }

  if (hasCache && !args.refresh && Date.now() - Number(cached.at || 0) < ttl) {
    return { status: 'ok', providers: cached.providers, count: Object.keys(cached.providers).length, at: cached.at, source: cached.source, fromCache: true };
  }

  const fetched = await fetchCatalog(args.url || CATALOG_URL, args.timeoutMs);
  if (!fetched.ok) {
    if (hasCache) {
      return { status: 'ok', providers: cached.providers, count: Object.keys(cached.providers).length, at: cached.at, source: cached.source, fromCache: true, stale: true, warning: fetched.detail };
    }
    return { status: 'error', code: fetched.code, detail: fetched.detail };
  }

  fs.writeFileSync(file, JSON.stringify({ at: Date.now(), source: args.url || CATALOG_URL, providers: fetched.providers }));
  return { status: 'ok', providers: fetched.providers, count: Object.keys(fetched.providers).length, at: Date.now(), source: args.url || CATALOG_URL, fromCache: false };
}

function findEntry(providers, id) {
  const needle = String(id || '').trim();
  if (!needle) return null;
  if (providers[needle]) return providers[needle];
  const lower = needle.toLowerCase();
  const byId = Object.values(providers).find((p) => String(p.id || '').toLowerCase() === lower);
  if (byId) return byId;
  return Object.values(providers).find((p) => String(p.name || '').toLowerCase() === lower) || null;
}

/* Page through the catalogue, searching id, name and SDK package. */
async function listCatalogProviders(ctx, args = {}) {
  const catalog = await loadCatalog(ctx, args);
  if (catalog.status !== 'ok') return catalog;
  const query = String(args.query || '').trim().toLowerCase();
  let rows = Object.values(catalog.providers).map(summarize).filter((p) => p.id);
  const all = rows.length;
  if (query) {
    rows = rows.filter((p) => p.id.toLowerCase().includes(query)
      || p.name.toLowerCase().includes(query)
      || String(p.npm || '').toLowerCase().includes(query)
      || p.env.some((name) => name.toLowerCase().includes(query)));
  }
  if (args.supportedOnly) rows = rows.filter((p) => p.supported);
  rows.sort((a, b) => (b.chatModels - a.chatModels) || a.id.localeCompare(b.id));
  const limit = Math.max(1, Math.min(Number(args.limit) || DEFAULT_LIMIT, 500));
  const offset = Math.max(0, Number(args.offset) || 0);
  const page = rows.slice(offset, offset + limit);
  return {
    status: 'ok',
    total: all,
    matched: rows.length,
    offset,
    limit,
    supported: rows.filter((p) => p.supported).length,
    providers: page,
    fromCache: Boolean(catalog.fromCache),
    stale: Boolean(catalog.stale),
    source: catalog.source,
    at: catalog.at,
  };
}

/* One catalogue entry with its full, ready-to-install plan. */
async function catalogProvider(ctx, args = {}) {
  const catalog = await loadCatalog(ctx, args);
  if (catalog.status !== 'ok') return catalog;
  const entry = findEntry(catalog.providers, args.id || args.provider);
  if (!entry) return { status: 'error', code: 'ENOENT', detail: `No catalogue provider ${args.id || args.provider}` };
  return { status: 'ok', provider: entry, plan: planProvider(entry, args), fromCache: Boolean(catalog.fromCache) };
}

/* The key for an entry: the argument first, then whatever the catalogue says
 * the provider reads from the environment, exactly like OpenCode does. */
function pickKey(entry, args = {}) {
  if (args.apiKey) return String(args.apiKey);
  if (args.useEnv === false) return '';
  const names = Array.isArray(entry.env) ? entry.env : [];
  for (const name of names) {
    const value = process.env[name];
    if (value && String(value).trim()) return String(value).trim();
  }
  return '';
}

/* Turn a catalogue entry into a F066 custom provider. Models come straight from
 * the catalogue, so no discovery round trip is needed and adding a key is
 * enough to make the provider immediately usable. */
async function addCatalogProvider(ctx, args = {}) {
  const id = String(args.id || args.provider || '').trim();
  if (!id) return { status: 'error', code: 'EEMPTY', detail: 'provider id is required' };
  const catalog = await loadCatalog(ctx, args);
  if (catalog.status !== 'ok') return catalog;
  const entry = findEntry(catalog.providers, id);
  if (!entry) return { status: 'error', code: 'ENOENT', detail: `No catalogue provider ${id}` };

  const plan = planProvider(entry, args);
  if (!plan.supported) return { status: 'error', code: 'EUNSUPPORTED', detail: plan.reason, provider: plan.id };
  if (!plan.baseUrl) return { status: 'error', code: 'ENOURL', detail: `${plan.id} has no usable API base URL`, provider: plan.id };

  const apiKey = pickKey(entry, args);
  const models = Array.isArray(args.models) && args.models.length
    ? args.models.map(String)
    : plan.models.map((m) => m.id);
  if (!models.length) return { status: 'error', code: 'ENOMODELS', detail: `${plan.id} lists no chat models`, provider: plan.id };

  const res = await ctx.invoke('F066', 'addProvider', {
    id: plan.id,
    name: args.name || plan.name,
    protocol: plan.protocol,
    baseUrl: plan.baseUrl,
    models,
    model: args.model || plan.defaultModel || models[0],
    apiKey: apiKey || undefined,
    headers: args.headers || {},
    discover: false,
  });
  if (!res || res.status !== 'ok') return { ...(res || {}), provider: plan.id, catalog: true };

  // Remember where the provider came from so Settings can show its docs, price
  // and env hint without re-reading the whole catalogue.
  try {
    const meta = ctx.store('catalog-meta').get('list', {});
    meta[plan.id] = {
      catalog: true,
      source: catalog.source,
      doc: plan.doc,
      npm: plan.npm,
      env: plan.env,
      models: models.length,
      keyFromEnv: !args.apiKey && Boolean(apiKey),
      at: new Date().toISOString(),
    };
    ctx.store('catalog-meta').set('list', meta);
  } catch { /* meta is a display nicety; never fail an install over it */ }

  return {
    status: 'ok',
    catalog: true,
    provider: plan.id,
    name: args.name || plan.name,
    protocol: plan.protocol,
    baseUrl: plan.baseUrl,
    models,
    count: models.length,
    defaultModel: args.model || plan.defaultModel || models[0],
    keyStored: Boolean(apiKey),
    env: plan.env,
    doc: plan.doc,
    hasKey: Boolean(apiKey),
    reason: null,
  };
}

/* Catalogue provenance for an installed provider, for Settings. */
function catalogMeta(ctx, args = {}) {
  const list = ctx.store('catalog-meta').get('list', {});
  if (args.id || args.provider) return { status: 'ok', meta: list[args.id || args.provider] || null };
  return { status: 'ok', meta: list, count: Object.keys(list).length };
}

function removeCatalogMeta(ctx, args = {}) {
  const id = String(args.id || args.provider || '');
  const list = ctx.store('catalog-meta').get('list', {});
  if (list[id]) { delete list[id]; ctx.store('catalog-meta').set('list', list); }
  return { status: 'ok', removed: id };
}

module.exports = {
  id: 'F101',
  name: 'Provider catalogue',
  part: 2,
  description: 'The OpenCode provider catalogue (models.dev): browse 300+ hosted providers, then add any one as a configured provider with its endpoint, key environment variables and full model list.',
  functions: ['loadCatalog', 'listCatalogProviders', 'catalogProvider', 'addCatalogProvider'],
  actions: {
    loadCatalog, listCatalogProviders, catalogProvider, addCatalogProvider,
    catalogMeta, removeCatalogMeta, planProvider, protocolFor, baseUrlFor, catalogModels, summarize,
  },
  async selftest(ctx) {
    // A small fixture stands in for models.dev so the test never needs the
    // network: an OpenAI-compatible gateway, a bare Anthropic and Google entry,
    // an unsupported cloud provider, and a couple of non-chat models to skip.
    const fixture = {
      'demo-gw': {
        id: 'demo-gw', name: 'Demo Gateway', env: ['DEMO_GW_KEY'],
        npm: '@ai-sdk/openai-compatible', api: 'https://gateway.example.com/v1',
        doc: 'https://example.com/docs',
        models: {
          'gw-fast': { id: 'gw-fast', name: 'GW Fast', tool_call: true, modalities: { output: ['text'] }, limit: { context: 128000, output: 8192 }, cost: { input: 1, output: 2 } },
          'gw-image': { id: 'gw-image', name: 'GW Image', type: 'image', modalities: { output: ['image'] } },
        },
      },
      'demo-anthropic': {
        id: 'demo-anthropic', name: 'Demo Anthropic', env: ['DEMO_ANTHROPIC_KEY'],
        npm: '@ai-sdk/anthropic',
        models: { 'demo-claude': { id: 'demo-claude', name: 'Demo Claude', tool_call: true } },
      },
      google: {
        id: 'google', name: 'Google', env: ['GEMINI_API_KEY'],
        npm: '@ai-sdk/google',
        models: { 'demo-gemini': { id: 'demo-gemini', name: 'Demo Gemini', tool_call: true } },
      },
      'amazon-bedrock': {
        id: 'amazon-bedrock', name: 'Amazon Bedrock', env: ['AWS_ACCESS_KEY_ID'],
        npm: '@ai-sdk/amazon-bedrock',
        models: { 'demo-bedrock': { id: 'demo-bedrock', name: 'Demo Bedrock' } },
      },
    };
    const file = ctx.sandbox.resolve('.ultron-test/catalog.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(fixture));

    const loaded = await loadCatalog(ctx, { path: '.ultron-test/catalog.json' });
    const listed = await listCatalogProviders(ctx, { path: '.ultron-test/catalog.json' });
    const found = await listCatalogProviders(ctx, { path: '.ultron-test/catalog.json', query: 'gw' });
    const one = await catalogProvider(ctx, { path: '.ultron-test/catalog.json', id: 'demo-anthropic' });

    const gwPlan = planProvider(fixture['demo-gw']);
    const googlePlan = planProvider(fixture.google);
    const bedrockPlan = planProvider(fixture['amazon-bedrock']);
    const plansOk = gwPlan.protocol === 'openai' && gwPlan.baseUrl === 'https://gateway.example.com/v1'
      && gwPlan.modelCount === 1 && gwPlan.models[0].id === 'gw-fast'
      && googlePlan.protocol === 'gemini' && googlePlan.baseUrl === 'https://generativelanguage.googleapis.com/v1beta'
      && bedrockPlan.supported === false;

    // Install two entries; the gateway's key comes from its env var, the way
    // OpenCode reads provider keys.
    process.env.DEMO_GW_KEY = 'gw-secret-key';
    const addedGw = await addCatalogProvider(ctx, { path: '.ultron-test/catalog.json', id: 'demo-gw' });
    delete process.env.DEMO_GW_KEY;
    const addedAnthropic = await addCatalogProvider(ctx, { path: '.ultron-test/catalog.json', id: 'demo-anthropic', apiKey: 'sk-ant-demo' });
    const blocked = await addCatalogProvider(ctx, { path: '.ultron-test/catalog.json', id: 'amazon-bedrock' });

    const providers = ctx.store('providers').get('list', []);
    const gw = providers.find((p) => p.id === 'demo-gw');
    const ant = providers.find((p) => p.id === 'demo-anthropic');
    const installedOk = addedGw.status === 'ok' && addedGw.keyStored === true && addedGw.protocol === 'openai'
      && gw && gw.protocol === 'openai' && gw.baseUrl === 'https://gateway.example.com/v1'
      && gw.models.length === 1 && gw.models[0] === 'gw-fast' && gw.defaultModel === 'gw-fast'
      && gw.keyName && ctx.keys.has(gw.keyName)
      && addedAnthropic.status === 'ok' && ant && ant.protocol === 'anthropic'
      && ant.baseUrl === 'https://api.anthropic.com/v1' && ant.models.includes('demo-claude')
      && blocked.code === 'EUNSUPPORTED';

    const meta = catalogMeta(ctx, { id: 'demo-gw' });
    const metaOk = meta.meta && meta.meta.catalog === true && meta.meta.keyFromEnv === true;

    // Clean up so a later feature never sees these providers.
    for (const id of ['demo-gw', 'demo-anthropic']) {
      await ctx.invoke('F066', 'removeProvider', { id });
      removeCatalogMeta(ctx, { id });
    }
    fs.rmSync(file, { force: true });

    return {
      ok: loaded.status === 'ok' && loaded.count === 4
        && listed.status === 'ok' && listed.total === 4 && listed.supported === 3
        && found.status === 'ok' && found.matched === 1 && found.providers[0].id === 'demo-gw'
        && one.status === 'ok' && one.plan.protocol === 'anthropic' && one.plan.doc === null
        && plansOk && installedOk && metaOk,
      detail: `catalog=${loaded.count} supported=${listed.supported} search=${found.matched} proto=${one.plan.protocol} gw=${addedGw.status}/${addedGw.models && addedGw.models.length} anthropic=${addedAnthropic.status} bedrock=${blocked.code} meta=${metaOk}`,
    };
  },
};
