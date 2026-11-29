'use strict';
/* Minimal MCP stdio client (JSON-RPC 2.0, newline delimited). */
const { spawn } = require('child_process');

class McpClient {
  constructor(config) {
    this.config = config;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = '';
    this.tools = [];
    this.child = null;
    this.ready = false;
  }

  async start() {
    if (this.child) return this;
    const config = this.config;
    this.child = spawn(config.command, config.args || [], {
      cwd: config.cwd || process.cwd(),
      env: { ...process.env, ...(config.env || {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child.stdout.setEncoding('utf8');
    this.child.stderr.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => this.onData(chunk));
    this.child.stderr.on('data', () => {});
    this.child.on('exit', () => {
      this.ready = false;
      for (const { reject, timer } of this.pending.values()) {
        clearTimeout(timer);
        reject(new Error('MCP server exited'));
      }
      this.pending.clear();
    });
    await this.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'ultron', version: '1.0.0' },
    }, 8000);
    this.notify('notifications/initialized', {});
    this.ready = true;
    return this;
  }

  onData(chunk) {
    this.buffer += chunk;
    let idx;
    while ((idx = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else entry.resolve(msg.result);
      }
    }
  }

  request(method, params, timeoutMs = 15000) {
    if (!this.child || !this.child.stdin.writable) return Promise.reject(new Error('MCP server not running'));
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params: params || {} });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP ${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(payload + '\n');
    });
  }

  notify(method, params) {
    if (!this.child || !this.child.stdin.writable) return;
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params: params || {} }) + '\n');
  }

  async listTools() {
    const result = await this.request('tools/list', {});
    this.tools = result.tools || [];
    return this.tools;
  }

  async callTool(name, args) {
    return this.request('tools/call', { name, arguments: args || {} });
  }

  async stop() {
    if (!this.child) return;
    try { this.child.stdin.end(); } catch {}
    try { this.child.kill('SIGTERM'); } catch {}
    this.child = null;
    this.ready = false;
  }
}

const pool = new Map();

async function getClient(config) {
  const key = config.id || `${config.command}:${(config.args || []).join(',')}`;
  let client = pool.get(key);
  if (client && client.child) return client;
  client = new McpClient({ ...config, id: key });
  await client.start();
  pool.set(key, client);
  return client;
}

function dropClient(key) {
  const client = pool.get(key);
  pool.delete(key);
  if (client) client.stop();
}

function listClients() {
  return [...pool.entries()].map(([id, c]) => ({ id, ready: c.ready, tools: c.tools.length, pid: c.child && c.child.pid }));
}

module.exports = { McpClient, getClient, dropClient, listClients };