'use strict';
// F055 Saved chats and resume: one JSONL file per session.
const fs = require('fs');
const path = require('path');

function fileFor(ctx, id) {
  return path.join(ctx.sessionsDir(), `${String(id).replace(/[^a-zA-Z0-9_.-]/g, '_')}.jsonl`);
}

function readSession(ctx, id) {
  const file = fileFor(ctx, id);
  if (!fs.existsSync(file)) return null;
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  let meta = {};
  const messages = [];
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line);
      if (parsed.__meta) meta = parsed;
      else messages.push(parsed);
    } catch {}
  }
  return { id, meta, messages };
}

function saveSession(ctx, args = {}) {
  const id = String(args.id || args.sessionId || `session-${Date.now()}`);
  const messages = Array.isArray(args.messages) ? args.messages : [];
  const file = fileFor(ctx, id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // `view` records where the chat was written (chat vs code). The search
  // palette uses it to keep Chats and Sessions as separate lists instead of
  // showing the same rows twice. `folder` is a per-session workspace override;
  // project chats fall back to the project folder when it is empty.
  const meta = { __meta: true, id, title: args.title || firstUser(messages) || 'New chat', model: args.model || ctx.settings().get('model', 'ultron-local'), view: args.view === 'code' ? 'code' : 'chat', folder: args.folder ? String(args.folder) : '', createdAt: args.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(), count: messages.length };
  const body = [JSON.stringify(meta), ...messages.map((m) => JSON.stringify(m))].join('\n') + '\n';
  // Write-then-rename so a crash mid-write cannot truncate the saved chat.
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, body);
  fs.renameSync(tmp, file);
  ctx.emit('session:saved', { id, count: messages.length });
  return { status: 'ok', id, file, count: messages.length, title: meta.title };
}

function firstUser(messages) {
  const m = messages.find((x) => x.role === 'user');
  return m ? String(m.content || '').slice(0, 60) : '';
}

function appendMessage(ctx, args = {}) {
  const id = String(args.id || args.sessionId || 'default');
  const existing = readSession(ctx, id) || { meta: {}, messages: [] };
  const messages = [...existing.messages, args.message || {}];
  return saveSession(ctx, { ...existing.meta, id, messages, title: existing.meta.title });
}

function listSessions(ctx) {
  const dir = ctx.sessionsDir();
  const sessions = [];
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith('.jsonl')) continue;
    const full = path.join(dir, file);
    try {
      const first = JSON.parse(fs.readFileSync(full, 'utf8').split('\n')[0]);
      const stat = fs.statSync(full);
      sessions.push({ id: first.id || file.replace(/\.jsonl$/, ''), title: first.title || '', model: first.model || '', view: first.view === 'code' ? 'code' : 'chat', folder: first.folder || '', count: first.count || 0, updatedAt: stat.mtime.toISOString(), bytes: stat.size });
    } catch {}
  }
  sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { status: 'ok', sessions, count: sessions.length };
}

function resumeSession(ctx, args = {}) {
  const id = args.id || args.sessionId;
  // `latest` (or no id) means the most recent session; an explicit id that does
  // not exist must fail instead of silently resuming a different chat.
  if (id && id !== 'latest') {
    const session = readSession(ctx, id);
    if (!session) return { status: 'error', code: 'ENOENT', detail: `Session not found: ${id}` };
    return { status: 'ok', ...session };
  }
  const latest = listSessions(ctx).sessions[0];
  if (!latest) return { status: 'error', code: 'ENOENT', detail: 'No saved sessions' };
  return { status: 'ok', ...readSession(ctx, latest.id) };
}

function clearSession(ctx, args = {}) {
  const id = args.id || args.sessionId || 'default';
  const session = readSession(ctx, id);
  if (!session) return { status: 'ok', id, messages: [] };
  return saveSession(ctx, { id, title: session.meta.title, messages: [] });
}

function deleteSession(ctx, args = {}) {
  const file = fileFor(ctx, args.id || args.sessionId);
  fs.rmSync(file, { force: true });
  return { status: 'ok', deleted: args.id };
}

function searchSessions(ctx, args = {}) {
  const q = String(args.query || '').toLowerCase();
  const all = listSessions(ctx).sessions;
  if (!q) return { status: 'ok', sessions: all };
  return { status: 'ok', sessions: all.filter((s) => s.title.toLowerCase().includes(q) || s.id.toLowerCase().includes(q)) };
}

module.exports = {
  id: 'F055',
  name: 'Saved chats and resume',
  part: 2,
  description: 'JSONL session persistence with list, search, resume, clear and delete.',
  functions: ['saveSession', 'resumeSession'],
  actions: { saveSession, resumeSession, listSessions, clearSession, deleteSession, searchSessions, appendMessage },
  async selftest(ctx) {
    const messages = [{ role: 'user', content: 'first question' }, { role: 'assistant', content: 'first answer' }];
    const saved = saveSession(ctx, { id: 'selftest-session', title: 'Selftest chat', view: 'code', folder: '/tmp/selftest-folder', messages });
    const listed = listSessions(ctx);
    const resumed = resumeSession(ctx, { id: 'selftest-session' });
    const cleared = clearSession(ctx, { id: 'selftest-session' });
    const after = resumeSession(ctx, { id: 'selftest-session' });
    deleteSession(ctx, { id: 'selftest-session' });
    return { ok: saved.count === 2 && listed.sessions.some((s) => s.id === 'selftest-session' && s.view === 'code' && s.folder === '/tmp/selftest-folder') && resumed.messages.length === 2 && cleared.status === 'ok', detail: `saved=${saved.count} listed=${listed.count} resumed=${resumed.messages.length} title="${resumed.meta.title}" afterClear=${after.messages.length}` };
  },
};