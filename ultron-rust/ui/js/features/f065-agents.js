'use strict';
// F065 Build and Plan agents: plan is read-only until a plan is approved.
const BUILD_TOOLS = ['read', 'write', 'edit', 'multiedit', 'patch', 'bash', 'glob', 'grep', 'todo', 'task', 'ask', 'webfetch', 'websearch'];
const PLAN_TOOLS = ['read', 'glob', 'grep', 'todo', 'ask', 'webfetch', 'websearch'];

const PRESETS = {
  build: {
    name: 'build',
    label: 'Build',
    description: 'Full coding agent: can edit files and run commands.',
    tools: BUILD_TOOLS,
    canWrite: true,
    prompt: 'You are in BUILD mode. Make changes directly and verify them.',
  },
  plan: {
    name: 'plan',
    label: 'Plan',
    description: 'Read-only analyst that proposes an implementation plan.',
    tools: PLAN_TOOLS,
    canWrite: false,
    prompt: 'You are in PLAN mode. Investigate and propose steps. Never edit files or run mutating commands.',
  },
};

function listAgents(ctx) {
  const custom = ctx.store('agents').get('custom', []);
  return { status: 'ok', agents: [...Object.values(PRESETS), ...custom], active: ctx.settings().get('agent', 'build') };
}

function setAgent(ctx, args = {}) {
  const name = String(args.agent || args.name || '').toLowerCase();
  const custom = ctx.store('agents').get('custom', []);
  const preset = PRESETS[name] || custom.find((a) => a.name === name);
  if (!preset) return { status: 'error', code: 'ENOENT', detail: `Unknown agent: ${name}` };
  ctx.settings().set('agent', preset.name);
  ctx.emit('agent:changed', { agent: preset.name, canWrite: preset.canWrite !== false });
  return { status: 'ok', agent: preset.name, tools: preset.tools || BUILD_TOOLS, canWrite: preset.canWrite !== false, prompt: preset.prompt || '' };
}

function getAgent(ctx) {
  const name = ctx.settings().get('agent', 'build');
  const custom = ctx.store('agents').get('custom', []);
  const preset = PRESETS[name] || custom.find((a) => a.name === name) || PRESETS.build;
  return { status: 'ok', ...preset, active: name };
}

function allowedTools(ctx, args = {}) {
  const name = args.agent || ctx.settings().get('agent', 'build');
  const custom = ctx.store('agents').get('custom', []);
  const preset = PRESETS[name] || custom.find((a) => a.name === name) || PRESETS.build;
  const requested = args.tools || preset.tools || BUILD_TOOLS;
  const tools = requested.filter((t) => (preset.tools || BUILD_TOOLS).includes(t));
  return { status: 'ok', agent: preset.name, tools, blocked: requested.filter((t) => !tools.includes(t)) };
}

function gateTool(ctx, args = {}) {
  const agent = getAgent(ctx);
  const tool = String(args.tool || '');
  const writeTools = ['write', 'edit', 'multiedit', 'patch', 'notebook', 'bash'];
  if (agent.canWrite === false && writeTools.includes(tool)) {
    return { status: 'ok', allowed: false, agent: agent.name, reason: 'plan agent is read-only', code: 'EPLANREADONLY' };
  }
  return { status: 'ok', allowed: true, agent: agent.name };
}

function addAgent(ctx, args = {}) {
  const name = String(args.name || '').trim();
  if (!name) return { status: 'error', code: 'EEMPTY', detail: 'name is required' };
  if (Object.keys(PRESETS).includes(name)) return { status: 'error', code: 'EBUILTIN', detail: `${name} is a built-in agent` };
  const custom = ctx.store('agents').get('custom', []).filter((a) => a.name !== name);
  custom.push({
    name,
    label: args.label || name,
    description: args.description || '',
    tools: normalizeTools(args.tools),
    canWrite: Boolean(args.canWrite),
    prompt: args.prompt || '',
    custom: true,
  });
  ctx.store('agents').set('custom', custom);
  ctx.emit('agent:saved', { name });
  return { status: 'ok', name, count: custom.length };
}

function normalizeTools(tools) {
  const list = Array.isArray(tools) ? tools : String(tools || '').split(',');
  const clean = list.map((t) => String(t).trim()).filter(Boolean);
  return clean.length ? clean : PLAN_TOOLS;
}

