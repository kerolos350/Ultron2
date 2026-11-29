'use strict';
// F050 Layered settings: user -> project -> local merge.
const fs = require('fs');
const path = require('path');
const { createConfigValidator } = require('../core/config-validator');

const DEFAULTS = {
  model: 'ultron-local',
  mode: 'ask',
  sandbox: 'workspace',
  style: 'concise',
  agent: 'build',
  theme: 'dark',
  maxTurns: 8,
  temperature: 0.4,
  searchProvider: 'duckduckgo',
  readBeforeWrite: true,
  notifications: true,
};

/* Settings schema for validation. Unknown keys pass through unvalidated so
 * project-local settings and future features are not blocked. */
const SETTING_SCHEMA = {
  model: { type: 'string', default: 'ultron-local' },
  mode: { type: 'string', default: 'ask', enum: ['ask', 'accept-edits', 'plan', 'bypass', 'auto'] },
  sandbox: { type: 'string', default: 'workspace', enum: ['read-only', 'workspace', 'full'] },
  agent: { type: 'string', default: 'build', enum: ['plan', 'build'] },
  theme: { type: 'string', default: 'dark' },
  maxTurns: { type: 'number', default: 8, min: 1, max: 100 },
  temperature: { type: 'number', default: 0.4, min: 0, max: 2 },
  searchProvider: { type: 'string', default: 'duckduckgo' },
  readBeforeWrite: { type: 'boolean', default: true },
  notifications: { type: 'boolean', default: true },
};

const validator = createConfigValidator(SETTING_SCHEMA);

function layerFiles(ctx) {
  return {
    defaults: null,
    user: path.join(ctx.dataDir, 'settings.json'),
    project: path.join(ctx.root, '.ultron', 'settings.json'),
    local: path.join(ctx.root, '.ultron', 'settings.local.json'),
  };
}

function readJson(file) {
  if (!file) return {};
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}

function loadSettings(ctx) {
  const files = layerFiles(ctx);
  const layers = {
    defaults: DEFAULTS,
    user: readJson(files.user),
    project: readJson(files.project),
    local: readJson(files.local),
  };
  const merged = { ...layers.defaults, ...layers.user, ...layers.project, ...layers.local };
  const provenance = {};
  for (const key of Object.keys(merged)) {
    provenance[key] = layers.local[key] !== undefined ? 'local' : layers.project[key] !== undefined ? 'project' : layers.user[key] !== undefined ? 'user' : 'defaults';
  }
  return { status: 'ok', settings: merged, provenance, files: { user: files.user, project: files.project, local: files.local } };
}

function setSetting(ctx, args = {}) {
  const key = String(args.key || '');
  if (!key) return { status: 'error', code: 'EEMPTY', detail: 'key is required' };
  const layer = args.layer || 'user';
  const files = layerFiles(ctx);
  const file = files[layer];
  if (!file) return { status: 'error', code: 'EBADLAYER', detail: 'layer must be user, project or local' };

  // Validate the value against the settings schema when a schema exists for the key.
  const node = SETTING_SCHEMA[key];
  if (node) {
    const result = validator.validate({ [key]: args.value });
    if (!result.ok) {
      const detail = result.errors.map(([k, msg]) => `${k}: ${msg}`).join('; ');
      return { status: 'error', code: 'EVALIDATION', detail };
    }
  }

  const data = readJson(file);
  data[key] = args.value;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  ctx.settings().set(key, args.value);
  return { status: 'ok', key, value: args.value, layer, file };
}

function resetLayer(ctx, args = {}) {
  const files = layerFiles(ctx);
  const file = files[args.layer || 'local'];
  if (file) fs.rmSync(file, { force: true });
  return { status: 'ok', cleared: args.layer || 'local' };
}

module.exports = {
  id: 'F050',
  name: 'Layered settings',
  part: 2,
  description: 'Merges defaults, user, project and local settings with provenance.',
  functions: ['loadSettings'],
  actions: { loadSettings, setSetting, resetLayer, DEFAULTS },
  async selftest(ctx) {
    const ultronDir = path.join(ctx.root, '.ultron');
    fs.mkdirSync(ultronDir, { recursive: true });
    fs.writeFileSync(path.join(ultronDir, 'settings.json'), JSON.stringify({ model: 'project-model', theme: 'light' }));
    fs.writeFileSync(path.join(ultronDir, 'settings.local.json'), JSON.stringify({ model: 'local-model' }));
    const loaded = loadSettings(ctx);
    fs.rmSync(path.join(ultronDir, 'settings.json'), { force: true });
    fs.rmSync(path.join(ultronDir, 'settings.local.json'), { force: true });
    return { ok: loaded.settings.model === 'local-model' && loaded.settings.theme === 'light' && loaded.provenance.model === 'local' && loaded.provenance.theme === 'project', detail: `model=${loaded.settings.model}(${loaded.provenance.model}) theme=${loaded.settings.theme}(${loaded.provenance.theme})` };
  },
};