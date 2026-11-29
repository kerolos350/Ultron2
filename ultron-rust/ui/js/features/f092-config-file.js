'use strict';
/* F092 Config file: one hand-editable file for settings and providers.
 *
 * The provider shape follows the OpenCode configuration style:
 *
 *   {
 *     "settings": { "model": "openrouter:deepseek/deepseek-r1:free", "theme": "dark" },
 *     "provider": {
 *       "openrouter": {
 *         "npm": "@ai-sdk/openai-compatible",
 *         "name": "OpenRouter",
 *         "options": { "baseURL": "https://openrouter.ai/api/v1", "apiKey": "{env:OPENROUTER_API_KEY}" },
 *         "models": { "deepseek/deepseek-r1:free": { "name": "DeepSeek R1 (free)" } }
 *       }
 *     }
 *   }
 *
 * Files are read from the workspace first, then the user data directory:
 *   ultron.config.json, opencode.json, .ultron/config.json, ~/.ultron/config.json
 * Later files override earlier ones. Providers imported from config are tagged
 * `source: "config"` and replaced on every reload; providers added through the
 * UI are left untouched. JSON comments and trailing commas are tolerated.
 */
const fs = require('fs');
const path = require('path');

const CONFIG_NAMES = ['ultron.config.json', 'opencode.json'];

function stripComments(text) {
  let out = '';
  let quote = null;
  let escape = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];
    if (quote) {
      out += char;
      if (escape) escape = false;
      else if (char === '\\') escape = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      out += char;
      continue;
    }
    if (char === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      out += '\n';
      continue;
    }
    if (char === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 1;
      continue;
    }
    out += char;
  }
  // Trailing commas before a closing brace/bracket are a common hand-edit slip.
  return out.replace(/,\s*([}\]])/g, '$1');
}

function parseJsonc(text) {
  return JSON.parse(stripComments(String(text || '').replace(/^\uFEFF/, '')));
}