/* Edit a custom agent. The built-in build/plan presets are immutable; renaming
 * removes the previous entry so it is not listed twice. */
function updateAgent(ctx, args = {}) {
  const name = String(args.name || '').trim();
  if (!name) return { status: 'error', code: 'EEMPTY', detail: 'name is required' };
  const previous = String(args.previousName || '').trim();
  const presets = Object.keys(PRESETS);
  if (presets.includes(name) || (previous && presets.includes(previous))) {
    return { status: 'error', code: 'EBUILTIN', detail: 'Built-in agents cannot be edited' };
  }
  let custom = ctx.store('agents').get('custom', []);
  const existing = custom.find((a) => a.name === (previous || name));
  if (previous && previous !== name) custom = custom.filter((a) => a.name !== previous);
  custom = custom.filter((a) => a.name !== name);
  custom.push({
    name,
    label: args.label || name,
    description: args.description || '',
    tools: normalizeTools(args.tools === undefined ? (existing && existing.tools) : args.tools),
    canWrite: args.canWrite === undefined ? Boolean(existing && existing.canWrite) : Boolean(args.canWrite),
    prompt: args.prompt || '',
    custom: true,
  });
  ctx.store('agents').set('custom', custom);
  ctx.emit('agent:saved', { name, previous });
  return { status: 'ok', name, count: custom.length, edited: Boolean(existing) };
}

function removeAgent(ctx, args = {}) {
  const name = String(args.name || '').trim();
  if (!name) return { status: 'error', code: 'EEMPTY', detail: 'name is required' };
  if (Object.keys(PRESETS).includes(name)) return { status: 'error', code: 'EBUILTIN', detail: `${name} is a built-in agent` };
  const custom = ctx.store('agents').get('custom', []);
  if (!custom.some((a) => a.name === name)) return { status: 'error', code: 'ENOENT', detail: `Agent not found: ${name}` };
  const next = custom.filter((a) => a.name !== name);
  ctx.store('agents').set('custom', next);
  if (ctx.settings().get('agent', 'build') === name) setAgent(ctx, { agent: 'build' });
  ctx.emit('agent:removed', { name });
  return { status: 'ok', name, count: next.length };
}

module.exports = {
  id: 'F065',
  name: 'Build and Plan agents',
  part: 2,
  description: 'Switchable build/plan agent presets where plan mode refuses every mutating tool.',
  functions: ['setAgent'],
  actions: { setAgent, getAgent, listAgents, allowedTools, gateTool, addAgent, updateAgent, removeAgent, PRESETS },
  async selftest(ctx) {
    const build = setAgent(ctx, { agent: 'build' });
    const plan = setAgent(ctx, { agent: 'plan' });
    const blocked = gateTool(ctx, { tool: 'write' });
    const allowed = gateTool(ctx, { tool: 'read' });
    const tools = allowedTools(ctx, {});
    const custom = addAgent(ctx, { name: 'selftest-agent', tools: ['read', 'grep'], canWrite: false });
    const listed = listAgents(ctx);
    const builtinEdit = updateAgent(ctx, { name: 'build', description: 'nope' });
    const renamed = updateAgent(ctx, { name: 'selftest-agent-2', previousName: 'selftest-agent', tools: 'read', prompt: 'Look only.' });
    const afterEdit = listAgents(ctx).agents.filter((a) => /^selftest-agent/.test(a.name));
    const removed = removeAgent(ctx, { name: 'selftest-agent-2' });
    const missing = removeAgent(ctx, { name: 'selftest-agent-2' });
    setAgent(ctx, { agent: 'build' });
    ctx.store('agents').set('custom', []);
    return {
      ok: build.canWrite === true && plan.canWrite === false && blocked.allowed === false && allowed.allowed === true && !tools.tools.includes('write') && custom.status === 'ok' && listed.agents.some((a) => a.name === 'selftest-agent')
        && builtinEdit.code === 'EBUILTIN' && renamed.status === 'ok' && afterEdit.length === 1 && afterEdit[0].name === 'selftest-agent-2' && afterEdit[0].tools.length === 1
        && removed.status === 'ok' && missing.code === 'ENOENT',
      detail: `buildWrite=${build.canWrite} planWrite=${plan.canWrite} writeGated=${!blocked.allowed} renamed=${renamed.name} builtinGuard=${builtinEdit.code} removed=${removed.status}`,
    };
  },
};