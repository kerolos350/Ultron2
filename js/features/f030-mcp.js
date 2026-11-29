'use strict';
// F030 MCP tools: call tools exposed by Model Context Protocol servers over stdio.
const path = require('path');
const mcp = require('../core/mcp');

function fixtureConfig() {
  return {
    id: 'fake',
    command: process.execPath,
    args: [path.join(__dirname, '..', '..', 'tools', 'fixtures', 'mcp-server.js')],
  };
}

function configFor(ctx, args) {
  // A model-supplied command would let any tool call spawn an arbitrary binary.
  // Only an explicitly opted-in caller (tests, the fixture harness) may do that.
  if (args.command) {
    if (!args.allowAdhoc) throw new Error('Ad-hoc MCP commands are disabled; configure the server first');
    return { id: args.id || args.server || 'adhoc', command: args.command, args: args.args || [], cwd: ctx.root, env: args.env };
  }
  const servers = ctx.store('mcp').get('servers', []);
  const id = args.id || args.server;
  const found = id ? servers.find((s) => s.id === id) : servers.find((s) => s.enabled !== false);
  if (!found) throw new Error(`No MCP server configured${id ? ` with id ${id}` : ''}`);
  if (typeof found.command !== 'string' || !found.command.trim()) throw new Error(`MCP server ${found.id} has no command`);
  return { ...found, cwd: found.cwd || ctx.root };
}

async function mcpListTools(ctx, args = {}) {
  const config = args.fixture ? fixtureConfig() : configFor(ctx, args);
  const client = await mcp.getClient(config);
  const tools = await client.listTools();
  ctx.emit('mcp:tools', { server: config.id, tools });
  return { status: 'ok', server: config.id, tools, count: tools.length };
}

async function mcpCall(ctx, args = {}) {
  if (!args.tool && !args.name) return { status: 'error', code: 'EEMPTY', detail: 'tool name is required' };
  const config = args.fixture ? fixtureConfig() : configFor(ctx, args);
  const client = await mcp.getClient(config);
  const result = await client.callTool(args.tool || args.name, args.arguments || args.args || {});
  const text = (result.content || []).map((c) => c.text).filter(Boolean).join('\n');
  return { status: 'ok', server: config.id, tool: args.tool || args.name, result, text };
}

async function mcpStop(ctx, args = {}) {
  mcp.dropClient(args.id || args.server || 'fake');
  return { status: 'stopped', clients: mcp.listClients() };
}

module.exports = {
  id: 'F030',
  name: 'MCP tools',
  part: 1,
  description: 'Real JSON-RPC MCP stdio client: initialize, tools/list and tools/call.',
  functions: ['mcpListTools', 'mcpCall'],
  actions: { mcpListTools, mcpCall, mcpStop, mcpClients: () => ({ status: 'ok', clients: mcp.listClients() }) },
  async selftest(ctx) {
    const listed = await mcpListTools(ctx, { fixture: true });
    const called = await mcpCall(ctx, { fixture: true, tool: 'add', args: { a: 20, b: 22 } });
    const echo = await mcpCall(ctx, { fixture: true, tool: 'echo', args: { text: 'ultron' } });
    await mcpStop(ctx, { id: 'fake' });
    return { ok: listed.count === 2 && called.text === '42' && echo.text === 'ultron', detail: `tools=${listed.count} add=${called.text} echo=${echo.text}` };
  },
};