'use strict';
// F048 MCP client setup: persist servers, start them lazily and expose status.
const path = require('path');
const mcp = require('../core/mcp');
const { safeSegment } = require('../core/util');

function fixture() {
  return { id: 'fixture-server', name: 'Fixture MCP', command: process.execPath, args: [path.join(__dirname, '..', '..', 'tools', 'fixtures', 'mcp-server.js')], enabled: true };
}

function listMcp(ctx) {
  const servers = ctx.store('mcp').get('servers', []);
  const live = mcp.listClients();
  return {
    status: 'ok',
    servers: servers.map((s) => {
      const running = live.find((c) => c.id === s.id);
      return { ...s, status: running ? (running.ready ? 'ready' : 'starting') : 'stopped', toolCount: running ? running.tools : 0 };
    }),
    clients: live,
  };
}

function sanitizeEnv(env) {
  const out = {};
  if (!env || typeof env !== 'object' || Array.isArray(env)) return out;
  for (const [key, value] of Object.entries(env)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') continue;
    out[key] = String(value);
  }
  return out;
}

function addMcp(ctx, args = {}) {
  const id = safeSegment(args.id || args.name);
  if (!id) return { status: 'error', code: 'EBADNAME', detail: 'id must be a single name' };
  if (!args.command && !args.url) return { status: 'error', code: 'EEMPTY', detail: 'command (stdio) or url (http) is required' };
  if (args.command !== undefined && (typeof args.command !== 'string' || !args.command.trim())) {
    return { status: 'error', code: 'EBADCOMMAND', detail: 'command must be a non-empty string' };
  }
  if (args.args !== undefined && (!Array.isArray(args.args) || args.args.some((a) => typeof a !== 'string'))) {
    return { status: 'error', code: 'EBADARGS', detail: 'args must be an array of strings' };
  }
  const server = { id, name: args.name || id, command: args.command || null, args: args.args || [], url: args.url || null, env: sanitizeEnv(args.env), enabled: args.enabled !== false, createdAt: new Date().toISOString() };
  const servers = ctx.store('mcp').get('servers', []).filter((s) => s.id !== id);
  servers.push(server);
  ctx.store('mcp').set('servers', servers);
  ctx.emit('mcp:changed', { servers });
  return { status: 'ok', server, count: servers.length };
}

async function startMcp(ctx, args = {}) {
  const id = args.id || args.server;
  let config;
  if (args.fixture) config = fixture();
  else {
    const servers = ctx.store('mcp').get('servers', []);
    config = servers.find((s) => s.id === id);
    if (!config && args.command && args.allowAdhoc) config = { id: id || 'adhoc', command: args.command, args: args.args || [], env: sanitizeEnv(args.env) };
  }
  if (!config) return { status: 'error', code: 'ENOENT', detail: `MCP server not found: ${id}` };
  if (!config.command) return { status: 'error', code: 'EUNSUPPORTED', detail: 'HTTP MCP servers are listed but not started by this build' };
  try {
    const client = await mcp.getClient({ ...config, cwd: config.cwd || ctx.root });
    const tools = await client.listTools();
    ctx.emit('mcp:started', { id: config.id, tools });
    return { status: 'ok', id: config.id, tools, count: tools.length, ready: client.ready };
  } catch (error) {
    return { status: 'error', code: 'EMCP', detail: error.message };
  }
}

async function startAll(ctx) {
  const servers = ctx.store('mcp').get('servers', []).filter((s) => s.enabled !== false && s.command);
  const results = [];
  for (const server of servers) results.push(await startMcp(ctx, { id: server.id }));
  return { status: 'ok', results };
}

async function removeMcp(ctx, args = {}) {
  const id = args.id || args.server;
  const servers = ctx.store('mcp').get('servers', []).filter((s) => s.id !== id);
  ctx.store('mcp').set('servers', servers);
  mcp.dropClient(id);
  return { status: 'ok', removed: id, count: servers.length };
}

async function stopMcp(ctx, args = {}) {
  const id = args.id || args.server;
  if (!id) return { status: 'error', code: 'EEMPTY', detail: 'id is required' };
  mcp.dropClient(id);
  ctx.emit('mcp:stopped', { id });
  return { status: 'ok', id, stopped: true };
}

async function mcpStatus(ctx, args = {}) {
  const id = args.id || args.server;
  const clients = mcp.listClients();
  const client = clients.find((c) => c.id === id);
  return client ? { status: 'ok', ...client } : { status: 'stopped', id };
}

module.exports = {
  id: 'F048',
  name: 'MCP client setup',
  part: 2,
  description: 'Adds, starts, lists and removes MCP servers with live status.',
  functions: ['addMcp', 'startMcp'],
  actions: { addMcp, startMcp, stopMcp, listMcp, removeMcp, startAll, mcpStatus },
  async selftest(ctx) {
    ctx.store('mcp').set('servers', []);
    const added = addMcp(ctx, { ...fixture(), args: fixture().args });
    const started = await startMcp(ctx, { id: 'fixture-server' });
    const listed = listMcp(ctx);
    const stopped = await stopMcp(ctx, { id: 'fixture-server' });
    const afterStop = listMcp(ctx);
    const removed = await removeMcp(ctx, { id: 'fixture-server' });
    return {
      ok: added.status === 'ok' && started.status === 'ok' && started.count === 2 && listed.servers[0].status === 'ready' && stopped.stopped && afterStop.servers[0].status === 'stopped' && removed.count === 0,
      detail: `added=${added.server.id} tools=${started.count} status=${listed.servers[0].status} stopped=${afterStop.servers[0].status}`,
    };
  },
};