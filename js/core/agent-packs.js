'use strict';
/* Agent packs: one reader/writer for every bundle format Ultron can consume.
 *
 * Plugins and skills arrive in several shapes — an Ultron plugin folder, a
 * Claude Code plugin (.claude-plugin/plugin.json), a Cursor plugin
 * (.cursor-plugin), a Codex pack (.codex) or an opencode plugin (opencode.json).
 * A curated catalogue points at real upstream repositories; this module clones
 * or reads a folder, detects its format, and normalises it to one descriptor so
 * F049 (plugins) and F045 (skills) install it without re-implementing detection.
 * No Electron APIs — plain Node so every branch is testable. */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { parseFrontMatter, safeSegment, firstLine } = require('./util');

/* Formats we recognise, in detection priority order. */
const PACK_FORMATS = [
  { id: 'ultron', label: 'Ultron plugin' },
  { id: 'claude', label: 'Claude Code plugin' },
  { id: 'cursor', label: 'Cursor plugin' },
  { id: 'codex', label: 'Codex pack' },
  { id: 'opencode', label: 'opencode plugin' },
  { id: 'skills', label: 'Agent Skills' },
];

const FORMAT_LABEL = Object.fromEntries(PACK_FORMATS.map((f) => [f.id, f.label]));

/* Directories that never hold pack content and could be huge or recursive. */
const SKIP_DIRS = new Set(['node_modules', '.git', '.github']);

function exists(target) {
  try { fs.accessSync(target); return true; } catch { return false; }
}

function isDir(target) {
  try { return fs.statSync(target).isDirectory(); } catch { return false; }
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/* Skill folders: any directory holding SKILL.md/skill.md. A skill folder never
 * nests further skills, so the walk stops as soon as it finds one. */
function findSkillFolders(dir, opts = {}) {
  const maxDepth = opts.maxDepth == null ? 4 : Number(opts.maxDepth);
  const found = [];
  const visit = (current, depth) => {
    let entries;
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(current, entry.name);
      const file = ['SKILL.md', 'skill.md'].map((n) => path.join(full, n)).find(exists);
      if (file) {
        let name = entry.name;
        let description = '';
        let body = '';
        try {
          const parsed = parseFrontMatter(fs.readFileSync(file, 'utf8'));
          name = parsed.data.name || entry.name;
          description = parsed.data.description || firstLine(parsed.body);
          body = parsed.body.trim();
        } catch { /* keep the folder name when the file is unreadable */ }
        found.push({ name, description, body, dir: full, file });
        continue; // skills do not nest
      }
      if (depth < maxDepth) visit(full, depth + 1);
    }
  };
  visit(dir, 0);
  return found;
}

/* Command/agent markdown files: a folder of <name>.md with optional front
 * matter. Returns { name, file, description }. */
function collectNamedFiles(dir, subdirs, ext = '.md') {
  const out = [];
  for (const sub of subdirs) {
    const base = path.join(dir, sub);
    if (!isDir(base)) continue;
    let entries;
    try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (ext && !entry.name.toLowerCase().endsWith(ext)) continue;
      const file = path.join(base, entry.name);
      let name = entry.name.replace(/\.[^.]+$/, '');
      let description = '';
      try {
        const parsed = parseFrontMatter(fs.readFileSync(file, 'utf8'));
        name = parsed.data.name || name;
        description = parsed.data.description || firstLine(parsed.body);
      } catch { /* fall back to the file name */ }
      out.push({ name, file, description });
    }
  }
  return out;
}

function readHooks(dir, manifest) {
  const file = ['hooks/hooks.json', 'hooks.json'].map((n) => path.join(dir, n)).find(exists);
  const raw = file ? readJson(file) : null;
  const src = (raw && (raw.hooks || raw)) || (manifest && manifest.hooks) || null;
  if (!src || typeof src !== 'object') return {};
  const out = {};
  for (const [event, value] of Object.entries(src)) if (Array.isArray(value)) out[event] = value;
  return out;
}

/* MCP servers arrive either as a manifest array or as an mcpServers table in
 * .mcp.json / .cursor/mcp.json. Normalise both to a list. */
function readMcp(dir, manifest) {
  const file = ['.mcp.json', '.cursor/mcp.json', 'mcp.json'].map((n) => path.join(dir, n)).find(exists);
  const raw = file ? readJson(file) : null;
  const table = (raw && (raw.mcpServers || raw.servers)) || (manifest && manifest.mcpServers) || null;
  const list = [];
  if (table && typeof table === 'object') {
    for (const [id, cfg] of Object.entries(table)) {
      list.push({ id, command: cfg.command || null, args: cfg.args || [], url: cfg.url || null });
    }
    return list;
  }
  const arr = manifest && manifest.mcp;
  if (Array.isArray(arr)) {
    for (const entry of arr) {
      if (typeof entry === 'string') list.push({ id: entry, command: null, args: [], url: null });
      else list.push({ id: entry.id || entry.name, command: entry.command || null, args: entry.args || [], url: entry.url || null });
    }
  }
  return list;
}

