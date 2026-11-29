'use strict';
// F042 Path sandbox: reject paths outside the project unless explicitly allowlisted.
function resolveInRoot(ctx, args = {}) {
  const input = args.path || args.filePath;
  try {
    const resolved = ctx.sandbox.resolve(input, { allowOutside: Boolean(args.allowOutside) });
    return { status: 'ok', path: resolved, relative: ctx.sandbox.relative(resolved), inside: ctx.sandbox.isInside(resolved) };
  } catch (error) {
    return { status: 'denied', code: error.code || 'ESANDBOX', detail: error.message, input };
  }
}

function checkPath(ctx, args = {}) {
  const res = resolveInRoot(ctx, args);
  return { status: 'ok', allowed: res.status === 'ok', ...res };
}

function allowlistInfo(ctx) {
  return { status: 'ok', root: ctx.root, allowed: ctx.sandbox.allowed };
}

function guardWrite(ctx, args = {}) {
  const res = resolveInRoot(ctx, { path: args.path });
  if (res.status !== 'ok') return { status: 'denied', code: res.code, detail: res.detail };
  if (ctx.settings().get('sandbox', 'workspace') === 'read-only') return { status: 'denied', code: 'EREADONLY', detail: 'Sandbox is read-only' };
  return { status: 'ok', path: res.path };
}

module.exports = {
  id: 'F042',
  name: 'Path sandbox',
  part: 2,
  description: 'Resolves paths inside the workspace allowlist and blocks traversal escapes.',
  functions: ['resolveInRoot'],
  actions: { resolveInRoot, checkPath, allowlistInfo, guardWrite },
  async selftest(ctx) {
    const inside = resolveInRoot(ctx, { path: 'SPEC.md' });
    const outside = resolveInRoot(ctx, { path: '../../etc/passwd' });
    const absolute = resolveInRoot(ctx, { path: '/etc/passwd' });
    const allowed = resolveInRoot(ctx, { path: '/etc/hostname', allowOutside: true });
    // A symlink inside the workspace must not become a bridge to host files.
    const symlinkBlocked = (() => {
      const fs = require('fs');
      const os = require('os');
      const path = require('path');
      const { createSandbox } = require('../core/sandbox');
      const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-sbx-'));
      try {
        const inner = path.join(base, 'root');
        fs.mkdirSync(inner);
        fs.writeFileSync(path.join(base, 'secret.txt'), 'TOP SECRET\n');
        fs.symlinkSync(base, path.join(inner, 'link'));
        const sb = createSandbox(inner);
        try { sb.resolve('link/secret.txt'); return false; } catch (e) { return e.code === 'ESANDBOX'; }
      } finally {
        fs.rmSync(base, { recursive: true, force: true });
      }
    })();
    return { ok: inside.status === 'ok' && inside.inside && outside.status === 'denied' && absolute.status === 'denied' && allowed.status === 'ok' && symlinkBlocked, detail: `inside=${inside.inside} traversal=${outside.code} absolute=${absolute.code} explicit=${allowed.status} symlinkBlocked=${symlinkBlocked}` };
  },
};