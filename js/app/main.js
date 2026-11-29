'use strict';
/* Ultron — Electron main process.
 * Loads every feature module through the registry, bridges IPC to the renderer and
 * owns the single application window. */
const { app, BrowserWindow, ipcMain, shell, Notification, dialog, Tray, Menu, nativeImage, nativeTheme, session } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { createContext } = require('../core/context');
const registry = require('./registry');
const { createRemoteBridge } = require('./remote-bridge');
const { createWebHost } = require('./web-host');
const { createAutoUpdater } = require('./auto-updater');
const { createCrashReporter } = require('./crash-reporter');
const { createHealthCheck } = require('./health-check');
const { defaultProjectFolder } = require('../core/paths');

/* Electron's process.execPath is the Electron binary, so a feature that spawns
 * `process.execPath --check file.js` would launch a second GUI instance and block.
 * Route those children through Node by adding ELECTRON_RUN_AS_NODE for them only. */
const childProcess = require('child_process');
const spawnAsNode = (command, options) => {
  if (command !== process.execPath) return options;
  const next = { ...(options || {}) };
  next.env = { ...process.env, ...(options && options.env ? options.env : {}), ELECTRON_RUN_AS_NODE: '1' };
  return next;
};
const originalSpawn = childProcess.spawn;
const originalSpawnSync = childProcess.spawnSync;
childProcess.spawn = function patchedSpawn(command, args, options) {
  return originalSpawn.call(this, command, args, spawnAsNode(command, options));
};
childProcess.spawnSync = function patchedSpawnSync(command, args, options) {
  return originalSpawnSync.call(this, command, args, spawnAsNode(command, options));
};

const ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = process.env.ULTRON_DATA || path.join(os.homedir(), '.ultron');
const SELF_CHECK = process.argv.includes('--selfcheck') || process.env.ULTRON_SELFCHECK === '1';

app.setName('Ultron');
// A stable Linux app id: the desktop shell matches this against the launcher
// entry we install (see ensureLinuxDesktopEntry) to pick the window icon.
if (process.platform === 'linux') app.commandLine.appendSwitch('class', 'ultron');

// App identity for the Windows taskbar (groups windows under one pinned icon).
app.setAppUserModelId('com.ultron.desktop');

/* Exactly one desktop instance may own the window and the tray icon. A second
 * launch — the natural reflex when the window was hidden to the tray and the
 * user thinks the app closed — hands its request to the running instance, which
 * raises the hidden window instead of spawning a duplicate tray icon. Skipped
 * for self-check runs so tooling can always start. */
let isPrimaryInstance = true;
if (!SELF_CHECK) {
  isPrimaryInstance = app.requestSingleInstanceLock();
  if (!isPrimaryInstance) app.quit();
  app.on('second-instance', () => {
    if (isPrimaryInstance) showWindow();
  });
}

// One master PNG drives the window and dock icons on Linux/macOS; Windows also
// gets an .ico and macOS an .icns from the same artwork (see package.json).
// Prefer the plated render (tools/app-icons.py): the line-art source is drawn
// for large canvases, so at taskbar sizes its hairlines smear and its
// transparent background vanishes on a dark panel.
const APP_ICON_PNG = [
  path.join(ROOT, 'assets', 'UltronApp.png'),
  path.join(ROOT, 'assets', 'Ultron.png'),
].find((candidate) => fs.existsSync(candidate)) || path.join(ROOT, 'assets', 'Ultron.png');

const ctx = createContext({ root: ROOT, dataDir: DATA_DIR, version: app.getVersion(), quiet: true });
const loadResult = registry.load(ctx);
// Hand-editable settings/providers (F092) are applied before any window opens.
// Workspace changes reload them so a project-level ultron.config.json wins.
if (ctx.features.has('F092')) {
  try { ctx.features.get('F092').actions.loadConfig(ctx, {}); }
  catch (error) { ctx.log('warn', `config load failed: ${error.message}`); }
}
// LAN bridge for the mobile app (Settings → Mobile). It starts with the app,
// needs a pairing code from the desktop, and can be turned off at any time.
const mobileBridge = createRemoteBridge(ctx);
// Optional browser-facing build of this app (Settings → Web app).
const webHost = createWebHost(ctx, loadResult);
// Auto-updater: checks a configured secure feed (no failing placeholder default)
// and downloads only artifacts whose SHA-256/SHA-512 checksum is valid.
const autoUpdater = createAutoUpdater(ctx, { version: app.getVersion() });
// Crash reporter: captures unhandled exceptions/rejections, writes dated
// reports under ~/.ultron/crashes. Never transmits automatically.
const crashReporter = createCrashReporter({ dataDir: ctx.dataDir, version: app.getVersion() });
// Health check: small HTTP endpoint for fleet monitoring.
const healthCheck = createHealthCheck(ctx);

