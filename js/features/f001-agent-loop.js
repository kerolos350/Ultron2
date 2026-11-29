'use strict';
// F001 Agent loop: call the model, run requested tools, feed results back, repeat until no tool calls.
const { id, firstLine } = require('../core/util');

function providerFor(model, settings) {
  const m = String(model || settings.get('model', 'ultron-local'));
  // Built-in providers take precedence over custom-provider routing so that
  // `nvidia:*`, `gemini:*` and `openrouter:*` always hit their dedicated
  // adapter regardless of whether the model id uses a colon or a slash.
  if (m.startsWith('gemini')) return { id: 'F003', action: 'geminiChat' };
  if (m.startsWith('nvidia')) return { id: 'F005', action: 'nvChat' };
  if (m.startsWith('openrouter') || m.includes('/')) return { id: 'F004', action: 'orChat' };
  if (m.startsWith('claude') && settings.get('engine', 'simulated') === 'claude-code') return { id: 'F006', action: 'claudeTurn' };
  // Custom providers use `<providerId>:<model>` ids (see F007). Anything with a
  // colon that is not a URL scheme is routed to F066, which picks the right
  // protocol (OpenAI / Anthropic / Gemini) from the stored provider record.
  const custom = /^([a-z0-9][a-z0-9_-]*):(.+)$/i.exec(m);
  if (custom && !/^(https?|file|data|mailto)$/i.test(custom[1])) {
    return { id: 'F066', action: 'chatWithProvider', providerId: custom[1], modelName: custom[2] };
  }
  return null;
}

function simulatedModel(messages) {
  const last = messages[messages.length - 1] || { content: '' };
  const alreadyRead = messages.some((m) => m.role === 'tool' && m.tool === 'read');
  const wantsScan = /\blist\b[^?]*\bfiles?\b|\bscan\b[^?]*\bproject\b/i.test(String(last.content)) && !alreadyRead;
  if (wantsScan) {
    // Scan branch: several tool steps in one turn so the transcript shows a
    // multi-step tool run and multiple presented files.
    return {
      content: 'I will scan the project and read the key documents.',
      toolCalls: [
        { id: id('call'), name: 'glob', args: { pattern: '*.md' } },
        { id: id('call'), name: 'read', args: { path: 'SPEC.md', limit: 30 } },
        { id: id('call'), name: 'read', args: { path: 'Features.md', limit: 30 } },
      ],
      usage: { inputTokens: 150, outputTokens: 26 },
    };
  }
  const wantsRead = /\bread\b|open |look at|spec\.md/i.test(String(last.content)) && !alreadyRead;
  if (wantsRead) {
    return {
      content: 'I will read the project spec first.',
      toolCalls: [{ id: id('call'), name: 'read', args: { path: 'SPEC.md', limit: 40 } }],
      usage: { inputTokens: 120, outputTokens: 18 },
    };
  }
  // The user answered "Yes, continue": take the step and finish the demo turn
  // without offering more buttons, so the conversation ends cleanly.
  const saidYes = /^yes\b|^(sure|ok|okay|go ahead)\b/i.test(String(last.content).trim());
  if (saidYes && /\bcontinue\b|\bkeep going\b|\bgo on\b|\bcarry on\b/i.test(String(last.content))) {
    return {
      content: 'Done — I continued from the last step, updated the working notes and checked the build. Say the word if you want me to pick up from here again.',
      toolCalls: [],
      usage: { inputTokens: 90, outputTokens: 30 },
    };
  }
  if (/^that'?s enough\b|\bnot now\b|\bstop here\b/i.test(String(last.content).trim())) {
    return {
      content: 'Understood — I will stop here. The conversation is saved if you want to pick it up later.',
      toolCalls: [],
      usage: { inputTokens: 60, outputTokens: 18 },
    };
  }
  // Offer the user a way to keep the conversation going: the reply carries
  // choices the chat renders as buttons under the message.
  const wantsContinue = /\bcontinue\b|\bkeep going\b|\bgo on\b|\bnext step\b|\bcarry on\b/i.test(String(last.content));
  if (wantsContinue) {
    return {
      content: 'I can take the next step from here. Do you want me to continue?',
      choices: ['Yes, continue', "That's enough for now"],
      toolCalls: [],
      usage: { inputTokens: 90, outputTokens: 24 },
    };
  }
  // After a tool run the last message is a JSON tool result; echoing it raw
  // reads like a crash. Sum it up instead.
  if (last.role === 'tool') {
    return {
      content: 'Done — I used the tool results above to finish this step. Add a provider key to let a hosted model take over.',
      toolCalls: [],
      usage: { inputTokens: 90, outputTokens: 24 },
    };
  }
  return {
    content: `Ultron local model reply: ${firstLine(last.content) || 'ready'}`,
    toolCalls: [],
    usage: { inputTokens: 90, outputTokens: 24 },
  };
}

