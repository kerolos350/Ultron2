'use strict';
/* Ultron — browser adapter.
 *
 * Loaded in <head> before the shell scripts. In Electron the preload bridge is
 * already present, so this file does nothing. When the same index.html is served
 * by web/server.js, it provides the narrow `window.ultron` surface the renderer
 * expects, backed by the server's JSON API. No feature logic lives here.
 */
(function () {
  if (typeof window === 'undefined') return;
  const config = window.__ULTRON_WEB__;
  if (!config || !config.token) return;
  if (window.ultron) return;
  if (window.__ultronWebAdapter) return;
  window.__ultronWebAdapter = true;

  const token = String(config.token);
  const listeners = new Map();
  let source = null;

  function withToken(url) {
    const next = new URL(url, window.location.origin);
    next.searchParams.set('token', token);
    return next.pathname + `?${next.searchParams.toString()}`;
  }

  async function request(path, options = {}) {
    const response = await fetch(path, {
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        'X-Ultron-Token': token,
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      credentials: 'same-origin',
    });
    let payload = null;
    try { payload = await response.json(); } catch {}
    if (!response.ok && (!payload || payload.ok === undefined)) {
      throw new Error((payload && payload.error) || `HTTP ${response.status}`);
    }
    return payload;
  }

  function toast(message, kind) {
    if (typeof window.toast === 'function') return window.toast(message, kind);
    const host = document.querySelector('#u-toast');
    if (!host) return;
    host.textContent = message;
    host.hidden = false;
    host.className = `toast ${kind || 'info'}`;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { host.hidden = true; }, 2600);
  }

  /* Local files cannot be loaded by a browser. Route them through the token
   * guarded file endpoint so previews, images and downloads keep working. */
  function mapFileUrl(value) {
    const raw = String(value || '');
    if (!/^file:\/\//i.test(raw)) return raw;
    try {
      const url = new URL(raw);
      let filePath = decodeURIComponent(url.pathname);
      if (/^\/[A-Za-z]:\//.test(filePath)) filePath = filePath.slice(1);
      const next = new URL('/api/file', window.location.origin);
      next.searchParams.set('path', filePath);
      next.searchParams.set('token', token);
      return next.toString();
    } catch {
      return raw;
    }
  }

  function rewrite(node) {
    if (!node || node.nodeType !== 1) return;
    for (const attr of ['src', 'href', 'poster']) {
      if (node.hasAttribute && node.hasAttribute(attr)) {
        const value = node.getAttribute(attr);
        const next = mapFileUrl(value);
        if (next !== value) node.setAttribute(attr, next);
      }
    }
    if (node.querySelectorAll) {
      for (const child of node.querySelectorAll('[src^="file://"],[href^="file://"],[poster^="file://"]')) {
        rewrite(child);
      }
    }
  }

  if (typeof MutationObserver === 'function') {
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes') rewrite(record.target);
        else for (const node of record.addedNodes) rewrite(node);
      }
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'href', 'poster'],
    });
  }
  document.addEventListener('click', (event) => {
    const link = event.target && event.target.closest ? event.target.closest('a[href^="file://"]') : null;
    if (!link) return;
    event.preventDefault();
    window.open(mapFileUrl(link.getAttribute('href')), '_blank', 'noopener');
  });

  function connectEvents() {
    if (source || typeof EventSource !== 'function') return;
    source = new EventSource(withToken('/api/events'));
    source.onmessage = (event) => {
      let message = null;
      try { message = JSON.parse(event.data); } catch { return; }
      if (!message || !message.type) return;
      for (const [type, handlers] of listeners) {
        if (type !== '*' && type !== message.type) continue;
        for (const handler of handlers) {
          try { handler(message); } catch (error) { console.warn('[ultron:web] event handler failed', error); }
        }
      }
    };
    source.onerror = () => {
      // EventSource reconnects automatically; nothing to do here.
    };
  }

  const api = {
    invoke: (id, action, args) => request('/api/invoke', { method: 'POST', body: { id, action, args: args || {} } }),
    manifest: () => request('/api/manifest'),

    on(type, callback) {
      if (typeof callback !== 'function') return false;
      const key = type || '*';
      if (!listeners.has(key)) listeners.set(key, new Set());
      listeners.get(key).add(callback);
      connectEvents();
      return true;
    },

    openExternal: async (url) => {
      if (!/^https?:\/\//i.test(String(url || ''))) return { ok: false, error: 'Only http(s) links are allowed' };
      window.open(String(url), '_blank', 'noopener,noreferrer');
      return { ok: true };
    },

    window: async () => ({ ok: true }),
    notify: async (args = {}) => {
      try {
        if (typeof Notification === 'function' && Notification.permission === 'granted') {
          new Notification(String(args.title || 'Ultron'), { body: String(args.body || '') });
        }
      } catch {}
      return { ok: true };
    },

    browser: {
      float: async (args = {}) => {
        const url = String(args.url || '');
        if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'Only http(s) URLs are allowed' };
        window.open(url, '_blank', 'noopener,noreferrer');
        return { ok: true };
      },
      inspect: async () => ({ ok: false, error: 'DevTools are available in the desktop app' }),
      closeAll: async () => ({ ok: true, closed: 0 }),
    },

    providerTest: (args) => request('/api/provider-test', { method: 'POST', body: args || {} }),
    builtinProviderTest: (args) => request('/api/builtin-provider-test', { method: 'POST', body: args || {} }),

    /* Desktop-only production controls. The web build has no process-level
     * updater, crash store or health listener, so it reports that plainly
     * instead of throwing when the settings panes ask for status. */
    updater: {
      info: async () => ({ ok: true, value: { available: false, configured: false, feedUrl: '', update: null } }),
      check: async () => ({ ok: true, value: { available: false, configured: false, update: null } }),
      setFeed: async () => ({ ok: false, error: 'Updates are managed by the desktop app' }),
      getFeed: async () => ({ ok: true, value: '' }),
      download: async () => ({ ok: false, error: 'Updates are managed by the desktop app' }),
      installedPath: async () => ({ ok: true, value: null }),
    },
    crashes: {
      list: async () => ({ ok: true, value: [] }),
      get: async () => ({ ok: true, value: null }),
      remove: async () => ({ ok: false, error: 'Crash reports are stored in the desktop app' }),
      count: async () => ({ ok: true, value: 0 }),
    },
    health: {
      info: async () => ({ ok: true, value: { available: false, enabled: false, url: '', featuresLoaded: 0 } }),
      start: async () => ({ ok: false, error: 'Health checks are managed by the desktop app' }),
      stop: async () => ({ ok: false, error: 'Health checks are managed by the desktop app' }),
    },

    memory: {
      get: () => request('/api/memory'),
      add: (text, source) => request('/api/memory', { method: 'POST', body: { action: 'add', args: { text, source } } }),
      update: (id, text) => request('/api/memory', { method: 'POST', body: { action: 'update', args: { id, text } } }),
      remove: (id) => request('/api/memory', { method: 'POST', body: { action: 'remove', args: { id } } }),
      clear: () => request('/api/memory', { method: 'POST', body: { action: 'clear', args: {} } }),
    },

    bridge: {
      info: () => request('/api/bridge'),
      update: () => request('/api/bridge', { method: 'POST', body: {} }),
      rotateCode: () => request('/api/bridge', { method: 'POST', body: {} }),
      removeDevice: () => request('/api/bridge', { method: 'POST', body: {} }),
      revoke: () => request('/api/bridge', { method: 'POST', body: {} }),
      restart: () => request('/api/bridge', { method: 'POST', body: {} }),
    },

    /* This page *is* the web app, so its controls are read-only here. The
     * lifecycle lives in the desktop host (Settings → Web app) or the terminal
     * that launched the server. */
    web: {
      served: true,
      info: async () => {
        const url = `${window.location.origin}/`;
        return {
          ok: true,
          value: {
            served: true,
            enabled: true,
            running: true,
            host: window.location.hostname,
            port: Number(window.location.port) || (window.location.protocol === 'https:' ? 443 : 80),
            urls: [url],
            url,
            allowRemote: !/^(localhost|127\.0\.0\.1|\[?::1\]?)$/i.test(window.location.hostname),
            passwordSet: false,
            features: 0,
            expected: 0,
            startedAt: null,
            error: '',
          },
        };
      },
      update: async () => ({ ok: false, error: 'Change the web app settings in the desktop app' }),
      start: async () => ({ ok: false, error: 'The web server is already serving this page' }),
      stop: async () => ({ ok: false, error: 'Stop the web server from the desktop app or its terminal' }),
      restart: async () => ({ ok: false, error: 'Restart the web server from the desktop app or its terminal' }),
    },

    openSessionWindow: async (args = {}) => {
      const url = new URL('/', window.location.origin);
      if (args.id) url.searchParams.set('session', String(args.id));
      window.open(url.toString(), '_blank', 'noopener');
      return { ok: true };
    },
    openToolWindow: async (args = {}) => {
      const url = new URL('/', window.location.origin);
      if (args.view) url.searchParams.set('view', String(args.view));
      if (args.session) url.searchParams.set('session', String(args.session));
      window.open(url.toString(), '_blank', 'noopener');
      return { ok: true };
    },

    openPath: async (target) => {
      toast(`Folder: ${target} (open it from the machine running the web server)`);
      return { ok: false, error: 'The web app cannot reveal folders; use the desktop app' };
    },

    downloadFile: async (args = {}) => {
      const filePath = String(args.path || '');
      if (!filePath) return { ok: false, error: 'A path is required' };
      try {
        const url = new URL('/api/file', window.location.origin);
        url.searchParams.set('path', filePath);
        url.searchParams.set('token', token);
        const response = await fetch(url);
        if (!response.ok) {
          let detail = `HTTP ${response.status}`;
          try { detail = (await response.json()).error || detail; } catch {}
          return { ok: false, error: detail };
        }
        const blob = await response.blob();
        const href = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = href;
        link.download = filePath.split(/[\\/]/).pop() || 'download';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(href), 10000);
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error.message };
      }
    },

    setTrayChats: async () => ({ ok: true }),
    chooseDirectory: async (args = {}) => {
      const current = String(args.default || '');
      const entered = window.prompt('Folder path on the machine running Ultron:', current || '~');
      if (entered === null) return { ok: false, canceled: true };
      const folder = entered.trim();
      if (!folder) return { ok: false, canceled: true };
      return { ok: true, path: folder };
    },
    chooseFiles: async (args = {}) => {
      const entered = window.prompt('File paths to add, separated by commas:', String(args.default || ''));
      if (entered === null) return { ok: false, canceled: true, paths: [] };
      const paths = entered.split(',').map((part) => part.trim()).filter(Boolean);
      return { ok: paths.length > 0, canceled: paths.length === 0, paths };
    },
    defaultFolder: () => request('/api/default-folder'),
    setWorkspaceRoot: (dir) => request('/api/set-workspace', { method: 'POST', body: { dir } }),

    platform: config.platform || 'web',
    versions: { web: config.version || '' },

    /* Legacy compatibility with the original single-file UI. */
    send: (channel, data) => {
      console.debug('[ultron:web] legacy channel', channel, data || '');
      if (channel === 'new-chat') {
        window.dispatchEvent(new CustomEvent('ultron:legacy-new-chat'));
      }
    },
    onLegacy: () => {},
  };

  window.ultron = api;
})();
