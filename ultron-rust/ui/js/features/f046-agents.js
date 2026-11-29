'use strict';
// F046 Subagent definitions: markdown agent files with tools, model and prompt.
const fs = require('fs');
const path = require('path');
const { parseFrontMatter, safeSegment, isWithin } = require('../core/util');

const BUILTIN = [
  { name: 'build', description: 'Primary coding agent', tools: ['read', 'write', 'edit', 'multiedit', 'bash', 'glob', 'grep', 'todo'], model: 'inherit', prompt: 'You are the primary build agent.' },
  { name: 'plan', description: 'Read-only planning agent', tools: ['read', 'glob', 'grep'], model: 'inherit', prompt: 'You are a planning agent. Do not edit files.' },
  { name: 'explore', description: 'Fast codebase explorer', tools: ['read', 'glob', 'grep'], model: 'fast', prompt: 'Explore the codebase and report findings.' },
  { name: 'general', description: 'General-purpose helper', tools: ['read', 'glob', 'grep', 'bash'], model: 'inherit', prompt: 'Help with the delegated task.' },
];

function loadAgents(ctx) {
  const agents = [...BUILTIN.map((a) => ({ ...a, source: 'builtin' }))];
  const dirs = [path.join(ctx.root, '.ultron', 'agents'), path.join(ctx.dataDir, 'agents'), path.join(ctx.root, '.claude', 'agents')];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.md')) continue;
      const full = path.join(dir, file);
      const parsed = parseFrontMatter(fs.readFileSync(full, 'utf8'));
      const tools = parsed.data.tools;
      agents.push({
        name: parsed.data.name || file.replace(/\.md$/, ''),
        description: parsed.data.description || '',
        tools: Array.isArray(tools) ? tools : tools ? String(tools).split(',').map((t) => t.trim()) : ['read', 'glob', 'grep'],
        model: parsed.data.model || 'inherit',
        prompt: parsed.body.trim(),
        file: full,
        source: dir,
      });
    }
  }
  return { status: 'ok', agents, count: agents.length };
}

function getAgent(ctx, args = {}) {
  const name = String(args.name || '');
  const agent = loadAgents(ctx).agents.find((a) => a.name === name);
  if (!agent) return { status: 'error', code: 'ENOENT', detail: `Agent not found: ${name}` };
  return { status: 'ok', ...agent };
}

function agentDirs(ctx) {
  return [path.join(ctx.dataDir, 'agents'), path.join(ctx.root, '.ultron', 'agents'), path.join(ctx.root, '.claude', 'agents')];
}

function saveAgent(ctx, args = {}) {
  const name = safeSegment(args.name);
  if (!name) return { status: 'error', code: 'EBADNAME', detail: 'name must be a single file name' };
  const dir = path.join(ctx.dataDir, 'agents');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.md`);
  const tools = (args.tools || ['read', 'glob', 'grep']).join(', ');
  fs.writeFileSync(file, `---\nname: ${name}\ndescription: ${args.description || ''}\ntools: [${tools}]\nmodel: ${args.model || 'inherit'}\n---\n${args.prompt || ''}\n`);
  ctx.emit('agent:saved', { name, file });
  return { status: 'ok', name, file };
}

/* Edit an agent definition. Renaming deletes the previous file so the agent is
 * not listed twice. Built-in agents have no file and cannot be edited. */
function updateAgent(ctx, args = {}) {
  const name = safeSegment(args.name);
  if (!name) return { status: 'error', code: 'EBADNAME', detail: 'name must be a single file name' };
  const previous = args.previousName ? String(args.previousName) : '';
  if (previous && previous !== name) {
    const removed = removeAgent(ctx, { name: previous });
    if (removed.status !== 'ok' && removed.code !== 'ENOENT') return removed;
  }
  return saveAgent(ctx, args);
}

function removeAgent(ctx, args = {}) {
  const name = String(args.name || '');
  if (!name) return { status: 'error', code: 'EBADNAME', detail: 'name is required' };
  const agent = loadAgents(ctx).agents.find((a) => a.name === name);
  if (!agent) return { status: 'error', code: 'ENOENT', detail: `Agent not found: ${name}` };
  if (agent.source === 'builtin' || !agent.file) return { status: 'error', code: 'EBUILTIN', detail: `${name} is a built-in agent and cannot be removed` };
  // Only files the loader discovered inside its own directories are deletable.
  if (!agentDirs(ctx).some((dir) => isWithin(dir, agent.file))) {
    return { status: 'error', code: 'EPATH', detail: `Refusing to delete outside the agent folders: ${agent.file}` };
  }
  fs.rmSync(agent.file, { force: true });
  ctx.emit('agent:removed', { name, file: agent.file });
  return { status: 'ok', name, file: agent.file };
}

module.exports = {
  id: 'F046',
  name: 'Subagent definitions',
  part: 2,
  description: 'Markdown agent definitions with tool sets, models and prompts.',
  functions: ['loadAgents'],
  actions: { loadAgents, getAgent, saveAgent, updateAgent, removeAgent },
  async selftest(ctx) {
    const before = loadAgents(ctx);
    saveAgent(ctx, { name: 'selftest-agent', description: 'demo', tools: ['read'], prompt: 'Only read.' });
    const after = loadAgents(ctx);
    const got = getAgent(ctx, { name: 'selftest-agent' });
    const renamed = updateAgent(ctx, { name: 'selftest-agent-2', previousName: 'selftest-agent', description: 'demo', tools: ['read', 'grep'], prompt: 'Read and grep.' });
    const listed = loadAgents(ctx).agents.filter((a) => /^selftest-agent/.test(a.name));
    const builtin = removeAgent(ctx, { name: 'build' });
    const removed = removeAgent(ctx, { name: 'selftest-agent-2' });
    const left = loadAgents(ctx).agents.some((a) => a.name === 'selftest-agent-2');
    fs.rmSync(path.join(ctx.dataDir, 'agents'), { recursive: true, force: true });
    return {
      ok: before.count === 4 && after.count === 5 && got.tools.includes('read') && got.tools.length === 1 && got.prompt.includes('Only read')
        && renamed.status === 'ok' && listed.length === 1 && listed[0].name === 'selftest-agent-2' && listed[0].tools.length === 2
        && builtin.code === 'EBUILTIN' && removed.status === 'ok' && !left,
      detail: `builtin=${before.count} after=${after.count} renamed=${renamed.name} builtinGuard=${builtin.code} removed=${removed.status}`,
    };
  },
};