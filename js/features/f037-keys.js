'use strict';
// F037 Keys store: OS-encrypted API keys with masked display only.
// Adapters look keys up by exact name (`nvidia`, `gemini`, `openrouter`), so a
// friendly name typed in Settings ("NVIDIA NIM") must land on that identifier.
const fs = require('fs');

const KEY_ALIASES = {
  'nvidia nim': 'nvidia',
  'nvidia build': 'nvidia',
  'nvidia build.nvidia.com': 'nvidia',
  'google gemini': 'gemini',
  'google ai': 'gemini',
  'open router': 'openrouter',
  'anthropic claude': 'anthropic',
};

function normalizeKeyName(raw) {
  const name = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!name) return '';
  return KEY_ALIASES[name.toLowerCase()] || name.toLowerCase();
}

/* Action form (ctx, args) so the name can be checked from the settings UI. */
function keyName(ctx, args = {}) {
  return { status: 'ok', name: normalizeKeyName(args.name || args.raw || '') };
}

function saveKey(ctx, args = {}) {
  const name = normalizeKeyName(args.name || args.provider || '');
  const value = String(args.value || args.key || '');
  if (!name || !value) return { status: 'error', code: 'EEMPTY', detail: 'name and value are required' };
  const saved = ctx.keys.save(name, value);
  ctx.emit('keys:updated', { name, masked: saved.masked });
  return { status: 'ok', name, masked: saved.masked, stored: true };
}

function loadKey(ctx, args = {}) {
  const name = String(args.name || '');
  if (!name) return { status: 'error', code: 'EEMPTY', detail: 'name is required' };
  const exists = ctx.keys.has(name);
  return { status: 'ok', name, exists, masked: exists ? ctx.keys.maskStored(name) : null };
}

function maskKey(ctx, args = {}) {
  const value = String(args.value || '');
  if (!value) return { status: 'error', code: 'EEMPTY', detail: 'value is required' };
  return { status: 'ok', masked: value.length <= 8 ? '****' : `${value.slice(0, 4)}...${value.slice(-4)}` };
}

function listKeys(ctx) {
  return { status: 'ok', keys: ctx.keys.list(), scheme: 'safeStorage|aes-256-gcm-local' };
}

function removeKey(ctx, args = {}) {
  ctx.keys.remove(String(args.name || ''));
  return { status: 'ok', name: args.name };
}

module.exports = {
  id: 'F037',
  name: 'Keys store',
  part: 1,
  description: 'Encrypted key storage (safeStorage or AES-256-GCM) exposed only as masked values.',
  functions: ['saveKey', 'loadKey', 'maskKey'],
  actions: { saveKey, loadKey, maskKey, listKeys, normalizeKeyName: keyName, removeKey },
  async selftest(ctx) {
    const secret = 'sk-test-1234567890abcdef';
    const saved = saveKey(ctx, { name: 'selftest', value: secret });
    const loaded = loadKey(ctx, { name: 'selftest' });
    const listed = listKeys(ctx);
    removeKey(ctx, { name: 'selftest' });
    const gone = loadKey(ctx, { name: 'selftest' });
    // A key saved by an older build as plaintext ({name, value, provider}) must
    // keep working after an upgrade; this is the NVIDIA "no key stored" case.
    let legacy = null;
    try {
      const all = JSON.parse(fs.readFileSync(ctx.keys.file, 'utf8') || '{}');
      all.legacy_selftest = { name: 'legacy_selftest', value: 'nvapi-legacy-plaintext', provider: 'nvidia' };
      fs.writeFileSync(ctx.keys.file, JSON.stringify(all, null, 2), { mode: 0o600 });
      legacy = ctx.keys.load('legacy_selftest');
      removeKey(ctx, { name: 'legacy_selftest' });
    } catch { legacy = null; }
    return {
      ok: saved.masked === 'sk-t...cdef' && loaded.exists && loaded.masked === saved.masked && !JSON.stringify(loaded).includes(secret) && listed.keys.length >= 1 && !gone.exists && legacy === 'nvapi-legacy-plaintext',
      detail: `masked=${saved.masked} rawLeaked=${JSON.stringify(loaded).includes(secret)} legacy=${legacy}`,
    };
  },
};