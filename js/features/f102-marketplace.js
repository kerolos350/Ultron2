'use strict';
// F102 Claude Code marketplace: browse a `marketplace.json` catalogue of many
// plugins and skills, then install any entry. A marketplace is a repository
// whose `.claude-plugin/marketplace.json` lists plugins; each entry points at a
// git URL, a subdirectory of one, or a folder inside the marketplace repo.
//
// Browsing never clones: the manifest is fetched over HTTPS and cached, so a
// catalogue of thousands of entries opens instantly. Only an install clones
// what that one entry needs. A local folder works the same way, which is how
// the self-test stays offline.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { safeSegment } = require('../core/util');
const packs = require('../core/agent-packs');

/* A cached manifest is refreshed at most once a day unless asked. */
const CACHE_TTL = 24 * 60 * 60 * 1000;
const DEFAULT_LIMIT = 40;

function marketplacesDir(ctx) {
  const dir = path.join(ctx.dataDir, 'marketplaces');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function cacheFile(ctx, id) {
  const dir = path.join(marketplacesDir(ctx), safeSegment(id) || 'marketplace');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'marketplace.json');
}

/* Curated marketplaces plus any the user added, with cache state. */
function listMarketplaces(ctx) {
  const store = ctx.store('marketplaces');
  const catalog = store.get('catalog', {});
  const added = store.get('added', {});
  const known = [
    ...packs.MARKETPLACES.map((m) => ({ ...m, source: 'builtin' })),
    ...Object.values(added).map((m) => ({ ...m, source: 'added' })),
  ];
  const marketplaces = known.map((m) => {
    const cached = catalog[m.id] || null;
    return {
      id: m.id,
      name: cached && cached.name ? cached.name : m.name,
      url: m.url || null,
      path: m.path || null,
      homepage: m.homepage || (m.url || '').replace(/\.git$/, '') || null,
      description: m.description || (cached && cached.description) || '',
      source: m.source,
      cached: Boolean(cached && fs.existsSync(cacheFile(ctx, m.id))),
      fetchedAt: cached ? cached.fetchedAt || null : null,
      pluginCount: cached ? cached.pluginCount || 0 : null,
      stale: Boolean(cached && Date.now() - (cached.fetchedAt || 0) > CACHE_TTL),
    };
  });
  return { status: 'ok', marketplaces, count: marketplaces.length, git: packs.gitAvailable() };
}

function findKnown(ctx, id) {
  const needle = String(id || '').toLowerCase().trim();
  if (!needle) return null;
  const store = ctx.store('marketplaces');
  const added = store.get('added', {});
  const builtin = packs.MARKETPLACES.find((m) => m.id === needle);
  if (builtin) return builtin;
  const hit = Object.values(added).find((m) => m.id === needle || String(m.name || '').toLowerCase() === needle);
  return hit || null;
}

/* Derive `owner/repo` and the raw.githubusercontent.com URLs to try. */
function manifestCandidates(url) {
  let base = String(url || '').trim();
  if (!base) return [];
  const httpUrl = packs.normalizeGitUrl(base);
  if (!httpUrl) return [];
  const match = httpUrl.match(/^https?:\/\/([^/]+)\/([^/]+)\/([^/]+?)(?:\.git)?$/i);
  if (!match) return [];
  const [, host, owner, repo] = match;
  if (!/github\.com$/i.test(host)) {
    // Non-GitHub forges have no predictable raw file URL; fall back to a clone.
    return [];
  }
  const out = [];
  for (const ref of ['main', 'master']) {
    for (const file of ['.claude-plugin/marketplace.json', 'marketplace.json']) {
      out.push({ raw: `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${file}`, ref });
    }
  }
  return out;
}

async function fetchManifest(url, timeoutMs) {
  for (const candidate of manifestCandidates(url)) {
    try {
      const res = await fetch(candidate.raw, {
        headers: { 'User-Agent': 'ultron-marketplace', Accept: 'application/json' },
        signal: AbortSignal.timeout(Number(timeoutMs || 15000)),
      });
      if (!res.ok) continue;
      const raw = await res.json();
      if (raw && typeof raw === 'object' && Array.isArray(raw.plugins)) return { raw, source: candidate.raw, ref: candidate.ref };
    } catch {
      // try the next candidate; an unreachable forge simply reports as offline
    }
  }
  return null;
}

