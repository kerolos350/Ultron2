'use strict';
/* F093 Artifact library: files an agent created or changed, grouped by chat.
 *
 * The filesystem stays the source of truth; this module keeps a small index so
 * the Artifacts window can list work from every chat long after the session is
 * gone. Deleting a chat drops its rows here (the files on disk are untouched).
 * Re-writing the same file in the same chat updates the row instead of adding a
 * duplicate. Rows are keyed by session + workspace-relative path.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_ROWS = 2000;

function artifactId(sessionId, relativePath) {
  return `art-${crypto.createHash('sha1').update(`${sessionId}\u0000${relativePath}`).digest('hex').slice(0, 12)}`;
}

function resolveEntry(ctx, input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  try {
    const absolute = ctx.sandbox.resolve(raw);
    return { absolute, relative: ctx.sandbox.relative(absolute).replace(/\\/g, '/') };
  } catch {
    // A path outside the sandbox still exists as a label for the index; it is
    // never written by this module, but the chat did produce it.
    const absolute = path.resolve(ctx.root, raw);
    return { absolute, relative: String(raw).replace(/\\/g, '/') };
  }
}

function statOf(absolute) {
  try {
    const stat = fs.statSync(absolute);
    return { size: stat.size, exists: stat.isFile(), modifiedAt: stat.mtime.toISOString() };
  } catch {
    return { size: 0, exists: false, modifiedAt: null };
  }
}

function recordArtifact(ctx, args = {}) {
  const resolved = resolveEntry(ctx, args.path || args.file);
  if (!resolved) return { status: 'error', code: 'EEMPTY', detail: 'path is required' };
  const sessionId = String(args.sessionId || 'cli');
  const id = artifactId(sessionId, resolved.relative);
  const now = new Date().toISOString();
  const stat = statOf(resolved.absolute);
  const store = ctx.store('artifacts');
  const list = store.get('list', []);
  const index = list.findIndex((entry) => entry.id === id);
  const entry = {
    id,
    path: resolved.relative,
    absolutePath: resolved.absolute,
    name: path.basename(resolved.relative) || resolved.relative,
    sessionId,
    sessionTitle: String(args.sessionTitle || (index >= 0 ? list[index].sessionTitle : '') || 'Untitled chat'),
    action: String(args.action || 'write'),
    size: stat.size,
    exists: stat.exists,
    createdAt: index >= 0 ? list[index].createdAt : now,
    updatedAt: now,
    modifiedAt: stat.modifiedAt,
    archived: index >= 0 ? Boolean(list[index].archived) : false,
  };
  if (index >= 0) list[index] = entry;
  else list.unshift(entry);
  store.set('list', list.slice(0, MAX_ROWS));
  ctx.emit('artifact:recorded', { id: entry.id, path: entry.path, sessionId });
  return { status: 'ok', artifact: entry, created: index < 0 };
}

/* Create a workspace file from the Artifacts window and index it right away.
 * The write goes through F014 so read-before-write, sandboxing and the diff
 * event all still apply. `force` is used because a brand-new artifact has no
 * read mark; overwriting an existing path is a deliberate user action here. */
async function createArtifact(ctx, args = {}) {
  const raw = String(args.path || args.name || '').trim();
  if (!raw) return { status: 'error', code: 'EEMPTY', detail: 'A file name is required' };
  if (!ctx.features.has('F014')) return { status: 'error', code: 'ENOFEATURE', detail: 'Write tool is unavailable' };
  const written = await ctx.invoke('F014', 'toolWrite', { path: raw, content: String(args.content == null ? '' : args.content), force: true });
  if (!written || written.status !== 'ok') {
    return { status: 'error', code: (written && written.code) || 'EWRITE', detail: (written && written.detail) || 'Could not create that file' };
  }
  const recorded = recordArtifact(ctx, {
    path: written.relativePath,
    sessionId: String(args.sessionId || 'cli'),
    sessionTitle: String(args.sessionTitle || 'Ultron'),
    action: 'create',
  });
  return { status: 'ok', artifact: recorded.artifact, created: Boolean(written.created), path: written.relativePath };
}

function listArtifacts(ctx, args = {}) {
  const store = ctx.store('artifacts');
  const original = store.get('list', []);
  // Refresh existence/size without dropping rows: a file removed on disk should
  // still be visible (and say so) until the user removes it from the list.
  const refreshed = original.map((entry) => {
    const stat = statOf(entry.absolutePath || path.resolve(ctx.root, entry.path));
    return { ...entry, size: stat.size || entry.size || 0, exists: stat.exists, modifiedAt: stat.modifiedAt || entry.modifiedAt };
  });
  store.set('list', refreshed);
  const list = args.sessionId ? refreshed.filter((entry) => entry.sessionId === String(args.sessionId)) : refreshed;
  const sessions = [...new Set(list.map((entry) => entry.sessionId))];
  return { status: 'ok', artifacts: list, count: list.length, sessions: sessions.length, totalBytes: list.reduce((sum, entry) => sum + (entry.size || 0), 0) };
}

