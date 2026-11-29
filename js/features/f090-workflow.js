'use strict';
// F090 Agentic workflows: a task-aware team of agents, sub-agents and
// multi-agent runs, with a model selectable per task (planning, coding,
// review, research, docs, tests, photos/vision…).
//
// Every step is a sub-agent with its own tool grant and its own model. Steps run
// in order (each sees the previous result) or in parallel when independent.
// Task→model assignments persist in the `workflow` store and fall back to the
// conversation model, so a workflow is usable before anything is configured.
const { id } = require('../core/util');

const TASKS = {
  planning: {
    label: 'Planning',
    description: 'Breaks the request into an ordered plan.',
    agent: 'plan',
    tools: ['read', 'glob', 'grep', 'todo'],
    prompt: 'Produce a short, ordered implementation plan. List risks and files to touch. Do not edit anything.',
  },
  research: {
    label: 'Research',
    description: 'Gathers facts from the codebase and the web.',
    agent: 'explore',
    tools: ['read', 'glob', 'grep', 'webfetch', 'websearch'],
    prompt: 'Gather the facts needed for this task. Cite the files and findings that matter. Do not edit anything.',
  },
  coding: {
    label: 'Coding',
    description: 'Writes the change and keeps checks green.',
    agent: 'build',
    tools: ['read', 'write', 'edit', 'multiedit', 'patch', 'bash', 'glob', 'grep', 'todo'],
    prompt: 'Implement the task. Keep edits focused, follow the project instructions, and run the checks the project provides.',
  },
  testing: {
    label: 'Testing',
    description: 'Runs the project checks and fixes regressions.',
    agent: 'build',
    tools: ['read', 'glob', 'grep', 'bash', 'edit'],
    prompt: 'Verify the change. Run the relevant tests and checks, fix only regressions caused by this work, and report the exact commands and results.',
  },
  review: {
    label: 'Review',
    description: 'Read-only review; blocking issues first.',
    agent: 'plan',
    tools: ['read', 'glob', 'grep', 'bash'],
    prompt: 'Review the result like a strict senior engineer. Report blocking issues first, then nits. Do not edit files.',
  },
  docs: {
    label: 'Docs',
    description: 'Writes README and SPEC notes.',
    agent: 'build',
    tools: ['read', 'write', 'edit', 'glob', 'grep'],
    prompt: 'Document the change where the project keeps its documentation. Match the existing tone and structure.',
  },
  photos: {
    label: 'Photos & screenshots',
    description: 'Vision model for images and screenshots.',
    agent: 'general',
    tools: ['read', 'glob'],
    vision: true,
    prompt: 'Describe and analyse the attached image or screenshot. Point out layout, text and visual problems precisely.',
  },
};

const TASK_ORDER = ['planning', 'research', 'coding', 'testing', 'review', 'docs', 'photos'];
const DEFAULT_PIPELINE = ['planning', 'coding', 'testing', 'review'];

function taskStore(ctx) {
  const store = ctx.store('workflow');
  return {
    store,
    models: () => store.get('taskModels', {}) || {},
    workflows: () => store.get('workflows', []) || [],
  };
}

function taskKind(value) {
  const name = String(value || '').trim().toLowerCase();
  if (TASKS[name]) return name;
  if (name === 'plan' || name === 'planner') return 'planning';
  if (name === 'code' || name === 'coding' || name === 'implement') return 'coding';
  if (name === 'test' || name === 'tests' || name === 'verify') return 'testing';
  if (name === 'image' || name === 'images' || name === 'vision' || name === 'photo') return 'photos';
  if (name === 'document' || name === 'documentation') return 'docs';
  return null;
}

function currentModel(ctx) {
  return ctx.settings().get('model', 'ultron-local');
}

/* A task model is only worth using if its provider still has a key. The
 * catalogue cache can outlive a removed key, so check before the run instead
 * of failing every step with "API key is missing". */
function providerOf(model) {
  const idx = String(model || '').indexOf(':');
  return idx > 0 ? String(model).slice(0, idx) : null;
}

function modelUsable(ctx, model) {
  const name = String(model || '');
  if (name === 'ultron-local') return true;
  if (/^gemini/i.test(name)) {
    try { return ctx.keys.has('gemini'); } catch { return true; }
  }
  const prefix = providerOf(name);
  if (!prefix) return true;
  if (!ctx.features.has('F066')) return true;
  try {
    const res = ctx.features.get('F066').actions.listProviders(ctx);
    const provider = (res.providers || []).find((p) => p.id === prefix);
    return provider ? Boolean(provider.hasKey) : true;
  } catch {
    return true;
  }
}

