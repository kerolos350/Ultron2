'use strict';
// F058 Git integration: status, diff, branch, staging and commit run in the
// background. The side-panel Git tab is a thin renderer over these calls, so
// the shell never blocks on git and every action is a plain argv spawn.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

function git(ctx, argv, options = {}) {
  const cwd = options.cwd ? ctx.sandbox.resolve(options.cwd) : ctx.root;
  const res = spawnSync('git', argv, { cwd, encoding: 'utf8', timeout: Number(options.timeoutMs || 30000) });
  return { code: res.status, stdout: (res.stdout || '').trimEnd(), stderr: (res.stderr || '').trimEnd(), cwd, argv };
}

function gitStatus(ctx, args = {}) {
  const res = git(ctx, ['status', '--porcelain=v1', '-b'], args);
  if (res.code !== 0) return { status: 'error', code: 'ENOTREPO', detail: res.stderr || 'git status failed' };
  const lines = res.stdout.split('\n').filter(Boolean);
  const branchLine = lines[0] || '';
  const branch = branchLine.replace(/^##\s*/, '').split('...')[0];
  const changes = lines.slice(1).map((line) => {
    const code = line.slice(0, 2);
    const raw = line.slice(3);
    const renamed = raw.split(' -> ');
    return {
      code: code.trim(),
      index: code[0] === ' ' ? '' : code[0],
      worktree: code[1] === ' ' ? '' : code[1],
      path: renamed[renamed.length - 1],
      from: renamed.length > 1 ? renamed[0] : '',
      staged: code[0] !== ' ' && code[0] !== '?',
      untracked: code === '??',
    };
  });
  return { status: 'ok', branch, clean: changes.length === 0, changes, count: changes.length };
}

function gitDiff(ctx, args = {}) {
  const params = ['diff', '--stat'];
  if (args.staged) params.push('--staged');
  if (args.path) params.push('--', args.path);
  const stat = git(ctx, params, args);
  const patch = git(ctx, args.staged ? ['diff', '--staged', '--patch'] : ['diff', '--patch'], args);
  if (stat.code !== 0) return { status: 'error', code: 'ENOTREPO', detail: stat.stderr };
  return { status: 'ok', stat: stat.stdout, patch: patch.stdout, changed: stat.stdout ? stat.stdout.split('\n').length : 0 };
}

function gitBranch(ctx, args = {}) {
  if (args.create) {
    const res = git(ctx, ['checkout', '-b', args.create], args);
    return res.code === 0 ? { status: 'ok', branch: args.create, created: true } : { status: 'error', code: 'EGIT', detail: res.stderr };
  }
  if (args.switch) {
    const res = git(ctx, ['checkout', args.switch], args);
    return res.code === 0 ? { status: 'ok', branch: args.switch, switched: true } : { status: 'error', code: 'EGIT', detail: res.stderr };
  }
  const current = git(ctx, ['branch', '--show-current'], args);
  const all = git(ctx, ['branch', '--format=%(refname:short)'], args);
  if (current.code !== 0) return { status: 'error', code: 'ENOTREPO', detail: current.stderr };
  return { status: 'ok', branch: current.stdout.trim(), branches: all.stdout.split('\n').filter(Boolean) };
}

function gitStage(ctx, args = {}) {
  const files = Array.isArray(args.files) ? args.files.filter(Boolean) : [];
  const res = git(ctx, files.length ? ['add', '--', ...files] : ['add', '-A'], args);
  if (res.code !== 0) return { status: 'error', code: 'EGIT', detail: res.stderr || 'git add failed' };
  return { status: 'ok', staged: files.length || 'all' };
}

function gitUnstage(ctx, args = {}) {
  const files = Array.isArray(args.files) ? args.files.filter(Boolean) : [];
  const argv = ['restore', '--staged'];
  if (!files.length) argv.push('.');
  else argv.push('--', ...files);
  let res = git(ctx, argv, args);
  if (res.code !== 0) {
    // Very old git builds only have `reset` for unstaging.
    res = git(ctx, files.length ? ['reset', 'HEAD', '--', ...files] : ['reset', 'HEAD'], args);
  }
  if (res.code !== 0) return { status: 'error', code: 'EGIT', detail: res.stderr || 'git restore failed' };
  return { status: 'ok', unstaged: files.length || 'all' };
}

/* Throw away working-tree edits. Untracked files are removed from disk, which
 * is why the panel asks for confirmation before calling this. */
function gitDiscard(ctx, args = {}) {
  const files = Array.isArray(args.files) ? args.files.filter(Boolean) : [];
  if (!files.length) return { status: 'error', code: 'EEMPTY', detail: 'Choose the files to discard' };
  const tracked = files.filter((file) => git(ctx, ['ls-files', '--error-unmatch', '--', file], args).code === 0);
  const untracked = files.filter((file) => !tracked.includes(file));
  if (tracked.length) {
    const res = git(ctx, ['restore', '--worktree', '--', ...tracked], args);
    if (res.code !== 0) return { status: 'error', code: 'EGIT', detail: res.stderr || 'git restore failed' };
  }
  for (const file of untracked) {
    const abs = ctx.sandbox.resolve(file);
    if (abs.startsWith(ctx.dataDir || '\u0000') || !fs.existsSync(abs)) continue;
    fs.rmSync(abs, { force: true, recursive: false });
  }
  return { status: 'ok', discarded: files };
}

function gitLog(ctx, args = {}) {
  const limit = Math.min(80, Math.max(1, Number(args.limit) || 15));
  const res = git(ctx, ['log', `--max-count=${limit}`, '--date=short', '--pretty=format:%h%x1f%an%x1f%ad%x1f%s'], args);
  if (res.code !== 0) return { status: 'ok', commits: [], empty: true };
  const commits = res.stdout.split('\n').filter(Boolean).map((line) => {
    const [hash, author, date, subject] = line.split('\x1f');
    return { hash, author, date, subject };
  });
  return { status: 'ok', commits };
}

/* Everything the Git side panel needs in one IPC round trip. */
function gitSnapshot(ctx, args = {}) {
  const repo = git(ctx, ['rev-parse', '--show-toplevel'], args);
  if (repo.code !== 0) {
    return { status: 'ok', repo: null, inside: false, detail: 'This folder is not a git repository' };
  }
  const status = gitStatus(ctx, args);
  if (status.status !== 'ok') return status;
  const branches = gitBranch(ctx, args);
  const log = gitLog(ctx, { ...args, limit: args.limit || 12 });
  const aheadBehind = git(ctx, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'], args);
  let ahead = 0;
  let behind = 0;
  if (aheadBehind.code === 0) {
    const [a, b] = aheadBehind.stdout.split(/\s+/).map((value) => Number(value) || 0);
    behind = a || 0;
    ahead = b || 0;
  }
  const stash = git(ctx, ['stash', 'list'], args);
  return {
    status: 'ok',
    inside: true,
    repo: repo.stdout,
    branch: status.branch,
    branches: (branches && branches.branches) || [],
    clean: status.clean,
    changes: status.changes,
    commits: log.commits || [],
    ahead,
    behind,
    stash: stash.code === 0 ? stash.stdout.split('\n').filter(Boolean).length : 0,
  };
}

function gitCommit(ctx, args = {}) {
  const message = String(args.message || '').trim();
  if (!message) return { status: 'error', code: 'EEMPTY', detail: 'commit message is required' };
  const add = git(ctx, args.files ? ['add', ...args.files] : ['add', '-A'], args);
  if (add.code !== 0) return { status: 'error', code: 'EGIT', detail: add.stderr };
  const res = git(ctx, ['-c', 'user.email=ultron@local', '-c', 'user.name=Ultron', 'commit', '-m', message], args);
  if (res.code !== 0) return { status: 'error', code: 'EGIT', detail: res.stderr || res.stdout };
  const hash = git(ctx, ['rev-parse', '--short', 'HEAD'], args).stdout.trim();
  ctx.emit('git:committed', { hash, message });
  return { status: 'ok', hash, message, output: res.stdout };
}

module.exports = {
  id: 'F058',
  name: 'Git integration',
  part: 2,
  description: 'Status, diff, branch, staging, commit and history via background git commands.',
  functions: ['gitStatus', 'gitDiff', 'gitCommit', 'gitBranch', 'gitStage', 'gitUnstage', 'gitDiscard', 'gitLog', 'gitSnapshot'],
  actions: { gitStatus, gitDiff, gitCommit, gitBranch, gitStage, gitUnstage, gitDiscard, gitLog, gitSnapshot },
  async selftest(ctx) {
    const repo = ctx.sandbox.resolve('.ultron-test/git-repo');
    fs.mkdirSync(repo, { recursive: true });
    const run = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8' });
    run(['init', '-q']);
    fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    const commit = gitCommit(ctx, { cwd: '.ultron-test/git-repo', message: 'initial' });
    fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
    fs.writeFileSync(path.join(repo, 'b.txt'), 'new\n');
    const staged = gitStage(ctx, { cwd: '.ultron-test/git-repo', files: ['b.txt'] });
    const status = gitStatus(ctx, { cwd: '.ultron-test/git-repo' });
    const diff = gitDiff(ctx, { cwd: '.ultron-test/git-repo' });
    const snapshot = gitSnapshot(ctx, { cwd: '.ultron-test/git-repo' });
    const log = gitLog(ctx, { cwd: '.ultron-test/git-repo' });
    const unstage = gitUnstage(ctx, { cwd: '.ultron-test/git-repo', files: ['b.txt'] });
    const discard = gitDiscard(ctx, { cwd: '.ultron-test/git-repo', files: ['b.txt'] });
    const branch = gitBranch(ctx, { cwd: '.ultron-test/git-repo' });
    const created = gitBranch(ctx, { cwd: '.ultron-test/git-repo', create: 'feature' });
    fs.rmSync(ctx.sandbox.resolve('.ultron-test'), { recursive: true, force: true });
    const ok = commit.status === 'ok'
      && staged.status === 'ok'
      && status.count === 2
      && diff.patch.includes('two')
      && snapshot.inside === true && snapshot.commits.length === 1
      && log.commits.length === 1
      && unstage.status === 'ok'
      && discard.status === 'ok'
      && (branch.branch === 'main' || branch.branch === 'master')
      && created.status === 'ok';
    return { ok, detail: `commit=${commit.hash} changes=${status.count} branch=${branch.branch} snapshot=${snapshot.commits.length}` };
  },
};