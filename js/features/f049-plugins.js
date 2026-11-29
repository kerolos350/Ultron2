'use strict';
// F049 Plugins: bundles of commands, agents, hooks, skills and MCP servers,
// plus the curated catalogue of real upstream packs the app offers by default.
// Nothing is authored locally: an install clones the upstream repository and
// normalises whatever format it ships (Ultron, Claude Code, Cursor, Codex,
// opencode or Agent Skills) into one plugin folder.
const fs = require('fs');
const path = require('path');
const { safeSegment } = require('../core/util');
const packs = require('../core/agent-packs');

/* The curated catalogue (real upstream repositories) lives in the shared pack
 * helper so F045 and F049 render the same list and never drift apart. */
const { PRESETS, MARKETPLACES } = packs;
const CAPABILITY_KEYS = ['commands', 'agents', 'hooks', 'skills', 'mcp'];

function pluginsDir(ctx) {
  const dir = path.join(ctx.dataDir, 'plugins');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readManifest(dir) {
  const file = ['plugin.json', 'manifest.json', 'ultron-plugin.json'].map((n) => path.join(dir, n)).find((p) => fs.existsSync(p));
  if (!file) return null;
  try {
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { file, manifest };
  } catch {
    return null; // a malformed manifest must not crash listing every plugin
  }
}

/* Which capabilities a manifest advertises, counting only non-empty ones. */
function capabilitiesOf(manifest) {
  if (!manifest) return [];
  return CAPABILITY_KEYS.filter((key) => {
    const value = manifest[key];
    if (Array.isArray(value)) return value.length > 0;
    if (value && typeof value === 'object') return Object.keys(value).length > 0;
    return Boolean(value);
  });
}

function listPlugins(ctx) {
  const dir = pluginsDir(ctx);
  const installed = ctx.store('plugins').get('installed', {});
  const plugins = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((entry) => {
    const found = readManifest(path.join(dir, entry.name));
    if (!found) return { name: entry.name, invalid: true };
    const name = found.manifest.name || entry.name;
    const record = installed[name] || {};
    return {
      name,
      version: found.manifest.version || '0.0.0',
      description: found.manifest.description || '',
      format: found.manifest.format || record.format || 'ultron',
      preset: record.preset || null,
      source: found.manifest.source || record.source || null,
      dir: path.join(dir, entry.name),
      installed: Boolean(installed[name]),
      capabilities: capabilitiesOf(found.manifest),
    };
  });
  return { status: 'ok', plugins, count: plugins.length };
}

/* The preset catalogue the picker renders, with the default pack flagged. */
function listPresets(ctx, args = {}) {
  const kind = args.kind ? String(args.kind).toLowerCase() : null;
  const format = args.format ? String(args.format).toLowerCase() : null;
  const presets = PRESETS
    .filter((preset) => !kind || preset.kind === kind)
    .filter((preset) => !format || preset.format === format)
    .map((preset) => ({ ...preset, installed: isPresetInstalled(ctx, preset) }));
  return {
    status: 'ok',
    presets,
    marketplaces: MARKETPLACES.map((market) => ({ ...market })),
    default: PRESETS.find((preset) => preset.default) || PRESETS[0],
    formats: packs.PACK_FORMATS,
    git: packs.gitAvailable(),
    count: presets.length,
  };
}

function isPresetInstalled(ctx, preset) {
  const installed = ctx.store('plugins').get('installed', {});
  return Object.values(installed).some((entry) => entry && (entry.preset === preset.id || entry.name === preset.name));
}

/* Import a plugin from a local folder in any supported format, or clone one
 * straight from a git URL. */
function installPlugin(ctx, args = {}) {
  let source = args.path || args.dir;
  let temp = null;
  if (!source && args.url) {
    if (!packs.gitAvailable()) return { status: 'error', code: 'ENOGIT', detail: 'git is required to install from a URL but was not found on PATH' };
    temp = path.join(ctx.dataDir, 'packs', `url-${Date.now().toString(36)}`);
    fs.rmSync(temp, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(temp), { recursive: true });
    const clone = packs.gitClone(String(args.url), temp, { ref: args.ref, depth: 1, timeoutMs: args.timeoutMs });
    if (!clone.ok) {
      fs.rmSync(temp, { recursive: true, force: true });
      return { status: 'error', code: clone.code || 'ECLONE', detail: clone.detail };
    }
    source = temp;
  }
  if (!source) return { status: 'error', code: 'EEMPTY', detail: 'path or url is required' };
  try {
    return installPluginFrom(ctx, source, args, temp, args.url ? String(args.url) : null);
  } finally {
    if (temp) fs.rmSync(temp, { recursive: true, force: true });
  }
}

function installPluginFrom(ctx, source, args, temp, url) {
  let abs;
  try {
    abs = ctx.sandbox.resolve(source);
  } catch (error) {
    return { status: 'error', code: 'EPATH', detail: error.message };
  }
  if (!fs.existsSync(abs)) return { status: 'error', code: 'ENOENT', detail: `Plugin path not found: ${abs}` };
  const found = readManifest(abs);
  const format = packs.detectPack(abs);
  if (!format && !found) {
    return {
      status: 'error',
      code: 'ENOMANIFEST',
      detail: `No plugin.json, .claude-plugin, .cursor-plugin, .codex, opencode.json or SKILL.md found in ${abs}`,
    };
  }
  const pack = packs.readPack(abs);
  const name = packs.packSlug(args.name || pack.name || path.basename(abs), path.basename(abs));
  if (!name) return { status: 'error', code: 'EBADNAME', detail: 'Plugin name must be a single folder name' };
  const target = path.join(pluginsDir(ctx), name);
  fs.rmSync(target, { recursive: true, force: true });
  packs.copyDir(abs, target);
  // Keep the native foreign manifest too (so a pack can still be handed back to
  // its own tool), but always write an Ultron manifest when the root lacks one.
  const native = ['plugin.json', 'manifest.json', 'ultron-plugin.json'].some((n) => fs.existsSync(path.join(target, n)));
  const effectiveFormat = format || (pack.manifest && pack.manifest.format) || 'ultron';
  if (!native) {
    const manifest = {
      name,
      version: pack.version || '0.0.0',
      description: pack.description || '',
      format: effectiveFormat,
      source: url || args.source || (pack.manifest && pack.manifest.source) || abs,
      installedAt: new Date().toISOString(),
      commands: pack.commands.map((command) => command.name),
      agents: pack.agents.map((agent) => agent.name),
      skills: pack.skills.map((skill) => skill.name),
      hooks: Object.keys(pack.hooks || {}),
      mcp: pack.mcp.map((server) => server.id),
    };
    fs.writeFileSync(path.join(target, 'plugin.json'), JSON.stringify(manifest, null, 2));
  }
  const installed = ctx.store('plugins').get('installed', {});
  const installedManifest = (readManifest(target) || {}).manifest || {};
  installed[name] = {
    name,
    version: installedManifest.version || '0.0.0',
    format: effectiveFormat,
    installedAt: new Date().toISOString(),
    source: url || args.source || abs,
    preset: args.preset || null,
  };
  ctx.store('plugins').set('installed', installed);
  ctx.emit('plugin:installed', { name, format: effectiveFormat });
  return { status: 'ok', name, dir: target, format: effectiveFormat, capabilities: capabilitiesOf(installedManifest) };
}

/* Clone an upstream preset and import it. Offline or without git this fails
 * fast with a clear code instead of leaving a half-written plugin behind. */
function installPreset(ctx, args = {}) {
  const preset = packs.findPreset(args.id || args.name || args.preset);
  if (!preset) return { status: 'error', code: 'ENOPRESET', detail: `Unknown preset: ${args.id || args.name || ''}` };
  const result = installPlugin(ctx, { url: args.url || preset.url, ref: args.ref || preset.ref, name: args.name || preset.name, preset: preset.id });
  if (result.status !== 'ok') return { ...result, preset: preset.id };
  return { ...result, preset: preset.id, presetName: preset.name, homepage: preset.homepage };
}

/* Inspect a folder without installing, so a picker can preview what it found. */
function inspectPlugin(ctx, args = {}) {
  const source = args.path || args.dir;
  if (!source) return { status: 'error', code: 'EEMPTY', detail: 'path is required' };
  let abs;
  try {
    abs = ctx.sandbox.resolve(source);
  } catch (error) {
    return { status: 'error', code: 'EPATH', detail: error.message };
  }
  if (!fs.existsSync(abs)) return { status: 'error', code: 'ENOENT', detail: `Plugin path not found: ${abs}` };
  const info = packs.describePack(abs);
  return { status: 'ok', ...info, supported: Boolean(packs.detectPack(abs) || readManifest(abs)) };
}

function loadPlugin(ctx, args = {}) {
  const name = safeSegment(args.name);
  if (!name) return { status: 'error', code: 'EBADNAME', detail: 'Plugin name must be a single folder name' };
  const dir = path.join(pluginsDir(ctx), name);
  const found = readManifest(dir);
  if (!found) return { status: 'error', code: 'ENOENT', detail: `Plugin not found: ${args.name}` };
  const m = found.manifest;
  const loaded = { name: m.name || name, version: m.version, format: m.format || 'ultron', commands: [], agents: [], hooks: [], skills: [], mcp: [] };
  for (const command of m.commands || []) loaded.commands.push(typeof command === 'string' ? command : command.name);
  for (const agent of m.agents || []) loaded.agents.push(typeof agent === 'string' ? agent : agent.name);
  for (const skill of m.skills || []) loaded.skills.push(typeof skill === 'string' ? skill : skill.name);
  for (const server of m.mcp || []) loaded.mcp.push(typeof server === 'string' ? server : server.id);
  if (m.hooks) loaded.hooks = Array.isArray(m.hooks) ? [...m.hooks] : Object.keys(m.hooks);
  ctx.emit('plugin:loaded', loaded);
  return { status: 'ok', ...loaded, manifest: m };
}

function uninstallPlugin(ctx, args = {}) {
  const name = safeSegment(args.name);
  if (!name) return { status: 'error', code: 'EBADNAME', detail: 'Plugin name must be a single folder name' };
  fs.rmSync(path.join(pluginsDir(ctx), name), { recursive: true, force: true });
  const installed = ctx.store('plugins').get('installed', {});
  delete installed[name];
  ctx.store('plugins').set('installed', installed);
  ctx.emit('plugin:uninstalled', { name });
  return { status: 'ok', removed: name };
}

module.exports = {
  id: 'F049',
  name: 'Plugins',
  part: 3,
  description: 'Install and inspect plugin bundles (commands, agents, hooks, skills, MCP) from the curated catalogue of real upstream packs, with import from Ultron, Claude Code, Cursor, Codex, opencode and Agent Skills formats.',
  functions: ['loadPlugin', 'installPlugin', 'installPreset', 'listPresets', 'inspectPlugin'],
  actions: { loadPlugin, installPlugin, installPreset, listPlugins, listPresets, inspectPlugin, uninstallPlugin, PRESETS, MARKETPLACES },
  async selftest(ctx) {
    const before = listPlugins(ctx).count;
    // 1. An Ultron-format bundle still installs exactly as before.
    const src = ctx.sandbox.resolve('.ultron-test/demo-plugin');
    fs.mkdirSync(path.join(src, 'commands'), { recursive: true });
    fs.writeFileSync(path.join(src, 'plugin.json'), JSON.stringify({ name: 'demo-plugin', version: '1.2.3', description: 'demo', commands: [{ name: 'hello' }], agents: ['helper'], skills: ['review'], hooks: { preTool: [] }, mcp: [{ id: 'srv' }] }));
    fs.writeFileSync(path.join(src, 'commands', 'hello.md'), 'Say hello');
    const installed = installPlugin(ctx, { path: '.ultron-test/demo-plugin' });
    const listed = listPlugins(ctx);
    const loaded = loadPlugin(ctx, { name: 'demo-plugin' });
    const removed = uninstallPlugin(ctx, { name: 'demo-plugin' });

    // 2. Foreign formats are detected and imported into one normalised plugin.
    const formats = {};
    const shapes = {
      claude: ['.claude-plugin/plugin.json', JSON.stringify({ name: 'Claude Pack', version: '0.2.0', description: 'from claude' })],
      cursor: ['.cursor-plugin/plugin.json', JSON.stringify({ name: 'Cursor Pack', description: 'from cursor' })],
      codex: ['.codex/plugin.json', JSON.stringify({ name: 'Codex Pack' })],
      opencode: ['opencode.json', JSON.stringify({ name: 'opencode-pack', description: 'from opencode' })],
    };
    for (const [format, [rel, body]] of Object.entries(shapes)) {
      const dir = ctx.sandbox.resolve(`.ultron-test/${format}-pack`);
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), body);
      // every foreign pack also carries one command and one skill so the
      // normaliser has something to lift out.
      fs.mkdirSync(path.join(dir, 'commands'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'commands', 'ping.md'), 'Ping the service.');
      fs.mkdirSync(path.join(dir, 'my-skill'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'my-skill', 'SKILL.md'), '---\nname: my-skill\ndescription: does a thing\n---\nBody.');
      const got = installPlugin(ctx, { path: `.ultron-test/${format}-pack` });
      const info = inspectPlugin(ctx, { path: `.ultron-test/${format}-pack` });
      formats[format] = got.status === 'ok' && got.format === format && info.commands.includes('ping') && info.skills.includes('my-skill');
      uninstallPlugin(ctx, { name: got.name });
    }

    // 3. An Agent Skills folder (bare SKILL.md dirs) is importable too.
    const skillDir = ctx.sandbox.resolve('.ultron-test/agent-skills/review');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: review\ndescription: review code\n---\nReview.');
    const skillsPack = installPlugin(ctx, { path: '.ultron-test/agent-skills', name: 'agent-skills' });
    const skillsLoaded = loadPlugin(ctx, { name: 'agent-skills' });
    uninstallPlugin(ctx, { name: 'agent-skills' });

    // 4. The catalogue is real, distinct and network-sourced.
    const catalogue = listPresets(ctx);
    const defaultPreset = (catalogue.default || {}).id;
    const realUrls = catalogue.presets.every((preset) => /^https:\/\/github\.com\/.+\.git$/.test(preset.url));
    const uniqueIds = new Set(catalogue.presets.map((preset) => preset.id)).size === catalogue.presets.length;

    fs.rmSync(ctx.sandbox.resolve('.ultron-test'), { recursive: true, force: true });
    const ok = installed.status === 'ok' && listed.plugins.some((plugin) => plugin.name === 'demo-plugin')
      && loaded.commands.includes('hello') && loaded.hooks.includes('preTool') && removed.status === 'ok'
      && before === listPlugins(ctx).count
      && Object.values(formats).every(Boolean)
      && skillsPack.status === 'ok' && skillsLoaded.skills.includes('review')
      && defaultPreset === 'agent-skills' && realUrls && uniqueIds;
    return {
      ok,
      detail: `installed=${installed.name}/${installed.format} formats=${Object.keys(formats).map((k) => `${k}:${formats[k] ? 'ok' : 'no'}`).join(',')} skills=${skillsLoaded.skills.length} presets=${catalogue.count} default=${defaultPreset}`,
    };
  },
};
