'use strict';
/* Ultron — health check.
 *
 * A small HTTP endpoint that reports the app's health: whether features are
 * loaded, whether providers have keys, whether the sandbox is writable, and
 * the version/platform. Intended for companies running Ultron on fleets of
 * machines who want a simple /health endpoint for monitoring.
 *
 * The server binds to 127.0.0.1 by default and only opens to the LAN when
 * explicitly enabled in Settings.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

function createHealthCheck(ctx, options = {}) {
  const port = Number(options.port || 4770);
  const host = options.host || '127.0.0.1';
  let server = null;
  let enabled = false;

  function providerHealth() {
    const results = [];
    for (const [id, feature] of ctx.features.entries()) {
      if (id === 'F066' && feature.actions && typeof feature.actions.listProviders === 'function') {
        try {
          const res = feature.actions.listProviders(ctx);
          for (const p of (res.providers || [])) {
            results.push({ provider: p.id, hasKey: Boolean(p.hasKey), models: (p.models || []).length });
          }
        } catch (error) {
          results.push({ provider: 'F066', error: error.message });
        }
      }
    }
    return results;
  }

  function sandboxHealth() {
    try {
      const probe = path.join(ctx.root, `.ultron-health-${process.pid}-${Date.now()}.tmp`);
      ctx.sandbox.assertWritable(probe);
      fs.writeFileSync(probe, 'ok', { flag: 'wx', mode: 0o600 });
      fs.unlinkSync(probe);
      return { ok: true, writable: true, root: ctx.root };
    } catch (error) {
      return { ok: false, writable: false, error: error.message };
    }
  }

  function snapshot() {
    return {
      ok: ctx.features.size > 0,
      version: ctx.version,
      platform: process.platform,
      arch: process.arch,
      pid: process.pid,
      uptime: process.uptime(),
      featuresLoaded: ctx.features.size,
      root: ctx.root,
      dataDir: ctx.dataDir,
      providers: providerHealth(),
      sandbox: sandboxHealth(),
      at: new Date().toISOString(),
    };
  }

  function handler(req, res) {
    const url = new URL(req.url || '/', `http://${host}:${port}`);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-cache');

    if (url.pathname === '/health' || url.pathname === '/') {
      const status = snapshot();
      res.writeHead(status.ok ? 200 : 503);
      res.end(JSON.stringify(status));
    } else if (url.pathname === '/ready') {
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true, at: new Date().toISOString() }));
    } else {
      res.writeHead(404);
      res.end(JSON.stringify({ ok: false, error: 'not found' }));
    }
  }

  function start() {
    if (server && server.listening) return Promise.resolve({ ok: true, alreadyRunning: true, port, host });
    if (server) return Promise.resolve({ ok: false, detail: 'server is starting' });
    server = http.createServer(handler);
    return new Promise((resolve) => {
      server.listen(port, host, () => {
        enabled = true;
        resolve({ ok: true, port, host });
      });
      server.on('error', (error) => {
        enabled = false;
        server = null;
        resolve({ ok: false, error: error.message });
      });
    });
  }

  function stop() {
    if (!server) return Promise.resolve({ ok: false, detail: 'not running' });
    if (!server.listening) {
      server.close();
      server = null;
      enabled = false;
      return Promise.resolve({ ok: true });
    }
    return new Promise((resolve) => {
      server.close(() => {
        server = null;
        enabled = false;
        resolve({ ok: true });
      });
    });
  }

  function info() {
    const summary = snapshot();
    const { ok, ...details } = summary;
    return {
      available: true,
      enabled,
      port,
      host,
      url: `http://${host}:${port}`,
      ...details,
    };
  }

  return {
    id: 'HEALTH-CHECK',
    name: 'Health check',
    start,
    stop,
    info,
  };
}

module.exports = { createHealthCheck };
