'use strict';
/* Ultron — Tauri adapter.
 *
 * The desktop window loads the same shell as the browser build, but there is no
 * Electron preload. When the page runs inside Tauri (`window.__TAURI__`), this
 * file provides the narrow `window.ultron` surface the renderer expects, backed
 * by Rust commands. Outside Tauri it does nothing, so the web adapter keeps
 * working in a normal browser.
 */
(function () {
  if (typeof window === 'undefined') return;
  if (window.ultron) return; // Electron preload or web adapter already present.
  const tauri = window.__TAURI__;
  if (!tauri) return; // Plain browser: leave it to web-adapter.js.

  /* The shared stylesheet targets the scrollbar gutter that Chromium reserves
   * for the settings body. WebKitGTK draws overlay scrollbars and ignores
   * `scrollbar-gutter`, so tag the shell and let the CSS reserve the space
   * itself — otherwise every settings pane lays out ~10px wider here. */
  document.documentElement.classList.add('tauri-shell');

  const core = tauri.core || (tauri.tauri || {});
  const invokeRaw = core.invoke || (tauri.invoke);
  if (typeof invokeRaw !== 'function') return;

  function invokeCmd(command, payload) {
    return invokeRaw(command, payload === undefined ? {} : { payload });
  }

  const info = { port: 0, url: '', version: '' };

  async function invoke(id, action, args) {
    const result = await invokeCmd('ultron_invoke', { id, action, args: args || {} });
    return result;
  }

  async function manifest() {
    return invokeCmd('ultron_manifest', {});
  }

  async function appInfo() {
    return invokeCmd('ultron_app_info', {});
  }

  async function browserFloat(args) {
    return invokeCmd('ultron_browser', { action: 'float', args: args || {} });
  }

  const listeners = new Map();
  function on(type, callback) {
    if (typeof callback !== 'function') return false;
    const key = type || '*';
    if (!listeners.has(key)) listeners.set(key, new Set());
    listeners.get(key).add(callback);
    try {
      if (tauri.event && tauri.event.listen) {
        tauri.event.listen('ultron:event', (event) => {
          const message = event && event.payload;
          if (!message || !message.type) return;
          for (const [name, handlers] of listeners) {
            if (name !== '*' && name !== message.type) continue;
            handlers.forEach((handler) => {
              try { handler(message); } catch (error) { console.warn('[ultron:tauri] event handler failed', error); }
            });
          }
        });
      }
    } catch (error) {
      console.warn('[ultron:tauri] event listen failed', error);
    }
    return true;
  }

  const api = {
    invoke,
    manifest,
    appInfo,
    on,

    openExternal: (url) => invokeCmd('ultron_open_external', { url }),
    window: (action) => invokeCmd('ultron_window', { action }),
    notify: (args) => invokeCmd('ultron_notify', { args: args || {} }),

    browser: {
      float: browserFloat,
      inspect: () => invokeCmd('ultron_browser', { action: 'inspect', args: {} }),
      closeAll: () => invokeCmd('ultron_browser', { action: 'close-all', args: {} }),
    },

    providerTest: (args) => invokeCmd('ultron_provider_test', { args: args || {} }),
    builtinProviderTest: (args) => invokeCmd('ultron_provider_test', { args: args || {} }),

    memory: {
      get: () => invokeCmd('ultron_memory', { action: 'get', args: {} }),
      add: (text, source) => invokeCmd('ultron_memory', { action: 'add', args: { text, source } }),
      update: (id, text) => invokeCmd('ultron_memory', { action: 'update', args: { id, text } }),
      remove: (id) => invokeCmd('ultron_memory', { action: 'remove', args: { id } }),
      clear: () => invokeCmd('ultron_memory', { action: 'clear', args: {} }),
    },

    bridge: {
      /* LAN bridge for the Ultron mobile app. The Rust host mirrors the
       * Electron remote bridge: pairing code, bearer token, paired devices and
       * an HTTP API the phone talks to. */
      info: () => invokeCmd('ultron_bridge', { action: 'info', args: {} }),
      update: (args) => invokeCmd('ultron_bridge', { action: 'update', args: args || {} }),
      rotateCode: () => invokeCmd('ultron_bridge', { action: 'rotate-code', args: {} }),
      removeDevice: (id) => invokeCmd('ultron_bridge', { action: 'remove-device', args: { id } }),
      revoke: () => invokeCmd('ultron_bridge', { action: 'revoke', args: {} }),
      restart: () => invokeCmd('ultron_bridge', { action: 'restart', args: {} }),
    },

    web: {
      served: false,
      info: async () => {
        try {
          const data = await appInfo();
          const web = (data && data.web) || {};
          let features = 0;
          let expected = 0;
          try {
            const listed = await manifest();
            const value = (listed && listed.value) || {};
            features = Array.isArray(value.features) ? value.features.length : 0;
            expected = value.expected || features;
          } catch (error) { /* the server still reports its port below */ }
          return {
            ok: true,
            value: {
              served: false,
              enabled: true,
              running: true,
              port: web.port || 0,
              urls: web.url ? [web.url] : [],
              features,
              expected: expected || features,
              allowRemote: false,
              passwordSet: false,
              error: null,
            },
          };
        } catch (error) {
          return { ok: false, error: error.message || 'Web app info is unavailable' };
        }
      },
      update: async () => ({ ok: false, error: 'The embedded web server is tied to the app: it starts and stops with Ultron' }),
      start: async () => ({ ok: false, error: 'The embedded web server is already running with the app' }),
      stop: async () => ({ ok: false, error: 'The embedded web server runs for the life of the app' }),
      restart: async () => ({ ok: false, error: 'The embedded web server runs for the life of the app' }),
      open: async () => invokeCmd('open_app_browser', {}),
    },

    openSessionWindow: async (args = {}) =>
      invokeCmd('ultron_open_session_window', { args }),
    openToolWindow: async (args = {}) =>
      invokeCmd('ultron_open_tool_window', { args }),
    openPath: (target) => invokeCmd('ultron_open_path', { target }),
    downloadFile: (args) => invokeCmd('ultron_download_file', { args: args || {} }),
    setTrayChats: (chats) => invokeCmd('ultron_set_tray_chats', { chats: chats || [] }),
    chooseDirectory: (args) => invokeCmd('ultron_choose_directory', { args: args || {} }),
    defaultFolder: () => invokeCmd('ultron_default_folder', {}),
    setWorkspaceRoot: (dir) => invokeCmd('ultron_set_workspace', { dir }),

    platform: 'tauri',
    versions: { tauri: (tauri.version || '') },

    send: (channel, data) => {
      if (channel === 'new-chat') {
        window.dispatchEvent(new CustomEvent('ultron:legacy-new-chat'));
      }
      console.debug('[ultron:tauri] legacy channel', channel, data || '');
    },
    onLegacy: () => {},
  };

  window.ultron = api;
})();