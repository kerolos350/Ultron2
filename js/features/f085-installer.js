'use strict';
// F085 Installer and shortcut: write a desktop entry (and launcher) for the installed app.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { safeSegment, isWithin } = require('../core/util');

function defaultDirs() {
  const home = os.homedir();
  return {
    applications: path.join(home, '.local', 'share', 'applications'),
    desktop: path.join(home, 'Desktop'),
    icons: path.join(home, '.local', 'share', 'icons', 'hicolor', 'scalable', 'apps'),
  };
}

function desktopEntry(ctx, args = {}) {
  const root = path.resolve(args.root || ctx.root);
  const electron = args.electron || process.env.ULTRON_ELECTRON || '/usr/local/bin/electron';
  // `electron <app-dir>` (not `<app-dir>/js/main.js`) so the launched process
  // keeps the "ultron" app id that StartupWMClass and the Icon= lookup expect.
  const exec = args.exec || `${electron} ${root}`;
  const icon = args.icon || path.join(ctx.dataDir, 'icons', 'ultron.svg');
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Version=1.0',
    'Name=Ultron',
    'GenericName=AI Coding Agent',
    'Comment=Ultron agentic coding desktop',
    `Exec=${exec}`,
    `Path=${root}`,
    `Icon=${icon}`,
    'Terminal=false',
    'Categories=Development;IDE;',
    'Keywords=ai;code;agent;ultron;',
    'StartupNotify=true',
    'StartupWMClass=ultron',
    '',
  ].join('\n');
}

/* The installer may only write inside the app's own launcher/icon folders (or
 * the workspace/data dir for tests). Otherwise a model-supplied `dir` could
 * drop a `.desktop` file anywhere on the host. */
function allowedBases(ctx) {
  const dirs = defaultDirs();
  return [dirs.applications, dirs.desktop, dirs.icons, ctx.dataDir, ctx.root];
}

function allowedPath(ctx, p) {
  return allowedBases(ctx).some((base) => isWithin(base, p));
}

function installApp(ctx, args = {}) {
  const dirs = defaultDirs();
  const targetDir = path.resolve(args.dir || dirs.applications);
  const fileName = safeSegment(args.fileName || 'ultron.desktop');
  if (!fileName) return { status: 'error', code: 'EBADNAME', detail: 'fileName must be a single file name' };
  if (!allowedPath(ctx, targetDir)) return { status: 'error', code: 'EPATH', detail: `Refusing to install outside the app folders: ${targetDir}` };
  const file = path.join(targetDir, fileName);
  const iconSource = path.join(ctx.root, 'assets', 'Ultron.svg');
  const iconTarget = path.resolve(args.iconPath || path.join(ctx.dataDir, 'icons', 'ultron.svg'));
  if (!allowedPath(ctx, iconTarget)) return { status: 'error', code: 'EPATH', detail: `Refusing to write the icon outside the app folders: ${iconTarget}` };
  const entry = desktopEntry(ctx, { ...args, icon: iconTarget });

  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(file, entry, { mode: 0o755 });
  try { fs.chmodSync(file, 0o755); } catch {}

  let iconInstalled = false;
  if (fs.existsSync(iconSource)) {
    fs.mkdirSync(path.dirname(iconTarget), { recursive: true });
    fs.copyFileSync(iconSource, iconTarget);
    iconInstalled = true;
  }

  const desktopShortcut = args.desktop !== false && (args.dir ? path.join(targetDir, fileName) : path.join(dirs.desktop, fileName));
  let desktopCopied = false;
  try {
    if (desktopShortcut && desktopShortcut !== file) {
      fs.mkdirSync(path.dirname(desktopShortcut), { recursive: true });
      fs.copyFileSync(file, desktopShortcut);
      fs.chmodSync(desktopShortcut, 0o755);
      desktopCopied = true;
    }
  } catch {}

  ctx.store('install').set('last', { file, iconTarget, at: new Date().toISOString(), exec: args.exec || null });
  ctx.emit('app:installed', { file, iconTarget });
  return {
    status: 'ok',
    file,
    fileName,
    dir: targetDir,
    entry,
    executable: (fs.statSync(file).mode & 0o111) !== 0,
    iconInstalled,
    icon: iconTarget,
    desktopShortcut: desktopCopied ? desktopShortcut : null,
  };
}

function verifyInstall(ctx, args = {}) {
  const last = ctx.store('install').get('last', null);
  const file = args.file || (last && last.file);
  if (!file || !fs.existsSync(file)) return { status: 'error', code: 'ENOENT', detail: 'No installed desktop entry found', last };
  if (!allowedPath(ctx, file)) return { status: 'error', code: 'EPATH', detail: `Refusing to read outside the app folders: ${file}` };
  const entry = fs.readFileSync(file, 'utf8');
  const checks = {
    name: /^Name=Ultron$/m.test(entry),
    exec: /^Exec=.+/m.test(entry),
    icon: /^Icon=.+/m.test(entry),
    terminalFalse: /^Terminal=false$/m.test(entry),
    executable: process.platform === 'win32' ? true : (fs.statSync(file).mode & 0o111) !== 0,
  };
  return { status: 'ok', ok: Object.values(checks).every(Boolean), file, checks, entry };
}

function uninstallApp(ctx, args = {}) {
  const last = ctx.store('install').get('last', null);
  const file = args.file || (last && last.file);
  if (file && (!allowedPath(ctx, file) || !String(file).endsWith('.desktop'))) {
    return { status: 'error', code: 'EPATH', detail: `Refusing to delete a non-install path: ${file}` };
  }
  if (file) fs.rmSync(file, { force: true });
  ctx.store('install').set('last', null);
  return { status: 'ok', removed: file };
}

module.exports = {
  id: 'F085',
  name: 'Installer and shortcut',
  part: 3,
  description: 'Installs a launcher desktop entry, copies the icon and verifies the shortcut.',
  functions: ['installApp'],
  actions: { installApp, verifyInstall, uninstallApp, desktopEntry, defaultDirs },
  async selftest(ctx) {
    const dir = path.join(ctx.dataDir, 'install-selftest');
    const installed = installApp(ctx, { dir, desktop: false, exec: `${process.execPath} ${path.join(ctx.root, 'bin', 'ultron.js')}` });
    const verified = verifyInstall(ctx, { file: installed.file });
    const text = fs.readFileSync(installed.file, 'utf8');
    const removed = uninstallApp(ctx, { file: installed.file });
    fs.rmSync(dir, { recursive: true, force: true });
    const executableOk = process.platform === 'win32' ? true : installed.executable;
    return {
      ok: installed.status === 'ok' && executableOk && installed.iconInstalled && verified.ok && text.includes('Name=Ultron') && text.includes('Exec=') && text.includes('Icon=') && !text.includes('Terminal=true') && removed.status === 'ok',
      detail: `file=${path.basename(installed.file)} executable=${installed.executable} icon=${installed.iconInstalled} checks=${Object.values(verified.checks).filter(Boolean).length}/${Object.keys(verified.checks).length}`,
    };
  },
};