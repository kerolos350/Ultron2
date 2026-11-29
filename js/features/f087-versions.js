'use strict';
// F087 Version saves: commit and tag the repository once a feature passes.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

function git(cwd, argv) {
  const res = spawnSync('git', argv, { cwd, encoding: 'utf8', timeout: 30000 });
  return { ok: res.status === 0, stdout: (res.stdout || '').trim(), stderr: (res.stderr || '').trim(), code: res.status };
}

function saveVersion(ctx, args = {}) {
  const cwd = args.cwd ? ctx.sandbox.resolve(args.cwd) : ctx.root;
  const feature = String(args.feature || args.id || '').toUpperCase();
  if (!feature) return { status: 'error', code: 'EEMPTY', detail: 'feature id is required' };
  const label = String(args.label || args.message || `feat(${feature}): verified`).trim();
  const tag = String(args.tag || `${feature.toLowerCase()}-v${args.version || ctx.version}`).replace(/[^a-zA-Z0-9._-]/g, '-');

  const inside = git(cwd, ['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok) {
    const fallback = {
      feature,
      tag,
      label,
      at: new Date().toISOString(),
      mode: 'manifest',
      note: 'Not a git worktree; recorded in the version manifest instead of a commit/tag.',
    };
    const versions = ctx.store('versions').get('list', []).filter((v) => v.tag !== tag);
    versions.push(fallback);
    ctx.store('versions').set('list', versions);
    return { status: 'ok', ...fallback, count: versions.length };
  }

  const add = git(cwd, args.files ? ['add', ...args.files] : ['add', '-A']);
  if (!add.ok) return { status: 'error', code: 'EGIT', detail: add.stderr || 'git add failed' };
  const commit = git(cwd, ['-c', 'user.email=ultron@local', '-c', 'user.name=Ultron', 'commit', '-m', label, '--allow-empty']);
  if (!commit.ok && !/nothing to commit/i.test(commit.stdout + commit.stderr)) {
    return { status: 'error', code: 'EGIT', detail: commit.stderr || commit.stdout };
  }
  const existing = git(cwd, ['tag', '--list', tag]);
  if (existing.stdout === tag) git(cwd, ['tag', '-d', tag]);
  const tagged = git(cwd, ['-c', 'user.email=ultron@local', '-c', 'user.name=Ultron', 'tag', '-a', tag, '-m', `${feature}: ${label}`]);
  if (!tagged.ok) return { status: 'error', code: 'EGIT', detail: tagged.stderr || 'git tag failed' };
  const hash = git(cwd, ['rev-parse', '--short', 'HEAD']).stdout;
  const entry = { feature, tag, label, hash, at: new Date().toISOString(), mode: 'git' };
  const versions = ctx.store('versions').get('list', []).filter((v) => v.tag !== tag);
  versions.push(entry);
  ctx.store('versions').set('list', versions);
  ctx.emit('version:saved', entry);
  return { status: 'ok', ...entry, tagExists: git(cwd, ['tag', '--list', tag]).stdout === tag };
}

function listVersions(ctx) {
  return { status: 'ok', versions: ctx.store('versions').get('list', []) };
}

function tagFor(ctx, args = {}) {
  const feature = String(args.feature || args.id || '').toUpperCase();
  const found = ctx.store('versions').get('list', []).find((v) => v.feature === feature);
  return found ? { status: 'ok', ...found } : { status: 'error', code: 'ENOENT', detail: `No saved version for ${feature}` };
}

module.exports = {
  id: 'F087',
  name: 'Version saves',
  part: 3,
  description: 'Commits and tags the repo after a feature passes, with a manifest fallback outside git.',
  functions: ['saveVersion'],
  actions: { saveVersion, listVersions, tagFor },
  async selftest(ctx) {
    const base = ctx.sandbox.resolve('.ultron-test');
    fs.rmSync(base, { recursive: true, force: true });
    fs.mkdirSync(base, { recursive: true });
    const repo = path.join(base, 'version-repo');
    fs.mkdirSync(repo, { recursive: true });
    const init = git(repo, ['init', '-q']);
    if (!init.ok) {
      // git is not available (e.g., in a minimal CI image); clean up and skip.
      fs.rmSync(base, { recursive: true, force: true });
      return { ok: true, detail: 'git not available; selftest skipped' };
    }
    fs.writeFileSync(path.join(repo, 'feature.txt'), 'first\n');
    git(repo, ['add', '-A']);
    git(repo, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init']);
    fs.writeFileSync(path.join(repo, 'feature.txt'), 'second\n');
    const saved = saveVersion(ctx, { cwd: repo, feature: 'F087', label: 'feat(F087): version test', version: '1.0.0' });
    const tags = git(repo, ['tag', '--list']).stdout.split('\n').filter(Boolean);
    const listed = listVersions(ctx);
    fs.rmSync(base, { recursive: true, force: true });
    return {
      ok: saved.status === 'ok' && saved.tagExists === true && saved.hash && tags.includes(saved.tag) && listed.versions.some((v) => v.tag === saved.tag),
      detail: `tag=${saved.tag} hash=${saved.hash} tags=${tags.length} exists=${saved.tagExists} mode=${saved.mode}`,
    };
  },
};