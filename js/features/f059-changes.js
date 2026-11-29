'use strict';
// F059 Changes panel: baseline snapshot vs working tree diffs with accept/revert.
const fs = require('fs');
const path = require('path');
const { unidiff, sha256, isWithin } = require('../core/util');

/* Resolve a stored relative path back into the workspace, refusing anything the
 * sandbox rejects (a tampered baseline must not read or write host files). */
function absInRoot(ctx, rel) {
  try { return ctx.sandbox.resolve(rel); } catch { return null; }
}

function baselineDir(ctx) {
  const dir = path.join(ctx.dataDir, 'changes-baseline');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/* Generated output, not source. Tracking it turns the panel into a wall of
 * files nobody edited (a Rust target/doc tree alone is tens of megabytes) and
 * copies all of it into ~/.ultron on the first baseline. */
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'target', 'dist', 'build', 'out', 'release', 'coverage',
  '.cache', '.next', '.nuxt', '.turbo', '.parcel-cache', '__pycache__', '.venv', 'venv',
  '.mypy_cache', '.pytest_cache',
]);
/* A change you cannot read as text is not something the panel can diff. */
const MAX_TRACKED_BYTES = 1024 * 1024;

function trackedRel(rel) {
  return !String(rel || '').split(/[\\/]/).some((part) => SKIP_DIRS.has(part));
}

/* Snapshot candidates: source files only, capped by count and by size. The
 * traversal prunes skipped directories as it goes — one generated tree (a Rust
 * `target/`, a JS `dist/`) must not eat the file budget and starve the actual
 * source directories. */
function trackedFiles(ctx, maxFiles) {
  const limit = Math.max(1, Number(maxFiles || 5000));
  const out = [];
  const stack = [ctx.root];
  const rootLen = String(ctx.root).length + 1;
  while (stack.length && out.length < limit) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (out.length >= limit) break;
      let size = 0;
      try {
        size = fs.statSync(full).size;
      } catch {
        continue;
      }
      if (size > MAX_TRACKED_BYTES) continue;
      out.push({ rel: full.slice(rootLen), path: full, size });
    }
  }
  return out;
}

