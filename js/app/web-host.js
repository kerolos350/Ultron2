'use strict';
/* Ultron — web app host (shell code).
 *
 * Owns the optional browser-facing server that ships with the desktop app. The
 * server itself lives in web/server.js and shares this process's feature
 * registry, so the web build is the same app with a different shell.
 *
 * Settings → Web app drives this module through window.ultron.web:
 *   info(), update({ enabled, port, allowRemote, password }), start(), stop(),
 *   restart().
 */
const { createWebServer } = require('../../web/server');

const DEFAULTS = {
  enabled: false,
  port: 4790,
  host: '127.0.0.1',
  allowRemote: false,
  passwordSet: false,
};
const PASSWORD_KEY = 'web:password';

function createWebHost(ctx, loadResult) {
  const store = ctx.store('web');
  let config = { ...DEFAULTS, ...(store.get('config', {}) || {}) };
  let instance = null;
  let lastError = '';
  let starting = null;

  function password() {
    try { return ctx.keys.load(PASSWORD_KEY) || ''; } catch { return ''; }
  }

  function persist() {
    // The password itself lives in the encrypted key store, never in web.json.
    const { password: _ignored, ...safe } = config;
    store.set('config', safe);
  }

  function effectiveConfig(overrides = {}) {
    const next = { ...config, ...overrides };
    return {
      enabled: next.enabled === true,
      port: Number(next.port) || DEFAULTS.port,
      allowRemote: next.allowRemote === true,
      host: next.allowRemote === true ? '0.0.0.0' : '127.0.0.1',
      password: password(),
    };
  }

  function createInstance() {
    const effective = effectiveConfig();
    return createWebServer({
      ctx,
      loadResult,
      host: effective.host,
      port: effective.port,
      allowRemote: effective.allowRemote,
      password: effective.password,
      quiet: true,
    });
  }

  function info() {
    const running = Boolean(instance && instance.running);
    const live = running ? instance.info() : null;
    return {
      enabled: config.enabled === true,
      running,
      host: running ? live.host : effectiveConfig().host,
      port: running ? live.port : Number(config.port) || DEFAULTS.port,
      urls: running ? live.urls : [],
      url: running && live.urls.length ? live.urls[0] : '',
      allowRemote: config.allowRemote === true,
      passwordSet: Boolean(password()),
      features: live ? live.features : (loadResult ? loadResult.count : 0),
      expected: live ? live.expected : (loadResult ? loadResult.expected : 0),
      startedAt: live ? live.startedAt : null,
      error: lastError,
    };
  }

  async function start(overrides = {}) {
    if (instance && instance.running) return info();
    if (starting) return starting;
    lastError = '';
    starting = (async () => {
      if (overrides && Object.keys(overrides).length) await applyConfig(overrides, { restart: false });
      try {
        instance = createInstance();
        await instance.start();
        return info();
      } catch (error) {
        lastError = error.message;
        instance = null;
        throw error;
      } finally {
        starting = null;
      }
    })();
    return starting;
  }

  async function stop() {
    if (!instance) return info();
    const current = instance;
    instance = null;
    try { await current.stop(); } catch {}
    await current.dispose().catch(() => {});
    return info();
  }

  async function restart() {
    await stop();
    if (config.enabled !== false) return start();
    return info();
  }

  async function applyConfig(changes = {}, options = {}) {
    const before = { ...config };
    if (Object.prototype.hasOwnProperty.call(changes, 'password')) {
      const value = String(changes.password == null ? '' : changes.password);
      try {
        if (value) ctx.keys.save(PASSWORD_KEY, value);
        else ctx.keys.remove(PASSWORD_KEY);
      } catch (error) {
        throw new Error(`Could not store the web password: ${error.message}`);
      }
      config.passwordSet = Boolean(value);
    }
    if (Object.prototype.hasOwnProperty.call(changes, 'enabled')) config.enabled = changes.enabled === true;
    if (Object.prototype.hasOwnProperty.call(changes, 'allowRemote')) config.allowRemote = changes.allowRemote === true;
    if (Object.prototype.hasOwnProperty.call(changes, 'port')) {
      const port = Number(changes.port);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        throw new Error('Choose a port between 1024 and 65535');
      }
      config.port = port;
    }
    if (config.allowRemote && !password()) {
      config = before;
      throw new Error('Set a password before allowing access from other devices');
    }
    persist();

    const requiresRestart = instance && instance.running && (
      before.port !== config.port ||
      before.allowRemote !== config.allowRemote
    );
    if (requiresRestart || options.restart === true && instance) {
      await stop();
      if (config.enabled) await start();
    }
    return info();
  }

  async function update(changes = {}) {
    const wasEnabled = config.enabled;
    const result = await applyConfig(changes, { restart: true });
    if (config.enabled && !wasEnabled && !(instance && instance.running)) await start();
    if (!config.enabled && instance) await stop();
    return info();
  }

  return {
    info,
    update,
    start,
    stop,
    restart,
    startIfEnabled: async () => {
      if (config.enabled) {
        try { await start(); } catch (error) {
          lastError = error.message;
          ctx.log('warn', `web app failed to start: ${error.message}`);
        }
      }
      return info();
    },
  };
}

module.exports = { createWebHost };
