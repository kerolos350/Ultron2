'use strict';
// Cross-platform shell selection for features that execute user commands.
// POSIX keeps /bin/bash when present (the previous hardcoded default); Windows
// uses cmd.exe so hooks, status lines and the bash tool work there too.
const fs = require('fs');

const IS_WIN = process.platform === 'win32';

function posixShell() {
  for (const candidate of ['/bin/bash', '/usr/bin/bash', '/bin/sh']) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      /* keep looking */
    }
  }
  return '/bin/sh';
}

function defaultShell() {
  return IS_WIN ? (process.env.ComSpec || 'cmd.exe') : posixShell();
}

// Shell + argv for a one-shot command (the old `shell -lc command` pattern).
function commandShell(override, command) {
  const shell = override || defaultShell();
  if (IS_WIN) return { shell, args: ['/d', '/s', '/c', String(command)] };
  return { shell, args: ['-lc', String(command)] };
}

// Shell + argv for an interactive/login shell (the old `shell -l` pattern).
function loginShell(override) {
  const shell = override || defaultShell();
  return { shell, args: IS_WIN ? [] : ['-l'] };
}

module.exports = { IS_WIN, defaultShell, commandShell, loginShell };
