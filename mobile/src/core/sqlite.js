// SQLite storage for the native mobile app.
//
// The rest of the app already talks to a tiny key/value storage interface
// (`get`, `set`, `remove`, `keys`), so SQLite backs that same interface instead
// of leaking SQL into sessions, settings or keys. A native connection is opened
// once, the schema is created, and operations are serialised so concurrent
// screen renders cannot interleave statements on one connection.
//
// In a browser `openSqliteConnection` returns null and storage.js keeps its
// localStorage adapter; the web preview and smoke tests stay dependency free.
import { isNative } from './util.js';

export const DB_NAME = 'ultron';
export const DB_VERSION = 1;

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS kv (
     key TEXT PRIMARY KEY NOT NULL,
     value TEXT NOT NULL,
     updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
   )`,
  `CREATE INDEX IF NOT EXISTS kv_updated_at ON kv (updated_at)`,
  `CREATE TABLE IF NOT EXISTS meta (
     key TEXT PRIMARY KEY NOT NULL,
     value TEXT
   )`,
];

const SQL = {
  select: 'SELECT value FROM kv WHERE key = ? LIMIT 1',
  upsert: `INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  remove: 'DELETE FROM kv WHERE key = ?',
  keys: 'SELECT key FROM kv ORDER BY key',
  count: 'SELECT COUNT(*) AS count FROM kv',
  pages: 'PRAGMA page_count',
  pageSize: 'PRAGMA page_size',
  meta: 'SELECT value FROM meta WHERE key = ? LIMIT 1',
  setMeta: `INSERT INTO meta (key, value) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  import: 'INSERT OR IGNORE INTO kv (key, value, updated_at) VALUES (?, ?, ?)',
  vacuum: 'VACUUM',
};

export { SQL };

export function isSqliteAvailable() {
  return isNative();
}

/**
 * Open (or create) the native database. Returns
 * `{ plugin, db, database, backend: 'sqlite', close() }`, or null when the app
 * is running in a browser.
 */
export async function openSqliteConnection(options = {}) {
  if (!options.plugin && !isSqliteAvailable()) return null;
  let plugin = options.plugin;
  if (!plugin) {
    try {
      const mod = await import('@capacitor-community/sqlite');
      plugin = mod.CapacitorSQLite;
    } catch (error) {
      console.warn('[ultron] SQLite plugin unavailable, using preferences', error?.message || error);
      return null;
    }
  }
  if (!plugin) return null;

  const database = options.database || DB_NAME;
  const version = Number(options.version || DB_VERSION);

  // The plugin keeps one connection per database; reuse it when a reload or a
  // second screen asks for storage again.
  let db = null;
  try {
    if (typeof plugin.isConnection === 'function') {
      const existing = await plugin.isConnection(database, false);
      if (existing && existing.result) db = await plugin.retrieveConnection(database, false);
    }
  } catch {}
  if (!db) db = await plugin.createConnection(database, false, 'no-encryption', version, false);
  await db.open();
  await db.execute(SCHEMA.join(';\n') + ';');

  let closed = false;
  return {
    plugin,
    db,
    database,
    backend: 'sqlite',
    async close() {
      if (closed) return;
      closed = true;
      try { await plugin.closeConnection(database, false); } catch {}
    },
  };
}

/**
 * Adapt a SQLite connection to the storage adapter interface. Values are the
 * JSON strings produced by createStorage(); this module never parses them.
 */
export function createSqliteAdapter(handle, options = {}) {
  if (!handle || !handle.db) throw new Error('A SQLite connection is required');
  const db = handle.db;
  const now = options.now || (() => new Date().toISOString());
  let chain = Promise.resolve();

  // One connection cannot run two statements at once. Queue everything, but
  // keep the queue alive after a failure.
  function serial(task) {
    const next = chain.then(task, task);
    chain = next.then(() => undefined, () => undefined);
    return next;
  }

  const adapter = {
    backend: 'sqlite',
    database: handle.database || DB_NAME,

    get(key) {
      return serial(async () => {
        const result = await db.query(SQL.select, [String(key)]);
        const row = result && Array.isArray(result.values) ? result.values[0] : null;
        return row && row.value != null ? String(row.value) : null;
      });
    },

    set(key, value) {
      return serial(async () => {
        const text = typeof value === 'string' ? value : JSON.stringify(value);
        await db.run(SQL.upsert, [String(key), text, now()]);
        return true;
      });
    },

    remove(key) {
      return serial(async () => {
        await db.run(SQL.remove, [String(key)]);
        return true;
      });
    },

    keys() {
      return serial(async () => {
        const result = await db.query(SQL.keys);
        const rows = result && Array.isArray(result.values) ? result.values : [];
        return rows.map((row) => String(row.key));
      });
    },

    /* Copy keys from the old preferences adapter exactly once. Existing rows
     * win, so a partially populated database is never overwritten by stale
     * preferences. */
    async migrate(legacy) {
      if (!legacy) return { migrated: false, count: 0 };
      return serial(async () => {
        const marker = await db.query(SQL.meta, ['preferences_migrated']);
        const already = marker && Array.isArray(marker.values) && marker.values.length;
        if (already) return { migrated: false, count: 0 };
        let keys = [];
        try { keys = await legacy.keys(); } catch {}
        let count = 0;
        for (const key of keys) {
          let value = null;
          try { value = await legacy.get(key); } catch {}
          if (value == null) continue;
          await db.run(SQL.import, [String(key), String(value), now()]);
          count++;
        }
        await db.run(SQL.setMeta, ['preferences_migrated', new Date().toISOString()]);
        await db.run(SQL.setMeta, ['preferences_migrated_count', String(count)]);
        return { migrated: true, count };
      });
    },

    async stats() {
      return serial(async () => {
        let keys = 0;
        let pages = 0;
        let pageSize = 0;
        try {
          const count = await db.query(SQL.count);
          keys = Number((count.values && count.values[0] && count.values[0].count) || 0);
        } catch {}
        try {
          const page = await db.query(SQL.pages);
          pages = Number((page.values && page.values[0] && page.values[0].page_count) || 0);
        } catch {}
        try {
          const size = await db.query(SQL.pageSize);
          pageSize = Number((size.values && size.values[0] && size.values[0].page_size) || 0);
        } catch {}
        return {
          backend: 'sqlite',
          database: adapter.database,
          keys,
          bytes: pages && pageSize ? pages * pageSize : 0,
        };
      });
    },

    vacuum() {
      return serial(async () => {
        await db.execute(SQL.vacuum);
        return true;
      });
    },
  };

  return adapter;
}