let win = null;
let quitting = false;

function broadcast(message) {
  if (win && !win.isDestroyed()) {
    try {
      win.webContents.send('ultron:event', message);
    } catch {}
  }
}

ctx.events.on('*', (message) => broadcast(message));

ipcMain.handle('ultron:manifest', () => ({
  ok: true,
  value: {
    features: registry.manifest(ctx),
    loaded: loadResult.count,
    expected: loadResult.expected,
    failures: loadResult.failed,
    version: app.getVersion(),
    platform: process.platform,
    root: ctx.root,
    dataDir: ctx.dataDir,
  },
}));

ipcMain.handle('ultron:invoke', async (_event, id, action, args) => {
  try {
    const value = await ctx.invoke(id, action, args || {});
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error: error.message, feature: id, action };
  }
});

ipcMain.handle('ultron:open-external', async (_event, url) => {
  if (!/^https?:\/\//i.test(String(url || ''))) return { ok: false, error: 'Only http(s) links are allowed' };
  await shell.openExternal(url);
  return { ok: true };
});

ipcMain.handle('ultron:window', (_event, action) => {
  if (!win || win.isDestroyed()) return { ok: false, error: 'No window' };
  if (action === 'minimize') win.minimize();
  else if (action === 'maximize') win.isMaximized() ? win.unmaximize() : win.maximize();
  else if (action === 'fullscreen') win.setFullScreen(!win.isFullScreen());
  else if (action === 'close') win.close();
  return { ok: true, maximized: win.isMaximized(), fullscreen: win.isFullScreen() };
});

// Secondary windows — a saved chat in its own window (?session=<id>) and the
// per-tab "open in window" views (?view=<name>). Both share the same shell.
const sessionWindows = new Set();

function openShellWindow(query, title) {
  const config = windowConfig();
  const { url, ...options } = config;
  delete options.restored;
  options.show = true;
  options.title = title || 'Ultron';
  const child = new BrowserWindow(options);
  child.setMenuBarVisibility(false);
  child.loadFile(url || path.join(ROOT, 'index.html'), { query });
  child.webContents.setWindowOpenHandler(({ url: href }) => {
    if (/^https?:\/\//i.test(href)) shell.openExternal(href);
    return { action: 'deny' };
  });
  const sid = child.id;
  sessionWindows.add(sid);
  child.on('closed', () => sessionWindows.delete(sid));
  return sid;
}

ipcMain.handle('ultron:open-session-window', async (_event, args = {}) => {
  const id = String(args.id || '').trim();
  if (!id) return { ok: false, error: 'session id is required' };
  try {
    return { ok: true, id: openShellWindow({ session: id }, 'Ultron — Chat') };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

// Open any sidebar tab (chat, code, routines, customize, projects, artifacts…)
// in a dedicated window. The renderer reads ?view= on boot.
const TOOL_VIEWS = {
  chat: 'Chat',
  code: 'Code',
  routines: 'Routines',
  customize: 'Customize',
  projects: 'Projects',
  artifacts: 'Artifacts',
  changes: 'Changes',
  terminal: 'Terminal',
  search: 'Search',
  settings: 'Settings',
  usage: 'Usage',
};
ipcMain.handle('ultron:open-tool-window', async (_event, args = {}) => {
  const raw = String(args.view || '').trim();
  const view = TOOL_VIEWS[raw] ? raw : '';
  if (!view) return { ok: false, error: `Unknown view: ${raw}` };
  try {
    const query = { view };
    if (args.session) query.session = String(args.session);
    return { ok: true, id: openShellWindow(query, `Ultron — ${TOOL_VIEWS[view]}`) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

// Reveal a project folder (or any path) with the OS file manager.
ipcMain.handle('ultron:open-path', async (_event, target) => {
  const value = String(target || '').trim();
  if (!value) return { ok: false, error: 'A path is required' };
  try {
    const error = await shell.openPath(value);
    if (error) return { ok: false, error };
    return { ok: true, path: value };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('ultron:notify', (_event, args) => {
  const title = String((args && args.title) || 'Ultron');
  const body = String((args && args.body) || '');
  if (Notification.isSupported()) new Notification({ title, body }).show();
  return { ok: true };
});

// Project folders: default to a dedicated Ultron folder (see core/paths.js) and
// allow picking a directory with the OS dialog.
ipcMain.handle('ultron:default-folder', () => ({ ok: true, path: defaultProjectFolder() }));

// The file tools are sandboxed to `ctx.root`. The renderer repoints that at the
// active project folder so files the model writes land in the project itself
// rather than the application directory.
let workspaceRoot = defaultProjectFolder();
ipcMain.handle('ultron:set-workspace', (_event, dir) => {
  try {
    const resolved = ctx.setWorkspace(dir);
    workspaceRoot = resolved;
    if (ctx.features.has('F092')) {
      try { ctx.features.get('F092').actions.loadConfig(ctx, {}); }
      catch (error) { ctx.log('warn', `config reload failed: ${error.message}`); }
    }
    return { ok: true, root: resolved };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

// Save a copy of a workspace file via the OS save dialog. Restricted to the
// workspace root so the renderer cannot exfiltrate arbitrary local files.
ipcMain.handle('ultron:download-file', async (_event, args = {}) => {
  const src = String(args.path || '');
  try {
    const roots = [path.resolve(defaultProjectFolder()), path.resolve(workspaceRoot)];
    const resolved = path.resolve(src);
    if (!roots.some((base) => resolved === base || resolved.startsWith(base + path.sep))) {
      return { ok: false, error: 'Only files inside the workspace folder can be downloaded' };
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return { ok: false, error: 'Not a file' };
    const target = win && !win.isDestroyed() ? win : BrowserWindow.getFocusedWindow() || undefined;
    const result = await dialog.showSaveDialog(target, {
      title: 'Download file',
      defaultPath: path.basename(resolved),
    });
    if (result.canceled || !result.filePath) return { ok: true, canceled: true };
    fs.copyFileSync(resolved, result.filePath);
    return { ok: true, savedTo: result.filePath };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('ultron:choose-files', async (_event, args = {}) => {
  const fallback = defaultProjectFolder();
  const start = typeof args.default === 'string' && args.default ? args.default : fallback;
  try {
    const target = win && !win.isDestroyed() ? win : BrowserWindow.getFocusedWindow() || undefined;
    const result = await dialog.showOpenDialog(target, {
      title: String(args.title || 'Choose files'),
      defaultPath: start,
      properties: ['openFile', 'multiSelections'],
    });
    if (result.canceled || !result.filePaths || !result.filePaths.length) {
      return { ok: false, canceled: true, paths: [] };
    }
    return { ok: true, paths: result.filePaths };
  } catch (error) {
    return { ok: false, error: error.message, paths: [] };
  }
});

ipcMain.handle('ultron:choose-directory', async (_event, args = {}) => {
  const fallback = defaultProjectFolder();
  const start = typeof args.default === 'string' && args.default ? args.default : fallback;
  try {
    const target = win && !win.isDestroyed() ? win : BrowserWindow.getFocusedWindow() || undefined;
    const result = await dialog.showOpenDialog(target, {
      title: String(args.title || 'Choose a project folder'),
      defaultPath: start,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths || !result.filePaths.length) {
      return { ok: false, canceled: true, path: start };
    }
    return { ok: true, path: result.filePaths[0] };
  } catch (error) {
    return { ok: false, error: error.message, path: start };
  }
});

// Built-in browser: floating windows, DevTools and tab cleanup.
const browserWindows = new Map();
ipcMain.handle('ultron:browser', async (_event, action, args = {}) => {
  if (action === 'float') {
    const url = String(args.url || 'https://example.com');
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'Only http(s) URLs are allowed' };
    const child = new BrowserWindow({
      width: 1100,
      height: 780,
      title: 'Ultron Browser',
      autoHideMenuBar: true,
      backgroundColor: '#1b1b1a',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    child.loadURL(url);
    const id = child.id;
    browserWindows.set(id, child);
    child.on('closed', () => browserWindows.delete(id));
    return { ok: true, id, url };
  }
  if (action === 'inspect') {
    // Prefer the most recently focused floating window; fall back to the main window.
    const target = [...browserWindows.values()].pop() || win;
    if (!target || target.isDestroyed()) return { ok: false, error: 'No window to inspect' };
    target.webContents.openDevTools({ mode: args.mode || 'detach' });
    return { ok: true, inspected: true };
  }
  if (action === 'close-all') {
    let closed = 0;
    for (const child of browserWindows.values()) {
      if (!child.isDestroyed()) { child.close(); closed++; }
    }
    browserWindows.clear();
    return { ok: true, closed };
  }
  return { ok: false, error: `Unknown browser action: ${action}` };
});

// Provider connectivity test: loads the stored key and probes /v1/models.
const { probeProvider, probeBuiltin } = require('../core/provider-probe');
const { createMemoryStore } = require('../core/memory-store');

ipcMain.handle('ultron:provider-test', async (_event, args = {}) => probeProvider(ctx, args));

// Long-term user memory: a small JSON file the model always sees as a system
// preamble, so every provider answers with the same facts about the user.
const memoryStore = createMemoryStore(DATA_DIR);

ipcMain.handle('ultron:memory', async (_event, action, args = {}) => memoryStore.handle(action, args));

// Built-in provider key test: probe the well-known adapter endpoints.
ipcMain.handle('ultron:builtin-provider-test', async (_event, args = {}) => probeBuiltin(ctx, args));

/* Web app controls: status, start/stop, LAN access and password. */
ipcMain.handle('ultron:web', async (_event, action, args = {}) => {
  try {
    if (action === 'info' || !action) return { ok: true, value: webHost.info() };
    if (action === 'update') return { ok: true, value: await webHost.update(args) };
    if (action === 'start') return { ok: true, value: await webHost.start(args) };
    if (action === 'stop') return { ok: true, value: await webHost.stop() };
    if (action === 'restart') return { ok: true, value: await webHost.restart() };
    return { ok: false, error: `Unknown web action: ${action}` };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

/* Mobile bridge controls: the desktop settings pane reads the LAN URL,
 * rotates the pairing code, changes the tool policy and revokes devices. */
ipcMain.handle('ultron:bridge', async (_event, action, args = {}) => {
  try {
    if (action === 'info' || !action) return { ok: true, value: mobileBridge.info() };
    if (action === 'update') return { ok: true, value: await mobileBridge.update(args) };
    if (action === 'rotate-code') return { ok: true, value: await mobileBridge.update({ rotateCode: true }) };
    if (action === 'remove-device') return { ok: true, value: mobileBridge.removeDevice(String(args.id || '')) };
    if (action === 'revoke') return { ok: true, value: await mobileBridge.update({ rotateToken: true }) };
    if (action === 'restart') { await mobileBridge.stop(); return { ok: true, value: await mobileBridge.start() }; }
    return { ok: false, error: `Unknown bridge action: ${action}` };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

/* Auto-updater controls: check for updates, get state, set feed URL,
 * download and report the downloaded path. */
ipcMain.handle('ultron:updater', async (_event, action, args = {}) => {
  try {
    if (action === 'info' || !action) return { ok: true, value: autoUpdater.state() };
    if (action === 'check') return { ok: true, value: await autoUpdater.checkNow(args.force) };
    if (action === 'setFeed') return { ok: true, value: autoUpdater.setFeed(args.url) };
    if (action === 'getFeed') return { ok: true, value: autoUpdater.getFeed() };
    if (action === 'download') return { ok: true, value: await autoUpdater.download() };
    if (action === 'installedPath') return { ok: true, value: autoUpdater.installedPath() };
    if (action === 'clear') { autoUpdater.clear(); return { ok: true }; }
    return { ok: false, error: `Unknown updater action: ${action}` };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

/* Crash reporter controls: list crash reports, get one report's contents,
 * and delete a report. */
ipcMain.handle('ultron:crash-reports', async (_event, action, args = {}) => {
  try {
    if (action === 'list') return { ok: true, value: crashReporter.listReports() };
    if (action === 'get') return { ok: true, value: crashReporter.getReport(String(args.id || '')) };
    if (action === 'delete') return { ok: true, value: crashReporter.deleteReport(String(args.id || '')) };
    if (action === 'count') return { ok: true, value: crashReporter.count() };
    return { ok: false, error: `Unknown crash report action: ${action}` };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

/* Health check: start/stop the local HTTP monitoring endpoint. */
ipcMain.handle('ultron:health', async (_event, action, args = {}) => {
  try {
    if (action === 'info' || !action) return { ok: true, value: healthCheck.info() };
    if (action === 'start') return { ok: true, value: await healthCheck.start() };
    if (action === 'stop') return { ok: true, value: await healthCheck.stop() };
    return { ok: false, error: `Unknown health action: ${action}` };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.on('ultron:legacy', () => {});

function windowConfig() {
  if (ctx.features.has('F038')) {
    try {
      const created = ctx.features.get('F038').actions.createWindow(ctx, {});
      if (created && created.config) {
        // Wayland shells can clamp windows to ~640px wide; keep the layout usable there.
        return { ...created.config, minWidth: 560, minHeight: 480 };
      }
    } catch (error) {
      ctx.log('warn', `window config fallback: ${error.message}`);
    }
  }
  return {
    width: 1440,
    height: 900,
    minWidth: 560,
    minHeight: 480,
    title: 'Ultron',
    backgroundColor: '#0f1115',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(ROOT, 'js', 'app', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true,
      // The Artifacts browser embeds sites such as google.com, which refuse
      // to load inside a plain iframe. A webview is a real guest page.
      webviewTag: true,
    },
    icon: fs.existsSync(APP_ICON_PNG) ? APP_ICON_PNG : undefined,
    url: path.join(ROOT, 'index.html'),
  };
}

function createWindow() {
  const config = windowConfig();
  const { url, ...options } = config;
  delete options.restored;
  options.show = false;
  options.title = 'Ultron';
  win = new BrowserWindow(options);
  win.setMenuBarVisibility(false);

  // Spellcheck the composer (and any other editable field) so misspellings get
  // the usual underline and the right-click suggestion menu below.
  try {
    const session = win.webContents.session;
    const available = session.availableSpellCheckerLanguages || [];
    const locale = String(process.env.LC_ALL || process.env.LANG || 'en-US').split('.')[0].replace('_', '-');
    const pick = available.includes(locale) ? [locale] : (available.includes('en-US') ? ['en-US'] : available.slice(0, 1));
    if (pick.length) session.setSpellCheckerLanguages(pick);
    session.setSpellCheckerEnabled(true);
  } catch (error) {
    ctx.log('warn', `spellchecker setup failed: ${error.message}`);
  }

  const target = url || path.join(ROOT, 'index.html');
  win.loadFile(target);

  win.once('ready-to-show', () => {
    win.show();
    win.focus();
    ctx.emit('window:ready', { at: Date.now(), url: target });
  });

  win.webContents.setWindowOpenHandler(({ url: href }) => {
    if (/^https?:\/\//i.test(href)) shell.openExternal(href);
    return { action: 'deny' };
  });

  /* Keep the main renderer pinned to the bundled app document. A same-window
   * link (or a malicious provider response) must not be able to replace the
   * shell with a remote page that would inherit the preload bridge. */
  win.webContents.on('will-navigate', (event, href) => {
    const next = String(href || '').split('#')[0];
    const current = String(win.webContents.getURL() || '').split('#')[0];
    if (next === current) return;
    // Bundled pages under the app root stay usable; anything else is external.
    if (next.startsWith('file://') && next.includes(encodeURI(ROOT))) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(next)) shell.openExternal(next);
  });

  /* Side-panel browsing embeds arbitrary sites in a <webview>. Force every
   * guest into a plain sandbox: no preload, no Node, isolated world. */
  win.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    if (!/^https?:\/\//i.test(String(params.src || ''))) event.preventDefault();
  });

  /* Right-click menu. When the click lands on a word Chromium flagged as
   * misspelled, offer its spelling suggestions plus "Add to dictionary";
   * otherwise fall back to the usual cut/copy/paste actions. */
  win.webContents.on('context-menu', (_event, params) => {
    const template = [];
    if (params.misspelledWord) {
      const suggestions = (params.dictionarySuggestions || []).slice(0, 6);
      if (suggestions.length) {
        for (const suggestion of suggestions) {
          template.push({ label: suggestion, click: () => win.webContents.replaceMisspelling(suggestion) });
        }
      } else {
        template.push({ label: 'No spelling suggestions', enabled: false });
      }
      template.push({ type: 'separator' });
      template.push({
        label: `Add “${params.misspelledWord}” to dictionary`,
        click: () => win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
      });
    }
    if (params.isEditable || (params.selectionText && params.selectionText.trim())) {
      if (template.length) template.push({ type: 'separator' });
      const flags = params.editFlags || {};
      if (params.isEditable) {
        template.push({ role: 'cut', enabled: flags.canCut !== false });
        template.push({ role: 'copy', enabled: flags.canCopy !== false });
        template.push({ role: 'paste', enabled: flags.canPaste !== false });
      } else {
        template.push({ role: 'copy' });
      }
    }
    if (template.length) Menu.buildFromTemplate(template).popup({ window: win });
  });

  win.on('resize', () => scheduleBoundsSave());
  win.on('move', () => scheduleBoundsSave());
  win.on('close', (event) => {
    // With a tray available, closing the window hides it so the app keeps
    // running; Quit from the tray menu is the way out. Self-checks always exit.
    if (quitting || SELF_CHECK || !tray || !trayHostAvailable()) return;
    event.preventDefault();
    win.hide();
    notifyRunningInTray();
  });
  win.on('closed', () => {
    win = null;
  });

  win.webContents.on('render-process-gone', (_event, details) => {
    ctx.emit('renderer:gone', details);
  });

  if (SELF_CHECK) {
    console.log(`[ultron:selfcheck] armed (argv=${process.argv.join(' ')})`);
    const trigger = () => runSelfCheckCapture();
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', trigger);
    else setTimeout(trigger, 300);
    setTimeout(() => {
      console.error('[ultron:selfcheck] watchdog fired; exiting');
      app.exit(1);
    }, 60000).unref();
  }
  return win;
}

/* -------------------------------------------------------------- tray ------ */

let tray = null;
let trayChats = [];

/* The tray ships a light-plate icon for dark panels and a dark-plate icon for
 * light panels (both carry a background so they stay visible on any taskbar).
 * The plate is a light colour on dark desktops and vice-versa, which is what
 * makes the mark read on either taskbar. macOS uses the monochrome template. */
const TRAY_SIZE = 32;

function trayIcon() {
  try {
    const variant = nativeTheme.shouldUseDarkColors ? 'OnDark' : 'OnLight';
    const template = path.join(ROOT, 'assets', 'UltronTrayTemplate.png');
    const preferred = path.join(ROOT, 'assets', `UltronTray${variant}.png`);
    const legacy = path.join(ROOT, 'assets', 'UltronTray.png');
    if (process.platform === 'darwin' && fs.existsSync(template)) {
      const image = nativeImage.createFromPath(template);
      image.setTemplateImage(true);
      return image;
    }
    const source = fs.existsSync(preferred) ? preferred : legacy;
    if (fs.existsSync(source)) {
      return nativeImage.createFromPath(source).resize({ width: TRAY_SIZE, height: TRAY_SIZE });
    }
  } catch (error) {
    ctx.log('warn', `tray icon failed: ${error.message}`);
  }
  return nativeImage.createEmpty();
}

function refreshTrayIcon() {
  if (!tray) return;
  try {
    tray.setImage(trayIcon());
  } catch (error) {
    ctx.log('warn', `tray icon refresh failed: ${error.message}`);
  }
}

function showWindow() {
  if (!win || win.isDestroyed()) {
    createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function hideWindow() {
  if (win && !win.isDestroyed()) win.hide();
}

/* A tray icon is only worth hiding the window behind when a panel actually
 * displays it. Electron builds the Tray object even when nothing is listening
 * for StatusNotifier items — the icon then appears nowhere, and close-to-tray
 * would leave the app running invisibly. Ask the watcher; when the answer is
 * unknown (no busctl, a timeout, a non-Linux platform) keep the current
 * hide-to-tray behaviour rather than turning close into a quit. */
function trayHostAvailable() {
  if (process.platform !== 'linux') return true;
  let answer;
  try {
    answer = childProcess.execFileSync('busctl', [
      '--user', 'get-property',
      'org.kde.StatusNotifierWatcher', '/StatusNotifierWatcher',
      'org.kde.StatusNotifierWatcher', 'IsStatusNotifierHostRegistered',
    ], { timeout: 900, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.killed || error.signal)) return true;
    // busctl ran but no watcher answered: there is no tray to hide into.
    return false;
  }
  return /\btrue\b/i.test(String(answer));
}

/* Closing the window hides it to the tray rather than quitting, which can look
 * like the app vanished — the tray icon lives in a panel the user may not be
 * looking at. Tell them once per run, so close-to-tray is discoverable instead
 * of mysterious. */
let trayNoticeShown = false;
function notifyRunningInTray() {
  if (trayNoticeShown) return;
  trayNoticeShown = true;
  try {
    if (!Notification || !Notification.isSupported()) return;
    new Notification({
      title: 'Ultron is still running',
      body: 'The window was hidden to the system tray. Click the Ultron tray icon to reopen it, or use its menu to quit.',
      silent: true,
    }).show();
  } catch (error) {
    ctx.log('warn', `tray notice failed: ${error.message}`);
  }
}

function toggleWindow() {
  if (!win || win.isDestroyed()) return showWindow();
  if (win.isVisible() && !win.isMinimized()) hideWindow();
  else showWindow();
}

function sendToRenderer(message) {
  showWindow();
  if (win && !win.isDestroyed()) win.webContents.send('ultron:event', message);
}

/* The Recent chats submenu is rebuilt every time the renderer reports a new
 * session index, so a freshly named chat appears in the tray right away. */
function buildTrayMenu() {
  const recent = trayChats.slice(0, 10).map((chat) => ({
    label: String(chat.title || 'Untitled chat').slice(0, 60),
    click: () => sendToRenderer({ type: 'tray:open-chat', id: chat.id }),
  }));
  return Menu.buildFromTemplate([
    { label: 'Show Ultron', click: () => showWindow() },
    { label: 'Hide Ultron', click: () => hideWindow() },
    { type: 'separator' },
    { label: 'New chat', click: () => sendToRenderer({ type: 'tray:new-chat' }) },
    { label: 'Recent chats', submenu: recent.length ? recent : [{ label: 'No recent chats', enabled: false }] },
    { type: 'separator' },
    { label: 'Run self-check', click: () => sendToRenderer({ type: 'tray:self-check' }) },
    { type: 'separator' },
    { label: 'Quit Ultron', click: () => { quitting = true; app.quit(); } },
  ]);
}

function applyTrayChats(chats) {
  trayChats = Array.isArray(chats) ? chats.filter((chat) => chat && chat.id).slice(0, 10) : [];
  if (tray) tray.setContextMenu(buildTrayMenu());
}

ipcMain.handle('ultron:tray-chats', (_event, chats) => {
  applyTrayChats(chats);
  return { ok: true, count: trayChats.length };
});

function createTray() {
  if (tray) return tray;
  try {
    tray = new Tray(trayIcon());
  } catch (error) {
    ctx.log('warn', `system tray unavailable: ${error.message}`);
    tray = null;
    return null;
  }
  tray.setToolTip('Ultron — agentic coding desktop');
  tray.setContextMenu(buildTrayMenu());
  // Linux/Windows: a single click toggles the window; macOS keeps the menu.
  if (process.platform !== 'darwin') tray.on('click', () => toggleWindow());
  tray.on('double-click', () => showWindow());
  ctx.emit('tray:ready', { platform: process.platform });
  return tray;
}

let boundsTimer = null;
function scheduleBoundsSave() {
  clearTimeout(boundsTimer);
  boundsTimer = setTimeout(() => {
    if (!win || win.isDestroyed()) return;
    if (ctx.features.has('F038')) ctx.features.get('F038').actions.saveWindowState(ctx, { bounds: win.getBounds() });
  }, 400);
}

async function runSelfCheckCapture() {
  console.log('[ultron:selfcheck] renderer loaded, running feature self-tests');
  try {
    await new Promise((resolve) => setTimeout(resolve, 900));
    let base64 = null;
    try {
      console.log('[ultron:selfcheck] capturing frame');
      const image = await Promise.race([
        win.webContents.capturePage(),
        new Promise((resolve) => setTimeout(() => resolve(null), 8000)),
      ]);
      if (image && !image.isEmpty()) base64 = image.toPNG().toString('base64');
      console.log(`[ultron:selfcheck] capture done: ${Boolean(base64)}`);
    } catch (error) {
      console.log(`[ultron:selfcheck] screenshot skipped: ${error.message}`);
    }
    console.log('[ultron:selfcheck] running F083 selfCheck');
    const result = await ctx.invoke('F083', 'selfCheck', base64 ? { screenshotBase64: base64 } : {});
    const out = path.join(ROOT, 'checks', 'selfcheck', 'electron-result.json');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify({
      passed: result.passed,
      failed: result.failed,
      total: result.total,
      functions: result.functions,
      screenshot: Boolean(base64),
      at: new Date().toISOString(),
      artifacts: result.artifacts,
    }, null, 2));
    console.log(`[ultron:selfcheck] ${result.passed}/${result.total} features · ${result.functions ? `${result.functions.passed}/${result.functions.total}` : '?'} functions passed, screenshot=${Boolean(base64)}`);
  } catch (error) {
    console.error('[ultron:selfcheck] failed:', error.message);
  } finally {
    quitting = true;
    setTimeout(() => app.exit(0), 250);
  }
}

// Swap the tray artwork whenever the desktop switches between light and dark.
if (nativeTheme && typeof nativeTheme.on === 'function') {
  nativeTheme.on('updated', refreshTrayIcon);
}

// macOS keeps a dock icon independent of the window icon, so set it explicitly
// from the shared artwork. Linux/Windows pick up the BrowserWindow `icon`.
function applyDockIcon() {
  if (process.platform !== 'darwin' || !app.dock || !fs.existsSync(APP_ICON_PNG)) return;
  try {
    app.dock.setIcon(APP_ICON_PNG);
  } catch (error) {
    ctx.log('warn', `dock icon failed: ${error.message}`);
  }
}

/* Linux desktops resolve a window's icon by matching its app id (Wayland) or
 * WM_CLASS (X11) against a .desktop entry and using that entry's Icon=. The
 * Electron app id here is "ultron", so without a matching entry the shell shows
 * a broken placeholder. Install a small launcher entry (idempotently) that
 * points at the shipped artwork, at every icon size a panel may request. */
function ensureLinuxDesktopEntry() {
  if (process.platform !== 'linux' || SELF_CHECK) return;
  try {
    const home = os.homedir();
    const appsDir = path.join(home, '.local', 'share', 'applications');
    const themeDir = path.join(home, '.local', 'share', 'icons', 'hicolor');
    if (!fs.existsSync(APP_ICON_PNG)) return;

    fs.mkdirSync(appsDir, { recursive: true });

    // Ship the icon at every size a panel may ask for: a shell that wants
    // 48x48 from a 512x512 file gets a scaled-down smudge. Each size is
    // rewritten only when its pixels actually changed.
    const icon = nativeImage.createFromPath(APP_ICON_PNG);
    let iconWritten = false;
    for (const size of [16, 22, 24, 32, 48, 64, 96, 128, 256, 512]) {
      const dir = path.join(themeDir, `${size}x${size}`, 'apps');
      fs.mkdirSync(dir, { recursive: true });
      const bytes = icon.resize({ width: size, height: size, quality: 'best' }).toPNG();
      const target = path.join(dir, 'ultron.png');
      let same = false;
      try { same = fs.readFileSync(target).equals(bytes); } catch {}
      if (!same) { fs.writeFileSync(target, bytes); iconWritten = true; }
    }
    if (iconWritten) {
      // Refresh the theme cache so icon lookups pick the new files up at once.
      try {
        childProcess.execFile('gtk-update-icon-cache', ['-q', '-f', '-t', themeDir], () => {});
      } catch {}
    }

    // Exec must launch the app the way that reports the id "ultron":
    // `electron <app-dir>` reads package.json and takes its name, while
    // `electron <app-dir>/js/main.js` stays "electron" and misses the entry.
    const exec = process.env.APPIMAGE
      ? `"${process.env.APPIMAGE}"`
      : `${process.execPath} ${ROOT}`;
    const entry = [
      '[Desktop Entry]',
      'Type=Application',
      'Version=1.0',
      'Name=Ultron',
      'GenericName=AI Coding Agent',
      'Comment=Ultron agentic coding desktop',
      `Exec=${exec}`,
      `Path=${ROOT}`,
      'Icon=ultron',
      'Terminal=false',
      'Categories=Development;IDE;',
      'Keywords=ai;code;agent;ultron;',
      'StartupNotify=true',
      'StartupWMClass=ultron',
      '',
    ].join('\n');
    const file = path.join(appsDir, 'ultron.desktop');
    let changed = true;
    try { changed = fs.readFileSync(file, 'utf8') !== entry; } catch {}
    if (changed) {
      fs.writeFileSync(file, entry, { mode: 0o755 });
      try { fs.chmodSync(file, 0o755); } catch {}
      ctx.log('info', `installed desktop entry ${file}`);
    }
  } catch (error) {
    ctx.log('warn', `desktop entry install failed: ${error.message}`);
  }
}

app.whenReady().then(() => {
  if (!isPrimaryInstance) return;
  configureMediaPermissions();
  ensureLinuxDesktopEntry();
  applyDockIcon();
  createWindow();
  if (!SELF_CHECK) createTray();
  mobileBridge.start();
  if (!SELF_CHECK) webHost.startIfEnabled();
  // Periodic update check: first check after the window is up, then every 6 hours.
  if (!SELF_CHECK) {
    setTimeout(() => autoUpdater.checkNow(), 5000).unref();
    setInterval(() => autoUpdater.checkNow(), 6 * 60 * 60 * 1000).unref();
  }
  crashReporter.install();
});

/* Grant the renderer the microphone (and a few other benign) permissions it
 * needs. Electron denies media capture by default, which made voice input fail
 * with a generic error. Everything else stays denied. */
function configureMediaPermissions() {
  const allowed = new Set(['media', 'audioCapture', 'microphone', 'clipboard-sanitized-write', 'clipboard-read', 'notifications', 'fullscreen', 'background-sync']);
  try {
    session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
      if (permission === 'media' && details && Array.isArray(details.mediaTypes) && details.mediaTypes.includes('video')) {
        return callback(false);
      }
      callback(allowed.has(permission));
    });
    session.defaultSession.setPermissionCheckHandler((_contents, permission) => allowed.has(permission));
  } catch (error) {
    ctx.log('warn', `permission handler setup failed: ${error.message}`);
  }
}

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
  else showWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  quitting = true;
  mobileBridge.stop().catch(() => {});
  webHost.stop().catch(() => {});
  if (win && !win.isDestroyed() && ctx.features.has('F038')) {
    try {
      ctx.features.get('F038').actions.saveWindowState(ctx, { bounds: win.getBounds() });
    } catch {}
  }
});

process.on('uncaughtException', (error) => {
  try { ctx.log('error', `uncaught: ${error.stack || error.message}`); } catch {}
});
process.on('unhandledRejection', (error) => {
  try { ctx.log('error', `unhandled rejection: ${error && (error.stack || error.message)}`); } catch {}
});