/* First usable model: the conversation model if it still works, else any
 * catalogued model whose provider has a key, else the offline model. */
function firstUsableModel(ctx) {
  const preferred = currentModel(ctx);
  if (modelUsable(ctx, preferred)) return preferred;
  if (ctx.features.has('F007')) {
    try {
      const cached = ctx.store('models').get('cache', null);
      for (const model of (cached && cached.models) || []) {
        if (modelUsable(ctx, model.id)) return model.id;
      }
    } catch {}
  }
  return 'ultron-local';
}

/* Resolve a task model and downgrade it when its provider lost its key. */
function usableTaskModel(ctx, args = {}) {
  const resolved = resolveTaskModel(ctx, args);
  if (modelUsable(ctx, resolved.model)) return resolved;
  return { ...resolved, model: firstUsableModel(ctx), source: 'fallback', fallbackFrom: resolved.model };
}

/* Per-task model selection. `<task>` accepts the canonical name or a common
 * alias (code, test, image…). An empty model clears the override. */
function setTaskModel(ctx, args = {}) {
  const task = taskKind(args.task || args.kind);
  if (!task) return { status: 'error', code: 'ETASK', detail: `Unknown task: ${args.task || args.kind}`, tasks: TASK_ORDER };
  const model = String(args.model || '').trim();
  const { store, models } = taskStore(ctx);
  const next = { ...models() };
  if (!model || model === 'default' || model === 'inherit' || model === currentModel(ctx)) delete next[task];
  else next[task] = model;
  store.set('taskModels', next);
  ctx.emit('workflow:changed', { task, model: model || null, taskModels: next });
  return { status: 'ok', task, model: next[task] || null, taskModels: next };
}

function listTaskModels(ctx) {
  const assigned = taskStore(ctx).models();
  const fallback = currentModel(ctx);
  return {
    status: 'ok',
    defaultModel: fallback,
    tasks: TASK_ORDER.map((task) => ({
      task,
      label: TASKS[task].label,
      description: TASKS[task].description,
      agent: TASKS[task].agent,
      tools: TASKS[task].tools,
      vision: Boolean(TASKS[task].vision),
      model: assigned[task] || fallback,
      source: assigned[task] ? 'task' : 'default',
    })),
    assigned,
  };
}

/* explicit step/agent model > per-task assignment > conversation model. */
function resolveTaskModel(ctx, args = {}) {
  const task = taskKind(args.task || args.kind) || 'coding';
  const explicit = String(args.model || '').trim();
  if (explicit) return { status: 'ok', task, model: explicit, source: 'explicit' };
  const assigned = taskStore(ctx).models()[task];
  if (assigned) return { status: 'ok', task, model: assigned, source: 'task' };
  return { status: 'ok', task, model: currentModel(ctx), source: 'default' };
}

function toolsFor(ctx, agent) {
  if (ctx.features.has('F065')) {
    try {
      const res = ctx.features.get('F065').actions.allowedTools(ctx, { agent });
      if (res && Array.isArray(res.tools)) return res.tools;
    } catch {}
  }
  return TASKS.coding.tools;
}

function normalizeStep(ctx, step, index = 0) {
  if (typeof step === 'string') step = { task: step };
  const task = taskKind(step.task || step.kind) || 'coding';
  const model = String(step.model || '').trim();
  return {
    id: step.id || `${task}-${index + 1}`,
    task,
    label: TASKS[task].label,
    agent: String(step.agent || TASKS[task].agent),
    model: model || null,
    prompt: String(step.prompt || TASKS[task].prompt),
    tools: Array.isArray(step.tools) ? step.tools : TASKS[task].tools,
  };
}

