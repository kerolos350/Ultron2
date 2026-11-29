'use strict';
// F024 Subagent tool: a fresh, tool-limited loop that returns one summary.
const { id } = require('../core/util');

const ALLOWED = { explore: ['read', 'glob', 'grep'], general: ['read', 'glob', 'grep', 'bash'], plan: ['read', 'glob', 'grep'], build: ['read', 'glob', 'grep', 'write', 'edit', 'bash'] };

async function runSubagent(ctx, args = {}) {
  const agent = Object.prototype.hasOwnProperty.call(ALLOWED, args.agent) ? args.agent : 'explore';
  const granted = ALLOWED[agent];
  // `args.tools` comes from the model's tool call. It may narrow the agent's
  // grant but must never widen it — otherwise `task` becomes a sandbox escape.
  const requested = Array.isArray(args.tools) ? args.tools : granted;
  const allowedTools = requested.filter((name) => granted.includes(name));
  if (!allowedTools.length) allowedTools.push(...granted);
  const task = String(args.task || args.prompt || '');
  if (!task) return { status: 'error', code: 'EEMPTY', detail: 'task is required' };
  const subId = args.id || id('subagent');
  const model = String(args.model || '').trim();
  const callModel = typeof args.callModel === 'function' ? args.callModel : null;
  ctx.emit('subagent:started', { id: subId, agent, task, tools: allowedTools, model: model || null });

  /* A sub-agent may run on its own model (F090 assigns one per task). Run the
   * model loop whenever a real model or an injected caller is available; the
   * offline deterministic path stays for tests and keyless installs. */
  if (ctx.features.has('F001') && args.useModel !== false && (callModel || (model && model !== 'ultron-local'))) {
    try {
      const result = await ctx.invoke('F001', 'runTurn', {
        prompt: task,
        messages: args.messages || [],
        maxTurns: Number(args.maxTurns || 4),
        tools: allowedTools,
        model: model || undefined,
        ...(callModel ? { callModel } : {}),
      });
      const summary = (result.transcript || []).filter((t) => t.role === 'assistant').map((t) => t.content).join('\n').slice(0, 2000);
      ctx.emit('subagent:done', { id: subId, agent, summary, model: model || null });
      return { status: 'ok', id: subId, agent, model: model || null, tools: allowedTools, summary, turns: result.turns };
    } catch (error) {
      // Fall through to the deterministic path so one unavailable model does
      // not abort a whole workflow.
      ctx.log('warn', `subagent ${agent} model ${model || '(default)'} failed: ${error.message}`);
    }
  }

  // Offline deterministic plan: inspect the repo with the allowed read-only tools.
  const findings = [];
  if (allowedTools.includes('glob') && ctx.features.has('F017')) {
    const glob = await ctx.invoke('F017', 'toolGlob', { pattern: args.pattern || '**/*.js', limit: 10 });
    findings.push(`${glob.count} matching files (showing ${Math.min(3, glob.count)}: ${glob.files.slice(0, 3).map((f) => f.rel).join(', ')})`);
  }
  if (allowedTools.includes('grep') && args.query && ctx.features.has('F018')) {
    const grep = await ctx.invoke('F018', 'toolGrep', { pattern: args.query, countOnly: true, path: ctx.root });
    findings.push(`${grep.count} matches for "${args.query}"`);
  }
  const summary = `Subagent ${agent} finished "${task.slice(0, 120)}". Tools: ${allowedTools.join(', ')}. ${findings.join(' ')}`.trim();
  ctx.emit('subagent:done', { id: subId, agent, summary, model: model || null });
  return { status: 'ok', id: subId, agent, model: model || null, tools: allowedTools, findings, summary, turns: 1 };
}

function toolTask(ctx, args = {}) {
  return runSubagent(ctx, args);
}

module.exports = {
  id: 'F024',
  name: 'Subagent tool',
  part: 1,
  description: 'Fresh context loop with a restricted tool set that returns a single summary.',
  functions: ['toolTask', 'runSubagent'],
  actions: { toolTask, runSubagent, allowedTools: (ctx, args = {}) => ({ status: 'ok', agent: Object.prototype.hasOwnProperty.call(ALLOWED, args.agent) ? args.agent : 'explore', tools: ALLOWED[Object.prototype.hasOwnProperty.call(ALLOWED, args.agent) ? args.agent : 'explore'] }) },
  async selftest(ctx) {
    const started = [];
    const off = ctx.events.on('subagent:started', (p) => started.push(p));
    const res = await runSubagent(ctx, { agent: 'explore', task: 'find javascript files', query: 'id:', useModel: false });
    // A model-supplied tool list must not widen the agent's grant.
    const escalated = await runSubagent(ctx, { agent: 'explore', task: 'try to write', tools: ['bash', 'write'], useModel: false });
    off();
    return { ok: res.status === 'ok' && res.tools.includes('read') && !res.tools.includes('write') && !escalated.tools.includes('bash') && !escalated.tools.includes('write') && started.length === 2 && res.summary.includes('explore'), detail: `agent=${res.agent} tools=${res.tools.join(',')} escalated=${escalated.tools.join(',')} findings=${(res.findings || []).length}` };
  },
};