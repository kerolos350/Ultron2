'use strict';
// F056 Checkpoints and rewind: copy changed files before edits and restore on rewind.
const fs = require('fs');
const path = require('path');
const { id, safeSegment, isWithin } = require('../core/util');

function checkpointRoot(ctx) {
  return ctx.checkpointsDir();
}

function snapshot(ctx, args = {}) {
  const files = Array.isArray(args.files) ? args.files : [];
  if (!files.length) return { status: 'error', code: 'EEMPTY', detail: 'files array is required' };
  const checkpointId = safeSegment(args.id) || (args.id ? null : id('cp'));
  if (!checkpointId) return { status: 'error', code: 'EBADID', detail: 'Checkpoint id must be a single folder name' };
  const dir = path.join(checkpointRoot(ctx), checkpointId);
  fs.mkdirSync(dir, { recursive: true });
  const entries = [];
  for (const file of files) {
    try {
      const abs = ctx.sandbox.resolve(file);
      if (!fs.existsSync(abs)) continue;
      const rel = ctx.sandbox.relative(abs);
      const target = path.join(dir, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(abs, target);
      entries.push({ rel, abs, bytes: fs.statSync(abs).size, existed: true });
    } catch {}
  }
  const manifest = { id: checkpointId, label: args.label || '', createdAt: new Date().toISOString(), files: entries };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  ctx.store('checkpoints').set(checkpointId, manifest);
  ctx.emit('checkpoint:created', manifest);
  return { status: 'ok', id: checkpointId, files: entries.length, dir };
}

function listCheckpoints(ctx) {
  const all = ctx.store('checkpoints').all();
  return { status: 'ok', checkpoints: Object.values(all).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), count: Object.keys(all).length };
}

function rewind(ctx, args = {}) {
  const checkpointId = safeSegment(args.id);
  if (!checkpointId) return { status: 'error', code: 'EBADID', detail: 'Checkpoint id must be a single folder name' };
  const manifest = ctx.store('checkpoints').get(checkpointId, null);
  if (!manifest) return { status: 'error', code: 'ENOENT', detail: `Checkpoint not found: ${checkpointId}` };
  const dir = path.join(checkpointRoot(ctx), checkpointId);
  const restored = [];
  for (const entry of manifest.files) {
    const source = path.join(dir, entry.rel);
    // Restore only files that were captured inside the sandbox; a tampered
    // manifest must not be able to copy over host files.
    if (!isWithin(dir, source) || !ctx.sandbox.isInside(entry.abs) || !fs.existsSync(source)) continue;
    fs.mkdirSync(path.dirname(entry.abs), { recursive: true });
    fs.copyFileSync(source, entry.abs);
    restored.push(entry.rel);
  }
  ctx.emit('checkpoint:rewound', { id: checkpointId, restored });
  return { status: 'ok', id: checkpointId, restored, count: restored.length };
}

function dropCheckpoint(ctx, args = {}) {
  const checkpointId = safeSegment(args.id);
  if (!checkpointId) return { status: 'error', code: 'EBADID', detail: 'Checkpoint id must be a single folder name' };
  const manifest = ctx.store('checkpoints').get(checkpointId, null);
  if (manifest) {
    fs.rmSync(path.join(checkpointRoot(ctx), checkpointId), { recursive: true, force: true });
    ctx.store('checkpoints').delete(checkpointId);
  }
  return { status: 'ok', dropped: checkpointId };
}

module.exports = {
  id: 'F056',
  name: 'Checkpoints and rewind',
  part: 2,
  description: 'Copies files before edits and restores them from a checkpoint.',
  functions: ['snapshot', 'rewind'],
  actions: { snapshot, rewind, listCheckpoints, dropCheckpoint },
  async selftest(ctx) {
    const rel = '.ultron-test/checkpoint.txt';
    const abs = ctx.sandbox.resolve(rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, 'original text\n');
    const snap = snapshot(ctx, { files: [rel], label: 'before edit' });
    fs.writeFileSync(abs, 'modified text\n');
    const rewound = rewind(ctx, { id: snap.id });
    const content = fs.readFileSync(abs, 'utf8');
    const list = listCheckpoints(ctx);
    dropCheckpoint(ctx, { id: snap.id });
    fs.rmSync(ctx.sandbox.resolve('.ultron-test'), { recursive: true, force: true });
    return { ok: snap.files === 1 && rewound.count === 1 && content === 'original text\n' && list.count >= 1, detail: `snapshot=${snap.files} restored=${rewound.count} content="${content.trim()}"` };
  },
};