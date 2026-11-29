'use strict';
// F045 Skills registry: discover skill folders, install them from the curated
// catalogue of real upstream packs, and load matching skills into context.
// Skills are plain SKILL.md folders, so a Claude Code, Codex, Cursor, opencode
// or Agent Skills bundle can all be imported into the same place.
const fs = require('fs');
const path = require('path');
const { parseFrontMatter, safeSegment, isWithin } = require('../core/util');
const packs = require('../core/agent-packs');

/* No skill content is authored locally. Every skill comes from a folder on disk
 * (the workspace, the app data dir, a Claude Code layout or an installed
 * plugin). Real packs arrive from the catalogue of upstream repositories. */

/* Folders that may hold skills: the workspace, the app data dir, a Claude Code
 * layout for drop-in compatibility, and every installed plugin (a plugin like
 * Agent Skills ships its skills inside the bundle). */
function skillDirs(ctx) {
  return [path.join(ctx.root, '.ultron', 'skills'), path.join(ctx.dataDir, 'skills'), path.join(ctx.root, '.claude', 'skills')];
}

function pluginsRoot(ctx) {
  return path.join(ctx.dataDir, 'plugins');
}

/* Plugin folders that hold skills, so a plugin's skills are discoverable and
 * removable together with the plugin. */
function pluginSkillDirs(ctx) {
  const root = pluginsRoot(ctx);
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => path.join(root, entry.name));
}

/* A folder either is a skill (SKILL.md at its root) or contains skill folders. */
function skillFoldersIn(dir) {
  const direct = ['SKILL.md', 'skill.md'].map((n) => path.join(dir, n)).find((p) => fs.existsSync(p));
  if (direct) {
    const parsed = parseFrontMatter(fs.readFileSync(direct, 'utf8'));
    return [{ name: parsed.data.name || path.basename(dir), description: parsed.data.description || '', body: parsed.body.trim(), dir, file: direct }];
  }
  return packs.findSkillFolders(dir, { maxDepth: 5 });
}

/* Skills are de-duplicated by NAME, not by path: the same pack can reach us two
 * ways (installed as loose skills and again inside a plugin), and the composer
 * mentions, /skill and the mention picker all key off the name. The first source
 * wins in priority order: the skill roots, then plugins. */
function loadSkills(ctx) {
  const skills = [];
  const seen = new Set();
  const add = (skill) => {
    if (seen.has(skill.name)) return;
    seen.add(skill.name);
    skills.push(skill);
  };
  for (const dir of skillDirs(ctx)) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = ['SKILL.md', 'skill.md'].map((n) => path.join(dir, entry.name, n)).find((p) => fs.existsSync(p));
      if (!file) continue;
      const parsed = parseFrontMatter(fs.readFileSync(file, 'utf8'));
      add({ name: parsed.data.name || entry.name, description: parsed.data.description || '', body: parsed.body.trim(), file, source: dir });
    }
  }
  for (const [pluginDir, folder] of pluginSkillDirs(ctx).flatMap((dir) => skillFoldersIn(dir).map((folder) => [dir, folder]))) {
    add({ name: folder.name, description: folder.description, body: folder.body, file: folder.file, source: 'plugin', plugin: path.basename(pluginDir) });
  }
  return { status: 'ok', skills, count: skills.length };
}

function getSkill(ctx, args = {}) {
  const name = String(args.name || '');
  const skill = loadSkills(ctx).skills.find((s) => s.name === name);
  if (!skill) return { status: 'error', code: 'ENOENT', detail: `Skill not found: ${name}` };
  return { status: 'ok', ...skill };
}

function reloadSkills(ctx) {
  return loadSkills(ctx);
}