function removeArtifact(ctx, args = {}) {
  const id = String(args.id || '').trim();
  if (!id) return { status: 'error', code: 'EEMPTY', detail: 'id is required' };
  const store = ctx.store('artifacts');
  const list = store.get('list', []);
  const next = list.filter((entry) => entry.id !== id);
  store.set('list', next);
  return { status: 'ok', removed: list.length - next.length, id };
}

function removeArtifacts(ctx, args = {}) {
  const ids = new Set((Array.isArray(args.ids) ? args.ids : []).map(String));
  if (!ids.size) return { status: 'ok', removed: 0 };
  const store = ctx.store('artifacts');
  const list = store.get('list', []);
  const next = list.filter((entry) => !ids.has(entry.id));
  store.set('list', next);
  return { status: 'ok', removed: list.length - next.length };
}

/* Archiving is a list-state flag, never a filesystem move. Archived rows are
 * hidden from the normal library and only appear under the Archived filter. */
function setArtifactArchived(ctx, args = {}) {
  const ids = new Set((Array.isArray(args.ids) ? args.ids : [args.id]).filter(Boolean).map(String));
  if (!ids.size) return { status: 'error', code: 'EEMPTY', detail: 'id is required' };
  const archived = Boolean(args.archived);
  const store = ctx.store('artifacts');
  const list = store.get('list', []);
  let changed = 0;
  for (const entry of list) {
    if (!ids.has(entry.id)) continue;
    entry.archived = archived;
    changed += 1;
  }
  store.set('list', list);
  return { status: 'ok', archived, changed, ids: [...ids] };
}

/* Chat deletion calls this so the library follows session lifetime. */
function removeSessionArtifacts(ctx, args = {}) {
  const sessionId = String(args.sessionId || '').trim();
  if (!sessionId) return { status: 'error', code: 'EEMPTY', detail: 'sessionId is required' };
  const store = ctx.store('artifacts');
  const list = store.get('list', []);
  const next = list.filter((entry) => entry.sessionId !== sessionId);
  store.set('list', next);
  return { status: 'ok', sessionId, removed: list.length - next.length };
}

function clearArtifacts(ctx) {
  const store = ctx.store('artifacts');
  const count = store.get('list', []).length;
  store.set('list', []);
  return { status: 'ok', removed: count };
}

module.exports = {
  id: 'F093',
  name: 'Artifact library',
  part: 3,
  description: 'Per-chat index of files created by the agent, with list, per-item and bulk removal.',
  functions: ['recordArtifact', 'listArtifacts'],
  actions: { recordArtifact, createArtifact, listArtifacts, removeArtifact, removeArtifacts, removeSessionArtifacts, clearArtifacts, setArtifactArchived, artifactId },
  async selftest(ctx) {
    clearArtifacts(ctx);
    const fsx = require('fs');
    const dir = path.join(ctx.root, '.ultron-test', 'artifact-library');
    fsx.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'note.md');
    fsx.writeFileSync(file, '# Note\n');
    const rel = ctx.sandbox.relative(file);
    const first = recordArtifact(ctx, { path: rel, sessionId: 's-one', sessionTitle: 'First chat' });
    fsx.writeFileSync(file, '# Note\n\nmore\n');
    const second = recordArtifact(ctx, { path: rel, sessionId: 's-one', sessionTitle: 'First chat' });
    recordArtifact(ctx, { path: rel, sessionId: 's-two', sessionTitle: 'Second chat' });
    const listed = listArtifacts(ctx);
    const bulk = removeArtifacts(ctx, { ids: [first.artifact.id] });
    const cleared = removeSessionArtifacts(ctx, { sessionId: 's-two' });
    const empty = listArtifacts(ctx);
    const clearAll = clearArtifacts(ctx);
    const made = await createArtifact(ctx, { path: '.ultron-test/artifact-library/made.txt', content: 'made\n', sessionId: 's-three', sessionTitle: 'Third chat' });
    const archived = setArtifactArchived(ctx, { ids: [made.artifact.id], archived: true });
    const archivedList = listArtifacts(ctx);
    const restored = setArtifactArchived(ctx, { ids: [made.artifact.id], archived: false });
    const restoredList = listArtifacts(ctx);
    const madeList = listArtifacts(ctx);
    fsx.rmSync(path.join(ctx.root, '.ultron-test'), { recursive: true, force: true });
    clearArtifacts(ctx);
    return {
      ok: first.status === 'ok' && second.created === false && listed.count === 2 && listed.sessions === 2
        && bulk.removed === 1 && cleared.removed === 1 && empty.count === 0 && clearAll.status === 'ok'
        && made.status === 'ok' && made.created === true && madeList.count === 1
        && archived.changed === 1 && archivedList.artifacts[0].archived === true
        && restored.changed === 1 && restoredList.artifacts[0].archived === false,
      detail: `listed=${listed.count} sessions=${listed.sessions} bulk=${bulk.removed} session=${cleared.removed} created=${made.status} archived=${archived.changed} restored=${restored.changed} size=${second.artifact.size}`,
    };
  },
};