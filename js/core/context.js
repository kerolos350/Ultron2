'use strict';
/* Ultron runtime context shared by Electron main, the CLI and the verification bot. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const EventEmitter = require('events');
const { createStore } = require('./store');
const { createSandbox } = require('./sandbox');
const { createLogger } = require('./logger');
const util = require('./util');
const keys = require('./keys');

function createContext(options = {}) {
  const root = path.resolve(options.root || process.env.ULTRON_ROOT || process.cwd());
  const dataDir = path.resolve(options.dataDir || process.env.ULTRON_DATA || path.join(os.homedir(), '.ultron'));
  fs.mkdirSync(dataDir, { recursive: true });

  const bus = new EventEmitter();
  bus.setMaxListeners(200);

  // Structured logger with rotating file output under ~/.ultron/logs/
  const logger = createLogger({
    dataDir,
    level: options.logLevel || 'info',
    quiet: options.quiet === true,
    writeToFile: options.writeToFile !== false,
  });

  const ctx = {
    root,
    // `root` is the folder the file tools read and write in. It starts at the
    // application directory, but the desktop UI repoints it at the active
    // project folder through setWorkspace(). `appRoot` always stays on the
    // installed application, so features that load their own assets keep working.
    appRoot: root,
    dataDir,
    version: options.version || '1.0.0',
    startedAt: Date.now(),
    mode: 'interactive',
    features: new Map(),
    sandbox: createSandbox(root, { extraRoots: [dataDir, os.tmpdir()] }),
    util,
    store(name) {
      return createStore(dataDir, name);
    },
    // Repoint the sandbox (and default working directory) at a project folder so
    // model-written files land inside the project rather than the app directory.
    setWorkspace(dir) {
      const target = path.resolve(String(dir || ''));
      if (!String(dir || '').trim()) throw new Error('A folder path is required');
      const stat = fs.statSync(target); // throws ENOENT when the folder is missing
      if (!stat.isDirectory()) throw new Error(`Not a folder: ${target}`);
      ctx.root = target;
      ctx.sandbox = createSandbox(target, { extraRoots: [dataDir, os.tmpdir(), ...ctx.extraRoots] });
      ctx.events.emit('workspace:changed', { root: target });
      return target;
    },
    // Extra folders granted to the sandbox without changing the working
    // directory (the `/add-dir` command). Kept across setWorkspace calls.
    extraRoots: [],
    addAllowedRoot(dir) {
      const target = ctx.sandbox.addRoot(dir);
      if (!ctx.extraRoots.includes(target)) ctx.extraRoots.push(target);
      ctx.events.emit('workspace:rootAdded', { root: target });
      return target;
    },
    keys: keys.createKeyStore(dataDir, options.safeStorage || null),
    events: {
      on(type, fn) {
        bus.on(type, fn);
        return () => bus.off(type, fn);
      },
      once(type, fn) {
        bus.once(type, fn);
      },
      emit(type, payload) {
        bus.emit(type, payload);
        bus.emit('*', { type, payload, at: Date.now() });
      },
    },
    onEvent(fn) {
      return ctx.events.on('*', fn);
    },
    emit(type, payload) {
      ctx.events.emit(type, payload);
    },
    log(level, message, extra) {
      const entry = { at: new Date().toISOString(), level, message, ...(extra || {}) };
      ctx.logs.push(entry);
      if (ctx.logs.length > 1000) ctx.logs.shift();
      // Write to the rotating structured log file as well as the in-memory ring buffer.
      logger[level](message, extra);
      if (!options.quiet) {
        const line = `[ultron:${level}] ${message}`;
        if (level === 'error') console.error(line);
        else console.log(line);
      }
      ctx.events.emit('log', entry);
      return entry;
    },
    logs: [],
    register(feature) {
      const id = String(feature.id || '').toUpperCase();
      if (!/^F\d{3}$/.test(id)) throw new Error(`Invalid feature id: ${feature.id}`);
      if (ctx.features.has(id)) throw new Error(`Duplicate feature id: ${id}`);
      Object.defineProperty(feature, 'id', { value: id, enumerable: true, configurable: false });
      ctx.features.set(id, feature);
      return feature;
    },
    async invoke(id, action, args = {}) {
      const feature = ctx.features.get(String(id).toUpperCase());
      if (!feature) throw new Error(`Unknown feature ${id}`);
      const fn = feature.actions && feature.actions[action];
      if (typeof fn !== 'function') throw new Error(`Unknown action ${id}.${action}`);
      const started = Date.now();
      try {
        const result = await fn(ctx, args || {});
        ctx.events.emit('action', { feature: feature.id, action, ms: Date.now() - started, ok: true });
        return result;
      } catch (error) {
        ctx.events.emit('action', { feature: feature.id, action, ms: Date.now() - started, ok: false, error: error.message });
        throw error;
      }
    },
    settings() {
      return ctx.store('settings');
    },
    state() {
      return ctx.store('state');
    },
    sessionsDir() {
      const dir = path.join(dataDir, 'sessions');
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    },
    checkpointsDir() {
      const dir = path.join(dataDir, 'checkpoints');
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    },
    async close() {
      bus.removeAllListeners();
    },
  };

  return ctx;
}

module.exports = { createContext };