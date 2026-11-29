'use strict';
/* Ultron — remote bridge (shell code, not a feature module).
 *
 * A small LAN HTTP server that lets the paired Ultron mobile app talk to this
 * desktop instance: list models, read saved chats, and run a full agent turn
 * with the desktop's tools and workspace. Pairing is a short code shown in
 * Settings → Mobile; the resulting bearer token is stored in ~/.ultron/bridge.json.
 *
 * Security defaults:
 *   - token required for every /api route except health and pair
 *   - pairing codes expire after five minutes and are rate-limited per IP
 *   - tools are off unless the desktop user picks read-only or full
 *   - mutating tools still obey the desktop permission mode; `ask` is denied
 *     (there is no approval dialog on the phone), so Auto/Accept-edits/Bypass
 *     unlocks them.
 */
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BRIDGE_VERSION = 1;
const DEFAULT_PORT = 4780;
const PAIR_TTL_MS = 5 * 60 * 1000;
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const SSE_HEARTBEAT_MS = 15000;

const READ_TOOLS = new Set(['read', 'glob', 'grep', 'webfetch', 'websearch', 'todo']);
const ALL_TOOLS = new Set([
  'read', 'write', 'edit', 'multiedit', 'glob', 'grep', 'bash', 'patch', 'todo',
  'task', 'webfetch', 'websearch', 'notebook', 'notebookedit', 'skill', 'worktree', 'diagnostics',
]);
const TOOL_POLICIES = ['off', 'read-only', 'full'];

const TOOL_ROUTES = {
  read: ['F013', 'toolRead'],
  write: ['F014', 'toolWrite'],
  edit: ['F015', 'toolEdit'],
  multiedit: ['F016', 'toolMultiEdit'],
  glob: ['F017', 'toolGlob'],
  grep: ['F018', 'toolGrep'],
  bash: ['F019', 'toolBash'],
  patch: ['F063', 'toolPatch'],
  todo: ['F023', 'toolTodo'],
  task: ['F024', 'toolTask'],
  webfetch: ['F021', 'toolWebFetch'],
  websearch: ['F022', 'toolWebSearch'],
  notebook: ['F025', 'toolNotebookEdit'],
  notebookedit: ['F025', 'toolNotebookEdit'],
  skill: ['F031', 'toolSkill'],
  worktree: ['F032', 'toolWorktree'],
  diagnostics: ['F033', 'toolDiagnostics'],
};

const TOOL_SCHEMAS = {
  read: { path: 'string', limit: 'number' },
  write: { path: 'string', content: 'string' },
  edit: { path: 'string', oldString: 'string', newString: 'string' },
  glob: { pattern: 'string', path: 'string' },
  grep: { pattern: 'string', path: 'string' },
  bash: { command: 'string' },
  todo: { action: 'string', text: 'string' },
  task: { description: 'string' },
  webfetch: { url: 'string' },
  websearch: { query: 'string', maxResults: 'number' },
};

function toolSchemas(allowed) {
  return Object.entries(TOOL_SCHEMAS)
    .filter(([name]) => allowed.has(name))
    .map(([name, schema]) => ({
      name,
      description: name === 'websearch'
        ? 'Search the web for current information and return useful results.'
        : `Ultron ${name} tool`,
      parameters: {
        type: 'object',
        properties: Object.fromEntries(Object.entries(schema).map(([key, type]) => [key, { type }])),
        required: Object.keys(schema).filter((key) => ['query', 'command', 'url', 'path', 'pattern', 'description'].includes(key)),
      },
    }));
}

function createToken() {
  return crypto.randomBytes(32).toString('hex');
}

function createCode() {
  // Six digits, no leading-zero surprises for the user.
  return String(100000 + crypto.randomInt(900000));
}

function maskToken(token) {
  if (!token) return '';
  return `${token.slice(0, 6)}…${token.slice(-4)}`;
}

function bridgeFile(ctx) {
  return path.join(ctx.dataDir, 'bridge.json');
}