function planWorkflow(ctx, args = {}) {
  const goal = String(args.goal || args.prompt || args.task || '').trim();
  if (!goal) return { status: 'error', code: 'EEMPTY', detail: 'goal is required' };
  const requested = Array.isArray(args.steps) && args.steps.length ? args.steps : DEFAULT_PIPELINE;
  const steps = requested.map((step, index) => normalizeStep(ctx, step, index));
  const seen = new Set();
  for (const step of steps) {
    const resolved = resolveTaskModel(ctx, { task: step.task, model: step.model });
    step.model = resolved.model;
    step.modelSource = resolved.source;
    seen.add(step.task);
  }
  const workflow = {
    id: args.id || id('workflow'),
    name: String(args.name || goal.slice(0, 60) || 'Workflow'),
    goal,
    steps,
    createdAt: new Date().toISOString(),
  };
  return { status: 'ok', workflow, tasks: [...seen], ...workflow };
}

function listWorkflows(ctx) {
  return { status: 'ok', workflows: taskStore(ctx).workflows() };
}

function saveWorkflow(ctx, args = {}) {
  const planned = args.workflow ? { status: 'ok', workflow: args.workflow } : planWorkflow(ctx, args);
  if (planned.status !== 'ok') return planned;
  const workflow = planned.workflow;
  const { store, workflows } = taskStore(ctx);
  const next = workflows().filter((w) => w.id !== workflow.id && w.name !== workflow.name);
  next.push(workflow);
  store.set('workflows', next);
  ctx.emit('workflow:changed', { workflow: workflow.id, saved: true });
  return { status: 'ok', workflow, count: next.length };
}

function removeWorkflow(ctx, args = {}) {
  const key = String(args.id || args.name || '');
  const { store, workflows } = taskStore(ctx);
  const next = workflows().filter((w) => w.id !== key && w.name !== key);
  if (next.length === workflows().length) return { status: 'error', code: 'ENOENT', detail: `No workflow ${key}` };
  store.set('workflows', next);
  return { status: 'ok', removed: key, count: next.length };
}