/* Read a marketplace from a local folder, a cached manifest or the network, in
 * that order. `refresh` forces a network read for a remote marketplace. */
async function loadMarketplace(ctx, args = {}) {
  if (args.path || args.dir) {
    let abs;
    try {
      abs = ctx.sandbox.resolve(args.path || args.dir);
    } catch (error) {
      return { status: 'error', code: 'EPATH', detail: error.message };
    }
    const read = packs.readMarketplace(abs);
    if (!read) return { status: 'error', code: 'ENOMARKETPLACE', detail: `No .claude-plugin/marketplace.json in ${abs}` };
    return { status: 'ok', marketplace: { ...read, id: safeSegment(args.id || read.name), root: abs, local: true } };
  }

  const known = findKnown(ctx, args.id || args.marketplace || args.url);
  const id = safeSegment((known && known.id) || args.id || (known && known.name) || args.marketplace || '');
  const url = (known && known.url) || args.url || null;
  if (!id && !url) return { status: 'error', code: 'EEMPTY', detail: 'A marketplace id, url or path is required' };

  const store = ctx.store('marketplaces');
  const catalog = store.get('catalog', {});
  const file = cacheFile(ctx, id || url);
  const cached = catalog[id] || null;
  const fresh = cached && Date.now() - (cached.fetchedAt || 0) < CACHE_TTL && fs.existsSync(file);

  if (fresh && !args.refresh) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      return { status: 'ok', marketplace: { ...packs.readMarketplace(dirnameOfManifest(file, raw)), manifest: raw, fromCache: true } };
    } catch {
      // fall through to a network read
    }
  }

  if (!url) return { status: 'error', code: 'ENOURL', detail: `Marketplace ${id} has no URL to refresh from` };
  const fetched = await fetchManifest(url, args.timeoutMs);
  if (!fetched) {
    if (cached && fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      return { status: 'ok', marketplace: { ...packs.readMarketplace(dirnameOfManifest(file, raw)), manifest: raw, fromCache: true }, stale: true };
    }
    return { status: 'error', code: 'EFETCH', detail: `Could not read the marketplace manifest from ${url}` };
  }

  const descriptor = packs.readMarketplace(dirnameOfManifest(file, fetched.raw));
  fs.writeFileSync(file, JSON.stringify(fetched.raw));
  catalog[id] = {
    name: fetched.raw.name || id,
    owner: (fetched.raw.owner && (fetched.raw.owner.name || fetched.raw.owner)) || null,
    description: (fetched.raw.metadata && fetched.raw.metadata.description) || fetched.raw.description || '',
    version: (fetched.raw.metadata && fetched.raw.metadata.version) || null,
    pluginCount: descriptor ? descriptor.plugins.length : 0,
    source: fetched.source,
    ref: fetched.ref,
    fetchedAt: Date.now(),
  };
  store.set('catalog', catalog);
  return { status: 'ok', marketplace: { ...(descriptor || {}), manifest: fetched.raw, fromCache: false } };
}

/* readMarketplace needs a folder; the cached manifest lives in its own folder,
 * so give it a synthetic layout to parse. */
function dirnameOfManifest(_file, raw) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-mkt-'));
  const target = path.join(tmp, '.claude-plugin');
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'marketplace.json'), JSON.stringify(raw));
  return tmp;
}

/* Register a marketplace. A local folder is used in place; a git URL is cloned
 * once so its relative-path entries have a checkout to install from. */
