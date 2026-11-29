// API keys. On a device they live in the iOS Keychain / Android Keystore-backed
// secure storage plugin; in a browser they fall back to localStorage. The app
// only ever keeps masked copies in the UI.
import { getStorage } from './storage.js';
import { isNative } from './util.js';

const INDEX_KEY = 'keys.index';
const VALUE_PREFIX = 'key.';
const SECURE_PREFIX = 'ultron.mobile.key.';

let securePlugin = null;
let secureChecked = false;

async function secureStorage() {
  if (!isNative() || secureChecked) return securePlugin;
  secureChecked = true;
  try {
    const mod = await import('@aparajita/capacitor-secure-storage');
    securePlugin = mod.SecureStorage || null;
  } catch {
    securePlugin = null;
  }
  return securePlugin;
}

export function maskKey(value) {
  const text = String(value == null ? '' : value);
  if (!text) return '';
  if (text.length <= 8) return `${text.slice(0, 2)}…${text.slice(-2)}`;
  return `${text.slice(0, 6)}…${text.slice(-4)}`;
}

export async function createKeyStore(storage = null, options = {}) {
  const store = storage || (await getStorage());
  const useSecure = options.secure !== false;
  const secure = useSecure ? await secureStorage() : null;
  const secureNames = new Set(options.secureNames || []);
  const useSecureFor = (name) => Boolean(secure) && secureNames.has(name);

  async function index() {
    const value = await store.get(INDEX_KEY, []);
    return Array.isArray(value) ? value : [];
  }

  return {
    backend: secure ? 'secure-storage' : 'local-storage',
    async get(name) {
      const key = String(name || '');
      if (!key) return null;
      try {
        if (useSecureFor(key)) {
          const value = await secure.get(SECURE_PREFIX + key);
          return value == null ? null : String(value);
        }
      } catch {}
      return store.get(VALUE_PREFIX + key, null);
    },
    async set(name, value) {
      const key = String(name || '');
      const text = String(value == null ? '' : value).trim();
      if (!key || !text) return false;
      try {
        if (secure) {
          await secure.set(SECURE_PREFIX + key, text);
          secureNames.add(key);
        }
      } catch {}
      await store.set(VALUE_PREFIX + key, text);
      const names = await index();
      if (!names.includes(key)) {
        names.push(key);
        await store.set(INDEX_KEY, names);
      }
      return true;
    },
    async remove(name) {
      const key = String(name || '');
      try {
        if (secure) await secure.remove(SECURE_PREFIX + key);
      } catch {}
      secureNames.delete(key);
      await store.remove(VALUE_PREFIX + key);
      const names = (await index()).filter((item) => item !== key);
      await store.set(INDEX_KEY, names);
      return true;
    },
    async has(name) {
      return Boolean(await this.get(name));
    },
    async names() {
      return index();
    },
    async masked(name) {
      return maskKey(await this.get(name));
    },
  };
}
