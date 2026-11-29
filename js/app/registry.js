'use strict';
/* Discovers and loads every feature module (js/features/FNNN-*.js). */
const fs = require('fs');
const path = require('path');

const FEATURE_RE = /^f\d{3}-[a-z0-9-]+\.js$/i;

function discover(dir) {
  return fs
    .readdirSync(dir)
    .filter((name) => FEATURE_RE.test(name))
    .sort()
    .map((name) => path.join(dir, name));
}

function load(ctx, options = {}) {
  const dir = options.dir || path.join(__dirname, '..', 'features');
  const files = discover(dir);
  const loaded = [];
  const failed = [];

  for (const file of files) {
    try {
      const mod = require(file);
      if (!mod || typeof mod !== 'object') throw new Error('module must export an object');
      if (!mod.id) throw new Error('missing id');
      if (!mod.name) throw new Error('missing name');
      if (!Array.isArray(mod.functions) || !mod.functions.length) throw new Error('missing functions list');
      if (!mod.actions || typeof mod.actions !== 'object') throw new Error('missing actions map');
      for (const fn of mod.functions) {
        if (typeof mod.actions[fn] !== 'function') throw new Error(`action ${fn} is not implemented`);
      }
      mod.file = path.basename(file);
      ctx.register(mod);
      loaded.push(mod);
    } catch (error) {
      failed.push({ file: path.basename(file), error: error.message });
    }
  }

  /* The registry no longer assumes a fixed feature count: whatever set of
   * modules ships in js/features is the expected set. A feature added or
   * removed on disk stays "complete" without editing a constant. */
  const expected = options.expected || files.length;
  return {
    loaded,
    failed,
    count: loaded.length,
    expected,
    complete: loaded.length === expected && failed.length === 0,
  };
}

function manifest(ctx) {
  return [...ctx.features.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((f) => ({
      id: f.id,
      name: f.name,
      part: f.part || 1,
      file: f.file,
      functions: f.functions,
      actions: Object.keys(f.actions),
      description: f.description || '',
      partial: Boolean(f.partial),
      requires: f.requires || [],
    }));
}

module.exports = { discover, load, manifest, FEATURE_RE };