/* Detect a folder's pack format without reading its full contents. */
function detectPack(dir) {
  if (!isDir(dir)) return null;
  const has = (rel) => exists(path.join(dir, rel));
  const hasDir = (rel) => isDir(path.join(dir, rel));
  if (has('plugin.json') || has('ultron-plugin.json') || has('manifest.json')) return 'ultron';
  if (has('.claude-plugin/plugin.json') || has('.claude-plugin/marketplace.json') || hasDir('.claude')) return 'claude';
  if (has('.cursor-plugin/plugin.json') || has('cursor-plugin.json') || hasDir('.cursor')) return 'cursor';
  if (has('.codex-plugin/plugin.json') || has('codex.json') || hasDir('.codex')) return 'codex';
  if (has('opencode.json') || hasDir('.opencode')) return 'opencode';
  const pkg = readJson(path.join(dir, 'package.json'));
  if (pkg && (pkg.opencode || pkg['opencode-plugin'])) return 'opencode';
  if (findSkillFolders(dir, { maxDepth: 3 }).length) return 'skills';
  return null;
}

/* Read a folder in any supported format into one normalised descriptor. */
function readPack(dir) {
  const manifestFile = ['plugin.json', 'manifest.json', 'ultron-plugin.json'].map((n) => path.join(dir, n)).find(exists);
  const foreignFile = [
    '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json',
    '.cursor-plugin/plugin.json', 'cursor-plugin.json',
    '.codex-plugin/plugin.json', 'opencode.json',
  ].map((n) => path.join(dir, n)).find(exists);
  const manifest = readJson(manifestFile || foreignFile) || {};
  const nested = manifest.plugin && typeof manifest.plugin === 'object' ? manifest.plugin : {};
  const name = manifest.name || nested.name || null;
  const description = manifest.description || nested.description || '';
  const version = manifest.version || nested.version || '0.0.0';
  const commands = collectNamedFiles(dir, ['commands', 'command', '.claude/commands', '.opencode/command', '.cursor/commands']);
  const agents = collectNamedFiles(dir, ['agents', 'agent', '.claude/agents', '.opencode/agent']);
  const skills = findSkillFolders(dir, { maxDepth: 4 });
  const hooks = readHooks(dir, manifest);
  const mcp = readMcp(dir, manifest);
  const format = detectPack(dir) || (skills.length && !commands.length && !agents.length ? 'skills' : 'ultron');
  return {
    format,
    root: dir,
    name,
    description,
    version,
    commands,
    agents,
    skills,
    hooks,
    mcp,
    manifest,
    manifestFile: manifestFile || foreignFile || null,
  };
}

/* Try every format and report which ones the folder satisfies, so an installer
 * can tell the user what it found instead of a bare "no manifest". */
function describePack(dir) {
  const pack = readPack(dir);
  return {
    format: pack.format,
    label: FORMAT_LABEL[pack.format] || pack.format,
    name: pack.name || path.basename(dir),
    description: pack.description,
    version: pack.version,
    commands: pack.commands.map((c) => c.name),
    agents: pack.agents.map((a) => a.name),
    skills: pack.skills.map((s) => s.name),
    hooks: Object.keys(pack.hooks),
    mcp: pack.mcp.map((m) => m.id),
  };
}

/* A single validated folder name for the install destination. */
function packSlug(name, fallback = 'pack') {
  return safeSegment(String(name || '').trim().toLowerCase().replace(/\s+/g, '-')) || safeSegment(fallback);
}

function gitAvailable() {
  const res = spawnSync('git', ['--version'], { encoding: 'utf8' });
  return !res.error && res.status === 0;
}

/* Shallow clone into `dest`. Prompts are disabled so a private repository fails
 * fast instead of hanging on a credentials prompt. When `sha` is given the
 * commit is fetched and checked out best-effort, so a pinned marketplace entry
 * still installs while an unreachable pin falls back to the default branch. */