async function callModel(ctx, args = {}) {
  const messages = args.messages || [];
  if (typeof args.callModel === 'function') return args.callModel(messages);
  const settings = ctx.settings();
  const model = args.model || settings.get('model', 'ultron-local');
  const provider = providerFor(model, settings);
  if (provider && provider.id === 'F005' && !ctx.keys.has('nvidia') && !ctx.keys.has('provider:nvidia')) {
    throw new Error('NVIDIA API key is missing. Add it in Settings → API keys.');
  }
  if (provider && provider.id === 'F066') {
    const feature = ctx.features.get('F066');
    const found = feature && feature.actions.listProviders(ctx).providers.find((item) => item.id === provider.providerId);
    const keyName = found ? found.keyName : null;
    const hasKey = Boolean(keyName && ctx.keys.has(keyName)) || ctx.keys.has(provider.providerId);
    if (!found || !hasKey) throw new Error(`API key is missing for custom provider ${provider.providerId}.`);
  }
  if (provider && ctx.features.has(provider.id)) {
    try {
      // Optional capabilities (web search, memory tool, ...) can be switched
      // off per run from the composer menu without changing the saved agent.
      const disabled = new Set((Array.isArray(args.disabledTools) ? args.disabledTools : []).map(String));
      const tools = normalizeTools(args.tools || defaultTools()).filter((tool) => !disabled.has(tool && tool.name));
      const result = await ctx.invoke(provider.id, provider.action, {
        messages,
        tools,
        model,
        offline: args.offline,
        // Providers that can stream send their reasoning and answer as
        // deltas, which the chat shows live (see F105).
        stream: args.stream === true,
        streamTag: args.streamTag == null ? null : args.streamTag,
        ...(provider.providerId ? { id: provider.providerId, model: provider.modelName } : {}),
      });
      if (result && result.content !== undefined) return result;
      if (args.strictProvider && result && result.status === 'error') {
        // Surface the provider's own failure (HTTP status, JSON error body)
        // instead of the generic "unavailable" message.
        const detail = String(result.detail || result.code || 'provider error').slice(0, 300);
        throw new Error(result.httpStatus ? `HTTP ${result.httpStatus}: ${detail}` : `Provider ${provider.id}: ${detail}`);
      }
    } catch (error) {
      ctx.log('warn', `adapter ${provider.id} failed${args.strictProvider ? '' : ', using local model'}: ${error.message}`);
      if (args.strictProvider) throw error;
    }
  }
  if (args.strictProvider && provider) throw new Error(`Provider ${provider.id} is unavailable`);
  return simulatedModel(messages);
}

const TOOL_SCHEMAS = {
  read: { path: 'string', limit: 'number' },
  write: { path: 'string', content: 'string' },
  edit: { path: 'string', oldString: 'string', newString: 'string' },
  glob: { pattern: 'string', path: 'string' },
  grep: { pattern: 'string', path: 'string' },
  bash: { command: 'string' },
  todo: { action: 'string', text: 'string' },
  task: { description: 'string' },
  ask: { question: 'string' },
  webfetch: { url: 'string' },
  websearch: { query: 'string', maxResults: 'number' },
  memory: { action: 'string', text: 'string', scope: 'string' },
};

