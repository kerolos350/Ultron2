'use strict';
// F099 Data reset: one audited entry point for erasing everything the app has
// stored for this user. Chats, projects, artifacts, checkpoints, settings and
// caches live under the data directory; API keys and downloaded models are
// credentials/assets rather than user content, so they are kept unless asked
// otherwise. The module never touches the project workspace itself.
const fs = require('fs');
const os = require('os');
const path = require('path');

const KEY_FILES = new Set(['keys.json', '.keysalt']);
const MODEL_DIRS = new Set(['models']);
const RUNTIME_FILES = new Set(['bridge.json']);

function sizeOf(target) {
  let total = 0;
  let files = 0;
  let stack = [target];
  while (stack.length) {
    const current = stack.pop();
    let stat;
    try { stat = fs.lstatSync(current); } catch { continue; }
    if (stat.isDirectory()) {
      let entries = [];
      try { entries = fs.readdirSync(current); } catch { entries = []; }
      for (const entry of entries) stack.push(path.join(current, entry));
    } else {
      total += stat.size;
      files += 1;
    }
  }
  return { bytes: total, files };
}

/* Inventory is deliberately read-only: the confirmation dialog shows exactly
 * what will be deleted, including the on-disk size, before anything is touched. */
function inventoryDir(dir, options = {}) {
  const keepKeys = options.keepKeys !== false;
  const keepModels = options.keepModels !== false;
  let entries = [];
  try { entries = fs.readdirSync(dir); } catch { entries = []; }
  const removed = [];
  const kept = [];
  let bytes = 0;
  let files = 0;
  for (const name of entries) {
    const target = path.join(dir, name);
    const isKey = KEY_FILES.has(name) || name.startsWith('.keysalt');
    const isModels = MODEL_DIRS.has(name);
    if (RUNTIME_FILES.has(name)) { kept.push({ name, reason: 'runtime bridge' }); continue; }
    if (isKey && keepKeys) { kept.push({ name, reason: 'API keys' }); continue; }
    if (isModels && keepModels) { kept.push({ name, reason: 'downloaded models' }); continue; }
    const stat = sizeOf(target);
    bytes += stat.bytes;
    files += stat.files;
    removed.push({ name, bytes: stat.bytes, files: stat.files, dir: fs.lstatSync(target).isDirectory() });
  }
  return { dir, entries: entries.length, removed, kept, bytes, files };
}

function inventory(ctx, args = {}) {
  return { status: 'ok', ...inventoryDir(ctx.dataDir, args) };
}

function resetDir(dir, options = {}) {
  const before = inventoryDir(dir, options);
  const removed = [];
  const errors = [];
  for (const entry of before.removed) {
    const target = path.join(dir, entry.name);
    try {
      fs.rmSync(target, { recursive: true, force: true });
      removed.push(entry.name);
    } catch (error) {
      errors.push({ name: entry.name, detail: error.message });
    }
  }
  return {
    status: errors.length ? 'error' : 'ok',
    dir,
    removed,
    kept: before.kept,
    freedBytes: before.bytes,
    errors,
  };
}

function reset(ctx, args = {}) {
  const result = resetDir(ctx.dataDir, args);
  if (result.status === 'ok') {
    ctx.emit('data:reset', { removed: result.removed.length, freedBytes: result.freedBytes });
  }
  return result;
}

module.exports = {
  id: 'F099',
  name: 'Data reset',
  part: 3,
  description: 'Preview and erase all local user data (chats, projects, artifacts, settings, caches) while optionally keeping API keys and downloaded models.',
  functions: ['inventory', 'reset'],
  actions: { inventory, reset },
  async selftest(ctx) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-reset-'));
    try {
      fs.mkdirSync(path.join(dir, 'sessions'));
      fs.writeFileSync(path.join(dir, 'sessions', 'chat.jsonl'), 'hello\n');
      fs.mkdirSync(path.join(dir, 'models'));
      fs.writeFileSync(path.join(dir, 'models', 'whisper.bin'), 'weights');
      fs.mkdirSync(path.join(dir, 'plugins'));
      fs.writeFileSync(path.join(dir, 'plugins', 'demo.js'), '// plugin\n');
      fs.writeFileSync(path.join(dir, 'settings.json'), '{"theme":"dark"}');
      fs.writeFileSync(path.join(dir, 'artifacts.json'), '[]');
      fs.writeFileSync(path.join(dir, 'keys.json'), '{"nvidia":"secret"}');
      fs.writeFileSync(path.join(dir, '.keysalt'), 'salt');
      fs.writeFileSync(path.join(dir, 'bridge.json'), '{"port":1}');

      const preview = inventoryDir(dir);
      const kept = preview.kept.map((entry) => entry.name).sort();
      const wouldRemove = preview.removed.map((entry) => entry.name).sort();
      const first = resetDir(dir);
      const afterFirst = fs.readdirSync(dir).sort();
      const keptKey = fs.existsSync(path.join(dir, 'keys.json'));
      const keptModel = fs.existsSync(path.join(dir, 'models', 'whisper.bin'));
      const droppedSettings = !fs.existsSync(path.join(dir, 'settings.json'));
      const droppedSessions = !fs.existsSync(path.join(dir, 'sessions'));
      const second = resetDir(dir, { keepKeys: false, keepModels: false });
      const empty = fs.readdirSync(dir);

      const ok = preview.bytes > 0
        && preview.entries === 8
        && kept.join(',') === '.keysalt,bridge.json,keys.json,models'
        && wouldRemove.join(',') === 'artifacts.json,plugins,sessions,settings.json'
        && first.status === 'ok'
        && keptKey
        && keptModel
        && droppedSettings
        && droppedSessions
        && afterFirst.join(',') === '.keysalt,bridge.json,keys.json,models'
        && second.status === 'ok'
        && empty.length === 1 && empty[0] === 'bridge.json';
      return {
        ok,
        detail: `preview=${preview.entries} removed=${first.removed.length} kept=${kept.length} freed=${first.freedBytes}B left=${empty.join('+') || 'none'}`,
      };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
};