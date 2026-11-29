'use strict';
// F032 Worktree tool: create/switch/remove git worktrees for isolated sessions.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

function git(args, cwd) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return { ok: res.status === 0, stdout: (res.stdout || '').trim(), stderr: (res.stderr || '').trim(), code: res.status };
}

function toolWorktree(ctx, args = {}) {
  const action = args.action || 'list';
  const base = ctx.sandbox.resolve(args.repo || '.');
  const check = git(['rev-parse', '--is-inside-work-tree'], base);
  if (!check.ok) return { status: 'error', code: 'ENOTREPO', detail: `Not a git repository: ${base}` };

  if (action === 'list') {
    const out = git(['worktree', 'list', '--porcelain'], base);
    const items = out.stdout.split('\n\n').filter(Boolean).map((block) => {
      const data = {};
      for (const line of block.split('\n')) {
        const [key, ...rest] = line.split(' ');
        data[key] = rest.join(' ');
      }
      return { path: data.worktree, head: data.HEAD, branch: (data.branch || '').replace('refs/heads/', ''), bare: Boolean(data.bare) };
    });
    return { status: 'ok', worktrees: items };
  }

  if (action === 'create') {
    const name = String(args.name || args.branch || '').trim();
    if (!name) return { status: 'error', code: 'EEMPTY', detail: 'name or branch is required' };
    const target = ctx.sandbox.assertWritable(ctx.sandbox.resolve(args.path || path.join(ctx.root, '.ultron-worktrees', name)));
    if (fs.existsSync(target)) return { status: 'error', code: 'EEXISTS', detail: `Path exists: ${target}` };
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const branchExists = git(['rev-parse', '--verify', name], base).ok;
    const res = branchExists ? git(['worktree', 'add', target, name], base) : git(['worktree', 'add', '-b', name, target], base);
    if (!res.ok) return { status: 'error', code: 'EGIT', detail: res.stderr };
    return { status: 'ok', action: 'created', path: target, branch: name };
  }

  if (action === 'remove') {
    const target = ctx.sandbox.resolve(args.path || path.join(ctx.root, '.ultron-worktrees', args.name || ''));
    const res = git(['worktree', 'remove', ...(args.force ? ['--force'] : []), target], base);
    if (!res.ok) return { status: 'error', code: 'EGIT', detail: res.stderr };
    return { status: 'ok', action: 'removed', path: target };
  }

  return { status: 'error', code: 'EBADACTION', detail: `Unknown action ${action}` };
}

module.exports = {
  id: 'F032',
  name: 'Worktree tool',
  part: 1,
  description: 'Git worktree create/list/remove for isolated parallel sessions.',
  functions: ['toolWorktree'],
  actions: { toolWorktree },
  async selftest(ctx) {
    const repo = ctx.sandbox.resolve('.ultron-test/wt-repo');
    fs.mkdirSync(repo, { recursive: true });
    git(['init', '-q'], repo);
    fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    git(['add', '.'], repo);
    git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], repo);
    const created = toolWorktree(ctx, { repo, action: 'create', name: 'feature-x', path: '.ultron-test/wt-worktree' });
    const list = toolWorktree(ctx, { repo, action: 'list' });
    const removed = toolWorktree(ctx, { repo, action: 'remove', path: '.ultron-test/wt-worktree' });
    fs.rmSync(ctx.sandbox.resolve('.ultron-test'), { recursive: true, force: true });
    return { ok: created.status === 'ok' && list.worktrees.length >= 2 && removed.status === 'ok', detail: `created=${created.branch} listed=${list.worktrees.length}` };
  },
};