async function addMarketplace(ctx, args = {}) {
  const store = ctx.store('marketplaces');
  const added = store.get('added', {});

  if (args.path || args.dir) {
    const abs = ctx.sandbox.resolve(args.path || args.dir);
    const read = packs.readMarketplace(abs);
    if (!read) return { status: 'error', code: 'ENOMARKETPLACE', detail: `No .claude-plugin/marketplace.json in ${abs}` };
    const id = safeSegment(args.id || read.name || path.basename(abs));
    added[id] = {
      id, name: read.name, path: abs, url: null,
      description: read.description, addedAt: new Date().toISOString(),
    };
    store.set('added', added);
    return { status: 'ok', id, name: read.name, path: abs, plugins: read.plugins.length };
  }

  const url = args.url || (findKnown(ctx, args.id) || {}).url;
  if (!url) return { status: 'error', code: 'EEMPTY', detail: 'A marketplace url or path is required' };
  const id = safeSegment(args.id || url.split('/').slice(-2).join('-').replace(/\.git$/, '') || 'marketplace');

  // Prefer a cheap manifest fetch to learn the real name and plugin count.
  const fetched = await fetchManifest(url, args.timeoutMs);
  let name = args.name || id;
  let plugins = 0;
  let description = '';
  if (fetched) {
    name = fetched.raw.name || name;
    plugins = (fetched.raw.plugins || []).length;
    description = (fetched.raw.metadata && fetched.raw.metadata.description) || fetched.raw.description || '';
    const file = cacheFile(ctx, id);
    fs.writeFileSync(file, JSON.stringify(fetched.raw));
    const catalog = store.get('catalog', {});
    catalog[id] = { name, owner: (fetched.raw.owner && (fetched.raw.owner.name || fetched.raw.owner)) || null, description, pluginCount: plugins, source: fetched.source, ref: fetched.ref, fetchedAt: Date.now() };
    store.set('catalog', catalog);
  } else if (!packs.gitAvailable()) {
    return { status: 'error', code: 'ENOGIT', detail: 'git is required to add a marketplace from a URL but was not found on PATH' };
  } else {
    const clone = packs.gitClone(url, path.join(marketplacesDir(ctx), `${id}-repo`), { depth: 1, timeoutMs: args.timeoutMs });
    if (clone.ok) {
      const read = packs.readMarketplace(clone.dir);
      if (read) {
        name = read.name || name;
        plugins = read.plugins.length;
        description = read.description;
      }
    }
  }

  added[id] = { id, name, url, homepage: url.replace(/\.git$/, ''), description, addedAt: new Date().toISOString() };
  store.set('added', added);
  return { status: 'ok', id, name, url, plugins, added: true };
}

/* Browse (and search) a marketplace. Reads a local folder, the cache, or the
 * network; never clones for a plain browse. */
async function browseMarketplace(ctx, args = {}) {
  const loaded = await loadMarketplace(ctx, args);
  if (loaded.status !== 'ok') return loaded;
  const all = (loaded.marketplace && loaded.marketplace.plugins) || [];
  const query = String(args.query || '').trim().toLowerCase();
  const category = args.category ? String(args.category).toLowerCase() : null;
  const filtered = all.filter((entry) => {
    if (category && String(entry.category || '').toLowerCase() !== category) return false;
    if (!query) return true;
    return entry.name.toLowerCase().includes(query)
      || String(entry.displayName || '').toLowerCase().includes(query)
      || entry.description.toLowerCase().includes(query)
      || entry.tags.some((tag) => String(tag).toLowerCase().includes(query))
      || String(entry.category || '').toLowerCase().includes(query);
  });
  const limit = Math.max(1, Math.min(Number(args.limit) || DEFAULT_LIMIT, 200));
  const offset = Math.max(0, Number(args.offset) || 0);
  const page = filtered.slice(offset, offset + limit);
  const categories = [...new Set(all.map((e) => e.category).filter(Boolean))].sort();
  return {
    status: 'ok',
    id: (loaded.marketplace && loaded.marketplace.id) || args.id || null,
    name: (loaded.marketplace && loaded.marketplace.name) || null,
    owner: (loaded.marketplace && loaded.marketplace.owner) || null,
    total: all.length,
    matched: filtered.length,
    offset,
    limit,
    categories,
    fromCache: Boolean(loaded.marketplace && loaded.marketplace.fromCache),
    items: page.map((entry) => ({
      name: entry.name,
      displayName: entry.displayName,
      description: entry.description,
      category: entry.category,
      tags: entry.tags,
      homepage: entry.homepage,
      version: entry.version,
      author: entry.author,
      skills: entry.skills.length,
      kind: entry.source.kind,
      installed: isEntryInstalled(ctx, entry),
    })),
  };
}

function isEntryInstalled(ctx, entry) {
  const name = packs.packSlug(entry.name);
  const installed = ctx.store('plugins').get('installed', {});
  return Object.values(installed).some((p) => p && (p.name === name || p.preset === `mkt:${entry.name}`));
}

