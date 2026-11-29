'use strict';
/* Ultron — provider connectivity probes.
 * Shared by the Electron IPC layer and the web server so both report the same
 * diagnosis for a stored key. */

function providerList(ctx) {
  return ctx.features.has('F066')
    ? (ctx.features.get('F066').actions.listProviders(ctx).providers || [])
    : [];
}

// Built-in adapters own their key names; a probe for one of them must still
// work even when the provider is not in the custom-provider store.
const BUILTIN_PROVIDERS = {
  nvidia: { id: 'nvidia', name: 'NVIDIA', baseUrl: 'https://integrate.api.nvidia.com/v1', keyName: 'nvidia' },
  openrouter: { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyName: 'openrouter' },
  gemini: { id: 'gemini', name: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', keyName: 'gemini' },
};

async function probeProvider(ctx, args = {}) {
  const id = String(args.id || '').trim();
  if (!id) return { ok: false, detail: 'provider id is required' };
  const provider = providerList(ctx).find((entry) => entry.id === id) || BUILTIN_PROVIDERS[id] || null;
  if (!provider) return { ok: false, detail: `Unknown provider ${id}` };
  // A key can live under the provider's own keyName, the `<id>` adapter name,
  // or the `provider:<id>` convention. Try each so a key stored by one code
  // path is not reported as missing by another.
  const candidates = [provider.keyName, id, `provider:${id}`].filter(Boolean);
  let key = null;
  for (const name of candidates) {
    try { key = ctx.keys.load(name); } catch {}
    if (key) break;
  }
  if (!key) return { ok: false, detail: 'No key stored for this provider' };
  const base = String(provider.baseUrl || '').replace(/\/+$/, '');
  // Gemini authenticates the model list with a query key, not a Bearer header.
  const endpoints = id === 'gemini'
    ? [`${base}/models?key=${encodeURIComponent(key)}`]
    : [`${base}/models`, `${base}/v1/models`];
  for (const url of endpoints) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(url, {
        method: 'GET',
        headers: id === 'gemini' ? {} : { Authorization: `Bearer ${key}` },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) return { ok: true, detail: `HTTP ${res.status} from ${url}`, status: res.status };
      if (res.status === 401 || res.status === 403) return { ok: false, detail: `Authentication failed (HTTP ${res.status})` };
    } catch (error) {
      if (error.name === 'AbortError') return { ok: false, detail: 'Timed out after 8s' };
    }
  }
  return { ok: false, detail: 'No /models endpoint answered (the key may still work for chat)' };
}

async function probeBuiltin(ctx, args = {}) {
  const name = String(args.name || '').trim();
  const urls = {
    gemini: `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(args.key || '')}`,
    openrouter: 'https://openrouter.ai/api/v1/models',
    nvidia: 'https://integrate.api.nvidia.com/v1/models',
  };
  if (!urls[name]) return { ok: false, detail: `Unknown provider ${name}` };
  let key = args.key || null;
  if (!key) { try { key = ctx.keys.load(name); } catch {} }
  const headers = name === 'gemini' ? {} : { Authorization: `Bearer ${key || ''}` };
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(urls[name], { headers, signal: controller.signal });
    clearTimeout(timer);
    return { ok: res.ok, detail: `HTTP ${res.status}`, status: res.status };
  } catch (error) {
    return { ok: false, detail: error.name === 'AbortError' ? 'Timed out after 8s' : error.message };
  }
}

module.exports = { probeProvider, probeBuiltin, providerList };