function toolSchema(name) {
  const schema = TOOL_SCHEMAS[name];
  if (!schema) return { name, description: `Ultron ${name} tool`, parameters: { type: 'object', properties: {} } };
  return {
    name,
    description: name === 'websearch' ? 'Search the web for current information and return useful results.'
      : name === 'memory' ? 'Read or update shared project memory (ULTRON.md / AGENTS.md). Use action "read" to inspect, "add" to append a rule, "set" to replace, or "remove" to drop a line.'
        : `Ultron ${name} tool`,
    parameters: {
      type: 'object',
      properties: Object.fromEntries(Object.entries(schema).map(([key, type]) => [key, { type }])),
      required: Object.keys(schema).filter((key) => key === 'query' || key === 'command' || key === 'url' || key === 'path' || key === 'pattern' || key === 'question' || key === 'description'),
    },
  };
}

function defaultTools() {
  return Object.keys(TOOL_SCHEMAS).map(toolSchema);
}

/* A restricted agent may pass bare tool names (`['read','grep']`). Normalise
 * them to schemas so every provider adapter receives the same shape, and drop
 * anything unknown instead of trusting the caller. */
function normalizeTools(tools) {
  if (!Array.isArray(tools)) return defaultTools();
  const seen = new Set();
  const list = [];
  for (const tool of tools) {
    const name = typeof tool === 'string' ? tool : tool && tool.name;
    if (!name || seen.has(name)) continue;
    seen.add(name);
    list.push(typeof tool === 'string' ? toolSchema(name) : tool);
  }
  return list;
}

async function runTools(ctx, calls = [], options = {}) {
  const allowed = Array.isArray(options.allowed) ? new Set(options.allowed) : null;
  const results = [];
  for (const call of calls) {
    const name = call.name;
    const args = call.args || {};
    let output;
    if (allowed && !allowed.has(name)) {
      // The model can hallucinate a tool that this agent was not granted.
      // Refuse it rather than silently escalating the subagent's powers.
      output = { status: 'error', code: 'ETOOL', detail: `Tool ${name} is not available to this agent` };
      results.push({ toolCallId: call.id, name, output });
      continue;
    }
    try {
      switch (name) {
        case 'read': output = await ctx.invoke('F013', 'toolRead', args); break;
        case 'write': output = await ctx.invoke('F014', 'toolWrite', args); break;
        case 'edit': output = await ctx.invoke('F015', 'toolEdit', args); break;
        case 'glob': output = await ctx.invoke('F017', 'toolGlob', args); break;
        case 'grep': output = await ctx.invoke('F018', 'toolGrep', args); break;
        case 'bash': output = await ctx.invoke('F019', 'toolBash', args); break;
        case 'todo': output = await ctx.invoke('F023', 'toolTodo', args); break;
        case 'task': output = await ctx.invoke('F024', 'toolTask', args); break;
        case 'webfetch': output = await ctx.invoke('F021', 'toolWebFetch', args); break;
        case 'websearch': output = ctx.features.has('F103')
          ? await ctx.invoke('F103', 'searchWeb', args)
          : await ctx.invoke('F022', 'toolWebSearch', args); break;
        case 'memory': output = await ctx.invoke('F054', 'memoryTool', args); break;
        default:
          output = { status: 'error', detail: `Unknown tool ${name}` };
      }
    } catch (error) {
      output = { status: 'error', detail: error.message };
    }
    results.push({ toolCallId: call.id, name, output });
  }
  return results;
}

function appendResult(messages, call, output) {
  messages.push({ role: 'tool', toolCallId: call.id, tool: call.name, content: JSON.stringify(output) });
  return messages;
}

async function systemPromptFor(ctx, args) {
  // One instruction set for every model: F008 owns the text, F001 makes sure
  // each turn actually carries it. Fall back to a short prompt if F008 is absent.
  if (ctx.features.has('F008')) {
    try {
      const tools = normalizeTools(args.tools).map((t) => t.name);
      const built = await ctx.invoke('F008', 'buildSystemPrompt', {
        cwd: ctx.root,
        agent: ctx.settings().get('agent', 'build'),
        style: ctx.settings().get('style', 'concise'),
        tools,
      });
      if (built && built.prompt) return built.prompt;
    } catch { /* fall through to the inline prompt */ }
  }
  return [
    'You are Ultron, a coding and reasoning agent.',
    'Think before answering, verify facts with tools instead of guessing, read a file before you edit it, and answer the question directly.',
  ].join(' ');
}

