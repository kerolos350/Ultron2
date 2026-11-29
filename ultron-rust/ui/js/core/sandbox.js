'use strict';
/* Path sandbox: every file tool resolves through here.
 *
 * Resolution is real-path based. A purely lexical check (path.resolve + startsWith)
 * can be defeated by a symlink *inside* the workspace that points outside it — a
 * common supply-chain trick in a cloned repo. We therefore resolve the real path
 * of the deepest existing ancestor of the target before comparing, so a symlink
 * can never be used to read or write host files outside the allowlist. */
const fs = require('fs');
const path = require('path');

/* Real path of a target that may not exist yet: resolve the deepest existing
 * ancestor with realpath, then re-attach the not-yet-created tail. */
function realPath(target) {
  let current = path.resolve(target);
  const tail = [];
  for (;;) {
    try {
      const real = fs.realpathSync(current);
      return tail.length ? path.join(real, ...tail.reverse()) : real;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(target);
      tail.push(path.basename(current));
      current = parent;
    }
  }
}

function createSandbox(root, opts = {}) {
  const allowed = [root, ...(opts.extraRoots || [])].map((p) => path.resolve(p));
  const realAllowed = allowed.map((base) => {
    try { return realPath(base); } catch { return base; }
  });

  function within(candidate, base) {
    return candidate === base || candidate.startsWith(base.endsWith(path.sep) ? base : base + path.sep);
  }

  function isInside(target) {
    const real = realPath(target);
    return realAllowed.some((base) => within(real, base));
  }

  function resolve(input, options = {}) {
    if (!input || typeof input !== 'string') throw new Error('A file path is required');
    const absolute = path.isAbsolute(input) ? path.normalize(input) : path.resolve(root, input);
    if (options.allowOutside) return absolute;
    if (!isInside(absolute)) {
      const err = new Error(`Path outside sandbox: ${absolute}`);
      err.code = 'ESANDBOX';
      throw err;
    }
    return absolute;
  }

  function assertWritable(target) {
    const resolved = path.resolve(target);
    if (!isInside(resolved)) {
      const err = new Error(`Write outside sandbox: ${resolved}`);
      err.code = 'ESANDBOX';
      throw err;
    }
    return resolved;
  }

  function relative(target) {
    return path.relative(root, path.resolve(target)) || '.';
  }

  /* Grant access to one more folder (the `/add-dir` command). The folder must
   * already exist so its real path can be pinned; a later symlink swap cannot
   * widen the allowlist. */
  function addRoot(dir) {
    const base = path.resolve(String(dir || ''));
    const real = realPath(base);
    if (!allowed.includes(base)) allowed.push(base);
    if (!realAllowed.includes(real)) realAllowed.push(real);
    return base;
  }

  return { root, allowed, realAllowed, resolve, assertWritable, isInside, relative, realPath, addRoot, exists: (p) => fs.existsSync(resolve(p)) };
}

module.exports = { createSandbox, realPath };