function markBaseline(ctx, args = {}) {
  const dir = baselineDir(ctx);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const maxFiles = Number(args.maxFiles || 5000);
  const files = args.files || trackedFiles(ctx, maxFiles).map((f) => f.rel);
  const manifest = {};
  for (const rel of files) {
    const abs = absInRoot(ctx, rel);
    if (!abs || !trackedRel(rel) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    if (fs.statSync(abs).size > MAX_TRACKED_BYTES) continue;
    const safeRel = ctx.sandbox.relative(abs);
    const target = path.join(dir, safeRel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(abs, target);
    manifest[safeRel] = sha256(fs.readFileSync(abs));
  }
  ctx.store('changes').set('baseline', { at: new Date().toISOString(), files: manifest });
  return { status: 'ok', files: Object.keys(manifest).length, at: new Date().toISOString() };
}

function renderChanges(ctx, args = {}) {
  const baseline = ctx.store('changes').get('baseline', null);
  if (!baseline) return { status: 'ok', changes: [], count: 0, detail: 'No baseline marked' };
  const dir = baselineDir(ctx);
  const changes = [];
  for (const [rel, hash] of Object.entries(baseline.files)) {
    // A baseline taken before the filter existed may still list build output.
    if (!trackedRel(rel)) continue;
    const abs = absInRoot(ctx, rel);
    const baseFile = path.join(dir, rel);
    if (!abs || !isWithin(dir, baseFile) || !fs.existsSync(baseFile)) continue;
    if (!fs.existsSync(abs)) {
      changes.push({ path: rel, status: 'deleted', added: 0, removed: 0 });
      continue;
    }
    const current = fs.readFileSync(abs);
    if (sha256(current) === hash) continue;
    const before = fs.readFileSync(baseFile, 'utf8');
    const diff = unidiff(before, current.toString(), rel);
    if (args.diff !== false) changes.push({ path: rel, status: 'modified', added: diff.added, removed: diff.removed, patch: diff.patch });
    else changes.push({ path: rel, status: 'modified', added: diff.added, removed: diff.removed });
  }
  for (const file of trackedFiles(ctx, 5000)) {
    if (baseline.files[file.rel] !== undefined) continue;
    if (args.diff !== false) changes.push({ path: file.rel, status: 'added', added: fs.readFileSync(file.path, 'utf8').split('\n').length, removed: 0 });
    else changes.push({ path: file.rel, status: 'added', added: 0, removed: 0 });
  }
  return { status: 'ok', changes, count: changes.length, baselineAt: baseline.at };
}

function acceptChanges(ctx) {
  markBaseline(ctx, {});
  return { status: 'ok', accepted: true };
}

function revertChanges(ctx, args = {}) {
  const baseline = ctx.store('changes').get('baseline', null);
  if (!baseline) return { status: 'error', code: 'ENOBASELINE', detail: 'No baseline' };
  const dir = baselineDir(ctx);
  const restored = [];
  for (const [rel, hash] of Object.entries(baseline.files)) {
    const baseFile = path.join(dir, rel);
    if (!fs.existsSync(baseFile) || !isWithin(dir, baseFile)) continue;
    const abs = absInRoot(ctx, rel);
    if (!abs) continue;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.copyFileSync(baseFile, abs);
    restored.push(rel);
  }
  return { status: 'ok', restored, count: restored.length };
}

module.exports = {
  id: 'F059',
  name: 'Changes panel',
  part: 3,
  description: 'Baseline snapshots, per-file diff hunks and accept/revert actions.',
  functions: ['renderChanges'],
  actions: { markBaseline, renderChanges, acceptChanges, revertChanges },
  async selftest(ctx) {
    const rel = path.join('.ultron-test', 'changes.txt');
    const abs = ctx.sandbox.resolve(rel);
    /* Marking a baseline deletes the previous one, and "Run self-check" is
     * reachable from both the tray menu and Settings. A self-check therefore
     * snapshots the user's real baseline first and puts it back afterwards,
     * instead of leaving the panel showing every workspace file as added. */
    const store = ctx.store('changes');
    const saved = store.get('baseline', null);
    const dir = baselineDir(ctx);
    const backup = `${dir}.selftest-bak`;
    fs.rmSync(backup, { recursive: true, force: true });
    let hadBaseline = false;
    try {
      hadBaseline = fs.existsSync(dir) && fs.readdirSync(dir).length > 0;
      if (hadBaseline) fs.cpSync(dir, backup, { recursive: true });
    } catch {
      hadBaseline = false;
    }
    let out;
    try {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, 'line one\nline two\n');
      markBaseline(ctx, { files: [rel] });
      fs.writeFileSync(abs, 'line one\nline TWO\n');
      const rendered = renderChanges(ctx, {});
      const found = rendered.changes.find((c) => c.path === rel);
      const reverted = revertChanges(ctx, {});
      const content = fs.readFileSync(abs, 'utf8');
      out = { ok: rendered.count >= 1 && Boolean(found) && found.added === 1 && reverted.count >= 1 && content.includes('line two'), detail: `changes=${rendered.count} diff=+${found && found.added}/-${found && found.removed} reverted=${reverted.count}` };
    } finally {
      try {
        fs.rmSync(abs, { force: true });
        fs.rmdirSync(path.dirname(abs));
      } catch {}
      fs.rmSync(dir, { recursive: true, force: true });
      if (hadBaseline) {
        try {
          fs.mkdirSync(dir, { recursive: true });
          fs.cpSync(backup, dir, { recursive: true });
        } catch {}
      }
      fs.rmSync(backup, { recursive: true, force: true });
      if (saved) store.set('baseline', saved);
      else store.delete('baseline');
    }
    /* Guard the guard: the self-check only passes when the caller's baseline
     * came back byte-for-byte. */
    const after = store.get('baseline', null);
    const intact = JSON.stringify(after) === JSON.stringify(saved);
    out.ok = out.ok && intact;
    out.detail += ` baselineIntact=${intact}`;
    return out;
  },
};