/* One marketplace entry by name, for an install. */
async function marketplaceItem(ctx, args = {}) {
  const loaded = await loadMarketplace(ctx, args);
  if (loaded.status !== 'ok') return loaded;
  const name = String(args.name || args.plugin || '').trim().toLowerCase();
  const entry = (loaded.marketplace.plugins || []).find((e) => e.name.toLowerCase() === name);
  if (!entry) return { status: 'error', code: 'ENOENT', detail: `No plugin named ${args.name} in this marketplace` };
  return { status: 'ok', entry, marketplace: loaded.marketplace, id: loaded.marketplace.id };
}

/* Check out whatever the entry's source points at. Returns either a git URL or
 * a local path, plus a cleanup callback for a temporary checkout. */
async function materialize(ctx, entry, args) {
  const source = entry.source;
  if (source.kind === 'path') {
    // A folder inside the marketplace repository itself.
    const rel = String(source.path || '').replace(/^\.?\//, '');
    const repoRoot = (args && args.repoRoot) || null;
    if (repoRoot) return { ok: true, path: path.join(repoRoot, rel) };
    const loaded = await loadMarketplace(ctx, args || {});
    if (loaded.status !== 'ok') return { ok: false, code: loaded.code || 'EMARKETPLACE', detail: loaded.detail || 'Marketplace unavailable' };
    if (loaded.marketplace.root && !loaded.marketplace.local && !fs.existsSync(path.join(loaded.marketplace.root, rel))) {
      return { ok: false, code: 'ENOREPO', detail: `This entry lives inside ${loaded.marketplace.url}, which must be added with /plugins marketplace add first` };
    }
    const root = loaded.marketplace.root || (loaded.marketplace.url ? joinClone(ctx, loaded.marketplace) : null);
    if (!root) return { ok: false, code: 'ENOREPO', detail: 'Marketplace checkout unavailable' };
    return { ok: true, path: path.join(root, rel) };
  }

  if (!packs.gitAvailable()) return { ok: false, code: 'ENOGIT', detail: 'git is required to install from a marketplace' };
  if (!source.path) return { ok: true, url: source.url };

  // A subdirectory of a repository: clone, then point at the folder.
  const temp = path.join(ctx.dataDir, 'packs', `mkt-${Date.now().toString(36)}`);
  fs.rmSync(temp, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(temp), { recursive: true });
  const clone = packs.gitClone(source.url, temp, { depth: 1, ref: source.ref, sha: source.sha, timeoutMs: (args || {}).timeoutMs });
  if (!clone.ok) return { ok: false, code: clone.code || 'ECLONE', detail: clone.detail };
  return { ok: true, path: path.join(temp, String(source.path).replace(/^\.?\//, '')), cleanup: () => fs.rmSync(temp, { recursive: true, force: true }) };
}

function joinClone(ctx, marketplace) {
  const dir = path.join(marketplacesDir(ctx), `${safeSegment(marketplace.id)}-repo`);
  return fs.existsSync(dir) ? dir : null;
}

/* Install one marketplace entry as a plugin bundle (default) or as loose skills. */
async function installMarketplaceItem(ctx, args = {}) {
  const found = await marketplaceItem(ctx, args);
  if (found.status !== 'ok') return found;
  const { entry } = found;
  const as = String(args.as || 'plugin').toLowerCase();
  const materialized = await materialize(ctx, entry, args);
  if (!materialized.ok) return { status: 'error', code: materialized.code, detail: materialized.detail, name: entry.name };
  const preset = `mkt:${found.id || 'marketplace'}`;

  try {
    if (as === 'skills') {
      if (!ctx.features.has('F045')) return { status: 'error', code: 'ENOFEATURE', detail: 'Skills feature is unavailable' };
      const res = await Promise.resolve(ctx.invoke('F045', 'importSkills', {
        ...(materialized.url ? { url: materialized.url } : { path: materialized.path }),
        names: entry.skills && entry.skills.length ? entry.skills.map((s) => path.basename(s)) : undefined,
      }));
      if (res.status !== 'ok') return { ...res, name: entry.name, marketplace: found.id };
      return { status: 'ok', name: entry.name, as: 'skills', skills: res.skills || [], count: res.count || 0, marketplace: found.id, homepage: entry.homepage };
    }

    if (!ctx.features.has('F049')) return { status: 'error', code: 'ENOFEATURE', detail: 'Plugins feature is unavailable' };
    const res = await Promise.resolve(ctx.invoke('F049', 'installPlugin', {
      ...(materialized.url ? { url: materialized.url } : { path: materialized.path }),
      name: args.name_as || entry.name,
      preset,
      source: materialized.url || materialized.path || entry.homepage,
    }));
    if (res.status !== 'ok') return { ...res, name: entry.name, marketplace: found.id };
    return { status: 'ok', name: res.name, format: res.format, as: 'plugin', marketplace: found.id, homepage: entry.homepage, skills: entry.skills.length };
  } finally {
    if (materialized.cleanup) materialized.cleanup();
  }
}

function removeMarketplace(ctx, args = {}) {
  const id = safeSegment(args.id || args.marketplace);
  if (!id) return { status: 'error', code: 'EEMPTY', detail: 'A marketplace id is required' };
  if (packs.MARKETPLACES.some((m) => m.id === id)) return { status: 'error', code: 'EBUILTIN', detail: `${id} is a built-in marketplace and cannot be removed` };
  const store = ctx.store('marketplaces');
  const added = store.get('added', {});
  if (!added[id]) return { status: 'error', code: 'ENOENT', detail: `Marketplace not found: ${id}` };
  delete added[id];
  const catalog = store.get('catalog', {});
  delete catalog[id];
  store.set('added', added);
  store.set('catalog', catalog);
  fs.rmSync(path.join(marketplacesDir(ctx), id), { recursive: true, force: true });
  fs.rmSync(path.join(marketplacesDir(ctx), `${id}-repo`), { recursive: true, force: true });
  ctx.emit('marketplace:removed', { id });
  return { status: 'ok', removed: id };
}

/* Search every marketplace that has been cached, without touching the network. */
function searchMarketplaces(ctx, args = {}) {
  const catalog = ctx.store('marketplaces').get('catalog', {});
  const known = [
    ...packs.MARKETPLACES.map((m) => ({ id: m.id, name: m.name })),
    ...Object.values(ctx.store('marketplaces').get('added', {})).map((m) => ({ id: m.id, name: m.name })),
  ];
  const query = String(args.query || '').trim().toLowerCase();
  const limit = Math.max(1, Math.min(Number(args.limit) || 20, 100));
  const hits = [];
  for (const market of known) {
    if (hits.length >= limit) break;
    const cached = catalog[market.id];
    if (!cached) continue;
    const file = cacheFile(ctx, market.id);
    if (!fs.existsSync(file)) continue;
    let read = null;
    try { read = packs.readMarketplace(dirnameOfManifest(file, JSON.parse(fs.readFileSync(file, 'utf8')))); } catch { read = null; }
    if (!read) continue;
    for (const entry of read.plugins) {
      if (hits.length >= limit) break;
      if (query && !`${entry.name} ${entry.description}`.toLowerCase().includes(query)) continue;
      hits.push({ marketplace: market.id, marketplaceName: market.name, name: entry.name, description: entry.description, category: entry.category });
    }
  }
  return { status: 'ok', hits, count: hits.length, query, scanned: Object.keys(catalog).length };
}

module.exports = {
  id: 'F102',
  name: 'Claude Code marketplace',
  part: 2,
  description: 'Browse a Claude Code marketplace (`marketplace.json`) of many plugins and skills and install any entry, from a git URL, a repository subdirectory or a folder inside the marketplace.',
  functions: ['listMarketplaces', 'addMarketplace', 'browseMarketplace', 'installMarketplaceItem', 'removeMarketplace'],
  actions: { listMarketplaces, addMarketplace, browseMarketplace, marketplaceItem, installMarketplaceItem, removeMarketplace, searchMarketplaces, MARKETPLACES: packs.MARKETPLACES },
  async selftest(ctx) {
    // A marketplace that lives entirely on disk: one folder entry, plus remote
    // entries that only need to normalise, so the test never touches the network.
    const root = ctx.sandbox.resolve('.ultron-test/mkt');
    fs.mkdirSync(path.join(root, '.claude-plugin'), { recursive: true });
    fs.mkdirSync(path.join(root, 'plugins', 'demo', 'alpha'), { recursive: true });
    fs.writeFileSync(path.join(root, 'plugins', 'demo', 'plugin.json'), JSON.stringify({ name: 'mkt-demo', version: '1.0.0', description: 'from a marketplace', skills: ['alpha'] }));
    fs.writeFileSync(path.join(root, 'plugins', 'demo', 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: marketplace skill\n---\nAlpha.');
    fs.writeFileSync(path.join(root, '.claude-plugin', 'marketplace.json'), JSON.stringify({
      name: 'selftest-marketplace',
      owner: { name: 'Ultron' },
      metadata: { description: 'demo catalogue', version: '2.1.0' },
      plugins: [
        { name: 'demo', description: 'A plugin stored in this repository', source: './plugins/demo', category: 'testing', tags: ['demo'] },
        { name: 'remote', description: 'A plugin in its own repository', source: { source: 'url', url: 'https://github.com/obra/superpowers.git' } },
        { name: 'subdir', description: 'A plugin in a subfolder of a repository', source: { source: 'git-subdir', url: 'owner/repo', path: 'plugins/x', ref: 'main' } },
      ],
    }));

    const read = packs.readMarketplace(root);
    const listed = listMarketplaces(ctx);
    const browsed = await browseMarketplace(ctx, { path: '.ultron-test/mkt' });
    const searched = await browseMarketplace(ctx, { path: '.ultron-test/mkt', query: 'subfolder' });
    const byCategory = await browseMarketplace(ctx, { path: '.ultron-test/mkt', category: 'testing' });
    const installed = await installMarketplaceItem(ctx, { path: '.ultron-test/mkt', name: 'demo', as: 'plugin' });
    const pluginList = ctx.features.has('F049') ? ctx.features.get('F049').actions.listPlugins(ctx) : { plugins: [] };
    const skillList = ctx.features.has('F045') ? ctx.features.get('F045').actions.loadSkills(ctx) : { skills: [] };
    const asSkills = await installMarketplaceItem(ctx, { path: '.ultron-test/mkt', name: 'demo', as: 'skills' });

    // URL normalisation: a bare owner/repo, a full URL and a `.git` suffix all
    // resolve to one clone URL.
    const urls = [
      packs.normalizeGitUrl('owner/repo'),
      packs.normalizeGitUrl('https://github.com/owner/repo'),
      packs.normalizeGitUrl('https://github.com/owner/repo.git'),
    ];
    const urlsOk = urls.every((u) => u === 'https://github.com/owner/repo.git');

    const entry = read && read.plugins.find((p) => p.name === 'demo');
    const remote = read && read.plugins.find((p) => p.name === 'remote');
    const subdir = read && read.plugins.find((p) => p.name === 'subdir');
    const sourcesOk = entry && entry.source.kind === 'path' && entry.source.path === './plugins/demo'
      && remote && remote.source.kind === 'git' && remote.source.url === 'https://github.com/obra/superpowers.git'
      && subdir && subdir.source.kind === 'git' && subdir.source.url === 'https://github.com/owner/repo.git' && subdir.source.path === 'plugins/x';
    const curatedOk = listed.marketplaces.filter((m) => m.source === 'builtin').every((m) => /^https:\/\/github\.com\/.+/.test(m.url))
      && listed.marketplaces.some((m) => m.id === 'claude-plugins-community');

    // The removed plugin must not leave its skill behind.
    if (installed.status === 'ok') ctx.features.get('F049').actions.uninstallPlugin(ctx, { name: installed.name });
    if (asSkills.status === 'ok') {
      for (const name of asSkills.skills || []) fs.rmSync(path.join(ctx.dataDir, 'skills', name), { recursive: true, force: true });
    }
    fs.rmSync(path.join(ctx.dataDir, 'skills'), { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });

    return {
      ok: Boolean(read) && read.name === 'selftest-marketplace' && read.owner === 'Ultron' && read.version === '2.1.0' && read.plugins.length === 3
        && browsed.status === 'ok' && browsed.total === 3 && searched.matched === 1 && byCategory.matched === 1
        && installed.status === 'ok' && pluginList.plugins.some((p) => p.name === 'mkt-demo')
        && skillList.skills.some((s) => s.name === 'alpha')
        && asSkills.status === 'ok' && (asSkills.skills || []).includes('alpha')
        && urlsOk && Boolean(sourcesOk) && curatedOk,
      detail: `marketplace=${read && read.name} plugins=${read && read.plugins.length} matched=${searched.matched} installed=${installed.name}/${installed.format} skill=${skillList.skills.some((s) => s.name === 'alpha')} asSkills=${(asSkills.skills || []).length} curated=${listed.count}`,
    };
  },
};
