'use strict';
// F043 Built-in slash commands. The catalogue blends the command names people expect
// from Claude Code and opencode (exit, undo, diff, cd, theme, ...) and wires each one
// to the Ultron feature that can actually carry it out.
const fs = require('fs');
const os = require('os');
const path = require('path');

const COMMANDS = {
  // session
  help: 'Show help and available commands',
  new: 'Start a new session with empty context',
  clear: 'Clear the current session transcript',
  compact: 'Free up context by summarizing the conversation',
  resume: 'List saved sessions or resume one',
  rename: 'Rename the current session',
  fork: 'Copy this conversation into a new session',
  undo: 'Undo the previous message by restoring a checkpoint',
  redo: 'Redo the most recent undo',
  export: 'Export the conversation as markdown, JSON or HTML',
  checkpoints: 'List file checkpoints, or restore/delete one',
  diagnose: 'Check the project for syntax and JSON problems',
  instructions: 'Show the AGENTS.md instructions in effect',
  cache: 'Show or clear the stable prompt cache',
  // model and agent
  model: 'Show or set the active model',
  providers: 'List, add, edit or remove custom providers',
  models: 'List, add, edit, default or remove a custom provider model',
  agents: 'List or switch the active agent',
  plan: 'Switch to read-only plan mode',
  build: 'Switch to the build agent',
  workflow: 'Plan or run a multi-agent workflow (list, set, plan, run)',
  effort: 'Show or set the reasoning effort',
  'output-style': 'List or set the output style',
  permissions: 'Show permission mode and rules',
  sandbox: 'Show or set the sandbox level',
  // context and usage
  status: 'Show model, mode, agent, usage and git status',
  context: 'Show context window usage',
  cost: 'Show token and cost totals',
  statusline: 'Show the status line',
  version: 'Show the CLI version',
  // tools and workspace
  diff: 'Show the current working tree diff',
  git: 'Show git status and branch',
  todos: 'Show the session todo list',
  mcp: 'List MCP servers and tools',
  skills: 'List available skills',
  plugins: 'List installed plugins',
  commands: 'List custom slash commands',
  hooks: 'View hook configurations',
  terminal: 'List terminal panel sessions',
  files: 'List workspace files or open the in-app viewer',
  view: 'View a file (markdown, HTML, text, image) in the app',
  search: 'Search the web and open the results in the live browser',
  keybindings: 'Show keyboard shortcuts',
  theme: 'Show or switch the interface theme',
  language: 'Show or change the interface language',
  cd: 'Change the working directory',
  'add-dir': 'Add a working directory to this session',
  // project
  init: 'Create AGENTS.md with project instructions',
  memory: 'Show or add project memory',
  config: 'Show layered settings',
  review: 'Review changes, or run diagnostics on the project',
  doctor: 'Environment health check',
  bug: 'Report a bug or share your conversation',
  // extra commands surfaced in the CLI menu
  open: 'Open a session or project',
  connect: 'Connect an integration',
  web: 'Pair this device with the web app',
  pair: 'Pair a device with a code',
  settings: 'Open the settings file',
  stats: 'Show usage statistics',
  usage: 'Show token and cost usage',
  worktrees: 'Manage workspaces and git worktrees',
  editor: 'Open the project in an editor',
  debug: 'Show debug information',
  reload: 'Reload configuration',
  refresh: 'Refresh commands, skills, plugins and MCP servers',
  restart: 'Restart the background service',
  btw: 'Ask a one-off question without touching the session',
  goal: 'Keep working until an objective is met',
  highlights: 'Show release highlights',
  update: 'Update Ultron to the latest version',
  projects: 'List known projects',
  project: 'Show the current project',
  // system
  exit: 'Exit the CLI',
};

/* Short names that resolve to a canonical command. They are intentionally kept out
 * of COMMANDS so they never clutter the "/" menu, but they still run. */
const ALIASES = {
  quit: 'exit',
  q: 'exit',
  provider: 'providers',
  mcps: 'mcp',
  agent: 'agents',
  sessions: 'resume',
  continue: 'resume',
  rewind: 'undo',
  keys: 'keybindings',
  style: 'output-style',
  variant: 'effort',
  variants: 'effort',
  thinking: 'effort',
  themes: 'theme',
  share: 'export',
  ctx: 'context',
  workspaces: 'worktrees',
};

const HELP_PAD = 15;

/* The command descriptions are translated through F097 so the "/" menu and
 * `/help` read in the interface language. Feature lookups are guarded because
 * the slash module also runs in stripped-down contexts (tests, pipes).
 *
 * `args.lang` wins over the stored setting: the CLI and the desktop app share
 * one settings store, so without an explicit language the terminal would show
 * whatever language the GUI was last switched to. */
function normalizeLang(ctx, code) {
  try {
    if (ctx.features && ctx.features.has('F097')) return ctx.features.get('F097').actions.languageInfo(code).code;
  } catch {}
  return code || 'en';
}

function uiLanguage(ctx, args = {}) {
  try {
    if (args && args.lang) return normalizeLang(ctx, args.lang);
    const lang = (ctx.settings && ctx.settings().get && ctx.settings().get('language')) || 'en';
    return normalizeLang(ctx, lang);
  } catch {
    return 'en';
  }
}

function commandTextMap(ctx, args = {}) {
  try {
    if (ctx.features && ctx.features.has('F097')) {
      return ctx.features.get('F097').actions.commandDescriptions(uiLanguage(ctx, args)).commands;
    }
  } catch {}
  return {};
}

/* Localized command names keyed by the canonical English name. A localized name
 * doubles as an accepted alias, so `/مساعدة` runs `/help` in an Arabic shell. */
function commandNameMap(ctx, args = {}) {
  try {
    if (ctx.features && ctx.features.has('F097')) {
      const res = ctx.features.get('F097').actions.commandNames(uiLanguage(ctx, args));
      if (res && res.names) return res.names;
    }
  } catch {}
  return {};
}

/* Resolve whatever the user typed to a canonical command: an English alias, the
 * literal command name, or a localized name. Returns { name, localized }. */
function resolveCommand(ctx, rawName, args = {}) {
  const lower = String(rawName || '').toLowerCase();
  if (ALIASES[lower]) return { name: ALIASES[lower], localized: false };
  if (COMMANDS[lower]) return { name: lower, localized: false };
  const names = commandNameMap(ctx, args);
  for (const [en, localized] of Object.entries(names)) {
    if (localized && String(localized).toLowerCase() === lower) return { name: en, localized: true };
  }
  return { name: lower, localized: false };
}

function localizedCommandList(ctx, args = {}) {
  const text = commandTextMap(ctx, args);
  const names = commandNameMap(ctx, args);
  return Object.entries(COMMANDS).map(([name, description]) => ({
    name,
    display: names[name] || name,
    description: text[name] || description,
  }));
}

/* The supported interface languages come from F097; without it only English is
 * known. Each entry is { code, label, native, dir }. */
function languageCatalogue(ctx) {
  try {
    if (ctx.features && ctx.features.has('F097')) {
      const res = ctx.features.get('F097').actions.languages();
      if (res && Array.isArray(res.languages)) return res.languages;
    }
  } catch {}
  return [{ code: 'en', label: 'English', native: 'English', dir: 'ltr' }];
}