function stepMessages(step, prior, goal) {
  const messages = [];
  if (prior.length) messages.push({ role: 'assistant', content: `Previous steps produced:\n${prior.map((p) => `## ${p.label} (${p.model})\n${p.summary || p.error || ''}`).join('\n\n')}` });
  const prompt = [step.prompt, goal ? `Goal: ${goal}` : '', prior.length ? 'Build on the previous steps; do not repeat their work.' : '']
    .filter(Boolean).join('\n\n');
  messages.push({ role: 'user', content: prompt });
  return messages;
}

async function executeStep(ctx, step, { goal, prior, callModel, maxTurns }) {
  const resolved = usableTaskModel(ctx, { task: step.task, model: step.model });
  const model = resolved.model;
  const started = Date.now();
  ctx.emit('workflow:step', { task: step.task, agent: step.agent, model, status: 'started' });
  try {
    if (!callModel && ctx.features.has('F001')) {
      const out = await ctx.invoke('F001', 'runTurn', {
        prompt: undefined,
        messages: stepMessages(step, prior, goal),
        model,
        tools: step.tools,
        maxTurns: Number(maxTurns || 4),
        // A multi-agent run must not pass off simulated text as the model's
        // answer. Unusable models were already downgraded above, so a failure
        // here is real and worth reporting per step.
        strictProvider: model !== 'ultron-local',
      });
      const summary = (out.transcript || []).filter((t) => t.role === 'assistant').map((t) => t.content).filter(Boolean).join('\n').slice(0, 4000);
      const usage = out.usage || { inputTokens: 0, outputTokens: 0 };
      ctx.emit('workflow:step', { task: step.task, model, status: 'done', ms: Date.now() - started });
      return { ...step, model, modelSource: resolved.source, fallbackFrom: resolved.fallbackFrom, offline: model === 'ultron-local', status: 'ok', summary: summary || '(no assistant text)', usage, ms: Date.now() - started };
    }
    // Injected model (tests, previews): one turn, no tools.
    const reply = await callModel({ model, messages: stepMessages(step, prior, goal), task: step.task, agent: step.agent });
    const summary = String((reply && reply.content) || reply || '').slice(0, 4000);
    ctx.emit('workflow:step', { task: step.task, model, status: 'done', ms: Date.now() - started });
    return { ...step, model, modelSource: resolved.source, fallbackFrom: resolved.fallbackFrom, offline: model === 'ultron-local', status: 'ok', summary, usage: (reply && reply.usage) || { inputTokens: 0, outputTokens: 0 }, ms: Date.now() - started };
  } catch (error) {
    ctx.emit('workflow:step', { task: step.task, model, status: 'error', error: error.message });
    return { ...step, model, modelSource: resolved.source, fallbackFrom: resolved.fallbackFrom, offline: model === 'ultron-local', status: 'error', error: error.message, ms: Date.now() - started };
  }
}

/* Run a workflow: sequential by default (later steps see earlier results);
 * `parallel: true` runs every step with its own model at the same time. */
async function runWorkflow(ctx, args = {}) {
  let workflow = args.workflow;
  if (!workflow && args.name) workflow = taskStore(ctx).workflows().find((w) => w.id === args.name || w.name === args.name);
  if (!workflow) {
    const planned = planWorkflow(ctx, args);
    if (planned.status !== 'ok') return planned;
    workflow = planned.workflow;
  }
  const steps = (workflow.steps || []).map((step, index) => normalizeStep(ctx, step, index));
  if (!steps.length) return { status: 'error', code: 'EEMPTY', detail: 'workflow has no steps' };
  const callModel = typeof args.callModel === 'function' ? args.callModel : null;
  const goal = String(args.prompt || workflow.goal || '');
  const started = Date.now();
  ctx.emit('workflow:started', { id: workflow.id, name: workflow.name, steps: steps.length, parallel: Boolean(args.parallel) });

  let results;
  if (args.parallel) {
    results = await Promise.all(steps.map((step) => executeStep(ctx, step, { goal, prior: [], callModel, maxTurns: args.maxTurns })));
  } else {
    results = [];
    for (const step of steps) {
      if (ctx.runToken !== undefined && args.token !== undefined && ctx.runToken !== args.token) break;
      results.push(await executeStep(ctx, step, { goal, prior: results.filter((r) => r.status === 'ok'), callModel, maxTurns: args.maxTurns }));
    }
  }
  const failed = results.filter((r) => r.status === 'error');
  const usage = results.reduce((acc, r) => ({
    inputTokens: acc.inputTokens + ((r.usage && r.usage.inputTokens) || 0),
    outputTokens: acc.outputTokens + ((r.usage && r.usage.outputTokens) || 0),
  }), { inputTokens: 0, outputTokens: 0 });
  const summary = {
    id: workflow.id,
    name: workflow.name,
    goal,
    status: failed.length ? (results.some((r) => r.status === 'ok') ? 'partial' : 'failed') : 'ok',
    ok: failed.length === 0,
    steps: results,
    failed: failed.length,
    parallel: Boolean(args.parallel),
    durationMs: Date.now() - started,
    usage,
    models: [...new Set(results.map((r) => r.model))],
  };
  ctx.emit('workflow:done', { id: workflow.id, status: summary.status, failed: failed.length, durationMs: summary.durationMs });
  return summary;
}

/* One sub-agent for one task, with that task's model. */
async function delegate(ctx, args = {}) {
  const task = taskKind(args.task || args.kind) || 'coding';
  const resolved = usableTaskModel(ctx, { task, model: args.model });
  const definition = TASKS[task];
  const agent = String(args.agent || definition.agent);
  const prompt = String(args.prompt || args.goal || '').trim();
  if (!prompt) return { status: 'error', code: 'EEMPTY', detail: 'prompt is required' };
  if (!ctx.features.has('F024')) {
    return { status: 'ok', task, agent, model: resolved.model, summary: `Delegated ${task} without a sub-agent runner: ${prompt.slice(0, 120)}`, turns: 0 };
  }
  const out = await ctx.invoke('F024', 'runSubagent', {
    agent,
    task: prompt,
    model: resolved.model,
    useModel: args.useModel,
    maxTurns: Number(args.maxTurns || 4),
    ...(typeof args.callModel === 'function' ? { callModel: args.callModel } : {}),
  });
  return { ...out, task, requestedModel: resolved.model, modelSource: resolved.source, fallbackFrom: resolved.fallbackFrom, tools: out.tools || definition.tools };
}

module.exports = {
  id: 'F090',
  name: 'Agentic workflows',
  part: 3,
  description: 'Task-aware agents, sub-agents and multi-agent pipelines with a model selectable per task (planning, coding, review, research, docs, tests, photos).',
  functions: ['listTaskModels', 'setTaskModel', 'planWorkflow', 'runWorkflow', 'delegate'],
  actions: {
    listTaskModels, setTaskModel, resolveTaskModel, planWorkflow, runWorkflow, delegate,
    listWorkflows, saveWorkflow, removeWorkflow, TASKS,
  },
  async selftest(ctx) {
    const store = taskStore(ctx).store;
    const savedModels = taskStore(ctx).models();
    const savedWorkflows = taskStore(ctx).workflows();
    try {
      store.delete('taskModels');
      store.delete('workflows');
      const defaultModel = currentModel(ctx);
      const initial = listTaskModels(ctx);
      const setPlan = setTaskModel(ctx, { task: 'plan', model: 'planning-model' });
      const setCode = setTaskModel(ctx, { task: 'code', model: 'coding-model' });
      const setPhoto = setTaskModel(ctx, { task: 'images', model: 'vision-model' });
      const resolvedPlan = resolveTaskModel(ctx, { task: 'planning' });
      const resolvedCode = resolveTaskModel(ctx, { task: 'coding', model: 'explicit-model' });
      const resolvedDocs = resolveTaskModel(ctx, { task: 'docs' });
      const cleared = setTaskModel(ctx, { task: 'code', model: 'default' });
      const afterClear = listTaskModels(ctx);

      const planned = planWorkflow(ctx, { goal: 'Add profile settings', steps: ['planning', 'coding', 'review'] });
      const stepModels = planned.workflow.steps.map((s) => s.model);
      const saved = saveWorkflow(ctx, { goal: 'Add profile settings', steps: ['plan', 'coding'] });
      const listed = listWorkflows(ctx);

      setTaskModel(ctx, { task: 'planning', model: 'planning-model' });
      setTaskModel(ctx, { task: 'review', model: 'review-model' });
      const seen = [];
      const fake = async ({ model, task }) => {
        seen.push({ task, model });
        return { content: `${task}@${model}`, usage: { inputTokens: 2, outputTokens: 3 } };
      };
      const run = await runWorkflow(ctx, {
        goal: 'Fix the login form',
        steps: ['planning', 'review'],
        callModel: async (payload) => { await new Promise((r) => setTimeout(r, 30)); return fake(payload); },
        parallel: true,
      });
      const sequential = await runWorkflow(ctx, {
        goal: 'Fix the login form',
        steps: ['planning', 'review'],
        callModel: fake,
      });
      const delegated = await delegate(ctx, { task: 'photos', prompt: 'Read the attached screenshot', useModel: false });

      const parallelOk = run.status === 'ok' && run.failed === 0 && run.steps.length === 2
        && new Set(seen.map((s) => s.model)).size === 2
        && run.models.includes('planning-model') && run.models.includes('review-model')
        && run.usage.inputTokens === 4 && run.usage.outputTokens === 6
        && run.durationMs < 120;
      const sequentialOk = sequential.status === 'ok' && sequential.steps[1].summary === 'review@review-model';
      const tasksOk = initial.tasks.length === TASK_ORDER.length
        && initial.tasks.every((t) => t.model === defaultModel && t.source === 'default')
        && setPlan.status === 'ok' && setCode.status === 'ok' && setPhoto.task === 'photos'
        && resolvedPlan.model === 'planning-model' && resolvedCode.model === 'explicit-model' && resolvedCode.source === 'explicit'
        && resolvedDocs.model === defaultModel && cleared.model === null
        && afterClear.tasks.find((t) => t.task === 'coding').source === 'default';
      const planOk = planned.status === 'ok' && planned.workflow.steps.length === 3
        && stepModels[0] === 'planning-model' && stepModels[1] === defaultModel;
      const storeOk = saved.status === 'ok' && listed.workflows.length === 1 && listed.workflows[0].name === 'Add profile settings'
        && removeWorkflow(ctx, { name: 'Add profile settings' }).status === 'ok' && listWorkflows(ctx).workflows.length === 0;
      const delegateOk = delegated.status === 'ok' && delegated.task === 'photos' && delegated.requestedModel === 'vision-model';
      return {
        ok: tasksOk && planOk && storeOk && parallelOk && sequentialOk && delegateOk,
        detail: `tasks=${initial.tasks.length} plan=${planned.workflow.steps.map((s) => `${s.task}:${s.model}`).join(',')} parallel=${run.status}/${run.durationMs}ms models=${run.models.join('+')} seq=${sequential.status} delegate=${delegated.requestedModel} saved=${storeOk}`,
      };
    } finally {
      store.set('taskModels', savedModels);
      store.set('workflows', savedWorkflows);
    }
  },
};