function gitClone(url, dest, opts = {}) {
  if (!gitAvailable()) return { ok: false, code: 'ENOGIT', detail: 'git is not installed' };
  const args = ['clone', '--depth', String(opts.depth || 1)];
  if (opts.ref) args.push('--branch', String(opts.ref));
  else args.push('--single-branch');
  args.push(String(url), dest);
  const res = spawnSync('git', args, {
    encoding: 'utf8',
    timeout: Number(opts.timeoutMs || 120000),
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'echo' },
  });
  if (res.error) return { ok: false, code: 'EGIT', detail: res.error.message };
  if (res.status !== 0) {
    const detail = String(res.stderr || res.stdout || '').trim().split('\n').slice(-2).join(' ');
    return { ok: false, code: 'EGIT', detail: detail || `git clone exited ${res.status}` };
  }
  let pinned = false;
  if (opts.sha) {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'echo' };
    const fetched = spawnSync('git', ['fetch', '--depth', '1', 'origin', String(opts.sha)], { cwd: dest, encoding: 'utf8', timeout: Number(opts.timeoutMs || 60000), env });
    if (fetched.status === 0) {
      const checkout = spawnSync('git', ['checkout', '--detach', String(opts.sha)], { cwd: dest, encoding: 'utf8', env });
      pinned = checkout.status === 0;
    }
  }
  return { ok: true, dir: dest, pinned };
}

const COPY_SKIP = new Set(['.git']);

function copyDir(from, to, opts = {}) {
  const skip = new Set([...COPY_SKIP, ...(opts.skip || [])]);
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue;
    if (!entry.isDirectory() && !entry.isFile()) continue; // never follow symlinks out
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dst, opts);
    else fs.writeFileSync(dst, fs.readFileSync(src));
  }
}

/* Curated presets. Every URL is a real public repository; `default: true` marks
 * the pack the app offers first (Agent Skills). F049 (plugins) and F045 (skills)
 * share this one catalogue so the two never drift apart. */
const PRESETS = [
  {
    id: 'agent-skills', name: 'Agent Skills', kind: 'skills', format: 'skills', default: true,
    url: 'https://github.com/anthropics/skills.git', homepage: 'https://github.com/anthropics/skills',
    description: "Anthropic's official Agent Skills library: reusable SKILL.md folders the agent loads on demand.",
  },
  {
    id: 'superpowers', name: 'Superpowers', kind: 'plugin', format: 'claude',
    url: 'https://github.com/obra/superpowers.git', homepage: 'https://github.com/obra/superpowers',
    description: 'Agentic skills framework and software-development methodology for Claude Code.',
  },
  {
    id: 'superpowers-skills', name: 'Superpowers Skills', kind: 'skills', format: 'skills',
    url: 'https://github.com/obra/superpowers-skills.git', homepage: 'https://github.com/obra/superpowers-skills',
    description: 'Community-editable skill collection for the Superpowers framework.',
  },
  {
    id: 'ui-ux-pro-max', name: 'UI/UX Pro Max', kind: 'skills', format: 'skills',
    url: 'https://github.com/nextlevelbuilder/ui-ux-pro-max-skill.git', homepage: 'https://github.com/nextlevelbuilder/ui-ux-pro-max-skill',
    description: 'Design-intelligence skill for building polished interfaces.',
  },
  {
    id: 'graphify-claude', name: 'Graphify (Claude Code)', kind: 'plugin', format: 'claude',
    url: 'https://github.com/Graphify-Labs/graphify-claude-plugin.git', homepage: 'https://github.com/Graphify-Labs/graphify-claude-plugin',
    description: 'Graphify knowledge-graph plugin packaged for Claude Code.',
  },
  {
    id: 'graphify-opencode', name: 'Graphify (opencode)', kind: 'plugin', format: 'opencode',
    url: 'https://github.com/Graphify-Labs/graphify-opencode-plugin.git', homepage: 'https://github.com/Graphify-Labs/graphify-opencode-plugin',
    description: 'Graphify knowledge-graph plugin packaged for opencode.',
  },
  {
    id: 'graphify-cursor', name: 'Graphify (Cursor)', kind: 'plugin', format: 'cursor',
    url: 'https://github.com/Graphify-Labs/graphify-cursor-plugin.git', homepage: 'https://github.com/Graphify-Labs/graphify-cursor-plugin',
    description: 'Graphify knowledge-graph plugin packaged for the Cursor marketplace.',
  },
];

/* ------------------------------------------------------------------ marketplace
 * A Claude Code marketplace is a repository whose `.claude-plugin/marketplace.json`
 * lists many plugins. Each plugin's `source` points at a git URL, a subdirectory
 * of a git URL, or a folder inside the marketplace repository itself. */

/* A git URL as written in a marketplace entry may be a full URL or the bare
 * `owner/repo` shorthand GitHub accepts. Normalise both, and never double-append
 * `.git`. */