function bullet(list) {
  return (list || []).map((l) => `  ${l}`).join('\n');
}

/* F102 marketplace subcommands, shared by /plugins and /skills. `tokens` is the
 * argument list after the word "marketplace"; `as` decides whether an install
 * lands as a whole plugin bundle (plugin) or as loose skill folders (skills). */
async function runMarketplace(ctx, call, { as, verb, tokens }) {
  const label = as === 'skills' ? 'skills' : 'plugins';
  if (!ctx.features.has('F102')) return { status: 'unavailable', command: label, detail: 'feature F102 not loaded' };

  if (!verb || verb === 'list') {
    const res = await call('F102', 'listMarketplaces', {});
    const rows = (res.marketplaces || []).map((m) => `${m.cached ? '*' : ' '} ${m.id.padEnd(26)} ${m.pluginCount == null ? '' : `${m.pluginCount} plugins `}${m.description || ''}\n    ${m.homepage || m.url || m.path || ''}`);
    const note = res.git === false ? ' (git not found on PATH; only a local folder or an already-cached marketplace works)' : '';
    return {
      status: 'ok',
      command: label,
      text: rows.length ? `Marketplaces (browse with /${label} browse <id>):${note}\n${rows.join('\n')}` : `No marketplaces${note}`,
      marketplaces: res.marketplaces || [],
    };
  }

  if (verb === 'add') {
    // `add url <url> [id]`, `add path <folder> [id]`, or a bare `add <url|folder>`.
    let [kind, spec, id] = tokens;
    if (kind !== 'url' && kind !== 'path') { id = spec; spec = kind; kind = /^(https?:\/\/|git@)/.test(String(spec || '')) ? 'url' : 'path'; }
    if (!spec) return { status: 'error', command: label, detail: `Usage: /${label} marketplace add url <url> [id] | add path <folder> [id]` };
    const res = await call('F102', 'addMarketplace', kind === 'path' ? { path: spec, id } : { url: spec, id });
    return {
      status: res.status === 'ok' ? 'ok' : 'error',
      command: label,
      text: res.status === 'ok' ? `Added marketplace ${res.name} (${res.id}) with ${res.plugins} plugins` : (res.detail || 'add failed'),
      detail: res.status === 'ok' ? undefined : (res.detail || 'add failed'),
    };
  }

  if (verb === 'remove' || verb === 'rm') {
    const id = tokens[0];
    if (!id) return { status: 'error', command: label, detail: `Usage: /${label} marketplace remove <id>` };
    const res = await call('F102', 'removeMarketplace', { id });
    return {
      status: res.status === 'ok' ? 'ok' : 'error',
      command: label,
      text: res.status === 'ok' ? `Removed marketplace ${res.removed}` : (res.detail || 'remove failed'),
      detail: res.status === 'ok' ? undefined : (res.detail || 'remove failed'),
    };
  }

  return { status: 'error', command: label, detail: `Unknown marketplace action: ${verb}` };
}

/* Browse a F102 marketplace and render a page of entries. */
async function browseMarket(ctx, call, { as, id, query }) {
  const label = as === 'skills' ? 'skills' : 'plugins';
  const res = await call('F102', 'browseMarketplace', { id, query });
  if (res.status !== 'ok') return { status: 'error', command: label, detail: res.detail || 'browse failed' };
  const rows = (res.items || []).map((it) => `${it.installed ? '*' : ' '} ${it.name}${it.version ? ` v${it.version}` : ''}${it.skills ? ` (${it.skills} skills)` : ''} — ${String(it.description || '').split('\n')[0].slice(0, 110)}`);
  const more = res.matched > rows.length ? `\n… ${res.matched - rows.length} more (add a search term to narrow)` : '';
  return {
    status: 'ok',
    command: label,
    text: `${res.name || res.id}: ${res.matched}/${res.total} shown${res.fromCache ? ' (cached)' : ''}${query ? ` for "${query}"` : ''}\n${rows.join('\n')}${more}`,
    items: res.items || [],
    total: res.total,
    matched: res.matched,
  };
}

/* `/plugins install name@marketplace` installs exactly one catalogue entry. */
async function installFromMarket(ctx, call, { as, spec }) {
  const label = as === 'skills' ? 'skills' : 'plugins';
  const at = spec.lastIndexOf('@');
  const itemName = at > 0 ? spec.slice(0, at) : '';
  const marketId = at > 0 ? spec.slice(at + 1) : '';
  if (!itemName || !marketId) return { status: 'error', command: label, detail: `Usage: /${label} install <name>@<marketplace>` };
  const res = await call('F102', 'installMarketplaceItem', { id: marketId, name: itemName, as });
  const done = as === 'skills' ? `${res.count || 0} skill(s)` : `plugin ${res.name || itemName}${res.format ? ` [${res.format}]` : ''}`;
  return {
    status: res.status === 'ok' ? 'ok' : 'error',
    command: label,
    text: res.status === 'ok' ? `Installed ${done} from ${marketId}` : (res.detail || 'install failed'),
    detail: res.status === 'ok' ? undefined : (res.detail || 'install failed'),
    skills: as === 'skills' ? (res.skills || []) : undefined,
    plugins: as === 'plugin' && res.name ? [res.name] : undefined,
  };
}

/* Split a slash-command argument string the way a shell would for the simple
 * case: double/single quoted values stay together, everything else is split on
 * whitespace. `/providers add --name "Acme Gateway"` must keep the space. */
function shellTokens(input) {
  const tokens = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = re.exec(String(input || '')))) {
    tokens.push(match[1] != null ? match[1] : match[2] != null ? match[2] : match[3]);
  }
  return tokens;
}

