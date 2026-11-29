#!/usr/bin/env node
'use strict';
/* Checks for the browser build: the web server factory and the desktop host.
 *
 * These exercise real HTTP requests against a loopback server with a temporary
 * data directory, so they cover the pieces tools/verify.js cannot reach (it
 * only loads js/features/FNNN-*.js feature modules).
 *
 * Usage: node tools/web-check.js
 */
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

const { createContext } = require('../js/core/context');
const { createWebServer } = require('../web/server');
const { createWebHost } = require('../js/app/web-host');

const ROOT = path.resolve(__dirname, '..');
let passed = 0;
const failures = [];

function check(name, fn) {
  try {
    const detail = fn();
    passed++;
    console.log(`PASS  ${name.padEnd(34)} ${detail || ''}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`FAIL  ${name.padEnd(34)} ${error.message}`);
  }
}

async function checkAsync(name, fn) {
  try {
    const detail = await fn();
    passed++;
    console.log(`PASS  ${name.padEnd(34)} ${detail || ''}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`FAIL  ${name.padEnd(34)} ${error.message}`);
  }
}

function assert(value, message) {
  if (!value) throw new Error(message);
}

function equal(actual, expected, message) {
  if (actual !== expected) throw new Error(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function request(url, options = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = http.request({
      hostname: target.hostname,
      port: target.port,
      path: target.pathname + target.search,
      method: options.method || 'GET',
      headers: options.headers || {},
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

function tokenHeaders(token) {
  return { 'X-Ultron-Token': token };
}

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-web-check-'));
  const ctx = createContext({ root: ROOT, dataDir, quiet: true, version: '1.0.0' });

  const port = await freePort();
  const token = 'test-token';
  const web = createWebServer({ ctx, host: '127.0.0.1', port, token, quiet: true });

  check('factory rejects remote without allowRemote', () => {
    let message = '';
    try {
      createWebServer({ ctx, host: '0.0.0.0', port, quiet: true });
    } catch (error) { message = error.message; }
    assert(/allowRemote/.test(message), `unexpected error: ${message}`);
    return 'allowRemote required';
  });

  check('factory rejects remote without password', () => {
    let message = '';
    try {
      createWebServer({ ctx, host: '0.0.0.0', port, allowRemote: true, quiet: true });
    } catch (error) { message = error.message; }
    assert(/password/i.test(message), `unexpected error: ${message}`);
    return 'password required';
  });

  check('factory rejects invalid ports', () => {
    let message = '';
    try { createWebServer({ ctx, host: '127.0.0.1', port: 70000, quiet: true }); } catch (error) { message = error.message; }
    assert(/port/i.test(message), `unexpected error: ${message}`);
    return 'port range enforced';
  });

  await checkAsync('server starts and reports info', async () => {
    const info = await web.start();
    assert(info.running, 'running flag');
    equal(info.port, port, 'port');
    equal(info.loopback, true, 'loopback');
    assert(info.urls.some((url) => url.includes(`:${port}/`)), 'url includes port');
    assert(info.features > 0, 'features loaded');
    return `${info.features}/${info.expected} features`;
  });

  await checkAsync('token guards the API', async () => {
    const base = `http://127.0.0.1:${port}`;
    const denied = await request(`${base}/api/health`);
    equal(denied.status, 401, 'missing token status');
    const allowed = await request(`${base}/api/health`, { headers: tokenHeaders(token) });
    equal(allowed.status, 200, 'token status');
    const payload = JSON.parse(allowed.body);
    assert(payload.web && payload.status === 'ok', 'health payload');
    return '401 without token, 200 with token';
  });

  await checkAsync('shell is served with a token', async () => {
    const base = `http://127.0.0.1:${port}`;
    const page = await request(`${base}/`);
    equal(page.status, 200, 'index status');
    assert(page.body.includes('window.__ULTRON_WEB__'), 'token injection');
    assert(page.body.includes(token), 'served token matches');
    assert(page.body.includes('web-adapter.js'), 'browser adapter is loaded');
    const css = await request(`${base}/css/layout.css`);
    equal(css.status, 200, 'css status');
    assert(css.headers['content-type'].includes('text/css'), 'css content type');
    return 'index + css';
  });

  await checkAsync('server files are not public', async () => {
    const base = `http://127.0.0.1:${port}`;
    for (const pathname of ['/web/server.js', '/js/app/web-host.js', '/js/core/context.js']) {
      const res = await request(`${base}${pathname}`);
      equal(res.status, 404, pathname);
    }
    return 'server internals blocked';
  });

  await checkAsync('manifest and invoke use the registry', async () => {
    const base = `http://127.0.0.1:${port}`;
    const manifest = JSON.parse((await request(`${base}/api/manifest`, { headers: tokenHeaders(token) })).body);
    assert(manifest.ok, 'manifest ok');
    assert(manifest.value.features.length > 0, 'manifest has features');
    assert(manifest.value.features.every((feature) => /^F\d{3}$/.test(feature.id)), 'feature ids');
    const invoked = await request(`${base}/api/invoke`, {
      method: 'POST',
      headers: { ...tokenHeaders(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'F001', action: 'nope', args: {} }),
    });
    const result = JSON.parse(invoked.body);
    equal(result.ok, false, 'unknown action reports an error');
    return `${manifest.value.features.length} features`;
  });

  await checkAsync('port conflicts fail clearly', async () => {
    const second = createWebServer({ ctx, host: '127.0.0.1', port, token: 'other', quiet: true });
    let message = '';
    try { await second.start(); } catch (error) { message = error.message; }
    await second.dispose();
    assert(/already in use/.test(message), `unexpected error: ${message}`);
    return 'EADDRINUSE translated';
  });

  await checkAsync('server stops', async () => {
    await web.stop();
    assert(!web.running, 'running flag cleared');
    let failed = false;
    try { await request(`http://127.0.0.1:${port}/api/health`, { headers: tokenHeaders(token) }); } catch { failed = true; }
    assert(failed, 'connection is refused after stop');
    return 'stopped';
  });

  await checkAsync('host persists settings and starts on demand', async () => {
    const hostPort = await freePort();
    const host = createWebHost(ctx, { count: 0, expected: 0, failed: [] });
    const initial = host.info();
    equal(initial.running, false, 'initially stopped');
    const updated = await host.update({ port: hostPort, enabled: true });
    equal(updated.running, true, 'starts when enabled');
    equal(updated.port, hostPort, 'port persisted');
    assert(updated.url.includes(`:${hostPort}/`), 'url uses the chosen port');
    equal(host.info().enabled, true, 'enabled persisted');

    await host.stop();
    equal(host.info().running, false, 'stop clears running');

    const restarted = await host.start();
    equal(restarted.running, true, 'manual start');
    await host.stop();
    return `port ${hostPort}`;
  });

  await checkAsync('host requires a password for LAN access', async () => {
    const host = createWebHost(ctx, { count: 0, expected: 0, failed: [] });
    let message = '';
    try { await host.update({ allowRemote: true }); } catch (error) { message = error.message; }
    assert(/password/i.test(message), `unexpected error: ${message}`);
    equal(host.info().allowRemote, false, 'remote stays off');

    await host.update({ password: 'correct horse battery staple' });
    equal(host.info().passwordSet, true, 'password stored');
    const lan = await host.update({ allowRemote: true, port: await freePort() });
    equal(lan.allowRemote, true, 'remote enabled after password');
    equal(lan.host, '0.0.0.0', 'binds all interfaces');
    await host.stop();
    return 'password gate enforced';
  });

  await checkAsync('host settings survive a new instance', async () => {
    const first = createWebHost(ctx, { count: 0, expected: 0, failed: [] });
    await first.update({ port: await freePort(), enabled: true });
    await first.stop();
    const second = createWebHost(ctx, { count: 0, expected: 0, failed: [] });
    const info = second.info();
    equal(info.enabled, true, 'enabled persisted');
    equal(info.passwordSet, true, 'password persisted in the key store');
    await second.update({ enabled: false });
    return 'config reloaded';
  });

  await checkAsync('workspace can be overridden', async () => {
    const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-web-ws-'));
    const ownDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-web-ws-data-'));
    const own = createWebServer({
      host: '127.0.0.1',
      port: await freePort(),
      quiet: true,
      dataDir: ownDataDir,
      workspace: wsDir,
    });
    const info = await own.start();
    equal(info.workspace, wsDir, 'workspace');
    await own.dispose();
    fs.rmSync(wsDir, { recursive: true, force: true });
    fs.rmSync(ownDataDir, { recursive: true, force: true });
    return path.basename(wsDir);
  });

  await checkAsync('dispose closes the owned context', async () => {
    const ownDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-web-check-own-'));
    const own = createWebServer({ host: '127.0.0.1', port: await freePort(), quiet: true, dataDir: ownDataDir });
    await own.dispose();
    assert(!own.running, 'server stopped');
    fs.rmSync(ownDataDir, { recursive: true, force: true });
    return 'owned context released';
  });

  console.log(`\nWeb build checks — ${passed}/${passed + failures.length} passed`);
  for (const failure of failures) console.log(`  ${failure.name}: ${failure.error.message}`);
  fs.rmSync(dataDir, { recursive: true, force: true });
  process.exitCode = failures.length ? 1 : 0;
  await ctx.close();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