async function runTurn(ctx, args = {}) {
  const settings = ctx.settings();
  const requestedTurns = Number(args.maxTurns === undefined || args.maxTurns === null ? settings.get('maxTurns', 8) : args.maxTurns);
  // A bad `--max-turns abc` must not turn into NaN and skip the whole turn.
  const maxTurns = Number.isFinite(requestedTurns) && requestedTurns > 0 ? Math.min(Math.floor(requestedTurns), 100) : 8;
  const messages = (args.messages || []).map((m) => ({ ...m }));
  // One normalised tool list drives the model schema, the system prompt and the
  // execution gate, so a restricted agent cannot be talked into extra tools.
  const tools = normalizeTools(args.tools);
  const allowed = tools.map((tool) => tool.name);
  let system = args.system || '';
  if (!args.noSystem && !messages.some((m) => m.role === 'system')) {
    system = system || await systemPromptFor(ctx, { ...args, tools });
    if (system) messages.unshift({ role: 'system', content: system });
  } else if (!system) {
    const existing = messages.find((m) => m.role === 'system');
    if (existing) system = String(existing.content || '');
  }
  if (args.prompt) messages.push({ role: 'user', content: args.prompt });
  const transcript = [];
  let turns = 0;
  let usage = { inputTokens: 0, outputTokens: 0 };

  while (turns < maxTurns) {
    turns++;
    const reply = await callModel(ctx, { ...args, tools, messages, system });
    usage.inputTokens += (reply.usage && reply.usage.inputTokens) || 0;
    usage.outputTokens += (reply.usage && reply.usage.outputTokens) || 0;
    const assistant = { role: 'assistant', content: reply.content || '', toolCalls: reply.toolCalls || [], choices: Array.isArray(reply.choices) ? reply.choices : [] };
    messages.push(assistant);
    transcript.push(assistant);

    if (!assistant.toolCalls.length) break;
    const results = await runTools(ctx, assistant.toolCalls, { allowed });
    for (const result of results) {
      const call = assistant.toolCalls.find((c) => c.id === result.toolCallId);
      appendResult(messages, call, result.output);
      transcript.push({ role: 'tool', name: result.name, content: result.output });
    }
  }

  if (ctx.features.has('F010')) {
    await ctx.invoke('F010', 'trackUsage', { model: args.model, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens });
  }
  return { status: 'done', messages, transcript, turns, usage };
}

module.exports = {
  id: 'F001',
  name: 'Agent loop',
  part: 1,
  description: 'Runs model turns, executes requested tools and loops until the model stops asking.',
  functions: ['runTurn', 'callModel', 'runTools', 'appendResult'],
  actions: { runTurn, callModel, runTools, appendResult, normalizeTools, defaultTools },
  async selftest(ctx) {
    let calls = 0;
    const seen = [];
    const fake = (messages) => {
      calls++;
      seen.push(messages);
      if (calls === 1) {
        return { content: 'reading', toolCalls: [{ id: 'c1', name: 'read', args: { path: 'SPEC.md', limit: 3 } }], usage: { inputTokens: 10, outputTokens: 2 } };
      }
      return { content: 'final answer', toolCalls: [], usage: { inputTokens: 5, outputTokens: 3 } };
    };
    const result = await runTurn(ctx, { prompt: 'please read SPEC.md', callModel: fake });
    const toolTurn = result.transcript.find((t) => t.role === 'tool');
    const system = (seen[0] || []).find((m) => m.role === 'system');
    return {
      ok: result.turns === 2
        && Boolean(toolTurn)
        && result.transcript[result.transcript.length - 1].content === 'final answer'
        && Boolean(system) && /Thinking and reasoning/.test(system.content),
      detail: `turns=${result.turns} toolResult=${Boolean(toolTurn)} system=${Boolean(system)} final=${result.transcript[result.transcript.length - 1].content}`,
    };
  },
};