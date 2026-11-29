// Storage: SQLite on a device (with a one-time import from Preferences),
// localStorage in a browser, and an in-memory adapter for tests. Values are
// JSON encoded so callers can store objects, arrays and primitives without
// caring about the backend.

const PREFIX = 'ultron.mobile.';

function memoryAdapter() {
  const map = new Map();
  return {
    async get(key) {
      return map.has(key) ? map.get(key) : null;
    },
    async set(key, value) {
      map.set(key, value);
    },
    async remove(key) {
      map.delete(key);
    },
    async keys() {
      return [...map.keys()];
    },
  };
}

function localAdapter() {
  return {
    async get(key) {
      try {
        return localStorage.getItem(PREFIX + key);
      } catch {
        return null;
      }
    },
    async set(key, value) {
      try {
        localStorage.setItem(PREFIX + key, value);
      } catch {}
    },
    async remove(key) {
      try {
        localStorage.removeItem(PREFIX + key);
      } catch {}
    },
    async keys() {
      try {
        return Object.keys(localStorage)
          .filter((key) => key.startsWith(PREFIX))
          .map((key) => key.slice(PREFIX.length));
      } catch {
        return [];
      }
    },
  };
}

let preferencesPromise = null;
async function preferencesAdapter() {
  if (!preferencesPromise) {
    preferencesPromise = import('@capacitor/preferences').then(({ Preferences }) => ({
      async get(key) {
        const { value } = await Preferences.get({ key: PREFIX + key });
        return value == null ? null : value;
      },
      async set(key, value) {
        await Preferences.set({ key: PREFIX + key, value });
      },
      async remove(key) {
        await Preferences.remove({ key: PREFIX + key });
      },
      async keys() {
        const { keys } = await Preferences.keys();
        return keys.filter((key) => key.startsWith(PREFIX)).map((key) => key.slice(PREFIX.length));
      },
    })).catch(() => localAdapter());
  }
  return preferencesPromise;
}

export function createMemoryStorage() {
  const adapter = memoryAdapter();
  return createStorage(adapter);
}

export function createStorage(adapter) {
  return {
    adapter,
    backend: adapter.backend || 'custom',
    // Storage details for Settings → Data & storage. Adapters that do not
    // expose counters still report their name.
    async info() {
      if (typeof adapter.stats === 'function') {
        try { return await adapter.stats(); } catch {}
      }
      return { backend: adapter.backend || 'custom' };
    },
    async get(key, fallback = null) {
      try {
        const raw = await adapter.get(key);
        if (raw == null) return fallback;
        return JSON.parse(raw);
      } catch {
        return fallback;
      }
    },
    async set(key, value) {
      try {
        await adapter.set(key, JSON.stringify(value));
      } catch (error) {
        console.warn('[ultron] storage write failed', error);
      }
    },
    async remove(key) {
      try {
        await adapter.remove(key);
      } catch {}
    },
    async keys() {
      try {
        return await adapter.keys();
      } catch {
        return [];
      }
    },
  };
}

let sqliteStoragePromise = null;

/* Native builds use SQLite for chats, settings and the session index. The first
 * launch imports any values written by older builds to Capacitor Preferences,
 * so upgrading is seamless. If the plugin cannot load (for example a platform
 * without the native project synced yet) Preferences remains the fallback. */
async function nativeStorage() {
  if (!sqliteStoragePromise) {
    sqliteStoragePromise = (async () => {
      const { openSqliteConnection, createSqliteAdapter } = await import('./sqlite.js');
      const handle = await openSqliteConnection();
      if (!handle) return null;
      const adapter = createSqliteAdapter(handle);
      try {
        const legacy = await preferencesAdapter();
        const result = await adapter.migrate(legacy);
        if (result.migrated) console.info(`[ultron] imported ${result.count} values from preferences into SQLite`);
      } catch (error) {
        console.warn('[ultron] preferences migration skipped', error?.message || error);
      }
      return createStorage(adapter);
    })().catch((error) => {
      console.warn('[ultron] SQLite unavailable, using preferences', error?.message || error);
      return null;
    });
  }
  return sqliteStoragePromise;
}

let defaultStorage = null;
export async function getStorage() {
  if (defaultStorage) return defaultStorage;
  if (globalThis.Capacitor?.isNativePlatform?.()) {
    defaultStorage = (await nativeStorage()) || createStorage(await preferencesAdapter());
  } else {
    defaultStorage = createStorage(localAdapter());
  }
  return defaultStorage;
}
