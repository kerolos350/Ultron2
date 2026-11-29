'use strict';
/* Ultron — web server.
 *
 * Serves the desktop shell (index.html + css/js/assets) to a normal browser and
 * exposes the very same feature registry over JSON, so the web app is not a
 * reimplementation: every click runs the same js/features/FNNN-*.js module the Electron
 * build uses. UI events (usage, notifications, session saves) travel over
 * `/api/events` as server-sent events.
 *
 * Two entry points share one implementation:
 *   - `node web/server.js [--port 4790]` for a standalone site.
 *   - `createWebServer({ ctx })` from js/web-host.js, so the desktop app can
 *     start and stop it from Settings → Web app.
 *
 * Security model:
 *   - binds to 127.0.0.1 by default; a non-loopback bind requires allowRemote
 *     and a password, because every tool runs on this machine.
 *   - the served index.html carries a per-run CSRF token; every /api call must
 *     present it. The SSE endpoint accepts it as `?token=` because EventSource
 *     cannot set headers.
 *   - static files are restricted to the shell assets, and /api/file can only
 *     read inside the active workspace (or the app directory for assets).
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const { createContext } = require('../js/core/context');
const registry = require('../js/app/registry');
const { createMemoryStore } = require('../js/core/memory-store');
const { probeProvider, probeBuiltin } = require('../js/core/provider-probe');
const { defaultProjectFolder } = require('../js/core/paths');

const ROOT = path.resolve(__dirname, '..');
const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '::1'];
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wasm': 'application/wasm',
};

function parseArgs(argv) {
  const options = {
    host: process.env.ULTRON_WEB_HOST || '127.0.0.1',
    port: Number(process.env.ULTRON_WEB_PORT || 4790),
    password: process.env.ULTRON_WEB_PASSWORD || '',
    allowRemote: process.env.ULTRON_WEB_ALLOW_REMOTE === '1',
    workspace: process.env.ULTRON_WORKSPACE || '',
    quiet: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--host' && argv[i + 1]) options.host = argv[++i];
    else if (arg.startsWith('--host=')) options.host = arg.slice(7);
    else if (arg === '--port' && argv[i + 1]) options.port = Number(argv[++i]);
    else if (arg.startsWith('--port=')) options.port = Number(arg.slice(7));
    else if (arg === '--password' && argv[i + 1]) options.password = argv[++i];
    else if (arg.startsWith('--password=')) options.password = arg.slice(11);
    else if (arg === '--workspace' && argv[i + 1]) options.workspace = argv[++i];
    else if (arg.startsWith('--workspace=')) options.workspace = arg.slice(12);
    else if (arg === '--allow-remote') options.allowRemote = true;
    else if (arg === '--quiet') options.quiet = true;
  }
  return options;
}

function validateOptions(options) {
  const loopback = LOOPBACK_HOSTS.includes(options.host);
  if (!loopback && !options.allowRemote) {
    return 'Refusing to listen on a non-loopback address without allowRemote (--allow-remote).';
  }
  if (!loopback && !options.password) {
    return 'A non-loopback bind requires a password (ULTRON_WEB_PASSWORD or --password).';
  }
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    return `Invalid port: ${options.port}`;
  }
  return '';
}

function networkUrls(host, port) {
  if (!LOOPBACK_HOSTS.includes(host)) {
    if (host !== '0.0.0.0' && host !== '::') return [`http://${host}:${port}/`];
    const urls = [];
    for (const entries of Object.values(os.networkInterfaces())) {
      for (const entry of entries || []) {
        if (entry.family === 'IPv4' && !entry.internal) urls.push(`http://${entry.address}:${port}/`);
      }
    }
    return urls.length ? urls : [`http://127.0.0.1:${port}/`];
  }
  return [`http://${host === 'localhost' ? 'localhost' : '127.0.0.1'}:${port}/`];
}

function createWebServer(options = {}) {
  const config = {
    host: options.host || '127.0.0.1',
    port: Number(options.port || 4790),
    password: String(options.password || ''),
    allowRemote: Boolean(options.allowRemote),
    quiet: Boolean(options.quiet),
  };
  const problem = validateOptions(config);
  if (problem) throw new Error(problem);

  const loopback = LOOPBACK_HOSTS.includes(config.host);
  const ownsContext = !options.ctx;
  const ctx = options.ctx || createContext({
    root: ROOT,
    dataDir: options.dataDir || process.env.ULTRON_DATA || path.join(os.homedir(), '.ultron'),
    version: options.version || require('../package.json').version,
    quiet: config.quiet,
  });
  const loadResult = options.loadResult || registry.load(ctx);
  const memoryStore = createMemoryStore(ctx.dataDir);
  const token = options.token || crypto.randomBytes(24).toString('base64url');
  const appRoot = options.root || ROOT;

  // Standalone hosting can start in a project folder (Docker uses /workspace).
  // A context supplied by the desktop app keeps its own workspace.
  if (!options.ctx) {
    const workspace = options.workspace || process.env.ULTRON_WORKSPACE;
    if (workspace) {
      try {
        ctx.setWorkspace(workspace);
      } catch (error) {
        if (!config.quiet) console.warn(`[ultron:web] workspace ignored: ${error.message}`);
      }
    }
  }

  if (loadResult.failed && loadResult.failed.length && !config.quiet) {
    console.warn(`[ultron:web] ${loadResult.failed.length} feature module(s) failed to load:`);
    for (const failure of loadResult.failed) console.warn(`  - ${failure.file}: ${failure.error}`);
  }

  /* ---------------------------------------------------------------- helpers */

  function sendJson(res, status, value) {
    const body = JSON.stringify(value);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
    });
    res.end(body);
  }

  function readBody(req, limit = 50 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > limit) {
          reject(Object.assign(new Error('Request body is too large'), { statusCode: 413 }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(Object.assign(new Error('Request body must be JSON'), { statusCode: 400 }));
        }
      });
      req.on('error', reject);
    });
  }

  function timingSafeEqual(a, b) {
    const left = Buffer.from(String(a));
    const right = Buffer.from(String(b));
    if (left.length !== right.length) return false;
    return crypto.timingSafeEqual(left, right);
  }

  function checkPassword(req) {
    if (!config.password) return true;
    const header = String(req.headers.authorization || '');
    if (!header.startsWith('Basic ')) return false;
    let decoded = '';
    try { decoded = Buffer.from(header.slice(6), 'base64').toString('utf8'); } catch { return false; }
    const index = decoded.indexOf(':');
    const supplied = index === -1 ? '' : decoded.slice(index + 1);
    return timingSafeEqual(supplied, config.password);
  }

  function checkToken(req, url) {
    const header = String(req.headers['x-ultron-token'] || '');
    const query = String((url && url.searchParams.get('token')) || '');
    return timingSafeEqual(header || query, token);
  }

  function checkHost(req) {
    if (!loopback) return true;
    const host = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
    return !host || host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  }

  /* ------------------------------------------------------------ mobile bridge (standalone) */

  // Bridge state shared with the paired Ultron mobile app.
  // Lets mobile connect to a standalone web server (no desktop needed).
  let bridgeDeviceToken = null;
  let pairingCode = null;
  let pairingExpiresAt = 0;
  const pairAttempts = new Map();
  const devices = new Map();
  let activeRun = null;
  const BRIDGE_VERSION = '1';
  const PAIR_TTL_MS = 5 * 60 * 1000;

  function rotatePairingCode() {
    pairingCode = crypto.randomInt(100000, 999999).toString();
    pairingExpiresAt = Date.now() + PAIR_TTL_MS;
    return pairingCode;
  }

  function pairingValid(code) {
    if (!pairingCode || Date.now() > pairingExpiresAt) return false;
    return String(code || '').replace(/\D/g, '') === pairingCode;
  }

  function issueDeviceToken(deviceName) {
    const t = crypto.randomBytes(24).toString('base64url');
    devices.set(t, { name: deviceName || 'Ultron mobile', at: Date.now() });
    return t;
  }

  function validateBearerToken(req) {
    const header = String(req.headers.authorization || '');
    if (!header.startsWith('Bearer ')) return false;
    const t = header.slice(7);
    return devices.has(t) || t === bridgeDeviceToken;
  }

  async function bridgeInfo() {
    // Ensure a pairing code exists so mobile can pair with this server.
    if (!pairingCode || Date.now() > pairingExpiresAt) rotatePairingCode();
    const settings = ctx.settings();
    let sessions = 0;
    try {
      if (ctx.features.has('F055')) {
        const s = await ctx.invoke('F055', 'listSessions', {});
        sessions = s && s.count ? s.count : 0;
      }
    } catch {}
    return {
      ok: true,
      app: 'Ultron',
      bridge: BRIDGE_VERSION,
      version: ctx.version,
      hostname: os.hostname(),
      platform: process.platform,
      workspace: ctx.root,
      pairingCode,
      pairingExpiresAt: new Date(pairingExpiresAt).toISOString(),
      features: ctx.features ? ctx.features.size : loadResult.count,
      sessions,
      toolPolicy: 'inherit',
      settings: {
        model: settings.get('model', 'ultron-local'),
        mode: settings.get('mode', 'ask'),
        sandbox: settings.get('sandbox', 'workspace'),
        agent: settings.get('agent', 'build'),
      },
    };
  }

  function cors(res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Ultron-Token');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  }

  async function runBridgeTurn(body, emit) {
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const model = String(body.model || '');
    const save = body.save !== false;
    const sessionId = body.sessionId || undefined;

    if (!model) throw new Error('A model is required. Pick one in Settings → Models.');

    // Build the system prompt via F008 if available.
    let systemPrompt = '';
    try {
      if (ctx.features.has('F008')) {
        const built = await ctx.invoke('F008', 'buildSystemPrompt', {
          mode: 'direct',
          memory: [],
        });
        systemPrompt = typeof built === 'string' ? built : (built.prompt || '');
      }
    } catch {}
    if (!systemPrompt) {
      systemPrompt = 'You are Ultron, a capable, direct assistant running inside the Ultron web server.';
    }

    emit('start', { mode: 'web', model, tools: [], policy: 'inherit' });

    // Run the agent loop via F001.
    const result = await ctx.invoke('F001', 'runTurn', {
      messages,
      model,
      system: systemPrompt,
      stream: true,
    });

    // Extract content from the last assistant message.
    const assistantMessages = result.messages.filter((m) => m.role === 'assistant');
    const content = assistantMessages.length > 0 ? String(assistantMessages[assistantMessages.length - 1].content || '') : '';

    // Save the session via F055.
    let saved = null;
    if (save && ctx.features.has('F055')) {
      try {
        saved = await ctx.invoke('F055', 'saveSession', {
          id: sessionId,
          title: (messages[messages.length - 1] && messages[messages.length - 1].content) || 'New chat',
          messages,
          model,
        });
      } catch {}
    }

    const turns = result.turns || 0;
    const usage = result.usage || { inputTokens: 0, outputTokens: 0 };

    emit('done', {
      ok: true,
      content,
      usage,
      saved,
      turns,
      model,
      transcript: result.transcript || [],
    });

    return {
      ok: true,
      content,
      usage,
      saved,
      turns,
      model,
      transcript: result.transcript || [],
    };
  }

  function securityHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  }

  function inside(base, target) {
    const resolved = path.resolve(target);
    const root = path.resolve(base);
    return resolved === root || resolved.startsWith(root + path.sep);
  }

  /* Only the shell is public. Feature code, docs, tools and the server itself
   * are not addressable as static files. */
  function staticPath(pathname) {
    if (pathname === '/' || pathname === '/index.html') return path.join(appRoot, 'index.html');
    if (pathname === '/favicon.ico') return path.join(appRoot, 'assets', 'Ultron.png');
    if (/^\/(js|css|assets|lang)\//.test(pathname)) {
      const resolved = path.resolve(appRoot, `.${pathname}`);
      if (!inside(appRoot, resolved)) return null;
      if (/^\/js\/(core|features)\//.test(pathname)) return null;
      if (/^\/js\/app\/(?!web-adapter\.js)/.test(pathname)) return null;
      if (/^\/js\/(preload|main|remote-bridge|web-host|registry)\.js$/.test(pathname)) return null;
      return resolved;
    }
    return null;
  }

  function injectToken(html) {
    const tag = `<script>window.__ULTRON_WEB__=${JSON.stringify({ token, version: ctx.version, platform: process.platform })};</script>`;
    if (html.includes('<head>')) return html.replace('<head>', `<head>\n  ${tag}`);
    return tag + html;
  }

  async function serveStatic(req, res, pathname) {
    const file = staticPath(pathname);
    if (!file) return false;
    let stat;
    try { stat = fs.statSync(file); } catch { return false; }
    if (!stat.isFile()) return false;
    let body = fs.readFileSync(file);
    if (file === path.join(appRoot, 'index.html')) body = Buffer.from(injectToken(body.toString('utf8')));
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': file.endsWith('index.html') ? 'no-store' : 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  }

  function publicManifest() {
    return {
      ok: true,
      value: {
        features: registry.manifest(ctx),
        loaded: loadResult.count,
        expected: loadResult.expected,
        failures: loadResult.failed,
        version: ctx.version,
        platform: process.platform,
        mode: 'web',
        root: ctx.root,
        dataDir: ctx.dataDir,
      },
    };
  }

  /* -------------------------------------------------------------------- API */

  const routes = {
    'GET /api/health': async () => ({ status: 'ok', web: true, features: loadResult.count, version: ctx.version }),

    'GET /api/manifest': async () => publicManifest(),

    'POST /api/invoke': async (_req, _url, body) => {
      const id = String(body.id || '');
      const action = String(body.action || '');
      if (!/^F\d{3}$/i.test(id)) return { statusCode: 400, value: { ok: false, error: 'A feature id (F001) is required' } };
      if (!action) return { statusCode: 400, value: { ok: false, error: 'An action name is required' } };
      try {
        const value = await ctx.invoke(id, action, body.args || {});
        return { ok: true, value };
      } catch (error) {
        return { ok: false, error: error.message, feature: id, action };
      }
    },

    'GET /api/memory': async () => memoryStore.handle('get', {}),
    'POST /api/memory': async (_req, _url, body) => memoryStore.handle(body.action || 'get', body.args || body),

    'POST /api/provider-test': async (_req, _url, body) => probeProvider(ctx, body),
    'POST /api/builtin-provider-test': async (_req, _url, body) => probeBuiltin(ctx, body),

    // Mobile LAN bridge: mobile can pair with a standalone web server
    // (no desktop needed). Bridge routes use Bearer token auth instead of
    // Basic+X-Ultron-Token, so they are handled separately in handleApi.
    'GET /api/bridge': async () => bridgeInfo(),
    'POST /api/bridge': async (_req, _url, body) => {
      const action = String(body && body.action || 'info');
      if (action === 'info') return bridgeInfo();
      return { ok: false, error: `Unknown bridge action: ${action}` };
    },

    'GET /api/default-folder': async () => ({ ok: true, path: defaultProjectFolder() }),

    'POST /api/set-workspace': async (_req, _url, body) => {
      try {
        const resolved = ctx.setWorkspace(body.dir);
        return { ok: true, root: resolved };
      } catch (error) {
        return { ok: false, error: error.message };
      }
    },

    /* ------------------------------------------------------------ bridge routes */
    // These mirror the desktop LAN bridge so mobile can pair with a
    // standalone web server (no desktop app needed). Auth is Bearer token
    // (issued by /api/pair), checked in handleBridgeApi.

    'POST /api/pair': async (req, _url, body) => {
      const ip = (req.socket && req.socket.remoteAddress) || 'unknown';
      const attempt = pairAttempts.get(ip) || { count: 0, at: Date.now() };
      if (Date.now() - attempt.at > 60 * 1000) {
        attempt.count = 0;
        attempt.at = Date.now();
      }
      attempt.count++;
      pairAttempts.set(ip, attempt);
      if (attempt.count > 8) {
        return { statusCode: 429, value: { ok: false, error: 'Too many pairing attempts. Wait a minute.' } };
      }
      if (!pairingValid(body.code)) {
        return { statusCode: 401, value: { ok: false, error: 'That pairing code is wrong or has expired.' } };
      }
      const token = issueDeviceToken(body.device);
      rotatePairingCode();
      return {
        ok: true,
        token,
        desktop: {
          name: os.hostname(),
          version: ctx.version,
          platform: process.platform,
          workspace: ctx.root,
        },
      };
    },

    'GET /api/info': async () => bridgeInfo(),

    'GET /api/models': async (_req, url) => {
      try {
        const models = await ctx.invoke('F007', 'listModels', { refresh: url.searchParams.get('refresh') === '1' });
        return { ok: true, ...models };
      } catch (error) {
        return { statusCode: 500, value: { ok: false, error: error.message } };
      }
    },

    'GET /api/sessions': async () => {
      try {
        const sessions = await ctx.invoke('F055', 'listSessions', {});
        return { ok: true, ...sessions };
      } catch (error) {
        return { statusCode: 500, value: { ok: false, error: error.message } };
      }
    },

    'GET /api/sessions/id': async (req, url) => {
      const id = String(url.pathname.slice('/api/sessions/'.length));
      try {
        if (req.method === 'GET') {
          const session = await ctx.invoke('F055', 'resumeSession', { id });
          return { ok: true, ...session };
        }
        if (req.method === 'DELETE') {
          const removed = await ctx.invoke('F055', 'deleteSession', { id });
          return { ok: true, ...removed };
        }
      } catch (error) {
        return { statusCode: 500, value: { ok: false, error: error.message } };
      }
      return { statusCode: 405, value: { ok: false, error: 'Method not allowed' } };
    },

    'POST /api/chat': async (req, url, body, res) => {
      if (activeRun) {
        return { statusCode: 409, value: { ok: false, error: 'A turn is already running on this server.' } };
      }
      if (!body) body = {};
      const wantsStream = body.stream !== false && String(req.headers.accept || '').includes('text/event-stream');
      const controller = new AbortController();
      const runId = crypto.randomBytes(6).toString('hex');
      activeRun = { runId, controller, startedAt: Date.now() };
      req.on('close', () => {
        if (activeRun && activeRun.runId === runId) controller.abort();
      });

      if (!wantsStream) {
        try {
          const result = await runBridgeTurn(body, () => {});
          return { ok: true, ...result };
        } catch (error) {
          return { statusCode: error.statusCode || 500, value: { ok: false, error: error.message } };
        } finally {
          if (activeRun && activeRun.runId === runId) activeRun = null;
        }
      }

      cors(res);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(`retry: 3000\n\n`);
      res.write(`event: run\ndata: ${JSON.stringify({ runId })}\n\n`);
      const heartbeat = setInterval(() => {
        try { res.write(': keep-alive\n\n'); } catch {}
      }, 15000);
      const emit = (event, data) => {
        try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch {}
      };
      try {
        const result = await runBridgeTurn(body, emit);
        emit('done', result);
      } catch (error) {
        emit('error', { ok: false, error: error.message, cancelled: controller.signal.aborted });
      } finally {
        clearInterval(heartbeat);
        if (activeRun && activeRun.runId === runId) activeRun = null;
        try { res.end(); } catch {}
      }
      return { handled: true };
    },

    'POST /api/cancel': async () => {
      if (activeRun) {
        activeRun.controller.abort();
        return { ok: true, cancelled: activeRun.runId };
      }
      return { ok: true, cancelled: null };
    },

    'GET /api/file': async (_req, url, _body, res) => {
      const requested = String(url.searchParams.get('path') || '');
      if (!requested) return { statusCode: 400, value: { ok: false, error: 'A path is required' } };
      const target = path.resolve(requested);
      if (!inside(ctx.root, target) && !inside(ctx.appRoot, target)) {
        return { statusCode: 403, value: { ok: false, error: 'Only files inside the workspace can be read' } };
      }
      let stat;
      try { stat = fs.statSync(target); } catch { return { statusCode: 404, value: { ok: false, error: 'File not found' } }; }
      if (!stat.isFile()) return { statusCode: 400, value: { ok: false, error: 'Not a file' } };
      if (stat.size > 64 * 1024 * 1024) return { statusCode: 413, value: { ok: false, error: 'File is larger than 64 MB' } };
      const data = fs.readFileSync(target);
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
        'Content-Length': data.length,
        'Cache-Control': 'no-store',
        'Content-Disposition': `inline; filename="${path.basename(target).replace(/["\\]/g, '_')}"`,
      });
      res.end(data);
      return { handled: true };
    },
  };

  async function handleApi(req, res, url) {
    const key = `${req.method} ${url.pathname}`;
    const pathname = url.pathname;

    /* ------------------------------------------------------------ public routes */
    // /api/health requires the web token (existing security model).
    // /api/pair and /api/bridge are public: pair is how you get a token,
    // bridge returns pairing info so mobile can connect before pairing.
    if (key === 'POST /api/pair') {
      let body = {};
      try { body = await readBody(req); } catch (error) {
        return sendJson(res, error.statusCode || 400, { ok: false, error: error.message });
      }
      try {
        const result = await routes['POST /api/pair'](req, url, body, res);
        if (result && result.statusCode) return sendJson(res, result.statusCode, result.value);
        return sendJson(res, 200, result);
      } catch (error) {
        ctx.log('error', 'web POST /api/pair: ' + error.message);
        return sendJson(res, 500, { ok: false, error: error.message });
      }
    }
    if (key === 'GET /api/bridge') {
      try {
        const result = await routes['GET /api/bridge'](req, url, {}, res);
        if (result && result.statusCode) return sendJson(res, result.statusCode, result.value);
        return sendJson(res, 200, result);
      } catch (error) {
        ctx.log('error', 'web GET /api/bridge: ' + error.message);
        return sendJson(res, 500, { ok: false, error: error.message });
      }
    }

    /* ------------------------------------------------------------ bridge routes */
    // Mobile LAN bridge: Bearer token auth (issued by /api/pair).
    const BRIDGE_ROUTES = new Set([
      'GET /api/info', 'GET /api/models', 'GET /api/sessions',
      'GET /api/sessions/', 'DELETE /api/sessions/', 'POST /api/chat', 'POST /api/cancel',
    ]);
    const isBridge = BRIDGE_ROUTES.has(key) || key.startsWith('GET /api/sessions/') || key.startsWith('DELETE /api/sessions/');

    if (isBridge) {
      if (!validateBearerToken(req)) {
        return sendJson(res, 401, { ok: false, error: 'Pair this device first.' });
      }
      let body = {};
      if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
        try {
          body = await readBody(req);
        } catch (error) {
          return sendJson(res, error.statusCode || 400, { ok: false, error: error.message });
        }
      }
      // Match /api/sessions/{id} for GET and DELETE.
      const sessionMatch = /^\/api\/sessions\/([^\/]+)$/.exec(pathname);
      if (sessionMatch) {
        const id = decodeURIComponent(sessionMatch[1]);
        const sessionRoute = routes['GET /api/sessions/id'] || routes['DELETE /api/sessions/id'];
        if (!sessionRoute) return sendJson(res, 404, { ok: false, error: 'Unknown API route' });
        url.pathname = `/api/sessions/${id}`;
        try {
          const result = await sessionRoute(req, url, body, res);
          if (result && result.handled) return;
          if (result && result.statusCode) return sendJson(res, result.statusCode, result.value);
          return sendJson(res, 200, result);
        } catch (error) {
          ctx.log('error', `web ${key}: ${error.message}`);
          return sendJson(res, 500, { ok: false, error: error.message });
        }
      }
      const route = routes[key];
      if (!route) return sendJson(res, 404, { ok: false, error: `Unknown API route: ${key}` });
      try {
        const result = await route(req, url, body, res);
        if (result && result.handled) return;
        if (result && result.statusCode) return sendJson(res, result.statusCode, result.value);
        return sendJson(res, 200, result);
      } catch (error) {
        ctx.log('error', `web ${key}: ${error.message}`);
        return sendJson(res, 500, { ok: false, error: error.message });
      }
    }

    /* ------------------------------------------------------------ regular routes */
    if (!checkHost(req)) return sendJson(res, 403, { ok: false, error: 'Unexpected Host header' });
    if (!checkPassword(req)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Ultron Web", charset="UTF-8"', 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Authentication required');
    }
    if (!checkToken(req, url)) return sendJson(res, 401, { ok: false, error: 'Session token missing or invalid — reload the page' });

    const route = routes[key];
    if (!route) return sendJson(res, 404, { ok: false, error: `Unknown API route: ${key}` });

    let body = {};
    if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
      try {
        body = await readBody(req);
      } catch (error) {
        return sendJson(res, error.statusCode || 400, { ok: false, error: error.message });
      }
    }
    try {
      const result = await route(req, url, body, res);
      if (result && result.handled) return;
      if (result && result.statusCode) return sendJson(res, result.statusCode, result.value);
      return sendJson(res, 200, result);
    } catch (error) {
      ctx.log('error', `web ${key}: ${error.message}`);
      return sendJson(res, 500, { ok: false, error: error.message });
    }
  }

  /* -------------------------------------------------------------------- SSE */

  function handleEvents(req, res, url) {
    if (!checkToken(req, url)) return sendJson(res, 401, { ok: false, error: 'Invalid token' });
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(': connected\n\n');
    if (res.flushHeaders) res.flushHeaders();

    const unsubscribe = ctx.onEvent((message) => {
      try {
        res.write(`data: ${JSON.stringify(message)}\n\n`);
      } catch {}
    });
    const heartbeat = setInterval(() => {
      try { res.write(': ping\n\n'); } catch {}
    }, 25000);
    if (heartbeat.unref) heartbeat.unref();

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  }

  /* ----------------------------------------------------------------- server */

  const server = http.createServer(async (req, res) => {
    securityHeaders(res);
    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    } catch {
      return sendJson(res, 400, { ok: false, error: 'Malformed request URL' });
    }
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === '/api/events') return handleEvents(req, res, url);
    if (pathname.startsWith('/api/')) return handleApi(req, res, url);

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJson(res, 405, { ok: false, error: 'Only GET is supported for the shell' });
    }
    if (await serveStatic(req, res, pathname)) return;
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });

  // Agent turns can take minutes: no idle timeout on the API.
  server.requestTimeout = 0;
  server.timeout = 0;
  server.headersTimeout = 65000;
  server.keepAliveTimeout = 72000;

  let running = false;
  let startedAt = null;

  function info() {
    return {
      running,
      host: config.host,
      port: config.port,
      loopback,
      passwordProtected: Boolean(config.password),
      urls: running ? networkUrls(config.host, config.port) : networkUrls(config.host, config.port),
      startedAt,
      workspace: ctx.root,
      features: loadResult.count,
      expected: loadResult.expected,
      version: ctx.version,
    };
  }

  function start() {
    if (running) return Promise.resolve(info());
    return new Promise((resolve, reject) => {
      const onError = (error) => {
        server.off('listening', onListening);
        if (error.code === 'EADDRINUSE') {
          reject(new Error(`Port ${config.port} is already in use. Choose another port.`));
        } else {
          reject(error);
        }
      };
      const onListening = () => {
        server.off('error', onError);
        running = true;
        startedAt = new Date().toISOString();
        resolve(info());
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(config.port, config.host);
    });
  }

  function stop() {
    if (!running) return Promise.resolve(info());
    return new Promise((resolve) => {
      running = false;
      startedAt = null;
      server.close(() => resolve(info()));
      // Do not let a hung keep-alive connection block quitting.
      setTimeout(() => resolve(info()), 1500).unref?.();
    });
  }

  async function dispose() {
    await stop();
    if (ownsContext) {
      try { await ctx.close(); } catch {}
    }
  }

  return {
    server,
    ctx,
    token,
    config,
    info,
    start,
    stop,
    dispose,
    get running() { return running; },
  };
}

/* ---------------------------------------------------------------- CLI entry */

async function main() {
  const options = parseArgs(process.argv.slice(2));
  let web;
  try {
    web = createWebServer(options);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  try {
    const info = await web.start();
    console.log('');
    console.log('  Ultron web');
    for (const url of info.urls) console.log(`  ${url}`);
    console.log(`  ${info.features}/${info.expected} feature modules loaded · ${info.passwordProtected ? 'password protected' : 'loopback only'}`);
    console.log(`  workspace: ${web.ctx.root}`);
    console.log('');
    if (!info.loopback) console.log('  WARNING: this machine can read/write files and run commands for anyone who can reach this URL.');
    console.log('  Press Ctrl+C to stop.');
    console.log('');
  } catch (error) {
    console.error(`[ultron:web] ${error.message}`);
    process.exit(1);
  }

  const shutdown = async (signal) => {
    console.log(`\n[ultron:web] ${signal} — closing`);
    await web.dispose();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

if (require.main === module) main();

module.exports = { createWebServer, parseArgs, networkUrls, validateOptions, ROOT };
