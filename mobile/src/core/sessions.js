// Local chat history. Each session is its own storage value so a long chat does
// not rewrite the whole index on every turn.
import { getStorage } from './storage.js';
import { uid, truncate } from './util.js';

const INDEX_KEY = 'sessions.index';
const SESSION_PREFIX = 'session.';
const MAX_TITLE = 70;

function sessionKey(id) {
  return SESSION_PREFIX + id;
}

export function titleFromMessages(messages = []) {
  const first = messages.find((message) => message.role === 'user' && String(message.content || '').trim());
  return first ? truncate(first.content, MAX_TITLE) : 'New chat';
}

export function createSessionData(overrides = {}) {
  const now = new Date().toISOString();
  return {
    id: uid('chat'),
    title: 'New chat',
    createdAt: now,
    updatedAt: now,
    pinned: false,
    incognito: false,
    archived: false,
    model: '',
    workspace: '',
    remoteSessionId: null,
    messages: [],
    ...overrides,
  };
}

export async function createSessionStore(storage = null) {
  const store = storage || (await getStorage());
  let indexCache = null;

  async function index() {
    if (indexCache) return indexCache;
    const value = await store.get(INDEX_KEY, []);
    indexCache = Array.isArray(value) ? value.filter((entry) => entry && entry.id) : [];
    return indexCache;
  }

  async function writeIndex(next) {
    indexCache = next;
    await store.set(INDEX_KEY, next);
  }

  function entryOf(session) {
    return {
      id: session.id,
      title: session.title,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      pinned: Boolean(session.pinned),
      incognito: Boolean(session.incognito),
      archived: Boolean(session.archived),
      model: session.model || '',
      workspace: session.workspace || '',
      count: (session.messages || []).length,
    };
  }

  return {
    async list({ includeArchived = false } = {}) {
      const entries = (await index()).filter((entry) => includeArchived || !entry.archived);
      return entries.slice().sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return String(b.updatedAt).localeCompare(String(a.updatedAt));
      });
    },
    async search(query) {
      const q = String(query || '').trim().toLowerCase();
      const entries = await this.list();
      if (!q) return entries;
      return entries.filter((entry) => String(entry.title || '').toLowerCase().includes(q));
    },
    async get(id, { includeArchived = true } = {}) {
      if (!id) return null;
      const session = await store.get(sessionKey(id), null);
      if (!session) return null;
      if (!includeArchived && session.archived) return null;
      return {
        ...createSessionData(),
        ...session,
        messages: Array.isArray(session.messages) ? session.messages : [],
      };
    },
    async save(session) {
      if (!session || !session.id) throw new Error('A session id is required');
      const next = {
        ...createSessionData(),
        ...session,
        title: String(session.title || '').trim() || titleFromMessages(session.messages || []),
        updatedAt: new Date().toISOString(),
        messages: Array.isArray(session.messages) ? session.messages : [],
      };
      await store.set(sessionKey(next.id), next);
      const entries = (await index()).filter((entry) => entry.id !== next.id);
      entries.push(entryOf(next));
      await writeIndex(entries);
      return next;
    },
    async create(overrides = {}) {
      const session = createSessionData(overrides);
      await this.save(session);
      return session;
    },
    async update(id, patch) {
      const session = await this.get(id);
      if (!session) return null;
      return this.save({ ...session, ...patch, id });
    },
    async remove(id) {
      await store.remove(sessionKey(id));
      const entries = (await index()).filter((entry) => entry.id !== id);
      await writeIndex(entries);
      return true;
    },
    async rename(id, title) {
      return this.update(id, { title: String(title || '').trim() || 'New chat' });
    },
    async setPinned(id, pinned) {
      return this.update(id, { pinned: Boolean(pinned) });
    },
    async clearAll() {
      for (const entry of await index()) {
        await store.remove(sessionKey(entry.id));
      }
      await writeIndex([]);
      return true;
    },
  };
}
