'use strict';
// F038 Basic window: Electron window configuration, bounds persistence and shell markup.
const fs = require('fs');
const path = require('path');

const DEFAULT_BOUNDS = { width: 1440, height: 900, minWidth: 980, minHeight: 640, x: undefined, y: undefined };

function createWindow(ctx, args = {}) {
  const store = ctx.store('window');
  const saved = store.get('bounds', null);
  const bounds = { ...DEFAULT_BOUNDS, ...(saved || {}), ...(args.bounds || {}) };
  // Shell assets live in the installed app, not the active project folder.
  const appRoot = ctx.appRoot || ctx.root;
  const config = {
    ...bounds,
    title: 'Ultron',
    backgroundColor: args.theme === 'light' ? '#ffffff' : '#0f1115',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(appRoot, 'js', 'app', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true,
      // The Artifacts browser embeds sites such as google.com, which refuse
      // to load inside a plain iframe. A webview is a real guest page.
      webviewTag: true,
    },
    icon: path.join(appRoot, 'assets', 'Ultron.svg'),
    url: path.join(appRoot, 'index.html'),
  };
  return { status: 'ok', config, restored: Boolean(saved) };
}

function saveWindowState(ctx, args = {}) {
  if (!args.bounds) return { status: 'error', code: 'EEMPTY', detail: 'bounds required' };
  ctx.store('window').set('bounds', args.bounds);
  return { status: 'ok', bounds: args.bounds };
}

function windowMarkup(ctx) {
  const appRoot = ctx.appRoot || ctx.root;
  const index = path.join(appRoot, 'index.html');
  const exists = fs.existsSync(index);
  return { status: 'ok', index, exists, css: fs.existsSync(path.join(appRoot, 'css', 'layout.css')), preload: fs.existsSync(path.join(appRoot, 'js', 'app', 'preload.js')) };
}

module.exports = {
  id: 'F038',
  name: 'Basic window',
  part: 1,
  description: 'Electron main-window options, restored bounds and shell asset checks.',
  functions: ['createWindow'],
  actions: { createWindow, saveWindowState, windowMarkup },
  async selftest(ctx) {
    const created = createWindow(ctx, { bounds: { width: 1200, height: 800 } });
    saveWindowState(ctx, { bounds: { width: 1111, height: 777 } });
    const restored = createWindow(ctx);
    const markup = windowMarkup(ctx);
    return { ok: created.config.width === 1200 && restored.restored && restored.config.width === 1111 && markup.exists && markup.preload, detail: `config=${created.config.width}x${created.config.height} restored=${restored.config.width} markup=${markup.exists}` };
  },
};