function readState(ctx) {
  const defaults = {
    enabled: true,
    port: DEFAULT_PORT,
    toolPolicy: 'read-only',
    token: null,
    createdAt: new Date().toISOString(),
    devices: [],
  };
  try {
    const parsed = JSON.parse(fs.readFileSync(bridgeFile(ctx), 'utf8'));
    return {
      ...defaults,
      ...parsed,
      toolPolicy: TOOL_POLICIES.includes(parsed.toolPolicy) ? parsed.toolPolicy : defaults.toolPolicy,
      devices: Array.isArray(parsed.devices) ? parsed.devices : [],
    };
  } catch {
    return { ...defaults };
  }
}

function writeState(ctx, state) {
  try {
    fs.mkdirSync(path.dirname(bridgeFile(ctx)), { recursive: true });
    fs.writeFileSync(bridgeFile(ctx), JSON.stringify(state, null, 2));
  } catch (error) {
    try { ctx.log('warn', `bridge state save failed: ${error.message}`); } catch {}
  }
  return state;
}

function lanAddresses() {
  const result = [];
  try {
    for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
      for (const address of addresses || []) {
        if (address.family !== 'IPv4' || address.internal) continue;
        result.push({ name, address: address.address });
      }
    }
  } catch {}
  return result;
}

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function json(res, status, body) {
  cors(res);
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body is too large'), { status: 413 }));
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
        reject(Object.assign(new Error('Body must be valid JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function userMemory(ctx) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(ctx.dataDir, 'memory.json'), 'utf8'));
    return (parsed.facts || []).map((fact) => String(fact.text || '').trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function memoryPreamble(ctx) {
  const facts = userMemory(ctx);
  if (!facts.length) return '';
  return [
    'The user keeps a persistent memory of important facts about themselves.',
    'Use these facts to stay consistent about who the user is, their preferences,',
    'and their projects. Do not repeat the list back unless asked.',
    ...facts.map((text) => `- ${text}`),
  ].join('\n');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createRemoteBridge(ctx, options = {}) {
  let state = readState(ctx);
  if (!state.token) {
    state.token = createToken();
    writeState(ctx, state);
  }
  let server = null;
  let listening = false;
  let actualPort = null;
  let lastError = null;
  let pairingCode = null;
  let pairingExpiresAt = 0;
  let activeRun = null;
  const pairAttempts = new Map();

  function rotatePairingCode() {
    pairingCode = createCode();
    pairingExpiresAt = Date.now() + PAIR_TTL_MS;
    return pairingCode;
  }

  function pairingValid(code) {
    if (!pairingCode || Date.now() > pairingExpiresAt) return false;
    return String(code || '').replace(/\D/g, '') === pairingCode;
  }

  function touchDevice(name, req) {
    const label = String(name || 'Ultron mobile').slice(0, 80);
    const ip = (req.socket && req.socket.remoteAddress) || '';
    const existing = state.devices.find((device) => device.name === label && device.ip === ip);
    const now = new Date().toISOString();
    if (existing) {
      existing.lastSeen = now;
    } else {
      state.devices.push({
        id: crypto.randomBytes(8).toString('hex'),
        name: label,
        ip,
        createdAt: now,
        lastSeen: now,
      });
    }
    state.devices = state.devices.slice(-50);
    writeState(ctx, state);
  }

  function authorized(req, url) {
    const header = String(req.headers.authorization || '');
    const bearer = header.replace(/^Bearer\s+/i, '').trim();
    const token = bearer || url.searchParams.get('token') || '';
    return Boolean(token) && token === state.token;
  }

  function urls() {
    const port = actualPort || state.port;
    const list = lanAddresses().map((entry) => `http://${entry.address}:${port}`);
    list.push(`http://127.0.0.1:${port}`);
    return list;
  }

  function info() {
    return {
      ok: true,
      running: listening,
      enabled: state.enabled,
      port: actualPort || state.port,
      urls: urls(),
      lan: lanAddresses(),
      toolPolicy: state.toolPolicy,
      token: maskToken(state.token),
      pairingCode: state.enabled ? (pairingCode || rotatePairingCode()) : null,
      pairingExpiresAt: state.enabled ? new Date(pairingExpiresAt).toISOString() : null,
      devices: state.devices.slice().reverse(),
      error: lastError,
      version: ctx.version,
      workspace: ctx.root,
      hostname: os.hostname(),
    };
  }

  async function runTool(name, args) {
    const route = TOOL_ROUTES[name];
    if (!route) return { status: 'error', detail: `Unknown tool ${name}` };
    try {
      return await ctx.invoke(route[0], route[1], args || {});
    } catch (error) {
      return { status: 'error', detail: error.message };
    }
  }

  async function allowedTools(policy) {
    if (policy === 'off') return new Set();
    const set = policy === 'full' ? new Set(ALL_TOOLS) : new Set(READ_TOOLS);
    // Features that are not loaded cannot run.
    for (const name of [...set]) {
      const route = TOOL_ROUTES[name];
      if (!route || !ctx.features.has(route[0])) set.delete(name);
    }
    return set;
  }

  async function gate(name, args, policy) {
    if (policy === 'off') return { allowed: false, reason: 'Tools are turned off for mobile on the desktop.' };
    if (policy !== 'full') {
      if (!READ_TOOLS.has(name)) return { allowed: false, reason: `${name} needs the "full" bridge policy on the desktop.` };
      return { allowed: true };
    }
    if (ctx.features.has('F065')) {
      try {
        const gateResult = await ctx.invoke('F065', 'gateTool', { tool: name });
        if (gateResult && gateResult.allowed === false) {
          return { allowed: false, reason: `Blocked by ${gateResult.agent || 'agent'} agent.` };
        }
      } catch {}
    }
    if (READ_TOOLS.has(name)) return { allowed: true };
    if (ctx.features.has('F039')) {
      const checked = ctx.features.get('F039').actions.checkPerm(ctx, { tool: name, args: args || {} });
      if (checked.decision === 'allow') return { allowed: true };
      return {
        allowed: false,
        reason: checked.decision === 'deny'
          ? (checked.reason || 'Denied by desktop permissions.')
          : 'This tool needs approval on the desktop. Switch Ultron desktop to Auto, Accept edits or Bypass to let the phone run it.',
      };
    }
    return { allowed: false, reason: 'Desktop permissions are unavailable.' };
  }

  async function buildMessages(payload) {
    const incoming = Array.isArray(payload.messages) ? payload.messages : [];
    const messages = incoming
      .filter((message) => message && typeof message.role === 'string' && message.role !== 'system')
      .map((message) => ({ role: message.role, content: String(message.content == null ? '' : message.content) }));
    if (payload.prompt) messages.push({ role: 'user', content: String(payload.prompt) });
    const settings = ctx.settings();
    let system = '';
    if (ctx.features.has('F008')) {
      try {
        const built = await ctx.invoke('F008', 'buildSystemPrompt', {
          cwd: ctx.root,
          agent: settings.get('agent', 'build'),
          style: settings.get('style', 'concise'),
          tools: [...(await allowedTools(state.toolPolicy))],
          extra: memoryPreamble(ctx),
        });
        system = (built && built.prompt) || '';
      } catch {}
    }
    if (system) messages.unshift({ role: 'system', content: system });
    return messages;
  }

  async function runTurn(payload, emit, signal) {
    const policy = TOOL_POLICIES.includes(payload.toolPolicy) ? payload.toolPolicy : state.toolPolicy;
    const model = String(payload.model || ctx.settings().get('model', 'ultron-local'));
    const maxTurns = Math.min(12, Math.max(1, Number(payload.maxTurns || 8)));
    const messages = await buildMessages(payload);
    const allowed = await allowedTools(policy);
    const tools = toolSchemas(allowed);
    const transcript = [];
    const usage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
    let turns = 0;

    emit('start', { model, tools: [...allowed], policy });

    while (turns < maxTurns) {
      if (signal && signal.aborted) throw Object.assign(new Error('Cancelled'), { status: 499 });
      turns++;
      emit('thinking', { turn: turns });
      const reply = await ctx.invoke('F001', 'callModel', {
        messages,
        model,
        tools,
        strictProvider: model !== 'ultron-local',
      });
      if (signal && signal.aborted) throw Object.assign(new Error('Cancelled'), { status: 499 });
      const content = String((reply && reply.content) || '');
      const toolCalls = (reply && reply.toolCalls) || [];
      usage.inputTokens += (reply.usage && reply.usage.inputTokens) || 0;
      usage.outputTokens += (reply.usage && reply.usage.outputTokens) || 0;
      usage.cachedTokens += (reply.usage && reply.usage.cachedTokens) || 0;
      if (reply.reasoning || reply.reasoning_content) {
        transcript.push({ role: 'reasoning', reasoning: String(reply.reasoning || reply.reasoning_content) });
        emit('reasoning', { text: String(reply.reasoning || reply.reasoning_content) });
      }
      messages.push({ role: 'assistant', content, toolCalls });
      transcript.push({ role: 'assistant', content, toolCalls });
      if (content) {
        const step = Math.max(6, Math.ceil(content.length / 120));
        for (let i = 0; i < content.length; i += step) {
          if (signal && signal.aborted) break;
          emit('delta', { text: content.slice(i, i + step) });
          await sleep(6);
        }
        emit('assistant', { content, model });
      }
      if (!toolCalls.length) break;

      for (const call of toolCalls) {
        if (signal && signal.aborted) break;
        const args = call.args || {};
        emit('tool', { phase: 'start', name: call.name, args });
        const check = await gate(call.name, args, policy);
        let output;
        if (!check.allowed) {
          output = { status: 'error', code: 'EBLOCKED', detail: check.reason };
        } else {
          output = await runTool(call.name, args);
        }
        messages.push({ role: 'tool', toolCallId: call.id || call.name, tool: call.name, content: JSON.stringify(output) });
        transcript.push({ role: 'tool', name: call.name, content: output });
        emit('tool', {
          phase: 'done',
          name: call.name,
          status: output && output.status === 'error' ? 'error' : 'ok',
          output: summarise(output),
        });
      }
    }

    if (ctx.features.has('F010')) {
      try { await ctx.invoke('F010', 'trackUsage', { model, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }); } catch {}
    }

    let saved = null;
    const lastAssistant = [...transcript].reverse().find((entry) => entry.role === 'assistant' && entry.content);
    if (payload.save && ctx.features.has('F055')) {
      try {
        const stored = await ctx.invoke('F055', 'saveSession', {
          id: payload.sessionId || undefined,
          title: payload.title || undefined,
          model,
          messages: messages.filter((message) => message.role !== 'system'),
        });
        saved = stored && stored.id;
      } catch {}
    }

    return {
      ok: true,
      content: (lastAssistant && lastAssistant.content) || '',
      model,
      turns,
      usage,
      transcript,
      saved,
    };
  }

  async function handle(req, res) {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    if (req.method === 'OPTIONS') {
      cors(res);
      res.writeHead(204);
      return res.end();
    }

    if (pathname === '/api/health' && req.method === 'GET') {
      return json(res, 200, {
        ok: true,
        app: 'Ultron',
        bridge: BRIDGE_VERSION,
        version: ctx.version,
        hostname: os.hostname(),
      });
    }

    if (pathname === '/api/pair' && req.method === 'POST') {
      const ip = (req.socket && req.socket.remoteAddress) || 'unknown';
      const attempt = pairAttempts.get(ip) || { count: 0, at: Date.now() };
      if (Date.now() - attempt.at > 60 * 1000) {
        attempt.count = 0;
        attempt.at = Date.now();
      }
      attempt.count++;
      pairAttempts.set(ip, attempt);
      if (attempt.count > 8) return json(res, 429, { ok: false, error: 'Too many pairing attempts. Wait a minute.' });
      let body;
      try { body = await readBody(req); } catch (error) { return json(res, error.status || 400, { ok: false, error: error.message }); }
      if (!pairingValid(body.code)) {
        return json(res, 401, { ok: false, error: 'That pairing code is wrong or has expired.' });
      }
      touchDevice(body.device, req);
      return json(res, 200, {
        ok: true,
        token: state.token,
        desktop: {
          name: os.hostname(),
          version: ctx.version,
          platform: process.platform,
          workspace: ctx.root,
        },
      });
    }

    if (!authorized(req, url)) {
      return json(res, 401, { ok: false, error: 'Pair this device first.' });
    }

    if (pathname === '/api/info' && req.method === 'GET') {
      const settings = ctx.settings();
      let sessions = 0;
      if (ctx.features.has('F055')) {
        try { sessions = (await ctx.invoke('F055', 'listSessions', {})).count || 0; } catch {}
      }
      return json(res, 200, {
        ok: true,
        app: 'Ultron',
        bridge: BRIDGE_VERSION,
        version: ctx.version,
        hostname: os.hostname(),
        platform: process.platform,
        workspace: ctx.root,
        features: ctx.features.size,
        sessions,
        toolPolicy: state.toolPolicy,
        settings: {
          model: settings.get('model', 'ultron-local'),
          mode: settings.get('mode', 'ask'),
          sandbox: settings.get('sandbox', 'workspace'),
          agent: settings.get('agent', 'build'),
        },
      });
    }

    if (pathname === '/api/models' && req.method === 'GET') {
      try {
        const models = await ctx.invoke('F007', 'listModels', { refresh: url.searchParams.get('refresh') === '1' });
        return json(res, 200, { ok: true, ...models });
      } catch (error) {
        return json(res, 500, { ok: false, error: error.message });
      }
    }

    if (pathname === '/api/sessions' && req.method === 'GET') {
      try {
        const sessions = await ctx.invoke('F055', 'listSessions', {});
        return json(res, 200, { ok: true, ...sessions });
      } catch (error) {
        return json(res, 500, { ok: false, error: error.message });
      }
    }

    const sessionMatch = /^\/api\/sessions\/([^/]+)$/.exec(pathname);
    if (sessionMatch) {
      const id = decodeURIComponent(sessionMatch[1]);
      try {
        if (req.method === 'GET') {
          const session = await ctx.invoke('F055', 'resumeSession', { id });
          return json(res, 200, { ok: true, ...session });
        }
        if (req.method === 'DELETE') {
          const removed = await ctx.invoke('F055', 'deleteSession', { id });
          return json(res, 200, { ok: true, ...removed });
        }
      } catch (error) {
        return json(res, 500, { ok: false, error: error.message });
      }
    }

    if (pathname === '/api/chat' && req.method === 'POST') {
      if (activeRun) return json(res, 409, { ok: false, error: 'A turn is already running on this desktop.' });
      let body;
      try { body = await readBody(req); } catch (error) { return json(res, error.status || 400, { ok: false, error: error.message }); }
      const wantsStream = body.stream !== false && String(req.headers.accept || '').includes('text/event-stream');
      const controller = new AbortController();
      const runId = crypto.randomBytes(6).toString('hex');
      activeRun = { runId, controller, startedAt: Date.now() };
      req.on('close', () => {
        if (activeRun && activeRun.runId === runId) {
          controller.abort();
        }
      });
      if (!wantsStream) {
        try {
          const result = await runTurn(body, () => {}, controller.signal);
          return json(res, 200, result);
        } catch (error) {
          return json(res, error.status || 500, { ok: false, error: error.message });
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
      }, SSE_HEARTBEAT_MS);
      const emit = (event, data) => {
        try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch {}
      };
      try {
        const result = await runTurn(body, emit, controller.signal);
        emit('done', result);
      } catch (error) {
        emit('error', { ok: false, error: error.message, cancelled: controller.signal.aborted });
      } finally {
        clearInterval(heartbeat);
        if (activeRun && activeRun.runId === runId) activeRun = null;
        try { res.end(); } catch {}
      }
      return undefined;
    }

    if (pathname === '/api/cancel' && req.method === 'POST') {
      if (activeRun) {
        activeRun.controller.abort();
        return json(res, 200, { ok: true, cancelled: activeRun.runId });
      }
      return json(res, 200, { ok: true, cancelled: null });
    }

    return json(res, 404, { ok: false, error: 'Not found' });
  }

  function summarise(output) {
    if (!output || typeof output !== 'object') return output;
    const copy = { ...output };
    for (const key of ['content', 'text', 'stdout', 'stderr', 'patch']) {
      if (typeof copy[key] === 'string' && copy[key].length > 12000) copy[key] = `${copy[key].slice(0, 12000)}\n…truncated`;
    }
    return copy;
  }

  async function start() {
    if (listening) return info();
    if (!state.enabled) {
      lastError = null;
      return info();
    }
    rotatePairingCode();
    const base = options.port != null ? options.port : Number(state.port || DEFAULT_PORT);
    let port = base;
    let lastStartError = null;
    for (let attempt = 0; attempt < 10; attempt++) {
      const candidate = base === 0 ? 0 : port + attempt;
      try {
        await new Promise((resolve, reject) => {
          const next = http.createServer((req, res) => {
            handle(req, res).catch((error) => {
              try { json(res, error.status || 500, { ok: false, error: error.message }); } catch {}
            });
          });
          next.once('error', reject);
          next.listen(candidate, '0.0.0.0', () => {
            server = next;
            actualPort = next.address().port;
            resolve();
          });
        });
        listening = true;
        lastError = null;
        if (base !== 0 && candidate !== Number(state.port)) {
          state.port = candidate;
          writeState(ctx, state);
        }
        try { ctx.log('info', `mobile bridge listening on ${urls()[0]}`); } catch {}
        try { ctx.emit('bridge:ready', { port: actualPort, urls: urls(), info: publicInfo() }); } catch {}
        return info();
      } catch (error) {
        lastStartError = error;
        if (error.code !== 'EADDRINUSE') break;
      }
    }
    listening = false;
    lastError = lastStartError ? lastStartError.message : 'Could not start the bridge.';
    try { ctx.log('warn', `mobile bridge failed: ${lastError}`); } catch {}
    try { ctx.emit('bridge:error', { error: lastError }); } catch {}
    return info();
  }

  async function stop() {
    if (server) {
      await new Promise((resolve) => server.close(() => resolve()));
      server = null;
    }
    listening = false;
    actualPort = null;
    return info();
  }

  async function update(changes = {}) {
    const before = { enabled: state.enabled, port: state.port };
    if (typeof changes.enabled === 'boolean') state.enabled = changes.enabled;
    if (changes.port != null) {
      const port = Number(changes.port);
      if (Number.isInteger(port) && port > 0 && port < 65536) state.port = port;
    }
    if (changes.toolPolicy && TOOL_POLICIES.includes(changes.toolPolicy)) state.toolPolicy = changes.toolPolicy;
    if (changes.rotateCode) rotatePairingCode();
    if (changes.rotateToken) {
      state.token = createToken();
      state.devices = [];
    }
    writeState(ctx, state);
    if (before.enabled !== state.enabled || before.port !== state.port) {
      await stop();
      if (state.enabled) await start();
    }
    return info();
  }

  function publicInfo() {
    const { pairingCode: _code, devices: _devices, ...rest } = info();
    return rest;
  }

  function removeDevice(id) {
    state.devices = state.devices.filter((device) => device.id !== id);
    writeState(ctx, state);
    return info();
  }

  return {
    info,
    start,
    stop,
    update,
    removeDevice,
    rotatePairingCode,
    get port() { return actualPort; },
    get running() { return listening; },
  };
}

module.exports = {
  createRemoteBridge,
  BRIDGE_VERSION,
  DEFAULT_PORT,
  TOOL_POLICIES,
  READ_TOOLS,
  ALL_TOOLS,
  toolSchemas,
  maskToken,
  bridgeFile,
};