function saveSkill(ctx, args = {}) {
  const name = safeSegment(args.name);
  if (!name) return { status: 'error', code: 'EBADNAME', detail: 'name must be a single folder name' };
  const dir = path.join(ctx.dataDir, 'skills', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${args.description || ''}\n---\n${args.body || ''}`);
  ctx.emit('skill:saved', { name, dir });
  return { status: 'ok', name, dir };
}

/* Remove a skill folder. Every skill now comes from a file on disk, so the only
 * refusals are a skill that belongs to a plugin (uninstall the plugin instead)
 * and a path outside the folders the loader owns. */
function deleteSkill(ctx, args = {}) {
  const name = String(args.name || '');
  if (!name) return { status: 'error', code: 'EBADNAME', detail: 'name is required' };
  const skill = loadSkills(ctx).skills.find((s) => s.name === name);
  if (!skill) return { status: 'error', code: 'ENOENT', detail: `Skill not found: ${name}` };
  if (!skill.file) return { status: 'error', code: 'ENOFILE', detail: `${name} has no SKILL.md to remove` };
  if (skill.source === 'plugin') return { status: 'error', code: 'EPLUGIN', detail: `${name} ships inside the ${skill.plugin} plugin; uninstall that plugin instead` };
  const roots = [...skillDirs(ctx), ...pluginSkillDirs(ctx)];
  if (!roots.some((root) => isWithin(root, skill.file))) {
    return { status: 'error', code: 'EPATH', detail: `Refusing to delete outside the skill folders: ${skill.file}` };
  }
  fs.rmSync(path.dirname(skill.file), { recursive: true, force: true });
  ctx.emit('skill:deleted', { name, file: skill.file });
  return { status: 'ok', name, file: skill.file };
}

/* The skill-only slice of the shared catalogue (Agent Skills, Superpowers
 * Skills, UI/UX Pro Max), with the default flagged for the picker. */
function listSkillPresets(ctx, args = {}) {
  const presets = packs.SKILL_PRESETS.map((preset) => ({
    ...preset,
    installed: isPresetInstalled(ctx, preset),
  }));
  return {
    status: 'ok',
    presets,
    default: packs.PRESETS.find((preset) => preset.default) || presets[0],
    formats: packs.PACK_FORMATS,
    git: packs.gitAvailable(),
    count: presets.length,
  };
}

function isPresetInstalled(ctx, preset) {
  const installed = ctx.store('skills').get('installed', {});
  return Object.values(installed).some((entry) => entry && entry.preset === preset.id);
}

/* Copy one skill folder into the data-dir skills root, replacing any previous
 * copy of the same name. Returns { name, dir }. */
function placeSkill(ctx, folder, opts = {}) {
  const name = safeSegment(opts.name || folder.name);
  if (!name) return { status: 'error', code: 'EBADNAME', detail: `Skill name must be a single folder name: ${folder.name}` };
  if (!fs.existsSync(folder.file)) return { status: 'error', code: 'ENOENT', detail: `No SKILL.md in ${folder.dir}` };
  const target = path.join(ctx.dataDir, 'skills', name);
  fs.rmSync(target, { recursive: true, force: true });
  packs.copyDir(folder.dir, target);
  return { status: 'ok', name, dir: target };
}

/* Import skills from a local folder in any supported layout, or clone them from
 * a git URL. */
function importSkills(ctx, args = {}) {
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
    return importSkillsFrom(ctx, source, args);
  } finally {
    if (temp) fs.rmSync(temp, { recursive: true, force: true });
  }
}

function importSkillsFrom(ctx, source, args = {}) {
  let abs;
  try {
    abs = ctx.sandbox.resolve(source);
  } catch (error) {
    return { status: 'error', code: 'EPATH', detail: error.message };
  }
  if (!fs.existsSync(abs)) return { status: 'error', code: 'ENOENT', detail: `Path not found: ${abs}` };
  const folders = skillFoldersIn(abs);
  if (!folders.length) return { status: 'error', code: 'ENOSKILLS', detail: `No SKILL.md folders found in ${abs}` };
  const only = args.names ? (Array.isArray(args.names) ? args.names : [args.names]) : null;
  const placed = [];
  for (const folder of folders) {
    if (only && !only.includes(folder.name)) continue;
    const put = placeSkill(ctx, folder);
    if (put.status === 'ok') placed.push(put.name);
  }
  return { status: placed.length ? 'ok' : 'error', skills: placed, count: placed.length, format: packs.detectPack(abs), detail: placed.length ? '' : 'No skills matched' };
}

/* Clone an upstream skill preset and install every skill it carries. */
function installSkillPreset(ctx, args = {}) {
  const preset = packs.findPreset(args.id || args.name || args.preset);
  if (!preset) return { status: 'error', code: 'ENOPRESET', detail: `Unknown preset: ${args.id || args.name || ''}` };
  const result = importSkills(ctx, { url: args.url || preset.url, ref: args.ref || preset.ref, names: args.names });
  if (result.status !== 'ok') return { ...result, preset: preset.id };
  const installed = ctx.store('skills').get('installed', {});
  for (const name of result.skills) installed[name] = { name, preset: preset.id, source: preset.url, installedAt: new Date().toISOString() };
  ctx.store('skills').set('installed', installed);
  ctx.emit('skill:installed', { preset: preset.id, skills: result.skills });
  return { status: 'ok', preset: preset.id, presetName: preset.name, skills: result.skills, count: result.count, homepage: preset.homepage };
}

module.exports = {
  id: 'F045',
  name: 'Skills',
  part: 2,
  description: 'Skill folders with front matter, on-demand loading, and install from the curated catalogue of real upstream skill packs (Claude Code, Codex, Cursor, opencode and Agent Skills layouts).',
  functions: ['loadSkills', 'installSkillPreset', 'listSkillPresets', 'importSkills'],
  actions: { loadSkills, getSkill, reloadSkills, saveSkill, deleteSkill, listSkillPresets, installSkillPreset, importSkills },
  async selftest(ctx) {
    const before = loadSkills(ctx);
    saveSkill(ctx, { name: 'selftest-skill', description: 'demo skill', body: 'Do the thing.' });
    const after = loadSkills(ctx);
    const got = getSkill(ctx, { name: 'selftest-skill' });
    const removed = deleteSkill(ctx, { name: 'selftest-skill' });
    const left = loadSkills(ctx).skills.some((s) => s.name === 'selftest-skill');
    // Nothing is authored locally: every skill the loader returns comes from a
    // SKILL.md on disk, and an unknown name is refused.
    const allFromDisk = after.skills.every((s) => Boolean(s.file));
    const missing = deleteSkill(ctx, { name: 'nope-missing' });

    // Import from a local folder in a foreign layout (Claude/opencode/Cursor
    // all keep skills as SKILL.md folders, so one path covers them) plus a bare
    // Agent Skills folder that is itself a skill.
    const base = ctx.sandbox.resolve('.ultron-test/skill-pack');
    fs.mkdirSync(path.join(base, '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(base, '.claude-plugin', 'plugin.json'), '{}');
    fs.mkdirSync(path.join(base, 'skills', 'alpha'), { recursive: true });
    fs.writeFileSync(path.join(base, 'skills', 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: first\n---\nAlpha.');
    fs.mkdirSync(path.join(base, 'skills', 'beta'), { recursive: true });
    fs.writeFileSync(path.join(base, 'skills', 'beta', 'SKILL.md'), '---\nname: beta\ndescription: second\n---\nBeta.');
    const imported = importSkills(ctx, { path: '.ultron-test/skill-pack' });
    const bare = ctx.sandbox.resolve('.ultron-test/solo');
    fs.mkdirSync(bare, { recursive: true });
    fs.writeFileSync(path.join(bare, 'SKILL.md'), '---\nname: solo\ndescription: alone\n---\nSolo.');
    const solo = importSkills(ctx, { path: '.ultron-test/solo' });
    const listed = loadSkills(ctx).skills.map((s) => s.name);

    // A skill that lives inside an installed plugin is discovered, and deleting
    // it directly is refused (the plugin owns it).
    const pluginSkill = path.join(ctx.dataDir, 'plugins', 'test-plugin', 'pkg-skill');
    fs.mkdirSync(pluginSkill, { recursive: true });
    fs.writeFileSync(path.join(pluginSkill, 'SKILL.md'), '---\nname: pkg-skill\ndescription: in a plugin\n---\nBody.');
    const fromPlugin = loadSkills(ctx).skills.find((s) => s.name === 'pkg-skill');
    const plugGuard = deleteSkill(ctx, { name: 'pkg-skill' });
    fs.rmSync(path.join(ctx.dataDir, 'plugins', 'test-plugin'), { recursive: true, force: true });

    // The catalogue is real and network-sourced.
    const catalogue = listSkillPresets(ctx);
    const realUrls = catalogue.presets.every((preset) => /^https:\/\/github\.com\/.+\.git$/.test(preset.url));

    for (const name of ['selftest-skill', 'alpha', 'beta', 'solo']) fs.rmSync(path.join(ctx.dataDir, 'skills', name), { recursive: true, force: true });
    fs.rmSync(ctx.sandbox.resolve('.ultron-test'), { recursive: true, force: true });
    return {
      ok: after.count === before.count + 1 && got.body.includes('Do the thing')
        && allFromDisk && missing.code === 'ENOENT' && removed.status === 'ok' && !left
        && imported.status === 'ok' && imported.count === 2 && solo.status === 'ok'
        && listed.includes('alpha') && listed.includes('beta') && listed.includes('solo')
        && Boolean(fromPlugin) && fromPlugin.plugin === 'test-plugin' && plugGuard.code === 'EPLUGIN'
        && catalogue.count >= 2 && realUrls,
      detail: `loaded=${before.count} saved=${after.count} onDisk=${allFromDisk} imported=${imported.count} solo=${solo.count} pluginSkill=${plugGuard.code} presets=${catalogue.count} missing=${missing.code}`,
    };
  },
};