function normalizeGitUrl(value, subpath) {
  let url = String(value || '').trim();
  if (!url) return '';
  if (!/^(https?:\/\/|git@|ssh:\/\/|file:\/\/)/i.test(url)) {
    if (/^[\w.-]+\/[\w.-]+$/.test(url)) url = `https://github.com/${url}`;
    else return '';
  }
  if (subpath) {
    const base = url.replace(/\.git$/i, '').replace(/\/+$/, '');
    url = `${base}/${String(subpath).replace(/^\/+/, '')}`;
  }
  if (/^https?:\/\//i.test(url) && !/\.git$/i.test(url)) url = `${url}.git`;
  return url;
}

/* Normalise one marketplace entry to a single shape the installer understands. */
function normalizeMarketplaceEntry(entry) {
  const raw = entry && entry.source;
  let kind = 'path';
  let url = '';
  let subpath = '';
  if (typeof raw === 'string') {
    kind = 'path';
    subpath = raw;
  } else if (raw && typeof raw === 'object') {
    const type = String(raw.source || raw.type || '').toLowerCase();
    if (type === 'git-subdir') {
      kind = 'git';
      // A subdirectory needs its own checkout step, so keep the repository URL
      // whole and remember the folder separately.
      url = normalizeGitUrl(raw.url);
      subpath = raw.path || '';
    } else if (type === 'github' || type === 'git' || type === 'url') {
      kind = 'git';
      url = normalizeGitUrl(raw.url || raw.repo || raw.repository);
    } else if (type === 'directory' || type === 'local' || type === 'path') {
      kind = 'path';
      subpath = raw.path || raw.url || '';
    } else if (raw.url) {
      kind = 'git';
      url = normalizeGitUrl(raw.url, raw.path);
    } else if (raw.path) {
      kind = 'path';
      subpath = raw.path;
    }
  }
  return {
    name: entry && (entry.name || entry.id) ? String(entry.name || entry.id) : '',
    displayName: (entry && entry.displayName) || null,
    description: (entry && entry.description) || '',
    category: (entry && entry.category) || null,
    tags: Array.isArray(entry && entry.tags) ? entry.tags : [],
    homepage: (entry && entry.homepage) || null,
    version: (entry && entry.version) || null,
    author: (entry && entry.author && (entry.author.name || entry.author)) || null,
    strict: Boolean(entry && entry.strict),
    skills: Array.isArray(entry && entry.skills) ? entry.skills.map(String) : [],
    mcpServers: (entry && entry.mcpServers) || null,
    source: { kind, url, path: subpath, ref: (raw && raw.ref) || null, sha: (raw && raw.sha) || null },
  };
}

function marketplaceManifest(dir) {
  return ['.claude-plugin/marketplace.json', 'marketplace.json'].map((n) => path.join(dir, n)).find(exists) || null;
}

/* Read a marketplace repository into one descriptor. An unreadable or malformed
 * manifest returns null so a bad marketplace cannot crash a browse. */
function readMarketplace(dir) {
  const file = marketplaceManifest(dir);
  if (!file) return null;
  const raw = readJson(file);
  if (!raw || typeof raw !== 'object') return null;
  const plugins = Array.isArray(raw.plugins) ? raw.plugins.map(normalizeMarketplaceEntry).filter((p) => p.name) : [];
  return {
    file,
    root: dir,
    name: raw.name || path.basename(dir),
    owner: (raw.owner && (raw.owner.name || raw.owner)) || null,
    description: (raw.metadata && raw.metadata.description) || raw.description || '',
    version: (raw.metadata && raw.metadata.version) || raw.version || null,
    renames: raw.renames && typeof raw.renames === 'object' ? raw.renames : {},
    plugins,
  };
}

/* The preset catalogue plus the marketplaces a picker can browse. */
const MARKETPLACES = [
  {
    id: 'claude-plugins-community', name: 'Claude plugins community',
    url: 'https://github.com/anthropics/claude-plugins-community.git',
    homepage: 'https://github.com/anthropics/claude-plugins-community',
    description: 'Anthropic\'s community marketplace: thousands of third-party Claude Code plugins and skills.',
  },
  {
    id: 'superpowers-marketplace', name: 'Superpowers marketplace',
    url: 'https://github.com/obra/superpowers-marketplace.git',
    homepage: 'https://github.com/obra/superpowers-marketplace',
    description: 'Curated Claude Code marketplace of skills, workflows and productivity tools.',
  },
];

/* Packs that only carry skills, for the skills picker. */
const SKILL_PRESETS = PRESETS.filter((preset) => preset.kind === 'skills');

function findPreset(id) {
  const needle = String(id || '').toLowerCase().trim();
  if (!needle) return null;
  return PRESETS.find((preset) => preset.id === needle || preset.name.toLowerCase() === needle) || null;
}

module.exports = {
  PACK_FORMATS,
  FORMAT_LABEL,
  PRESETS,
  MARKETPLACES,
  SKILL_PRESETS,
  detectPack,
  readPack,
  describePack,
  findSkillFolders,
  findPreset,
  packSlug,
  gitClone,
  gitAvailable,
  copyDir,
  normalizeGitUrl,
  normalizeMarketplaceEntry,
  marketplaceManifest,
  readMarketplace,
};