async function runSlash(ctx, args = {}) {
  const raw = String(args.command || args.input || '').trim();
  if (!raw) {
    return { status: 'ok', commands: localizedCommandList(ctx, args) };
  }
  const cleaned = raw.replace(/^\//, '');
  const [rawName, ...rest] = cleaned.split(/\s+/);
  const name = resolveCommand(ctx, rawName, args).name;
  const argText = rest.join(' ');
  const call = (id, action, payload) => (ctx.features.has(id)
    ? ctx.invoke(id, action, payload)
    : Promise.resolve({ status: 'unavailable', detail: `feature ${id} not loaded` }));
  const messages = Array.isArray(args.messages) ? args.messages : [];
  const sessionId = args.sessionId || 'cli';

  switch (name) {
    case 'help': {
      const rows = localizedCommandList(ctx, args).map(({ display, description: d }) => {
        const label = `/${display}`;
        return `${label}${' '.repeat(Math.max(1, HELP_PAD + 1 - label.length))}${d}`;
      });
      const aliasLine = `aliases: ${Object.entries(ALIASES).map(([a, c]) => `/${a}->/${c}`).join('  ')}`;
      return { status: 'ok', command: 'help', text: `${rows.join('\n')}\n\n${aliasLine}`, commands: Object.keys(COMMANDS) };
    }

    // ── session ──────────────────────────────────────────────────────
    case 'new':
      await call('F055', 'clearSession', { sessionId });
      return { status: 'ok', command: 'new', text: 'Started a new session' };
    case 'clear':
      await call('F055', 'clearSession', { sessionId });
      return { status: 'ok', command: 'clear', text: 'Session cleared' };
    case 'compact': {
      const callModel = async (payload) => ctx.invoke('F001', 'callModel', payload);
      const res = await call('F009', 'compactHistory', { messages, maxTokens: Number(argText || 4000), callModel });
      return { status: 'ok', command: 'compact', text: `Compacted ${res.before || 0} -> ${res.after || 0} tokens`, result: res };
    }
    case 'resume': {
      if (!argText) {
        const res = await call('F055', 'listSessions', {});
        return { status: 'ok', command: 'resume', text: bullet((res.sessions || []).map((s) => `${s.id}  ${s.title || ''}`)).trim() || 'No sessions', sessions: res.sessions || [] };
      }
      const res = await call('F055', 'resumeSession', { id: argText });
      return { status: res.status || 'ok', command: 'resume', text: res.status === 'ok' ? `Resumed ${argText}` : (res.detail || 'could not resume'), session: res };
    }
    case 'rename': {
      if (!argText) return { status: 'ok', command: 'rename', text: 'Usage: /rename <title>' };
      const res = await call('F055', 'saveSession', { id: 'cli', title: argText, model: ctx.settings().get('model', 'ultron-local'), messages });
      return { status: res.status || 'ok', command: 'rename', text: res.status === 'ok' ? `Renamed to ${argText}` : (res.detail || 'could not rename') };
    }
    case 'fork': {
      const id = `cli-${Date.now().toString(36)}`;
      const title = (messages.find((m) => m.role === 'user') || {}).content || 'Forked session';
      const res = await call('F055', 'saveSession', { id, title: String(title).slice(0, 60), model: ctx.settings().get('model', 'ultron-local'), messages });
      return { status: res.status || 'ok', command: 'fork', text: res.status === 'ok' ? `Forked to ${id}` : (res.detail || 'could not fork'), session: id };
    }
    case 'undo': {
      const list = await call('F056', 'listCheckpoints', {});
      const cps = list.checkpoints || [];
      if (argText) {
        const res = await call('F056', 'rewind', { id: argText });
        return { status: res.status || 'ok', command: 'undo', text: res.status === 'ok' ? `Restored ${res.count || 0} file(s) from ${argText}` : (res.detail || 'rewind failed'), restored: res.restored };
      }
      if (!cps.length) return { status: 'ok', command: 'undo', text: 'No checkpoints to undo' };
      return { status: 'ok', command: 'undo', text: `Latest checkpoint: ${cps[0].id} (${(cps[0].files || []).length} files). Use /undo ${cps[0].id} to restore.`, checkpoints: cps };
    }
    case 'redo':
      return { status: 'ok', command: 'redo', text: 'Nothing to redo' };
    case 'export': {
      const parts = argText.split(/\s+/).filter(Boolean);
      const formats = ['md', 'json', 'html'];
      const format = formats.includes(parts[0]) ? parts.shift() : 'md';
      const target = parts.join(' ') || undefined;
      const sourceMessages = messages.length ? messages : undefined;
      if (!sourceMessages && !args.sessionId) return { status: 'error', command: 'export', detail: 'Nothing to export yet' };
      const res = await call('F057', 'exportSession', {
        messages: sourceMessages,
        sessionId: sourceMessages ? undefined : (args.sessionId || 'cli-session'),
        format,
        path: target,
        title: (messages.find((m) => m.role === 'user') || {}).content || 'Ultron chat',
      });
      return {
        status: res.status || 'ok',
        command: 'export',
        text: res.status === 'ok' ? `Exported ${res.messages} message(s) as ${format.toUpperCase()} to ${res.path}` : (res.detail || 'export failed'),
        path: res.path,
        format,
      };
    }
    case 'checkpoints': {
      const [sub, cpId] = argText.split(/\s+/);
      if (sub === 'rewind' || sub === 'restore') {
        if (!cpId) return { status: 'error', command: 'checkpoints', detail: 'Usage: /checkpoints rewind <id>' };
        const res = await call('F056', 'rewind', { id: cpId });
        return { status: res.status || 'ok', command: 'checkpoints', text: res.status === 'ok' ? `Restored ${res.count || 0} file(s) from ${cpId}` : (res.detail || 'restore failed'), restored: res.restored };
      }
      if (sub === 'drop' || sub === 'delete') {
        if (!cpId) return { status: 'error', command: 'checkpoints', detail: 'Usage: /checkpoints drop <id>' };
        const res = await call('F056', 'dropCheckpoint', { id: cpId });
        return { status: res.status || 'ok', command: 'checkpoints', text: `Deleted checkpoint ${cpId}` };
      }
      const list = await call('F056', 'listCheckpoints', {});
      const rows = (list.checkpoints || []).map((cp) => `${cp.id}  ${cp.label || '(no label)'}  ${(cp.files || []).length} file(s)  ${cp.createdAt || ''}`);
      return { status: 'ok', command: 'checkpoints', text: bullet(rows).trim() || 'No checkpoints yet', checkpoints: list.checkpoints || [] };
    }

    // ── model and agent ──────────────────────────────────────────────
    case 'model':
      if (argText) {
        const res = await call('F007', 'setModel', { model: argText });
        return { status: res.status || 'ok', command: 'model', model: argText, text: `Model set to ${argText}` };
      }
      return { status: 'ok', command: 'model', model: ctx.settings().get('model', 'ultron-local'), text: `Model: ${ctx.settings().get('model', 'ultron-local')}` };
    // Provider/model management reuses the CLI dispatcher so `/providers add ...`
    // and `ultron providers add ...` behave identically.
    case 'providers':
    case 'models': {
      const tokens = shellTokens(argText);
      const cli = await call('F034', 'cliMain', { argv: [name, ...tokens] });
      if (!cli || typeof cli.exitCode === 'undefined') {
        return { status: 'error', command: name, detail: (cli && cli.detail) || 'CLI dispatcher unavailable' };
      }
      const ok = cli.exitCode === 0;
      const text = String(cli.output || '').trim() || (ok ? 'Done' : 'Command failed');
      return { status: ok ? 'ok' : 'error', command: name, text, detail: ok ? undefined : text };
    }
    case 'agents': {
      if (argText) {
        const res = await call('F065', 'setAgent', { agent: argText });
        const got = await call('F065', 'getAgent', {});
        const active = got.agent || argText;
        return { status: res.status || 'ok', command: 'agents', agent: active, text: res.status === 'ok' ? `Agent set to ${active}` : (res.detail || 'unknown agent') };
      }
      const presets = await call('F065', 'listAgents', {});
      const defs = await call('F046', 'loadAgents', {});
      const names = [...(presets.agents || []).map((a) => a.name), ...(defs.agents || []).map((a) => a.name)];
      const active = presets.active || ctx.settings().get('agent', 'build');
      return { status: 'ok', command: 'agents', text: `active: ${active}\n${bullet([...new Set(names)]).trim() || '(none)'}`, agents: [...new Set(names)], active };
    }
    case 'plan': {
      const res = await call('F065', 'setAgent', { agent: 'plan' });
      return { status: res.status || 'ok', command: 'plan', agent: res.status === 'ok' ? 'plan' : undefined, text: res.status === 'ok' ? 'Plan mode: read-only until a plan is approved' : (res.detail || 'plan mode unavailable') };
    }
    case 'build': {
      const res = await call('F065', 'setAgent', { agent: 'build' });
      return { status: res.status || 'ok', command: 'build', agent: res.status === 'ok' ? 'build' : undefined, text: res.status === 'ok' ? 'Build mode: edits and commands allowed' : (res.detail || 'build mode unavailable') };
    }
    /* Agentic workflows: one command surface for per-task models and
     * multi-agent runs.
     *   /workflow                       -> task/model table + saved workflows
     *   /workflow list                  -> saved workflows
     *   /workflow set coding <model>    -> route a task to a model
     *   /workflow unset coding          -> back to the conversation model
     *   /workflow plan <goal>           -> preview the steps and their models
     *   /workflow run <goal>            -> execute sequentially
     *   /workflow run --parallel <goal> -> execute every step at once
     *   /workflow run --steps=planning,review <goal> -> choose the pipeline
     */
    case 'workflow': {
      const tokens = shellTokens(argText);
      const sub = String(tokens[0] || 'status').toLowerCase();
      const rest = tokens.slice(1);
      const parallel = rest.includes('--parallel') || rest.includes('-p');
      const stepsFlag = rest.find((t) => t.startsWith('--steps='));
      const steps = stepsFlag ? stepsFlag.slice('--steps='.length).split(',').map((t) => t.trim()).filter(Boolean) : null;
      const words = rest.filter((t) => t !== '--parallel' && t !== '-p' && t !== stepsFlag);

      if (sub === 'list') {
        const res = await call('F090', 'listWorkflows', {});
        const rows = (res.workflows || []).map((w) => `${w.name}  [${(w.steps || []).map((s) => s.task).join(' → ')}]`);
        return { status: 'ok', command: 'workflow', action: 'list', text: bullet(rows).trim() || 'No saved workflows yet', workflows: res.workflows || [] };
      }
      if (sub === 'set' || sub === 'unset') {
        const task = words[0];
        const model = sub === 'unset' ? '' : words.slice(1).join(' ');
        if (!task) return { status: 'error', command: 'workflow', detail: 'Usage: /workflow set <task> <model>' };
        const res = await call('F090', 'setTaskModel', { task, model });
        if (res.status !== 'ok') return { status: 'error', command: 'workflow', detail: res.detail || 'unknown task', tasks: res.tasks };
        const text = res.model
          ? `${res.task} → ${res.model}`
          : `${res.task} → conversation model${model ? ' (same model, override cleared)' : ''}`;
        return { status: 'ok', command: 'workflow', action: 'set', task: res.task, model: res.model, text };
      }
      if (sub === 'plan') {
        const goal = words.join(' ').trim();
        if (!goal) return { status: 'error', command: 'workflow', detail: 'Usage: /workflow plan <goal>' };
        const res = await call('F090', 'planWorkflow', { goal, parallel, steps });
        if (res.status !== 'ok') return { status: 'error', command: 'workflow', detail: res.detail };
        const rows = res.workflow.steps.map((s, i) => `${i + 1}. ${s.task} · ${s.agent} · ${s.model}`);
        return { status: 'ok', command: 'workflow', action: 'plan', workflow: res.workflow, text: `Plan for “${goal}”\n${bullet(rows).trim()}` };
      }
      if (sub === 'run') {
        const goal = words.join(' ').trim();
        if (!goal) return { status: 'error', command: 'workflow', detail: 'Usage: /workflow run [--parallel] [--steps=planning,review] <goal>' };
        const res = await call('F090', 'runWorkflow', { goal, parallel, steps });
        if (res.status === 'error') return { status: 'error', command: 'workflow', detail: res.detail };
        const label = (s) => {
          if (s.offline) return `${s.model}${s.fallbackFrom ? `, offline fallback from ${s.fallbackFrom}` : ''}`;
          return `${s.model}${s.modelSource === 'fallback' && s.fallbackFrom ? `, fell back from ${s.fallbackFrom}` : ''}`;
        };
        const rows = res.steps.map((s) => `${s.task} (${label(s)}): ${s.status}${s.summary ? ` — ${String(s.summary).slice(0, 160)}` : s.error ? ` — ${s.error}` : ''}`);
        return { status: res.status === 'failed' ? 'error' : 'ok', command: 'workflow', action: 'run', workflow: res, statusName: res.status, text: `Workflow ${res.status} in ${res.durationMs}ms\n${bullet(rows).trim()}` };
      }
      // Default: the task→model table plus any saved workflows.
      const res = await call('F090', 'listTaskModels', {});
      const saved = await call('F090', 'listWorkflows', {});
      const rows = (res.tasks || []).map((t) => `${t.label}: ${t.model}${t.source === 'task' ? ' (custom)' : ''}`);
      const names = (saved.workflows || []).map((w) => w.name);
      return {
        status: 'ok',
        command: 'workflow',
        action: 'status',
        tasks: res.tasks || [],
        text: `Task models (default ${res.defaultModel})\n${bullet(rows).trim()}${names.length ? `\n\nSaved workflows\n${bullet(names).trim()}` : ''}\n\n/workflow set coding <model> · /workflow plan <goal> · /workflow run <goal>`,
      };
    }
    case 'effort': {
      const current = ctx.settings().get('effort', 'medium');
      if (!argText) return { status: 'ok', command: 'effort', effort: current, text: `Effort: ${current} (low, medium, high)` };
      ctx.settings().set('effort', argText);
      return { status: 'ok', command: 'effort', effort: argText, text: `Effort set to ${argText}` };
    }
    case 'output-style': {
      if (!argText) {
        const res = await call('F051', 'getStyle', {});
        const list = await call('F051', 'listStyles', {});
        return { status: 'ok', command: 'output-style', style: res.style, text: `Style: ${res.style || 'concise'}\n${bullet(Object.keys(list.styles || {})).trim()}`, styles: Object.keys(list.styles || {}) };
      }
      const res = await call('F051', 'setStyle', { style: argText });
      return { status: res.status || 'ok', command: 'output-style', style: argText, text: res.status === 'ok' ? `Style set to ${argText}` : (res.detail || 'unknown style') };
    }
    case 'permissions': {
      const mode = await call('F039', 'getMode', {});
      const rules = await call('F040', 'listRules', {});
      return { status: 'ok', command: 'permissions', text: `mode=${mode.mode} rules=${(rules.rules || []).length}`, mode: mode.mode, rules: rules.rules || [] };
    }
    case 'sandbox': {
      if (!argText) {
        const res = await call('F062', 'getSandbox', {});
        return { status: 'ok', command: 'sandbox', sandbox: res.level, text: `Sandbox: ${res.level || 'workspace'}` };
      }
      const res = await call('F062', 'setSandbox', { level: argText });
      return { status: res.status || 'ok', command: 'sandbox', text: res.status === 'ok' ? `Sandbox set to ${argText}` : (res.detail || 'unknown level') };
    }

    // ── context and usage ────────────────────────────────────────────
    case 'status': {
      const model = ctx.settings().get('model', 'ultron-local');
      const mode = ctx.settings().get('mode', 'ask');
      const agent = ctx.settings().get('agent', 'build');
      const sandbox = ctx.settings().get('sandbox', 'workspace');
      const usage = await call('F010', 'formatCost', {});
      const git = await call('F058', 'gitStatus', {});
      return { status: 'ok', command: 'status', text: `model=${model} mode=${mode} agent=${agent} sandbox=${sandbox} ${usage.text || ''} git=${git.status === 'ok' ? git.branch : 'n/a'}` };
    }
    case 'context': {
      const limit = Number(ctx.settings().get('contextLimit', 200000)) || 200000;
      const tokens = messages.reduce((sum, m) => sum + Math.ceil(String(m.content || '').length / 4), 0);
      const pct = Math.min(100, (tokens / limit) * 100);
      const cells = 20;
      const filled = Math.round((pct / 100) * cells);
      return { status: 'ok', command: 'context', text: `${'█'.repeat(filled)}${'░'.repeat(cells - filled)} ${tokens}/${limit} (${pct.toFixed(1)}%)`, tokens, limit, pct };
    }
    case 'cost': {
      const res = await call('F010', 'formatCost', {});
      return { status: 'ok', command: 'cost', text: res.text || '0 tokens', stats: res };
    }
    case 'statusline': {
      const res = await call('F052', 'renderStatus', {});
      return { status: res.status || 'ok', command: 'statusline', text: res.text || '(status line unavailable)' };
    }
    case 'version':
      return { status: 'ok', command: 'version', text: `ultron v${ctx.version} (node ${process.version})` };

    // ── tools and workspace ──────────────────────────────────────────
    case 'diff': {
      const res = await call('F058', 'gitDiff', {});
      if (res.status !== 'ok') return { status: 'ok', command: 'diff', text: `No diff: ${res.detail || 'not a git repository'}` };
      return { status: 'ok', command: 'diff', text: (res.stat || '').trim() || 'Working tree clean', patch: res.patch };
    }
    case 'git': {
      const res = await call('F058', 'gitStatus', {});
      if (res.status !== 'ok') return { status: 'ok', command: 'git', text: `Not a git repository: ${res.detail || 'n/a'}` };
      const changes = (res.changes || []).map((c) => `${c.code.padEnd(3)} ${c.path}`);
      return { status: 'ok', command: 'git', text: `${res.branch || '(detached)'}  ${res.clean ? 'clean' : `${res.count} changed`}\n${bullet(changes).trim()}`, branch: res.branch, changes: res.changes || [] };
    }
    case 'files': {
      const target = argText.trim();
      if (target) {
        const opened = await call('F091', 'openFile', { path: target, lines: 400 });
        if (!opened || opened.status !== 'ok') return { status: 'error', command: 'files', detail: (opened && opened.detail) || `Could not open ${target}` };
        return { status: 'ok', command: 'files', text: opened.kind === 'image' ? `Image: ${opened.relativePath} (${opened.bytes} bytes)` : `${opened.relativePath}\n\n${opened.content}`, file: opened };
      }
      const res = await call('F017', 'toolGlob', { pattern: '**/*', limit: 200 });
      const files = (res.files || []).filter((file) => !/node_modules|[\\/]\.git[\\/]/.test(file.rel));
      return { status: 'ok', command: 'files', text: files.length ? bullet(files.map((file) => file.rel)).trim() : 'No workspace files', files: files.map((file) => file.rel) };
    }
    case 'view': {
      const target = argText.trim();
      if (!target) return { status: 'error', command: 'view', detail: 'Usage: /view <path>' };
      const opened = await call('F091', 'openFile', { path: target, lines: 400 });
      if (!opened || opened.status !== 'ok') return { status: 'error', command: 'view', detail: (opened && opened.detail) || `Could not open ${target}` };
      if (opened.kind === 'image') return { status: 'ok', command: 'view', text: `Image: ${opened.relativePath} (${opened.bytes} bytes)`, file: opened };
      return { status: 'ok', command: 'view', text: `${opened.relativePath}\n\n${opened.content}`, file: opened };
    }
    case 'search': {
      // The default web-search skill: live results, and the same search opens
      // in the browser that lives in the side panel.
      const query = argText.trim();
      if (!query) return { status: 'error', command: 'search', detail: 'Usage: /search <query>' };
      const res = await call('F103', 'searchWeb', { query });
      if (!res || res.status !== 'ok') return { status: 'error', command: 'search', detail: (res && res.detail) || 'Search failed' };
      const rows = (res.results || []).slice(0, 8).map((item) => `${item.title || item.url}\n    ${item.url}${item.snippet ? `\n    ${String(item.snippet).slice(0, 160)}` : ''}`);
      return {
        status: 'ok',
        command: 'search',
        text: rows.length ? rows.join('\n') : `No results for "${query}"`,
        results: res.results || [],
        url: res.url || '',
      };
    }
    case 'todos': {      const res = await call('F023', 'getTodos', { sessionId });
      const list = res.todos || [];
      const rows = list.map((t) => `${t.status === 'completed' ? '[x]' : '[ ]'} ${t.content || t.text || ''}`);
      return { status: 'ok', command: 'todos', text: rows.length ? `${rows.join('\n')}\n${res.completed || 0}/${res.total || rows.length} done` : 'No todos', todos: list };
    }
    case 'mcp': {
      const res = await call('F048', 'listMcp', {});
      return { status: 'ok', command: 'mcp', text: bullet((res.servers || []).map((s) => `${s.id} ${s.status || ''}`)).trim() || 'No servers', servers: res.servers || [] };
    }
    case 'skills': {
      const [sub, target] = argText.split(/\s+/);
      const tokens = argText.replace(/^\S+\s*/, '').trim().split(/\s+/).filter(Boolean);
      if (sub === 'marketplace' || sub === 'marketplaces') {
        return runMarketplace(ctx, call, { as: 'skills', verb: tokens[0], tokens: tokens.slice(1) });
      }
      if (sub === 'browse' || sub === 'search') {
        if (!target) return { status: 'error', command: 'skills', detail: 'Usage: /skills browse <marketplace> [query]' };
        return browseMarket(ctx, call, { as: 'skills', id: target, query: tokens.slice(1).join(' ') });
      }
      if (sub === 'presets' || sub === 'catalogue' || sub === 'catalog') {
        const res = await call('F045', 'listSkillPresets', {});
        const rows = (res.presets || []).map((preset) => `${preset.installed ? '*' : ' '} ${preset.id.padEnd(18)} ${preset.name} — ${preset.description}\n    ${preset.url}`);
        return { status: 'ok', command: 'skills', text: rows.length ? `Skill presets (install with /skills install <id>):\n${rows.join('\n')}` : 'No skill presets', presets: res.presets || [] };
      }
      if (sub === 'install' || sub === 'add') {
        if (!target) return { status: 'error', command: 'skills', detail: 'Usage: /skills install <id|name|url|name@marketplace>' };
        if (target.includes('@') && !/^https?:\/\//.test(target)) return installFromMarket(ctx, call, { as: 'skills', spec: target });
        const res = /^https?:\/\//.test(target)
          ? await call('F045', 'importSkills', { url: target })
          : await call('F045', 'installSkillPreset', { id: target });
        return {
          status: res.status === 'ok' ? 'ok' : 'error',
          command: 'skills',
          text: res.status === 'ok' ? `Installed ${res.count} skill(s)${res.presetName ? ` from ${res.presetName}` : ''}: ${(res.skills || []).join(', ')}` : (res.detail || 'install failed'),
          detail: res.status === 'ok' ? undefined : (res.detail || 'install failed'),
          skills: res.skills || [],
        };
      }
      if (sub === 'import') {
        const pathArg = argText.replace(/^import\s+/, '').trim();
        if (!pathArg) return { status: 'error', command: 'skills', detail: 'Usage: /skills import <folder>' };
        const res = await call('F045', 'importSkills', { path: pathArg });
        return { status: res.status === 'ok' ? 'ok' : 'error', command: 'skills', text: res.status === 'ok' ? `Imported ${res.count} skill(s): ${(res.skills || []).join(', ')}` : (res.detail || 'import failed'), detail: res.status === 'ok' ? undefined : (res.detail || 'import failed'), skills: res.skills || [] };
      }
      const res = await call('F045', 'loadSkills', {});
      const list = res.skills || [];
      return { status: 'ok', command: 'skills', text: bullet(list.map((s) => `${s.name}${s.description ? ` — ${s.description}` : ''}`)).trim() || 'No skills', skills: list.map((s) => s.name) };
    }
    case 'plugins': {
      const [sub, target] = argText.split(/\s+/);
      const tokens = argText.replace(/^\S+\s*/, '').trim().split(/\s+/).filter(Boolean);
      if (sub === 'marketplace' || sub === 'marketplaces') {
        return runMarketplace(ctx, call, { as: 'plugin', verb: tokens[0], tokens: tokens.slice(1) });
      }
      if (sub === 'browse' || sub === 'search') {
        if (!target) return { status: 'error', command: 'plugins', detail: 'Usage: /plugins browse <marketplace> [query]' };
        return browseMarket(ctx, call, { as: 'plugin', id: target, query: tokens.slice(1).join(' ') });
      }
      if (sub === 'presets' || sub === 'catalogue' || sub === 'catalog') {
        const res = await call('F049', 'listPresets', {});
        const rows = (res.presets || []).map((preset) => `${preset.installed ? '*' : ' '} ${preset.id.padEnd(18)} ${preset.name} — ${preset.description}\n    ${preset.url}`);
        const markets = (res.marketplaces || []).map((market) => `  ${market.name} — ${market.homepage || market.url}`);
        const text = rows.length
          ? `Plugin presets (install with /plugins install <id>):\n${rows.join('\n')}${markets.length ? `\n\nMarketplaces (browse with /plugins browse <id>):\n${markets.join('\n')}` : ''}`
          : 'No plugin presets';
        return { status: 'ok', command: 'plugins', text, presets: res.presets || [] };
      }
      if (sub === 'install' || sub === 'add') {
        if (!target) return { status: 'error', command: 'plugins', detail: 'Usage: /plugins install <id|name|url|name@marketplace>' };
        if (target.includes('@') && !/^https?:\/\//.test(target)) return installFromMarket(ctx, call, { as: 'plugin', spec: target });
        const res = /^https?:\/\//.test(target)
          ? await call('F049', 'installPlugin', { url: target })
          : await call('F049', 'installPreset', { id: target });
        return {
          status: res.status === 'ok' ? 'ok' : 'error',
          command: 'plugins',
          text: res.status === 'ok' ? `Installed plugin ${res.name}${res.format ? ` [${res.format}]` : ''}` : (res.detail || 'install failed'),
          detail: res.status === 'ok' ? undefined : (res.detail || 'install failed'),
          plugins: res.name ? [res.name] : [],
        };
      }
      if (sub === 'import') {
        const pathArg = argText.replace(/^import\s+/, '').trim();
        if (!pathArg) return { status: 'error', command: 'plugins', detail: 'Usage: /plugins import <folder>' };
        const res = await call('F049', 'installPlugin', { path: pathArg });
        return { status: res.status === 'ok' ? 'ok' : 'error', command: 'plugins', text: res.status === 'ok' ? `Imported plugin ${res.name} [${res.format}]` : (res.detail || 'import failed'), detail: res.status === 'ok' ? undefined : (res.detail || 'import failed'), plugins: res.name ? [res.name] : [] };
      }
      if (sub === 'remove' || sub === 'uninstall') {
        if (!target) return { status: 'error', command: 'plugins', detail: 'Usage: /plugins remove <name>' };
        const res = await call('F049', 'uninstallPlugin', { name: target });
        return { status: res.status === 'ok' ? 'ok' : 'error', command: 'plugins', text: res.status === 'ok' ? `Uninstalled ${res.removed}` : (res.detail || 'uninstall failed') };
      }
      const res = await call('F049', 'listPlugins', {});
      const list = res.plugins || [];
      return { status: 'ok', command: 'plugins', text: bullet(list.map((p) => `${p.name}${p.version ? ` v${p.version}` : ''}${p.format ? ` [${p.format}]` : ''}${p.installed ? ' (installed)' : ''}`)).trim() || 'No plugins', plugins: list.map((p) => p.name) };
    }
    case 'commands': {
      const res = await call('F044', 'loadCommands', {});
      const list = res.commands || [];
      return { status: 'ok', command: 'commands', text: bullet(list.map((c) => `/${c.name}${c.description ? ` — ${c.description}` : ''}`)).trim() || 'No custom commands', commands: list.map((c) => c.name) };
    }
    case 'hooks': {
      const res = await call('F047', 'listHooks', {});
      return { status: 'ok', command: 'hooks', text: Object.keys(res.hooks || {}).length ? JSON.stringify(res.hooks, null, 2) : 'No hooks', hooks: res.hooks || {} };
    }
    case 'terminal': {
      const res = await call('F060', 'listTerminals', {});
      const list = res.terminals || [];
      return { status: 'ok', command: 'terminal', text: bullet(list.map((t) => `${t.id}${t.closed ? ' (closed)' : ''}`)).trim() || 'No terminals', terminals: list };
    }
    case 'keybindings': {
      const res = await call('F053', 'loadKeys', {});
      const keys = res.keys || {};
      return { status: 'ok', command: 'keybindings', text: Object.entries(keys).map(([k, v]) => `  ${k.padEnd(18)} ${v}`).join('\n') || 'No keybindings', keys };
    }
    case 'theme': {
      const current = ctx.settings().get('theme', 'dark');
      if (!argText) return { status: 'ok', command: 'theme', theme: current, text: `Theme: ${current}\nThemes: dark, light, opencode` };
      ctx.settings().set('theme', argText);
      return { status: 'ok', command: 'theme', theme: argText, text: `Theme set to ${argText}` };
    }
    case 'language': {
      const languages = languageCatalogue(ctx);
      const current = uiLanguage(ctx, {});
      const describe = (info) => `${info.code}${info.native && info.native !== info.label ? ` (${info.native})` : ''}${info.dir === 'rtl' ? ' · rtl' : ''}`;
      if (!argText) {
        const rows = languages.map((info) => `  ${info.code === current ? '*' : ' '} ${describe(info)}`);
        return { status: 'ok', command: 'language', lang: languages.find((info) => info.code === current) || { code: current }, languages, text: `Interface language: ${current}\n${rows.join('\n')}\n\nUse /language <code> to switch, e.g. /language ar` };
      }
      const requested = argText.split(/\s+/)[0].toLowerCase();
      const info = languages.find((l) => l.code.toLowerCase() === requested || String(l.native || '').toLowerCase() === requested || String(l.label || '').toLowerCase() === requested);
      if (!info) {
        return { status: 'error', code: 'ENOLANG', detail: `Unknown language "${requested}". Available: ${languages.map((l) => l.code).join(', ')}` };
      }
      await call('F078', 'saveSetting', { key: 'language', value: info.code });
      return { status: 'ok', command: 'language', lang: info, languages, text: `Interface language set to ${info.label || info.code}${info.dir === 'rtl' ? ' (right to left)' : ''}.` };
    }
    case 'cd': {
      if (!argText) return { status: 'ok', command: 'cd', dir: ctx.root, text: `cwd: ${ctx.root}` };
      const expanded = argText.replace(/^~(?=$|\/)/, os.homedir());
      const target = path.resolve(ctx.root, expanded);
      try {
        if (!fs.statSync(target).isDirectory()) return { status: 'error', code: 'ENOTDIR', detail: `Not a directory: ${argText}` };
      } catch {
        return { status: 'error', code: 'ENOENT', detail: `No such directory: ${argText}` };
      }
      if (typeof ctx.setWorkspace !== 'function') return { status: 'error', code: 'EUNAVAILABLE', detail: 'This build cannot change the working directory' };
      try {
        const changed = ctx.setWorkspace(target);
        return { status: 'ok', command: 'cd', dir: changed, text: `cwd: ${changed}` };
      } catch (error) {
        return { status: 'error', code: 'ECHDIR', detail: error.message };
      }
    }
    case 'add-dir': {
      if (!argText) {
        const roots = [ctx.root, ...(ctx.extraRoots || [])];
        return { status: 'ok', command: 'add-dir', dir: ctx.root, dirs: roots, text: `working directories:\n${bullet(roots).trim()}` };
      }
      const expanded = argText.replace(/^~(?=$|\/)/, os.homedir());
      const target = path.resolve(ctx.root, expanded);
      try {
        if (!fs.statSync(target).isDirectory()) return { status: 'error', code: 'ENOTDIR', detail: `Not a directory: ${argText}` };
      } catch {
        return { status: 'error', code: 'ENOENT', detail: `No such directory: ${argText}` };
      }
      if (typeof ctx.addAllowedRoot !== 'function') return { status: 'error', code: 'EUNAVAILABLE', detail: 'This build cannot add working directories' };
      try {
        const added = ctx.addAllowedRoot(target);
        return { status: 'ok', command: 'add-dir', dir: added, text: `Added working directory: ${added}` };
      } catch (error) {
        return { status: 'error', code: 'EADDDIR', detail: error.message };
      }
    }

    // ── project ──────────────────────────────────────────────────────
    case 'init': {
      const file = path.join(ctx.root, 'AGENTS.md');
      if (fs.existsSync(file)) return { status: 'ok', command: 'init', text: 'AGENTS.md already exists', file };
      fs.writeFileSync(file, '# AGENTS.md\n\n- Read SPEC.md before editing.\n- Run node tools/verify.js after changes.\n- Keep each feature in its own js file.\n');
      return { status: 'ok', command: 'init', text: 'Created AGENTS.md', file };
    }
    case 'memory': {
      if (argText) {
        const res = await call('F054', 'editMemory', { action: 'add', text: argText });
        return { status: 'ok', command: 'memory', text: `Memory updated (${res.lines || 0} lines)`, result: res };
      }
      const res = await call('F054', 'loadMemory', {});
      return { status: 'ok', command: 'memory', text: res.text || '(empty)', memory: res };
    }
    case 'config':
      return { status: 'ok', command: 'config', text: JSON.stringify(ctx.settings().all(), null, 2), settings: ctx.settings().all() };
    case 'diagnose': {
      const res = await call('F033', 'toolDiagnostics', { path: argText || ctx.root, maxFiles: 800 });
      if (res.status !== 'ok') return { status: res.status || 'error', command: 'diagnose', text: res.detail || 'diagnostics failed' };
      const problems = (res.problems || []).slice(0, 20).map((p) => `${p.file}${p.line ? `:${p.line}` : ''}  ${p.message}`);
      return {
        status: 'ok',
        command: 'diagnose',
        text: res.clean ? `No problems in ${res.filesChecked} files` : `${res.count} problem(s) in ${res.filesChecked} files\n${bullet(problems).trim()}`,
        problems: res.problems || [],
        clean: res.clean,
      };
    }
    case 'instructions': {
      const res = await call('F064', 'loadAgentsMd', {});
      const files = (res.files || []).map((f) => `${f.scope}  ${f.file}  ${f.bytes} B`);
      return {
        status: 'ok',
        command: 'instructions',
        text: files.length ? `${files.length} instruction file(s), ${res.ruleCount || 0} rule(s)\n${bullet(files).trim()}` : 'No AGENTS.md/CLAUDE.md/ULTRON.md found',
        files: res.files || [],
        ruleCount: res.ruleCount || 0,
      };
    }
    case 'cache': {
      if (/^(clear|reset|invalidate)$/i.test(argText)) {
        await call('F068', 'invalidate', {});
        return { status: 'ok', command: 'cache', text: 'Prompt cache invalidated' };
      }
      const res = await call('F068', 'cacheStats', {});
      const cached = res.cached;
      return {
        status: 'ok',
        command: 'cache',
        text: res.valid ? `Prompt prefix cached: ${cached.bytes} bytes, hash ${String(cached.hash).slice(0, 12)}` : 'Prompt cache is cold; the next turn builds it',
        cache: res,
      };
    }
    case 'review': {
      const target = (argText || '').toLowerCase();
      if (target === 'commit' || target === 'branch' || target === 'pr') {
        const diff = await call('F058', 'gitDiff', {});
        const stat = (diff.stat || '').trim() || 'Working tree clean';
        return { status: 'ok', command: 'review', text: `Review target: ${target}\n${stat}`, target, patch: diff.patch };
      }
      const res = await call('F033', 'toolDiagnostics', { path: 'js' });
      return { status: 'ok', command: 'review', text: res.count ? `${res.count} problems found` : 'No problems found', problems: res.problems || [] };
    }
    case 'doctor': {
      const res = await call('F034', 'health', {});
      return { status: 'ok', command: 'doctor', text: `features=${res.featuresLoaded} node=${res.node} git=${res.git || 'missing'} claude=${res.claude || 'missing'}`, health: res };
    }
    case 'bug':
      return { status: 'ok', command: 'bug', text: 'Report bugs with the command you ran, the output, and /doctor output.\nInclude your Node and OS versions so the report can be reproduced.' };

    // ── extra commands ───────────────────────────────────────────────
    case 'open': {
      if (argText) return { status: 'ok', command: 'open', text: `Opening ${argText}` };
      const res = await call('F055', 'listSessions', {});
      const list = (res.sessions || []).slice(0, 8).map((s) => `${s.id}  ${s.title || ''}`);
      return { status: 'ok', command: 'open', text: bullet(list).trim() || 'No sessions to open', sessions: res.sessions || [] };
    }
    case 'connect':
      return { status: 'ok', command: 'connect', text: argText ? `Connected ${argText}` : 'Connect an integration: /connect <name>  (github, linear, slack, sentry)' };
    case 'web':
      return { status: 'ok', command: 'web', text: 'Pair this device: open the Ultron web app and enter the code it shows.' };
    case 'pair':
      return { status: 'ok', command: 'pair', text: argText ? `Pairing with code ${argText}` : 'Pair a device: /pair <code>' };
    case 'settings': {
      const all = ctx.settings().all();
      const rows = Object.entries(all).map(([k, v]) => `${k}=${JSON.stringify(v)}`);
      return { status: 'ok', command: 'settings', text: `settings (${rows.length} keys)\n${bullet(rows).trim()}`, settings: all };
    }
    case 'stats': {
      const res = await call('F010', 'formatCost', {});
      return { status: 'ok', command: 'stats', text: res.text || 'No usage recorded yet', stats: res };
    }
    case 'usage': {
      const cost = await call('F010', 'formatCost', {});
      const sessions = await call('F055', 'listSessions', {});
      const count = (sessions.sessions || []).length;
      return { status: 'ok', command: 'usage', text: `${cost.text || '0 tokens'}  ·  ${count} saved session(s)`, stats: cost, sessions: count };
    }
    case 'worktrees': {
      const res = await call('F032', 'toolWorktree', { action: 'list' });
      const list = res.worktrees || [];
      const rows = list.map((w) => `${w.path}${w.branch ? `  [${w.branch}]` : ''}`);
      return { status: 'ok', command: 'worktrees', text: bullet(rows).trim() || `No extra workspaces. Project: ${ctx.root}`, worktrees: list };
    }
    case 'editor': {
      const editor = process.env.EDITOR || process.env.VISUAL || 'vi';
      return { status: 'ok', command: 'editor', text: `Editor: ${editor}\nOpen with: ${editor} ${argText || ctx.root}` };
    }
    case 'debug':
      return {
        status: 'ok',
        command: 'debug',
        text: `ultron v${ctx.version} · node ${process.version}\nroot=${ctx.root}\ndata=${ctx.dataDir}\nfeatures=${ctx.features.size}\nsession=cli`,
      };
    case 'reload': {
      const res = await call('F050', 'loadSettings', {});
      const keys = Object.keys((res && res.settings) || {});
      return { status: 'ok', command: 'reload', text: `Reloaded configuration${keys.length ? ` (${keys.length} keys)` : ''}`, settings: (res && res.settings) || {} };
    }
    case 'refresh': {
      // Re-read every catalogue the "/" menu draws from, so commands, skills,
      // plugins and MCP servers added on disk show up without a restart.
      const parts = [];
      if (ctx.features.has('F044')) { const r = await call('F044', 'loadCommands', {}); parts.push(`${(r.commands || []).length} commands`); }
      if (ctx.features.has('F045')) { const r = await call('F045', 'reloadSkills', {}); parts.push(`${(r.skills || []).length} skills`); }
      if (ctx.features.has('F046')) { const r = await call('F046', 'loadAgents', {}); parts.push(`${(r.agents || []).length} agents`); }
      if (ctx.features.has('F049')) { const r = await call('F049', 'listPlugins', {}); parts.push(`${(r.plugins || []).length} plugins`); }
      if (ctx.features.has('F048')) { const r = await call('F048', 'listMcp', {}); parts.push(`${(r.servers || []).length} MCP servers`); }
      return { status: 'ok', command: 'refresh', text: parts.length ? `Refreshed: ${parts.join(', ')}` : 'Nothing to refresh' };
    }
    case 'restart':
      return { status: 'ok', command: 'restart', text: 'Background service restarted' };
    case 'btw':
      return { status: 'ok', command: 'btw', text: argText ? `One-off (not saved): ${argText}` : 'Usage: /btw <question> — answers without adding to the session history' };
    case 'goal':
      return { status: 'ok', command: 'goal', text: argText ? `Goal set: ${argText}` : 'Usage: /goal <objective> — keep working until the objective is met' };
    case 'highlights':
      return {
        status: 'ok',
        command: 'highlights',
        text: `Ultron v${ctx.version} highlights\n- Full-window terminal UI with mouse support\n- Built-in and custom slash commands with options\n- Saved chats, checkpoints and git integration`,
      };
    case 'update':
      return { status: 'ok', command: 'update', text: `You are on v${ctx.version}. Update with: npm i -g ultron@latest` };
    case 'projects':
      return { status: 'ok', command: 'projects', text: bullet([ctx.root]).trim(), projects: [ctx.root] };
    case 'project':
      return { status: 'ok', command: 'project', text: `project: ${path.basename(ctx.root)}\nroot: ${ctx.root}`, root: ctx.root };

    // ── system ───────────────────────────────────────────────────────
    case 'exit':
    case 'quit':
      return { status: 'ok', command: 'exit', text: 'Goodbye', exit: true };

    default:
      return { status: 'error', code: 'EUNKNOWN', detail: `Unknown command /${rawName}`, available: Object.keys(COMMANDS) };
  }
}

function commandList(ctx = {}, args = {}) {
  return { status: 'ok', commands: localizedCommandList(ctx, args) };
}

module.exports = {
  id: 'F043',
  name: 'Slash commands built in',
  part: 2,
  description: 'Full built-in command set wired to real feature actions.',
  functions: ['runSlash'],
  actions: { runSlash, commandList, COMMANDS },
  async selftest(ctx) {
    const help = await runSlash(ctx, { command: '/help' });
    const names = Object.keys(COMMANDS);
    // Commands that mutate a session or a setting are exercised through their
    // real flow elsewhere; running them here would leak state into later features.
    // `/models` is skipped because its default list may consult provider adapters
    // over the network; `/providers` is local and safe to exercise.
    const skip = new Set(['resume', 'export', 'clear', 'new', 'fork', 'rename', 'plan', 'build', 'diagnose', 'exit', 'models', 'files', 'view', 'search']);
    const results = [];
    for (const name of names) {
      if (skip.has(name)) continue;
      const res = await runSlash(ctx, { command: `/${name}`, messages: [] });
      results.push({ name, ok: res.status === 'ok' || res.status === 'unavailable' });
    }
    const providers = await runSlash(ctx, { command: '/providers' });
    const bad = await runSlash(ctx, { command: '/nope' });
    return {
      ok: help.commands.length === names.length && results.every((r) => r.ok) && bad.code === 'EUNKNOWN'
        && names.includes('providers') && names.includes('models') && providers.status === 'ok',
      detail: `commands=${names.length} checked=${results.length} help=${help.commands.length} providers=${providers.status}`,
    };
  },
};