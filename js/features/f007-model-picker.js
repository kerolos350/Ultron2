'use strict';
// F007 Model picker: list models from every provider, cache them, remember the choice.
// Only models that can actually be used appear in the picker: the built-in
// offline model, the catalogue of every *connected* provider, and any custom
// provider the user configured. Cached catalogues carry a version so older
// hard-coded lists are discarded.
const CATALOGUE_VERSION = 5;

function builtin() {
  return [{ id: 'ultron-local', label: 'Ultron Local (offline)', provider: 'local' }];
}

// Provider feature -> the key that must be stored before its catalogue is listed.
const PROVIDER_GATES = { F003: 'gemini', F004: 'openrouter', F005: 'nvidia' };

/* NVIDIA is also added as a custom provider (`provider:nvidia`) by the provider
 * settings, so treat either key name as "connected". */
function hasProviderKey(ctx, name) {
  try {
    return ctx.keys.has(name) || (name === 'nvidia' && ctx.keys.has('provider:nvidia'));
  } catch {
    return false;
  }
}

function connectedProviders(ctx) {
  return Object.values(PROVIDER_GATES).filter((name) => hasProviderKey(ctx, name));
}

async function listModels(ctx, args = {}) {
  const cached = ctx.store('models').get('cache', null);
  const ttl = Number(args.ttlMs || 15 * 60 * 1000);
  if (cached && cached.version === CATALOGUE_VERSION && !args.refresh && Date.now() - cached.at < ttl) {
    return { status: 'ok', models: filter(cached.models, args.query), source: 'cache', at: cached.at };
  }
  const models = [];
  for (const [id, keyName] of Object.entries(PROVIDER_GATES)) {
    if (!ctx.features.has(id)) continue;
    // Skip providers that have no key: listing unavailable models reads as fake data.
    if (!hasProviderKey(ctx, keyName)) continue;
    try {
      const fn = id === 'F003' ? 'geminiModels' : id === 'F004' ? 'orModels' : 'nvModels';
      const res = await ctx.invoke(id, fn, {});
      for (const model of res.models || []) {
        // NVIDIA ids are vendor/model pairs with no routing prefix; namespace
        // them so providerFor() sends them to F005, not the OpenRouter adapter.
        const modelId = id === 'F005' ? `nvidia:${model.id}` : model.id;
        if (!models.some((m) => m.id === modelId)) models.push({ ...model, id: modelId });
      }
    } catch (error) {
      ctx.log('warn', `model list ${id} failed: ${error.message}`);
    }
  }
  const providers = ctx.store('providers').get('list', []);
  for (const provider of providers) {
    // A provider added with only a key is only usable once discovery stored a
    // catalogue or the user named a default model. Either way, expose it.
    const names = provider.models && provider.models.length
      ? provider.models
      : (provider.defaultModel ? [provider.defaultModel] : provider.model ? [provider.model] : []);
    for (const model of names) {
      if (!model) continue;
      const id = `${provider.id}:${model}`;
      if (!models.some((m) => m.id === id)) models.push({ id, label: `${model} (${provider.name})`, provider: provider.id, providerName: provider.name });
    }
  }
  // The offline fallback is only offered when no real model is configured, so
  // users with a provider key never see a fake "Ultron Local" model.
  if (!models.length) models.push(...builtin());
  ctx.store('models').set('cache', { at: Date.now(), version: CATALOGUE_VERSION, models });
  return { status: 'ok', models: filter(models, args.query), source: 'live', connected: connectedProviders(ctx) };
}

function filter(models, query) {
  if (!query) return models;
  const q = String(query).toLowerCase();
  return models.filter((m) => m.id.toLowerCase().includes(q) || m.label.toLowerCase().includes(q));
}

function setModel(ctx, args = {}) {
  if (!args.model) throw new Error('model is required');
  ctx.settings().set('model', args.model);
  ctx.emit('model:changed', { model: args.model });
  return { status: 'ok', model: args.model };
}

function getModel(ctx) {
  return { status: 'ok', model: ctx.settings().get('model', 'ultron-local') };
}

module.exports = {
  id: 'F007',
  name: 'Model picker',
  part: 1,
  description: 'Provider catalogue, search, cache and persisted model selection.',
  functions: ['listModels', 'setModel'],
  actions: { listModels, setModel, getModel, filter },
  async selftest(ctx) {
    const list = await listModels(ctx, { refresh: true });
    const set = setModel(ctx, { model: 'ultron-local' });
    const got = getModel(ctx);
    // Filter is exercised against a synthetic catalogue so the test does not
    // depend on which providers happen to be connected.
    const probe = [{ id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' }, { id: 'ultron-local', label: 'Ultron Local' }];
    const search = filter(probe, 'gemini');
    setModel(ctx, { model: 'ultron-local' });
    return { ok: list.models.length >= 1 && search.length === 1 && got.model === 'ultron-local' && set.status === 'ok', detail: `models=${list.models.length} connected=${(list.connected || []).length} search=${search.length}` };
  },
};