function candidateFiles(ctx, explicit) {
  if (explicit) return [path.resolve(explicit)];
  const files = [];
  const push = (file) => { if (file && !files.includes(file)) files.push(file); };
  for (const name of CONFIG_NAMES) push(path.join(ctx.root, name));
  push(path.join(ctx.root, '.ultron', 'config.json'));
  push(path.join(ctx.dataDir, 'config.json'));
  return files;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function deepMerge(base, next) {
  const out = { ...base };
  for (const [key, value] of Object.entries(next || {})) {
    out[key] = isPlainObject(value) && isPlainObject(out[key]) ? deepMerge(out[key], value) : value;
  }
  return out;
}

function envValue(value) {
  if (typeof value !== 'string') return '';
  const match = value.match(/^\{env:([A-Za-z_][A-Za-z0-9_]*)\}$/) || value.match(/^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/);
  if (match) return process.env[match[1]] || '';
  return value;
}

function providerProtocol(id, def) {
  const declared = String(def.protocol || '').toLowerCase();
  if (declared === 'anthropic' || declared === 'gemini' || declared === 'openai') return declared;
  const npm = String(def.npm || '').toLowerCase();
  if (npm.includes('anthropic')) return 'anthropic';
  if (npm.includes('google')) return 'gemini';
  const name = `${id} ${def.name || ''}`.toLowerCase();
  if (name.includes('anthropic') || name.includes('claude')) return 'anthropic';
  if (name.includes('gemini') || name.includes('google')) return 'gemini';
  return 'openai';
}

function modelIds(def) {
  const list = [];
  const push = (value) => {
    const id = String(value == null ? '' : value).replace(/^models\//i, '').trim();
    if (id && !list.includes(id)) list.push(id);
  };
  if (Array.isArray(def.models)) def.models.forEach((model) => push(typeof model === 'string' ? model : model && (model.id || model.name)));
  else if (isPlainObject(def.models)) Object.keys(def.models).forEach(push);
  if (def.model) push(def.model);
  if (Array.isArray(def.model)) def.model.forEach(push);
  return list;
}

/* Turn the OpenCode-style provider map into F066-compatible records. */
function normalizeProviderConfig(config, ctx) {
  const map = (isPlainObject(config.provider) && config.provider)
    || (isPlainObject(config.providers) && config.providers)
    || {};
  const providers = [];
  for (const [rawId, def] of Object.entries(map)) {
    if (!isPlainObject(def)) continue;
    const id = String(rawId).toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
    const options = isPlainObject(def.options) ? def.options : {};
    const baseUrl = String(def.baseUrl || def.baseURL || def.endpoint || options.baseURL || options.baseUrl || options.endpoint || '').replace(/\/+$/, '');
    if (!baseUrl) continue;
    const models = modelIds(def);
    const apiKey = envValue(def.apiKey || options.apiKey || options.key || '');
    const keyName = apiKey ? `config:${id}` : null;
    if (keyName) ctx.keys.save(keyName, apiKey);
    const modelMeta = isPlainObject(def.models) ? def.models : {};
    providers.push({
      id,
      name: String(def.name || options.name || rawId),
      protocol: providerProtocol(id, def),
      baseUrl,
      models,
      defaultModel: String(def.model || models[0] || '') || null,
      keyName,
      headers: isPlainObject(def.headers) ? def.headers : (isPlainObject(options.headers) ? options.headers : {}),
      source: 'config',
      modelMeta,
      updatedAt: new Date().toISOString(),
    });
  }
  return providers;
}

function loadConfig(ctx, args = {}) {
  const files = candidateFiles(ctx, args.file);
  const loaded = [];
  let merged = {};
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    let parsed;
    try {
      parsed = parseJsonc(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      loaded.push({ file, status: 'error', detail: error.message });
      continue;
    }
    if (!isPlainObject(parsed)) {
      loaded.push({ file, status: 'error', detail: 'Config root must be an object' });
      continue;
    }
    merged = deepMerge(merged, parsed);
    loaded.push({ file, status: 'ok' });
  }

  const settings = isPlainObject(merged.settings) ? merged.settings : {};
  for (const [key, value] of Object.entries(settings)) ctx.settings().set(key, value);

  const providers = normalizeProviderConfig(merged, ctx);
  const store = ctx.store('providers');
  const kept = store.get('list', []).filter((provider) => provider.source !== 'config');
  store.set('list', [...kept, ...providers]);

  // The provider catalogue cache must not hide config models added at startup.
  if (ctx.features.has('F007')) {
    try { ctx.store('models').set('cache', null); } catch {}
  }
  if (providers.length || Object.keys(settings).length) {
    ctx.emit('config:loaded', { providers: providers.length, settings: Object.keys(settings), files: loaded.filter((entry) => entry.status === 'ok').map((entry) => entry.file) });
  }
  return {
    status: 'ok',
    files: loaded,
    used: loaded.filter((entry) => entry.status === 'ok').map((entry) => entry.file),
    settings: Object.keys(settings),
    providers: providers.map((provider) => ({ id: provider.id, name: provider.name, models: provider.models.length })),
  };
}

function configPaths(ctx) {
  return { status: 'ok', files: candidateFiles(ctx) };
}

module.exports = {
  id: 'F092',
  name: 'Config file',
  part: 3,
  description: 'Hand-editable settings and OpenCode-style provider config with env keys, imported at boot.',
  functions: ['loadConfig', 'configPaths'],
  actions: { loadConfig, configPaths, parseJsonc, normalizeProviderConfig, deepMerge },
  async selftest(ctx) {
    const os = require('os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-config-'));
    const file = path.join(dir, 'ultron.config.json');
    fs.writeFileSync(file, `{
      // hand-editable comments are allowed
      "settings": { "theme": "light", "model": "acme:free-model:free" },
      "provider": {
        "acme": {
          "npm": "@ai-sdk/openai-compatible",
          "name": "Acme Gateway",
          "options": { "baseURL": "https://acme.test/v1", "apiKey": "{env:ULTRON_TEST_KEY}" },
          "models": { "free-model:free": { "name": "Free model" }, "paid-model": {} },
        },
      },
    }`);
    process.env.ULTRON_TEST_KEY = 'sk-config-selftest';
    const before = ctx.store('providers').get('list', []).filter((provider) => provider.source === 'config');
    const result = loadConfig(ctx, { file });
    const stored = ctx.store('providers').get('list', []).find((provider) => provider.id === 'acme' && provider.source === 'config');
    const setting = ctx.settings().get('model', '');
    const parsed = parseJsonc('{ "a": 1, /* comment */ "b": [1,2,], }');
    // Restore whatever config providers existed before the test.
    const rest = ctx.store('providers').get('list', []).filter((provider) => provider.source !== 'config');
    ctx.store('providers').set('list', [...rest, ...before]);
    delete process.env.ULTRON_TEST_KEY;
    fs.rmSync(dir, { recursive: true, force: true });
    return {
      ok: result.status === 'ok' && Boolean(stored) && stored.models.length === 2 && stored.keyName === 'config:acme'
        && stored.protocol === 'openai' && stored.baseUrl === 'https://acme.test/v1'
        && setting === 'acme:free-model:free' && parsed.a === 1 && parsed.b.length === 2,
      detail: `providers=${result.providers.length} models=${stored ? stored.models.length : 0} key=${stored ? stored.keyName : 'none'} setting=${setting}`,
    };
  },
};