'use strict';
// F034 CLI mode: argument parsing and non-interactive command execution for the
// Ultron CLI. Flags follow Claude Code and opencode where they overlap, so the
// same habits work here (`-c`, `--session-id`, `--add-dir`, `--allowed-tools`,
// `--system-prompt`, `--fork-session`, `--settings`, `--verbose` ...).
const fs = require('fs');
const os = require('os');
const path = require('path');

const FLAGS_WITH_VALUE = new Set([
  '--print', '-p', '--model', '-m', '--output-format', '--input-format', '--permission-mode',
  '--sandbox', '--cwd', '--max-turns', '--session', '--agent', '--style', '--skill',
  '--image', '--search-provider', '--config', '--timeout',
  '--format', '--output', '--name', '--path', '--max-files', '--repo', '--id',
  '--label', '--files', '--text', '--scope',
  // Claude Code / opencode style run options.
  '--session-id', '--add-dir', '--system-prompt', '--append-system-prompt',
  '--allowed-tools', '--disallowed-tools', '--file', '--title', '--settings',
  '--fallback-model', '--limit', '--feature',
  // Provider / model management (`ultron providers`, `ultron models`).
  '--base-url', '--url', '--key', '--api-key', '--protocol', '--provider',
  '--models', '--default-model', '--to',
  '--lang', '--language',
]);
const ALIASES = {
  '-p': '--print', '-m': '--model', '-v': '--version', '-h': '--help',
  '-c': '--continue', '-r': '--resume', '-f': '--file', '-n': '--title',
  '--lang': '--language',
  '--allowedTools': '--allowed-tools', '--disallowedTools': '--disallowed-tools',
};
// Flags that may be repeated. Each occurrence accumulates instead of replacing.
const REPEATABLE_FLAGS = new Set(['--add-dir', '--file']);

function parseArgs(argv = []) {
  const out = { command: null, flags: {}, positional: [], prompt: null, unknown: [] };
  const queue = [...argv];
  const assign = (key, value) => {
    if (REPEATABLE_FLAGS.has(key)) out.flags[key] = [...(out.flags[key] || []), value];
    else out.flags[key] = value;
  };
  while (queue.length) {
    let token = queue.shift();
    if (token === '--') {
      out.positional.push(...queue);
      break;
    }
    if (token.startsWith('--') && token.includes('=')) {
      const [rawKey, ...rest] = token.split('=');
      assign(ALIASES[rawKey] || rawKey, rest.join('='));
      continue;
    }
    if (token === '--resume' || token === '-r') {
      // `--resume` alone resumes the most recent session, so its value is optional.
      const next = queue[0];
      out.flags['--resume'] = next !== undefined && !next.startsWith('-') ? queue.shift() : true;
      continue;
    }
    if (FLAGS_WITH_VALUE.has(token)) {
      const key = ALIASES[token] || token;
      const value = queue.shift();
      if (value === undefined) throw new Error(`Missing value for ${token}`);
      assign(key, value);
      continue;
    }
    if (token.startsWith('-') && token.length > 1) {
      const key = ALIASES[token] || token;
      if (FLAGS_WITH_VALUE.has(key)) {
        const value = queue.shift();
        if (value === undefined) throw new Error(`Missing value for ${token}`);
        assign(key, value);
      } else {
        out.flags[key] = true;
      }
      continue;
    }
    if (!out.command) out.command = token;
    else out.positional.push(token);
  }
  if (out.flags['--print'] !== undefined) out.prompt = out.flags['--print'];
  // `--help` is context aware: `ultron sessions --help` documents sessions
  // instead of dropping into the global list.
  if (out.flags['--help']) {
    out.help = true;
    if (out.command) out.helpFor = out.command;
    else out.command = 'help';
  }
  if (out.flags['--version']) out.command = 'version';
  // `--json` is the short form of the machine-readable output mode.
  if (out.flags['--json'] && !out.flags['--output-format']) out.flags['--output-format'] = 'json';
  if (!out.command && out.prompt === null && out.positional.length) out.prompt = out.positional.join(' ');
  if (out.flags['--session-id'] !== undefined) out.sessionId = String(out.flags['--session-id']);
  // `--session <id>` is an alias for resuming a saved chat; `-c`/`--continue`
  // is the boolean form that resumes the most recent one.
  if (out.flags['--continue'] && out.flags['--resume'] === undefined && out.flags['--session'] === undefined) {
    out.flags['--resume'] = true;
  }
  const resume = out.flags['--resume'] !== undefined ? out.flags['--resume'] : out.flags['--session'];
  if (resume !== undefined && resume !== true && resume !== 'true') out.resumeSession = String(resume);
  else if (resume === true || resume === 'true') out.resumeSession = 'latest';
  return out;
}

/* ------------------------------------------------------------------ help */

const GLOBAL_OPTIONS = [
  ['-p, --print <text>', 'non-interactive prompt'],
  ['-m, --model <id>', 'model id'],
  ['-c, --continue', 'continue the most recent session'],
  ['-r, --resume [session]', 'resume a saved session (latest when omitted)'],
  ['--session-id <id>', 'use this session id, creating it when missing'],
  ['--fork-session', 'fork the resumed session under a new id'],
  ['--permission-mode <mode>', 'ask | accept-edits | plan | bypass | auto'],
  ['--dangerously-skip-permissions', 'bypass permission checks for this run'],
  ['--add-dir <dir>', 'extra working directory (repeatable)'],
  ['--allowed-tools <list>', 'comma or space separated tool allowlist'],
  ['--disallowed-tools <list>', 'comma or space separated tool denylist'],
  ['--system-prompt <text>', 'replace the default system prompt'],
  ['--append-system-prompt <text>', 'append to the default system prompt'],
  ['-f, --file <path>', 'attach file contents to the prompt (repeatable)'],
  ['--agent <name>', 'build | plan | custom agent'],
  ['--skill <name>', 'load a skill'],
  ['--image <path>', 'attach an image'],
  ['--sandbox <level>', 'read-only | workspace | full'],
  ['--cwd <dir>', 'working directory'],
  ['--max-turns <n>', 'agent loop cap'],
  ['--title <text>', 'session title when the chat is saved'],
  ['--no-session-persistence', 'do not save this chat'],
  ['--settings <file|json>', 'apply extra settings for this run'],
  ['--lang <code>', 'interface language for this run (alias: --language, env ULTRON_LANG)'],
  ['--offline', 'use the built-in local model'],
  ['--verbose', 'print turns, tokens and the saved session id'],
  ['--output-format <fmt>', 'text | json | stream-json'],
  ['--json', 'shorthand for --output-format json'],
  ['--stdin', 'read the prompt from stdin'],
];

const CLI_COMMANDS = [
  ['prompt', 'send a prompt (default)'],
  ['chat', 'interactive REPL'],
  ['features', 'list implemented features'],
  ['capabilities', 'show the capability report'],
  ['models', 'list, add, edit, default or remove provider models'],
  ['providers', 'list, add, edit or remove custom providers'],
  ['sessions', 'list, show or remove saved sessions'],
  ['config', 'show configuration'],
  ['language', 'show or change the interface language'],
  ['doctor', 'environment health check'],
  ['test', 'run feature self-tests (optionally --feature FNNN)'],
  ['mcp', 'list MCP servers and tools'],
  ['skills', 'list, install or import skills'],
  ['plugins', 'list, install or import plugins (Claude Code, Cursor, Codex, opencode)'],
  ['agents', 'list agent definitions'],
  ['checkpoints', 'list, restore or drop file snapshots'],
  ['export', 'export a saved session as md, json or html'],
  ['diagnose', 'syntax and JSON check of the workspace'],
  ['worktrees', 'list, create or remove git worktrees'],
  ['projects', 'list projects and their folders'],
  ['memory', 'show, add or remove project memory lines'],
  ['instructions', 'show AGENTS.md / CLAUDE.md files in effect'],
  ['cache', 'show or clear the stable prompt cache'],
  ['usage', 'token and cost totals (--reset to clear)'],
  ['install', 'install the desktop shortcut'],
  ['selfcheck', 'run the self-check harness'],
  ['version', 'print the version'],
];

const COMMAND_HELP = {
  prompt: {
    description: 'Send one prompt, run the agent loop and print the answer.',
    usage: 'ultron [options] [prompt]',
    options: [
      ['--file <path>', 'attach file contents to the message (repeatable)'],
      ['--title <text>', 'title used when the chat is saved'],
    ],
  },
  sessions: {
    description: 'List saved chats, show one, or remove one.',
    usage: 'ultron sessions [list|show|remove] [options]',
    subcommands: [
      ['list', 'list saved sessions, newest first'],
      ['show', 'print a session id, title and messages'],
      ['remove', 'delete a session and its transcript'],
    ],
    options: [
      ['--limit <n>', 'limit the list to N rows'],
      ['--id <id>', 'session id for show/remove'],
      ['--json', 'machine-readable output'],
    ],
  },
  export: {
    description: 'Export a saved session to markdown, JSON or HTML.',
    usage: 'ultron export [session] [options]',
    options: [
      ['--format <fmt>', 'md | json | html'],
      ['--output <path>', 'write the export to this path'],
      ['--name <name>', 'file name to use'],
    ],
  },
  checkpoints: {
    description: 'List file snapshots, or restore/drop one.',
    usage: 'ultron checkpoints [restore|drop] [id] [options]',
    options: [['--id <id>', 'checkpoint id']],
  },
  models: {
    description: 'List models across providers, or add/edit/default/remove a custom provider model.',
    usage: 'ultron models [list|add|edit|default|remove] [options]',
    subcommands: [
      ['list', 'list models across providers'],
      ['add', 'add a model to a custom provider'],
      ['edit', 'rename a model on a custom provider'],
      ['default', 'set a provider default model'],
      ['remove', 'remove a model from a custom provider'],
    ],
    options: [
      ['--refresh', 'bypass the cached catalogue'],
      ['--provider <id>', 'limit the list to one provider'],
      ['--default', 'make an added model the default'],
      ['--to <model>', 'new model id for edit'],
    ],
  },
  providers: {
    description: 'List, add, edit or remove custom OpenAI/Anthropic/Gemini endpoints.',
    usage: 'ultron providers [list|add|edit|remove] [options]',
    subcommands: [
      ['list', 'list configured providers (keys masked)'],
      ['add', 'add a provider and probe its key'],
      ['edit', 'change a provider name, endpoint, protocol, key or models'],
      ['remove', 'remove a provider and its stored key'],
    ],
    options: [
      ['--name <name>', 'display name'],
      ['--id <id>', 'provider id (defaults to the name)'],
      ['--base-url <url>', 'endpoint (alias: --url)'],
      ['--key <key>', 'API key stored encrypted (alias: --api-key)'],
      ['--protocol <p>', 'openai | anthropic | gemini'],
      ['--models <a,b>', 'explicit model ids'],
      ['--default-model <id>', 'default model id'],
      ['--discover', 're-fetch the model list when editing'],
    ],
  },
  worktrees: {
    description: 'List, create or remove git worktrees.',
    usage: 'ultron worktrees [list|create|remove] [name] [options]',
    options: [
      ['--name <name>', 'worktree name'],
      ['--path <dir>', 'target path'],
      ['--repo <dir>', 'git repository'],
      ['--force', 'force removal'],
    ],
  },
  memory: {
    description: 'Show project memory, or add/remove a line.',
    usage: 'ultron memory [list|add|remove] [text] [options]',
    options: [
      ['--scope <scope>', 'project | agents | user'],
      ['--text <text>', 'memory line for add/remove'],
    ],
  },
  usage: {
    description: 'Show token and cost totals.',
    usage: 'ultron usage [--reset] [--json]',
    options: [['--reset', 'clear the recorded usage counters']],
  },
  test: {
    description: 'Run every feature self-test, or one with --feature.',
    usage: 'ultron test [--feature FNNN] [--json]',
    options: [['--feature <id>', 'run only this feature id']],
  },
  diagnose: {
    description: 'Check the workspace for syntax and JSON problems.',
    usage: 'ultron diagnose [path] [options]',
    options: [
      ['--path <dir>', 'target directory'],
      ['--max-files <n>', 'file cap (default 2000)'],
    ],
  },
  mcp: {
    description: 'List configured MCP servers and their tools.',
    usage: 'ultron mcp [list] [--json]',
  },
  skills: {
    description: 'List skills, install one from the curated catalogue or a Claude Code marketplace, or import a local pack.',
    usage: 'ultron skills [list|presets|install <id|url|name@marketplace>|import <folder>|marketplace|browse <id> [query]] [--json]',
    options: [
      ['--id <id>', 'preset id, upstream git URL, or marketplace id for browse'],
      ['--path <dir>', 'local folder to import skills from'],
    ],
  },
  plugins: {
    description: 'List plugins, install one from the curated catalogue, a URL or a Claude Code marketplace entry, or import a Claude Code, Cursor, Codex, opencode or Agent Skills bundle.',
    usage: 'ultron plugins [list|presets|install <id|url|name@marketplace>|import <folder>|remove <name>|marketplace|browse <id> [query]] [--json]',
    options: [
      ['--id <id>', 'preset id, upstream git URL, or marketplace id for browse'],
      ['--path <dir>', 'local folder to import a plugin from'],
      ['--name <name>', 'plugin name for remove'],
    ],
  },
  language: {
    description: 'Show or change the interface language used by the app and CLI.',
    usage: 'ultron language [code] [--json]',
    options: [['--language <code>', 'set the language without running the command']],
  },
};

function optionLines(options) {
  return options.map(([flag, text]) => `  ${String(flag).padEnd(34)} ${text}`);
}

function commandHelp(name) {
  const meta = name ? COMMAND_HELP[name] : null;
  if (meta) {
    const lines = [`ultron ${name} — ${meta.description}`, '', `Usage: ${meta.usage}`];
    if (meta.subcommands && meta.subcommands.length) {
      lines.push('', 'Subcommands:', ...meta.subcommands.map(([sub, text]) => `  ${String(sub).padEnd(12)} ${text}`));
    }
    if (meta.options && meta.options.length) lines.push('', 'Options:', ...optionLines(meta.options));
    lines.push('', 'Global options:', ...optionLines(GLOBAL_OPTIONS));
    return lines.join('\n');
  }
  return [
    'Ultron — agentic coding CLI',
    '',
    'Usage:',
    '  ultron [options] [prompt]',
    '  ultron <command> [options]',
    '',
    'Commands:',
    ...CLI_COMMANDS.map(([cmd, text]) => `  ${String(cmd).padEnd(12)} ${text}`),
    '',
    'Options:',
    ...optionLines(GLOBAL_OPTIONS),
    '',
    'Run `ultron help <command>` or `ultron <command> --help` for command options.',
  ].join('\n');
}

/* F102 marketplace subcommands, shared by `ultron plugins|skills marketplace …`,
 * `… browse <id> [query]` and `… install <name>@<marketplace>`. `as` decides
 * whether an install lands as a plugin bundle or as loose skills. */
async function marketplaceCli(ctx, { as, positional, format }) {
  const label = as === 'skills' ? 'skills' : 'plugins';
  const verb = (positional[0] || 'list').toLowerCase();
  const rest = positional.slice(1);

  if (verb === 'list') {
    const res = await ctx.invoke('F102', 'listMarketplaces', {});
    if (format === 'json') return { exitCode: 0, output: JSON.stringify(res, null, 2) };
    const rows = (res.marketplaces || []).map((m) => `${m.cached ? '*' : ' '} ${m.id.padEnd(26)} ${m.pluginCount == null ? '' : `${m.pluginCount} plugins `}${m.description || ''}\n    ${m.homepage || m.url || m.path || ''}`);
    const note = res.git === false ? '\n(git not found on PATH; only a local folder or an already-cached marketplace can be added)' : '';
    return { exitCode: 0, output: `${rows.join('\n') || 'No marketplaces'}${note}` };
  }

  if (verb === 'add') {
    let [kind, spec, id] = rest;
    if (kind !== 'url' && kind !== 'path') { id = spec; spec = kind; kind = /^(https?:\/\/|git@)/.test(String(spec || '')) ? 'url' : 'path'; }
    if (!spec) return { exitCode: 2, output: errorOutput(format, `Usage: ultron ${label} marketplace add url <url> [id] | add path <folder> [id]`) };
    const res = await ctx.invoke('F102', 'addMarketplace', kind === 'path' ? { path: spec, id } : { url: spec, id });
    if (format === 'json') return { exitCode: res.status === 'ok' ? 0 : 1, output: JSON.stringify(res, null, 2) };
    return { exitCode: res.status === 'ok' ? 0 : 1, output: res.status === 'ok' ? `Added marketplace ${res.name} (${res.id}) with ${res.plugins} plugins` : `error: ${res.detail || 'add failed'}` };
  }

  if (verb === 'remove' || verb === 'rm') {
    const id = rest[0];
    if (!id) return { exitCode: 2, output: errorOutput(format, `Usage: ultron ${label} marketplace remove <id>`) };
    const res = await ctx.invoke('F102', 'removeMarketplace', { id });
    if (format === 'json') return { exitCode: res.status === 'ok' ? 0 : 1, output: JSON.stringify(res, null, 2) };
    return { exitCode: res.status === 'ok' ? 0 : 1, output: res.status === 'ok' ? `Removed marketplace ${res.removed}` : `error: ${res.detail || 'remove failed'}` };
  }

  return { exitCode: 2, output: errorOutput(format, `Unknown marketplace action: ${verb}`) };
}

async function browseMarketCli(ctx, { id, query, format }) {
  const res = await ctx.invoke('F102', 'browseMarketplace', { id, query });
  if (format === 'json') return { exitCode: res.status === 'ok' ? 0 : 1, output: JSON.stringify(res, null, 2) };
  if (res.status !== 'ok') return { exitCode: 1, output: `error: ${res.detail || 'browse failed'}` };
  const rows = (res.items || []).map((it) => `${it.installed ? '*' : ' '} ${it.name}${it.version ? ` v${it.version}` : ''}${it.skills ? ` (${it.skills} skills)` : ''}  ${String(it.description || '').split('\n')[0].slice(0, 110)}`);
  return { exitCode: 0, output: `${res.name || res.id}: ${res.matched}/${res.total}${query ? ` for "${query}"` : ''}\n${rows.join('\n')}${res.matched > rows.length ? `\n… ${res.matched - rows.length} more` : ''}` };
}

async function installFromMarketCli(ctx, { as, spec, format }) {
  const label = as === 'skills' ? 'skills' : 'plugins';
  const at = spec.lastIndexOf('@');
  const itemName = at > 0 ? spec.slice(0, at) : '';
  const marketId = at > 0 ? spec.slice(at + 1) : '';
  if (!itemName || !marketId) return { exitCode: 2, output: errorOutput(format, `Usage: ultron ${label} install <name>@<marketplace>`) };
  const res = await ctx.invoke('F102', 'installMarketplaceItem', { id: marketId, name: itemName, as });
  if (format === 'json') return { exitCode: res.status === 'ok' ? 0 : 1, output: JSON.stringify(res, null, 2) };
  const done = as === 'skills' ? `${res.count || 0} skill(s)` : `plugin ${res.name || itemName} [${res.format || ''}]`;
  return { exitCode: res.status === 'ok' ? 0 : 1, output: res.status === 'ok' ? `Installed ${done} from ${marketId}` : `error: ${res.detail || 'install failed'}` };
}

async function health(ctx) {
  const { spawnSync } = require('child_process');
  const registry = require('../app/registry');
  const which = (bin) => {
    const tool = process.platform === 'win32' ? 'where' : 'which';
    const res = spawnSync(tool, [bin], { encoding: 'utf8' });
    const first = String(res.stdout || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)[0];
    return first || null;
  };
  return {
    status: 'ok',
    ultron: ctx.version,
    node: process.version,
    platform: process.platform,
    root: ctx.root,
    dataDir: ctx.dataDir,
    featuresLoaded: ctx.features.size,
    manifest: registry.manifest(ctx).length,
    electron: which('electron'),
    git: which('git'),
    claude: which('claude-desktop-unofficial') || which('claude'),
    keys: ctx.keys.list().map((k) => k.name),
  };
}

async function dispatch(ctx, parsed, stdin) {
  const command = parsed.command || (parsed.prompt !== null || parsed.flags['--stdin'] ? 'prompt' : 'help');
  const format = parsed.flags['--output-format'] || 'text';

  if (parsed.help) return { exitCode: 0, output: commandHelp(parsed.helpFor) };
  if (command === 'help') {
    return { exitCode: 0, output: commandHelp(parsed.positional[0]) };
  }
  if (command === 'version') return { exitCode: 0, output: `ultron ${ctx.version}` };

  if (command === 'features' || command === 'capabilities') {
    const registry = require('../app/registry');
    const list = registry.manifest(ctx);
    if (format === 'json') return { exitCode: 0, output: JSON.stringify({ count: list.length, features: list }, null, 2) };
    return { exitCode: 0, output: list.map((f) => `${f.id}  ${f.name.padEnd(30)} ${f.functions.join(', ')}`).join('\n') };
  }
  if (command === 'providers') {
    const sub = (parsed.positional[0] || 'list').toLowerCase();
    const id = parsed.positional[1] || parsed.flags['--id'] || parsed.flags['--provider'] || '';
    if (sub === 'list' || sub === 'ls' || sub === 'show') {
      const res = await ctx.invoke('F066', 'listProviders', {});
      if (format === 'json') return { exitCode: 0, output: JSON.stringify(res, null, 2) };
      if (!res.providers.length) return { exitCode: 0, output: 'No custom providers' };
      const rows = res.providers.map((p) => {
        const count = (p.models || []).length;
        return `${p.id}  ${p.name}  ${p.protocol || 'openai'}  ${p.baseUrl}  ${count ? `${count} model(s)` : 'no models'}  default=${p.defaultModel || '—'}  key=${p.hasKey ? p.key : 'none'}`;
      });
      return { exitCode: 0, output: rows.join('\n') };
    }
    if (sub === 'add' || sub === 'create') {
      const name = parsed.flags['--name'] || parsed.positional[1];
      const baseUrl = parsed.flags['--base-url'] || parsed.flags['--url'];
      const apiKey = parsed.flags['--key'] || parsed.flags['--api-key'];
      const model = parsed.flags['--default-model'] || parsed.flags['--model'];
      const models = csvModels(parsed.flags['--models']);
      if (!name || !baseUrl) {
        return { exitCode: 2, output: errorOutput(format, 'Usage: ultron providers add --name <name> --base-url <url> [--key <key>] [--protocol openai|anthropic|gemini] [--model <id>] [--models a,b]') };
      }
      const res = await ctx.invoke('F066', 'addProvider', {
        id: parsed.flags['--id'], name, baseUrl, apiKey,
        protocol: parsed.flags['--protocol'], model, models,
      });
      if (format === 'json') return { exitCode: res.status === 'ok' ? 0 : 1, output: JSON.stringify(res, null, 2) };
      if (res.status !== 'ok') return { exitCode: 1, output: `error: ${res.detail || 'could not add provider'}` };
      const p = res.provider;
      const found = Number((res.discovery && res.discovery.count) || 0);
      const lines = [
        `Added provider ${p.id} (${p.name})`,
        `  protocol: ${p.protocol}`,
        `  endpoint: ${p.baseUrl}`,
        `  key: ${apiKey ? 'stored (encrypted)' : 'none'}`,
        `  models: ${found ? `${found} discovered` : (p.models || []).length ? `${(p.models || []).length} configured` : 'none discovered'}`,
        `  default: ${p.defaultModel || '—'}`,
      ];
      if (!found && !(p.models || []).length) lines.push(`  add one with: ultron models add ${p.id} <model-id>`);
      if (res.discovery && res.discovery.detail && res.discovery.status !== 'ok') lines.push(`  note: ${res.discovery.detail}`);
      return { exitCode: 0, output: lines.join('\n') };
    }
    if (sub === 'edit' || sub === 'update') {
      if (!id) return { exitCode: 2, output: errorOutput(format, 'Usage: ultron providers edit <id> [--name <name>] [--base-url <url>] [--key <key>] [--protocol <p>] [--model <id>] [--discover]') };
      const models = csvModels(parsed.flags['--models']);
      const res = await ctx.invoke('F066', 'updateProvider', {
        id,
        name: parsed.flags['--name'],
        baseUrl: parsed.flags['--base-url'] || parsed.flags['--url'],
        apiKey: parsed.flags['--key'] || parsed.flags['--api-key'],
        protocol: parsed.flags['--protocol'],
        model: parsed.flags['--model'],
        models: models.length ? models : undefined,
        defaultModel: parsed.flags['--default-model'],
        discover: Boolean(parsed.flags['--discover']),
      });
      if (format === 'json') return { exitCode: res.status === 'ok' ? 0 : 1, output: JSON.stringify(res, null, 2) };
      if (res.status !== 'ok') return { exitCode: 1, output: `error: ${res.detail || 'could not edit provider'}` };
      const p = res.provider;
      const lines = [
        `Updated provider ${p.id} (${p.name})`,
        `  protocol: ${p.protocol}`,
        `  endpoint: ${p.baseUrl}`,
        `  models: ${(p.models || []).length || 'none'}`,
        `  default: ${p.defaultModel || '—'}`,
      ];
      if (res.discovery) lines.push(`  discovery: ${res.discovery.status}${res.discovery.count ? ` (${res.discovery.count} models)` : ''}${res.discovery.detail ? ` · ${res.discovery.detail}` : ''}`);
      return { exitCode: 0, output: lines.join('\n') };
    }
    if (sub === 'remove' || sub === 'rm' || sub === 'delete') {
      if (!id) return { exitCode: 2, output: errorOutput(format, 'Usage: ultron providers remove <id>') };
      const listed = await ctx.invoke('F066', 'listProviders', {});
      if (!listed.providers.some((p) => p.id === id || p.name === id)) {
        return { exitCode: 1, output: errorOutput(format, `No provider ${id}`) };
      }
      const res = await ctx.invoke('F066', 'removeProvider', { id: listed.providers.find((p) => p.id === id || p.name === id).id });
      if (format === 'json') return { exitCode: 0, output: JSON.stringify(res, null, 2) };
      return { exitCode: 0, output: `Removed provider ${id} (${res.count} left)` };
    }
    return { exitCode: 2, output: errorOutput(format, 'Usage: ultron providers <list|add|edit|remove> [options]') };
  }
  if (command === 'models') {
    const sub = (parsed.positional[0] || 'list').toLowerCase();
    const manage = ['add', 'edit', 'update', 'remove', 'rm', 'delete', 'default'].includes(sub);
    if (manage) {
      const providerId = parsed.positional[1] || parsed.flags['--provider'] || parsed.flags['--id'];
      if (!providerId) {
        return { exitCode: 2, output: errorOutput(format, `Usage: ultron models ${sub} <provider-id> <model-id>`) };
      }
      let res;
      if (sub === 'add') {
        const model = parsed.positional[2] || parsed.flags['--model'];
        res = await ctx.invoke('F066', 'addModel', { id: providerId, model, default: Boolean(parsed.flags['--default']) });
      } else if (sub === 'edit' || sub === 'update') {
        const from = parsed.positional[2] || parsed.flags['--model'];
        const to = parsed.positional[3] || parsed.flags['--to'];
        res = await ctx.invoke('F066', 'updateModel', { id: providerId, from, to });
      } else if (sub === 'default') {
        const model = parsed.positional[2] || parsed.flags['--model'];
        res = await ctx.invoke('F066', 'setDefaultModel', { id: providerId, model });
      } else {
        const model = parsed.positional[2] || parsed.flags['--model'];
        res = await ctx.invoke('F066', 'removeModel', { id: providerId, model });
      }
      if (format === 'json') return { exitCode: res.status === 'ok' ? 0 : 1, output: JSON.stringify(res, null, 2) };
      if (res.status !== 'ok') return { exitCode: 1, output: `error: ${res.detail || 'model command failed'}` };
      const p = res.provider;
      const verb = sub === 'add' ? `Added model ${res.model} to ${p.id}`
        : sub === 'edit' || sub === 'update' ? `Renamed model ${res.from} to ${res.model} on ${p.id}`
          : sub === 'default' ? `Default model for ${p.id} is now ${res.defaultModel}`
            : `Removed model ${res.removed} from ${p.id}`;
      return { exitCode: 0, output: `${verb} (${(p.models || []).length} model(s), default=${p.defaultModel || '—'})` };
    }
    // `--refresh` bypasses the cached catalogue; without it the cache is used
    // (and is cleared automatically whenever a provider/model is edited).
    const res = await ctx.invoke('F007', 'listModels', { refresh: Boolean(parsed.flags['--refresh']) });
    let models = res.models || [];
    const provider = parsed.flags['--provider'] || parsed.flags['--id'];
    if (provider) models = models.filter((m) => m.provider === provider || m.id.startsWith(`${provider}:`));
    if (format === 'json') return { exitCode: 0, output: JSON.stringify({ ...res, models }, null, 2) };
    return { exitCode: 0, output: models.map((m) => `${m.id}  (${m.provider})`).join('\n') || `No models${provider ? ` for ${provider}` : ''}` };
  }
  if (command === 'doctor') {
    const report = await health(ctx);
    if (format === 'json') return { exitCode: 0, output: JSON.stringify(report, null, 2) };
    return { exitCode: 0, output: Object.entries(report).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join('\n') };
  }
  if (command === 'config') {
    const settings = ctx.settings().all();
    return { exitCode: 0, output: format === 'json' ? JSON.stringify(settings, null, 2) : Object.entries(settings).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join('\n') };
  }
  if (command === 'language') {
    const catalogue = (() => {
      try {
        if (ctx.features.has('F097')) return ctx.features.get('F097').actions.languages().languages || [];
      } catch { /* English only */ }
      return [{ code: 'en', label: 'English', native: 'English', dir: 'ltr' }];
    })();
    const requested = String(parsed.positional[0] || parsed.flags['--language'] || '').trim().toLowerCase();
    const current = String(ctx.settings().get('language', 'en') || 'en');
    if (!requested) {
      if (format === 'json') return { exitCode: 0, output: JSON.stringify({ current, languages: catalogue }, null, 2) };
      const rows = catalogue.map((l) => `${l.code === current ? '*' : ' '} ${l.code.padEnd(6)} ${l.label || l.code}${l.dir === 'rtl' ? ' (rtl)' : ''}`);
      return { exitCode: 0, output: `Interface language: ${current}\n${rows.join('\n')}` };
    }
    const info = catalogue.find((l) => String(l.code).toLowerCase() === requested || String(l.native || '').toLowerCase() === requested || String(l.label || '').toLowerCase() === requested);
    if (!info) {
      return { exitCode: 2, output: errorOutput(format, `Unknown language "${requested}". Available: ${catalogue.map((l) => l.code).join(', ')}`) };
    }
    if (ctx.features.has('F078')) await ctx.invoke('F078', 'saveSetting', { key: 'language', value: info.code });
    else ctx.settings().set('language', info.code);
    if (format === 'json') return { exitCode: 0, output: JSON.stringify({ status: 'ok', language: info }, null, 2) };
    return { exitCode: 0, output: `Interface language set to ${info.label || info.code}${info.dir === 'rtl' ? ' (right to left)' : ''}.` };
  }
  if (command === 'sessions') {
    const sub = (parsed.positional[0] || 'list').toLowerCase();
    const sessionId = parsed.positional[1] || parsed.flags['--id'] || parsed.sessionId;
    if (sub === 'show') {
      if (!sessionId) return { exitCode: 2, output: errorOutput(format, 'Usage: ultron sessions show <id>') };
      const res = await ctx.invoke('F055', 'resumeSession', { id: sessionId });
      if (!res || res.status !== 'ok') return { exitCode: 1, output: errorOutput(format, `No saved session ${sessionId}`) };
      if (format === 'json') return { exitCode: 0, output: JSON.stringify(res, null, 2) };
      const rows = (res.messages || []).map((m) => `${m.role}: ${String(m.content || '').replace(/\s+/g, ' ').slice(0, 160)}`);
      const title = (res.meta && res.meta.title) || sessionId;
      return { exitCode: 0, output: `${title} (${(res.messages || []).length} messages)\n${rows.join('\n')}` };
    }
    if (sub === 'remove' || sub === 'rm' || sub === 'delete') {
      if (!sessionId) return { exitCode: 2, output: errorOutput(format, 'Usage: ultron sessions remove <id>') };
      const res = await ctx.invoke('F055', 'deleteSession', { id: sessionId });
      const ok = res && res.status === 'ok';
      return { exitCode: ok ? 0 : 1, output: format === 'json' ? JSON.stringify(res, null, 2) : ok ? `Removed session ${sessionId}` : 'Could not remove the session' };
    }
    const res = await ctx.invoke('F055', 'listSessions', {});
    let sessions = res.sessions || [];
    const limit = Number(parsed.flags['--limit']);
    if (Number.isFinite(limit) && limit > 0) sessions = sessions.slice(0, limit);
    if (format === 'json') return { exitCode: 0, output: JSON.stringify({ ...res, sessions }, null, 2) };
    return { exitCode: 0, output: sessions.map((s) => `${s.id}  ${s.title || '(untitled)'}  ${s.updatedAt || ''}`).join('\n') || 'No sessions' };
  }
  if (command === 'skills') {
    const sub = (parsed.positional[0] || 'list').toLowerCase();
    if (sub === 'marketplace' || sub === 'marketplaces') {
      return marketplaceCli(ctx, { as: 'skills', positional: parsed.positional.slice(1), format });
    }
    if (sub === 'browse' || sub === 'search') {
      const id = parsed.positional[1] || parsed.flags['--id'];
      if (!id) return { exitCode: 2, output: errorOutput(format, 'Usage: ultron skills browse <marketplace> [query]') };
      return browseMarketCli(ctx, { id, query: parsed.positional.slice(2).join(' '), format });
    }
    if (sub === 'presets' || sub === 'catalogue' || sub === 'catalog') {
      const res = await ctx.invoke('F045', 'listSkillPresets', {});
      if (format === 'json') return { exitCode: 0, output: JSON.stringify(res, null, 2) };
      const rows = (res.presets || []).map((p) => `${p.installed ? '*' : ' '} ${p.id.padEnd(18)} ${p.name}  ${p.description}\n    ${p.url}`);
      return { exitCode: 0, output: rows.join('\n') || 'No skill presets' };
    }
    if (sub === 'install' || sub === 'add') {
      const target = parsed.positional[1] || parsed.flags['--id'];
      if (!target) return { exitCode: 2, output: errorOutput(format, 'Usage: ultron skills install <id|name|url|name@marketplace>') };
      if (target.includes('@') && !/^https?:\/\//.test(target)) return installFromMarketCli(ctx, { as: 'skills', spec: target, format });
      const res = /^https?:\/\//.test(target)
        ? await ctx.invoke('F045', 'importSkills', { url: target })
        : await ctx.invoke('F045', 'installSkillPreset', { id: target });
      if (format === 'json') return { exitCode: res.status === 'ok' ? 0 : 1, output: JSON.stringify(res, null, 2) };
      return { exitCode: res.status === 'ok' ? 0 : 1, output: res.status === 'ok' ? `Installed ${res.count} skill(s)${res.presetName ? ` from ${res.presetName}` : ''}: ${(res.skills || []).join(', ')}` : `error: ${res.detail || 'install failed'}` };
    }
    if (sub === 'import') {
      const target = parsed.positional[1] || parsed.flags['--path'];
      if (!target) return { exitCode: 2, output: errorOutput(format, 'Usage: ultron skills import <folder>') };
      const res = await ctx.invoke('F045', 'importSkills', { path: target });
      if (format === 'json') return { exitCode: res.status === 'ok' ? 0 : 1, output: JSON.stringify(res, null, 2) };
      return { exitCode: res.status === 'ok' ? 0 : 1, output: res.status === 'ok' ? `Imported ${res.count} skill(s) [${res.format}]: ${(res.skills || []).join(', ')}` : `error: ${res.detail || 'import failed'}` };
    }
    const res = await ctx.invoke('F045', 'loadSkills', {});
    return { exitCode: 0, output: format === 'json' ? JSON.stringify(res, null, 2) : (res.skills || []).map((s) => `${s.name}  ${s.description}`).join('\n') || 'No skills' };
  }
  if (command === 'plugins') {
    const sub = (parsed.positional[0] || 'list').toLowerCase();
    if (sub === 'marketplace' || sub === 'marketplaces') {
      return marketplaceCli(ctx, { as: 'plugin', positional: parsed.positional.slice(1), format });
    }
    if (sub === 'browse' || sub === 'search') {
      const id = parsed.positional[1] || parsed.flags['--id'];
      if (!id) return { exitCode: 2, output: errorOutput(format, 'Usage: ultron plugins browse <marketplace> [query]') };
      return browseMarketCli(ctx, { id, query: parsed.positional.slice(2).join(' '), format });
    }
    if (sub === 'presets' || sub === 'catalogue' || sub === 'catalog') {
      const res = await ctx.invoke('F049', 'listPresets', {});
      if (format === 'json') return { exitCode: 0, output: JSON.stringify(res, null, 2) };
      const rows = (res.presets || []).map((p) => `${p.installed ? '*' : ' '} ${p.id.padEnd(18)} ${p.name}  ${p.description}\n    ${p.url}`);
      const markets = (res.marketplaces || []).map((m) => `  ${m.name}  ${m.homepage || m.url}`);
      return { exitCode: 0, output: `${rows.join('\n')}${markets.length ? `\n\nMarketplaces (browse with: ultron plugins browse <id>):\n${markets.join('\n')}` : ''}` || 'No plugin presets' };
    }
    if (sub === 'install' || sub === 'add') {
      const target = parsed.positional[1] || parsed.flags['--id'];
      if (!target) return { exitCode: 2, output: errorOutput(format, 'Usage: ultron plugins install <id|name|url|name@marketplace>') };
      if (target.includes('@') && !/^https?:\/\//.test(target)) return installFromMarketCli(ctx, { as: 'plugin', spec: target, format });
      const res = /^https?:\/\//.test(target)
        ? await ctx.invoke('F049', 'installPlugin', { url: target })
        : await ctx.invoke('F049', 'installPreset', { id: target });
      if (format === 'json') return { exitCode: res.status === 'ok' ? 0 : 1, output: JSON.stringify(res, null, 2) };
      return { exitCode: res.status === 'ok' ? 0 : 1, output: res.status === 'ok' ? `Installed plugin ${res.name} [${res.format}]` : `error: ${res.detail || 'install failed'}` };
    }
    if (sub === 'import') {
      const target = parsed.positional[1] || parsed.flags['--path'];
      if (!target) return { exitCode: 2, output: errorOutput(format, 'Usage: ultron plugins import <folder>') };
      const res = await ctx.invoke('F049', 'installPlugin', { path: target });
      if (format === 'json') return { exitCode: res.status === 'ok' ? 0 : 1, output: JSON.stringify(res, null, 2) };
      return { exitCode: res.status === 'ok' ? 0 : 1, output: res.status === 'ok' ? `Imported plugin ${res.name} [${res.format}]` : `error: ${res.detail || 'import failed'}` };
    }
    if (sub === 'remove' || sub === 'uninstall' || sub === 'rm') {
      const target = parsed.positional[1] || parsed.flags['--name'];
      if (!target) return { exitCode: 2, output: errorOutput(format, 'Usage: ultron plugins remove <name>') };
      const res = await ctx.invoke('F049', 'uninstallPlugin', { name: target });
      if (format === 'json') return { exitCode: 0, output: JSON.stringify(res, null, 2) };
      return { exitCode: 0, output: `Removed plugin ${res.removed}` };
    }
    const res = await ctx.invoke('F049', 'listPlugins', {});
    if (format === 'json') return { exitCode: 0, output: JSON.stringify(res, null, 2) };
    return { exitCode: 0, output: (res.plugins || []).map((p) => `${p.name}  ${p.version || ''}  ${p.format || ''}  ${p.description || ''}`).join('\n') || 'No plugins installed' };
  }
  if (command === 'agents') {
    const res = await ctx.invoke('F046', 'loadAgents', {});
    return { exitCode: 0, output: format === 'json' ? JSON.stringify(res, null, 2) : (res.agents || []).map((a) => `${a.name}  ${a.description || ''}`).join('\n') || 'No custom agents' };
  }
  if (command === 'mcp') {
    const res = await ctx.invoke('F048', 'listMcp', {});
    return { exitCode: 0, output: format === 'json' ? JSON.stringify(res, null, 2) : (res.servers || []).map((s) => `${s.id}  ${s.command || s.url || ''}  ${s.status || ''}`).join('\n') || 'No MCP servers' };
  }
  if (command === 'checkpoints') {
    const sub = (parsed.positional[0] || 'list').toLowerCase();
    const cid = parsed.positional[1] || parsed.flags['--id'];
    if (sub === 'rewind' || sub === 'restore') {
      if (!cid) return { exitCode: 2, output: errorOutput(format, 'Usage: ultron checkpoints restore <id>') };
      const res = await ctx.invoke('F056', 'rewind', { id: cid });
      const ok = res && res.status === 'ok';
      return { exitCode: ok ? 0 : 1, output: format === 'json' ? JSON.stringify(res, null, 2) : ok ? `Restored ${res.count || 0} file(s) from ${cid}` : (res.detail || 'restore failed') };
    }
    if (sub === 'drop' || sub === 'delete') {
      if (!cid) return { exitCode: 2, output: errorOutput(format, 'Usage: ultron checkpoints drop <id>') };
      const res = await ctx.invoke('F056', 'dropCheckpoint', { id: cid });
      return { exitCode: 0, output: format === 'json' ? JSON.stringify(res, null, 2) : `Deleted checkpoint ${cid}` };
    }
    const res = await ctx.invoke('F056', 'listCheckpoints', {});
    if (format === 'json') return { exitCode: 0, output: JSON.stringify(res, null, 2) };
    const rows = (res.checkpoints || []).map((cp) => `${cp.id}  ${(cp.label || '(no label)').padEnd(24)} ${String((cp.files || []).length).padStart(3)} file(s)  ${cp.createdAt || ''}`);
    return { exitCode: 0, output: rows.join('\n') || 'No checkpoints' };
  }
  if (command === 'export') {
    const fmt = String(parsed.flags['--format'] || parsed.positional[0] || 'md').toLowerCase();
    if (!['md', 'markdown', 'json', 'html'].includes(fmt)) return { exitCode: 2, output: errorOutput(format, `--format must be md, json or html, got ${fmt}`) };
    const out = await ctx.invoke('F057', 'exportSession', {
      sessionId: parsed.sessionId || parsed.resumeSession || parsed.positional[1] || 'latest',
      format: fmt === 'markdown' ? 'md' : fmt,
      path: parsed.flags['--output'],
      name: parsed.flags['--name'],
    });
    const ok = out && out.status === 'ok';
    if (format === 'json') return { exitCode: ok ? 0 : 1, output: JSON.stringify(out, null, 2) };
    return { exitCode: ok ? 0 : 1, output: ok ? `Exported ${out.messages} message(s) to ${out.path}` : (out.detail || 'export failed') };
  }
  if (command === 'diagnose') {
    const target = parsed.positional[0] || parsed.flags['--path'] || ctx.root;
    const res = await ctx.invoke('F033', 'toolDiagnostics', { path: target, maxFiles: Number(parsed.flags['--max-files'] || 2000) });
    if (format === 'json') return { exitCode: res && res.clean ? 0 : 1, output: JSON.stringify(res, null, 2) };
    if (!res || res.status !== 'ok') return { exitCode: 1, output: (res && res.detail) || 'diagnostics failed' };
    if (res.clean) return { exitCode: 0, output: `No problems in ${res.filesChecked} files` };
    const rows = (res.problems || []).map((p) => `${p.file}${p.line ? `:${p.line}` : ''}  ${p.severity}: ${p.message}`);
    return { exitCode: 1, output: `${res.count} problem(s) in ${res.filesChecked} files\n${rows.join('\n')}` };
  }
  if (command === 'worktrees') {
    const sub = (parsed.positional[0] || 'list').toLowerCase();
    const name = parsed.positional[1] || parsed.flags['--name'];
    const payload = { action: sub === 'add' ? 'create' : sub === 'rm' || sub === 'delete' ? 'remove' : sub, name, path: parsed.flags['--path'], repo: parsed.flags['--repo'], force: Boolean(parsed.flags['--force']) };
    if (payload.action === 'create' && !name) return { exitCode: 2, output: errorOutput(format, 'Usage: ultron worktrees create <name> [--path <dir>]') };
    if (payload.action === 'remove' && !name && !payload.path) return { exitCode: 2, output: errorOutput(format, 'Usage: ultron worktrees remove <name>|--path <dir>') };
    const res = await ctx.invoke('F032', 'toolWorktree', payload);
    if (format === 'json') return { exitCode: res.status === 'ok' ? 0 : 1, output: JSON.stringify(res, null, 2) };
    if (res.status !== 'ok') return { exitCode: 1, output: res.detail || 'worktree command failed' };
    if (payload.action === 'list') return { exitCode: 0, output: (res.worktrees || []).map((w) => `${w.path}${w.branch ? `  [${w.branch}]` : ''}`).join('\n') || 'No worktrees' };
    return { exitCode: 0, output: `${payload.action}: ${res.path || res.branch || name}` };
  }
  if (command === 'projects') {
    const projects = ctx.settings().get('projects', []) || [];
    if (format === 'json') return { exitCode: 0, output: JSON.stringify({ count: projects.length, projects }, null, 2) };
    const rows = projects.map((p) => `${p.id}  ${p.name}${p.folder ? `  ${p.folder}` : ''}  ${(p.sessions || []).length} chat(s)`);
    return { exitCode: 0, output: rows.join('\n') || 'No projects' };
  }
  if (command === 'memory') {
    const sub = (parsed.positional[0] || 'list').toLowerCase();
    const scope = parsed.flags['--scope'] || 'project';
    if (sub === 'add' || sub === 'remove') {
      const text = parsed.positional.slice(1).join(' ') || parsed.flags['--text'];
      const res = await ctx.invoke('F054', 'editMemory', { scope, action: sub, text });
      const ok = res && res.status === 'ok';
      return { exitCode: ok ? 0 : 1, output: format === 'json' ? JSON.stringify(res, null, 2) : ok ? `${sub === 'add' ? 'Added' : 'Removed'} memory line (${res.lines} lines)` : (res.detail || 'memory update failed') };
    }
    const res = await ctx.invoke('F054', 'loadMemory', {});
    if (format === 'json') return { exitCode: 0, output: JSON.stringify(res, null, 2) };
    return { exitCode: 0, output: res.text || 'No project memory' };
  }
  if (command === 'instructions') {
    const res = await ctx.invoke('F064', 'loadAgentsMd', parsed.flags['--path'] ? { cwd: parsed.flags['--path'] } : {});
    if (format === 'json') return { exitCode: 0, output: JSON.stringify(res, null, 2) };
    const rows = (res.files || []).map((f) => `${f.scope.padEnd(9)} ${f.file}  ${f.bytes} B`);
    return { exitCode: 0, output: rows.join('\n') || 'No AGENTS.md/CLAUDE.md/ULTRON.md found' };
  }
  if (command === 'cache') {
    if (/^(clear|reset|invalidate)$/i.test(parsed.positional[0] || '')) {
      const res = await ctx.invoke('F068', 'invalidate', {});
      return { exitCode: 0, output: format === 'json' ? JSON.stringify(res, null, 2) : 'Prompt cache invalidated' };
    }
    const res = await ctx.invoke('F068', 'cacheStats', {});
    if (format === 'json') return { exitCode: 0, output: JSON.stringify(res, null, 2) };
    return { exitCode: 0, output: res.valid ? `Warm: ${res.cached.bytes} bytes, hash ${String(res.cached.hash).slice(0, 12)}` : 'Cold: no stable prompt prefix cached' };
  }
  if (command === 'usage') {
    if (parsed.flags['--reset']) {
      const reset = await ctx.invoke('F010', 'resetUsage', {});
      return { exitCode: 0, output: format === 'json' ? JSON.stringify(reset, null, 2) : 'Usage counters reset' };
    }
    const cost = await ctx.invoke('F010', 'formatCost', {});
    const full = await ctx.invoke('F010', 'getUsage', {});
    const sessions = await ctx.invoke('F055', 'listSessions', {});
    if (format === 'json') return { exitCode: 0, output: JSON.stringify({ cost, stats: full.stats, sessions: (sessions.sessions || []).length }, null, 2) };
    return { exitCode: 0, output: `${cost.text || '0 tokens'}  ·  ${(sessions.sessions || []).length} saved session(s)` };
  }
  if (command === 'install') {
    const res = await ctx.invoke('F085', 'installApp', {});
    return { exitCode: res.status === 'ok' ? 0 : 1, output: JSON.stringify(res, null, 2) };
  }
  if (command === 'selfcheck') {
    const res = await ctx.invoke('F083', 'selfCheck', {});
    return { exitCode: res.ok ? 0 : 1, output: format === 'json' ? JSON.stringify(res, null, 2) : `self-check: ${res.passed}/${res.total} passed` };
  }
  if (command === 'test') {
    const only = parsed.flags['--feature'] ? String(parsed.flags['--feature']).toUpperCase() : null;
    const results = [];
    for (const feature of [...ctx.features.values()].sort((a, b) => a.id.localeCompare(b.id))) {
      if (only && feature.id !== only) continue;
      if (typeof feature.selftest !== 'function') continue;
      try {
        const out = await feature.selftest(ctx);
        results.push({ id: feature.id, ok: Boolean(out && out.ok), detail: out && out.detail });
      } catch (error) {
        results.push({ id: feature.id, ok: false, detail: error.message });
      }
    }
    const passed = results.filter((r) => r.ok).length;
    if (!results.length) return { exitCode: 1, output: errorOutput(format, only ? `No feature ${only} with a self-test` : 'No self-tests found') };
    if (format === 'json') return { exitCode: passed === results.length ? 0 : 1, output: JSON.stringify({ passed, total: results.length, results }, null, 2) };
    return { exitCode: passed === results.length ? 0 : 1, output: results.map((r) => `${r.ok ? 'PASS' : 'FAIL'} ${r.id} ${r.detail || ''}`).join('\n') + `\n${passed}/${results.length} passed` };
  }
  if (command === 'chat') return { exitCode: 0, mode: 'interactive', output: '' };

  // Default: prompt mode.
  if (parsed.prompt === null || parsed.prompt === undefined) {
    if (stdin) parsed.prompt = stdin;
    else return { exitCode: 1, output: errorOutput(format, 'No prompt provided. Use -p "text" or pipe stdin.') };
  }
  // Claude Code's `--input-format stream-json` feeds user turns as JSON lines.
  if (parsed.flags['--input-format'] === 'stream-json' && stdin) {
    try {
      const texts = [];
      for (const line of String(stdin).split('\n').map((row) => row.trim()).filter(Boolean)) {
        const item = JSON.parse(line);
        const content = item && item.message ? item.message.content : item && item.content;
        if (typeof content === 'string') texts.push(content);
        else if (Array.isArray(content)) texts.push(content.filter((part) => part && part.type === 'text').map((part) => part.text).join(' '));
      }
      if (texts.length) parsed.prompt = texts.join('\n');
    } catch (error) {
      return { exitCode: 2, output: errorOutput(format, `--input-format stream-json: ${error.message}`) };
    }
  }
  const userText = String(parsed.prompt);
  let promptText = userText;

  if (parsed.flags['--cwd']) {
    const dir = path.resolve(String(parsed.flags['--cwd']).replace(/^~(?=$|\/)/, os.homedir()));
    try {
      if (typeof ctx.setWorkspace === 'function') ctx.setWorkspace(dir);
      else ctx.root = dir;
    } catch (error) {
      return { exitCode: 2, output: errorOutput(format, `--cwd: ${error.message}`) };
    }
  }

  // `--add-dir` grants the sandbox extra roots without changing the cwd, the
  // same contract as the /add-dir command.
  for (const dirArg of parsed.flags['--add-dir'] || []) {
    const target = path.resolve(ctx.root, String(dirArg).replace(/^~(?=$|\/)/, os.homedir()));
    try {
      if (!fs.statSync(target).isDirectory()) return { exitCode: 2, output: errorOutput(format, `--add-dir: not a directory: ${dirArg}`) };
      if (typeof ctx.addAllowedRoot === 'function') ctx.addAllowedRoot(target);
    } catch (error) {
      return { exitCode: 2, output: errorOutput(format, `--add-dir: ${error.message}`) };
    }
  }

  // Attached files travel with the prompt as named blocks. Text is capped so a
  // single large file cannot silently blow up the context window.
  const attached = [];
  for (const fileArg of parsed.flags['--file'] || []) {
    const target = path.resolve(ctx.root, String(fileArg).replace(/^~(?=$|\/)/, os.homedir()));
    try {
      const stat = fs.statSync(target);
      const content = stat.isDirectory()
        ? fs.readdirSync(target).slice(0, 200).join('\n')
        : fs.readFileSync(target, 'utf8').slice(0, 64 * 1024);
      attached.push(`--- ${path.relative(ctx.root, target) || target} ---\n${content}`);
    } catch (error) {
      return { exitCode: 2, output: errorOutput(format, `--file: ${error.message}`) };
    }
  }
  if (attached.length) promptText += `\n\nAttached files:\n${attached.join('\n\n')}`;

  if (parsed.flags['--skill']) await ctx.invoke('F031', 'toolSkill', { name: parsed.flags['--skill'] });

  const settings = ctx.settings();
  const saved = [];
  const remember = (key) => { saved.push([key, settings.get(key)]); };
  // `--settings` takes a JSON file or an inline JSON object and applies it for
  // this run only; the user's saved settings are restored afterwards.
  if (parsed.flags['--settings'] !== undefined) {
    try {
      let blob = String(parsed.flags['--settings']);
      if (!blob.trim().startsWith('{')) blob = fs.readFileSync(path.resolve(ctx.root, blob.replace(/^~(?=$|\/)/, os.homedir())), 'utf8');
      const extra = JSON.parse(blob);
      if (!extra || typeof extra !== 'object' || Array.isArray(extra)) throw new Error('settings must be a JSON object');
      for (const [key, value] of Object.entries(extra)) { remember(key); settings.set(key, value); }
    } catch (error) {
      return { exitCode: 2, output: errorOutput(format, `--settings: ${error.message}`) };
    }
  }

  const requestedTurns = parsed.flags['--max-turns'] === undefined ? settings.get('maxTurns', 8) : Number(parsed.flags['--max-turns']);
  const maxTurns = Number.isFinite(requestedTurns) && requestedTurns > 0 ? Math.floor(requestedTurns) : null;
  if (maxTurns === null) return { exitCode: 2, output: errorOutput(format, `--max-turns must be a positive number, got ${parsed.flags['--max-turns']}`) };

  let resumeMessages = [];
  let saveId = parsed.sessionId || parsed.resumeSession || '';
  if (parsed.resumeSession) {
    const resumed = await ctx.invoke('F055', 'resumeSession', { id: parsed.resumeSession });
    if (!resumed || resumed.status !== 'ok') {
      return { exitCode: 1, output: errorOutput(format, `Could not resume ${parsed.resumeSession}: ${(resumed && resumed.detail) || 'session not found'}`) };
    }
    resumeMessages = resumed.messages || [];
    if (resumed.id) saveId = resumed.id;
  } else if (parsed.sessionId) {
    // `--session-id` creates the session when the id is new instead of failing.
    const resumed = await ctx.invoke('F055', 'resumeSession', { id: parsed.sessionId });
    if (resumed && resumed.status === 'ok') resumeMessages = resumed.messages || [];
  }
  if (parsed.flags['--fork-session'] && saveId && saveId !== 'latest') {
    saveId = `${saveId}-fork-${Date.now().toString(36)}`;
  } else if (!saveId || saveId === 'latest') {
    saveId = `cli-${Date.now().toString(36)}`;
  }

  // `--system-prompt` replaces the default instruction; `--append-system-prompt`
  // keeps it and appends. Both are passed to F001 instead of touching settings.
  let system;
  if (parsed.flags['--system-prompt'] !== undefined) {
    system = String(parsed.flags['--system-prompt']);
  } else if (parsed.flags['--append-system-prompt'] !== undefined) {
    const base = await ctx.invoke('F008', 'buildSystemPrompt', {});
    system = `${(base && base.prompt) || ''}\n\n${parsed.flags['--append-system-prompt']}`;
  }

  // `--allowed-tools` is an allowlist; `--disallowed-tools` removes tools from
  // the default set. Unknown names are dropped by F001's normaliser.
  let tools;
  const allowTools = csvModels(parsed.flags['--allowed-tools']);
  const denyTools = csvModels(parsed.flags['--disallowed-tools']);
  if (allowTools.length) {
    tools = allowTools;
  } else if (denyTools.length) {
    const feature = ctx.features.get('F001');
    const all = feature && feature.actions && typeof feature.actions.defaultTools === 'function' ? feature.actions.defaultTools() : [];
    tools = all.map((tool) => (tool && tool.function ? tool.function.name : tool && tool.name)).filter((name) => name && !denyTools.includes(name));
  }

  // `--dangerously-skip-permissions` is just the run-scoped form of bypass mode.
  if (parsed.flags['--dangerously-skip-permissions'] && parsed.flags['--permission-mode'] === undefined) {
    parsed.flags['--permission-mode'] = 'bypass';
  }

  // Flags are per-invocation overrides. Writing them back to settings would make
  // a one-off `-m x` change the user's saved default for every later run.
  for (const [flag, key] of [['--model', 'model'], ['--permission-mode', 'mode'], ['--sandbox', 'sandbox'], ['--agent', 'agent'], ['--style', 'style']]) {
    if (parsed.flags[flag] !== undefined) {
      remember(key);
      settings.set(key, parsed.flags[flag]);
    }
  }

  let turn;
  try {
    turn = await ctx.invoke('F001', 'runTurn', {
      prompt: promptText,
      model: parsed.flags['--model'],
      messages: resumeMessages,
      maxTurns,
      offline: Boolean(parsed.flags['--offline']),
      ...(system ? { system } : {}),
      ...(tools ? { tools } : {}),
    });
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) settings.delete(key);
      else settings.set(key, value);
    }
  }
  const final = (turn.transcript || []).filter((t) => t.role === 'assistant').map((t) => t.content).join('\n').trim();
  // Persist the chat unless asked not to, so `--continue`, `--resume` and the
  // desktop app can pick it up. A save failure must not discard the answer.
  if (!parsed.flags['--no-session-persistence'] && ctx.features.has('F055')) {
    const history = [
      ...resumeMessages,
      { role: 'user', content: userText },
      ...(turn.transcript || []).filter((entry) => entry.role !== 'system'),
    ];
    try {
      await ctx.invoke('F055', 'saveSession', {
        id: saveId,
        title: parsed.flags['--title'] || undefined,
        model: parsed.flags['--model'],
        messages: history,
        view: 'chat',
      });
    } catch { /* the answer still stands even when persistence fails */ }
  }
  const savedId = parsed.flags['--no-session-persistence'] ? null : saveId;
  if (format === 'json') {
    return { exitCode: 0, output: JSON.stringify({ result: final, turns: turn.turns, usage: turn.usage, sessionId: savedId }, null, 2) };
  }
  if (format === 'stream-json') {
    const events = (turn.transcript || []).map((t) => ({ type: t.role, content: t.content, tools: t.toolCalls || [] }));
    return { exitCode: 0, output: events.map((e) => JSON.stringify(e)).join('\n') };
  }
  if (parsed.flags['--verbose']) {
    const tokens = Number((turn.usage && turn.usage.inputTokens) || 0) + Number((turn.usage && turn.usage.outputTokens) || 0);
    return { exitCode: 0, output: `${final}\n\n[turns=${turn.turns} tokens=${tokens} session=${savedId || 'not saved'}]` };
  }
  return { exitCode: 0, output: final };
}

/* In json/stream-json mode a script consumes stdout, so failures must stay
 * machine-readable instead of printing `error: ...` plain text. */
function csvModels(value) {
  if (!value) return [];
  return String(value).split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
}

function errorOutput(format, message) {
  if (format === 'json') return JSON.stringify({ error: message }, null, 2);
  if (format === 'stream-json') return JSON.stringify({ type: 'error', content: message });
  return `error: ${message}`;
}

async function cliMain(ctx, args = {}) {
  let parsed;
  try {
    parsed = parseArgs(args.argv || []);
  } catch (error) {
    const argv = args.argv || [];
    const at = argv.indexOf('--output-format');
    const format = at >= 0 ? argv[at + 1] || 'text'
      : (argv.find((t) => t.startsWith('--output-format=')) || '').split('=').slice(1).join('=') || 'text';
    return { exitCode: 2, output: errorOutput(format, `argument error: ${error.message}`) };
  }
  try {
    return await dispatch(ctx, parsed, args.stdin);
  } catch (error) {
    const format = parsed.flags['--output-format'] || 'text';
    return { exitCode: 1, output: errorOutput(format, error.message), parsed };
  }
}

module.exports = {
  id: 'F034',
  name: 'CLI mode',
  part: 1,
  description: 'Claude-Code-style CLI flags, commands, JSON output and exit codes.',
  functions: ['cliMain', 'parseArgs'],
  actions: { cliMain, parseArgs, health },
  async selftest(ctx) {
    const parsed = parseArgs(['-p', 'hello world', '--model', 'gemini-2.5-flash', '--output-format', 'json', '--max-turns', '3']);
    const version = await cliMain(ctx, { argv: ['--version'] });
    const features = await cliMain(ctx, { argv: ['features'], stdin: '' });
    const prompt = await cliMain(ctx, { argv: ['--offline', '-p', 'say hi', '--output-format', 'json'] });
    const promptJson = JSON.parse(prompt.output);

    // Provider/model management must work without a network when the model
    // list is supplied explicitly.
    const manageParse = parseArgs(['providers', 'edit', 'acme', '--base-url', 'http://x/v1', '--key', 'k', '--protocol', 'gemini']);
    const added = await cliMain(ctx, {
      argv: ['providers', 'add', '--name', 'cli-selftest', '--base-url', 'http://127.0.0.1:9/v1', '--models', 'one,two', '--json'],
    });
    const addedJson = JSON.parse(added.output);
    const modelAdd = await cliMain(ctx, { argv: ['models', 'add', 'cli-selftest', 'three', '--default'] });
    const modelEdit = await cliMain(ctx, { argv: ['models', 'edit', 'cli-selftest', 'three', 'three-renamed'] });
    const modelRemove = await cliMain(ctx, { argv: ['models', 'remove', 'cli-selftest', 'three-renamed'] });
    const listed = await cliMain(ctx, { argv: ['providers', 'list'] });
    const removed = await cliMain(ctx, { argv: ['providers', 'remove', 'cli-selftest'] });
    const manageOk = added.exitCode === 0 && addedJson.provider.id === 'cli-selftest'
      && manageParse.flags['--protocol'] === 'gemini' && manageParse.flags['--base-url'] === 'http://x/v1'
      && modelAdd.output.includes('three') && modelEdit.output.includes('three-renamed')
      && modelRemove.output.includes('three-renamed') && listed.output.includes('cli-selftest')
      && removed.exitCode === 0;

    /* Claude Code / opencode style options have to reach the run, the saved
     * chat and the help surface, not just parse. */
    const optionParse = parseArgs(['-c', '--add-dir', '/tmp', '--add-dir', '/var/tmp', '--allowed-tools', 'read,grep', '--session-id', 'opt-1', '--dangerously-skip-permissions']);
    const optionRun = await cliMain(ctx, {
      argv: ['-p', 'say hi', '--offline', '--session-id', 'cli-options-selftest', '--title', 'Option test', '--verbose'],
    });
    const optionShow = await cliMain(ctx, { argv: ['sessions', 'show', 'cli-options-selftest'] });
    const optionLimited = await cliMain(ctx, { argv: ['sessions', '--limit', '1'] });
    const optionRemove = await cliMain(ctx, { argv: ['sessions', 'remove', 'cli-options-selftest', '--json'] });
    const helpGlobal = await cliMain(ctx, { argv: ['--help'] });
    const helpCommand = await cliMain(ctx, { argv: ['sessions', '--help'] });
    const optionsOk = optionParse.resumeSession === 'latest'
      && optionParse.flags['--add-dir'].length === 2
      && optionParse.sessionId === 'opt-1'
      && optionParse.flags['--dangerously-skip-permissions'] === true
      && optionRun.exitCode === 0 && optionRun.output.includes('session=cli-options-selftest')
      && optionShow.output.includes('Option test') && optionShow.exitCode === 0
      && optionLimited.exitCode === 0 && optionLimited.output.split('\n').filter(Boolean).length <= 1
      && optionRemove.exitCode === 0
      && helpGlobal.output.includes('--add-dir') && helpGlobal.output.includes('--fork-session')
      && helpCommand.output.includes('Subcommands:') && helpCommand.output.includes('--limit');

    return {
      ok: parsed.prompt === 'hello world' && parsed.flags['--model'] === 'gemini-2.5-flash' && version.exitCode === 0 && features.output.includes('F001') && promptJson.result.length > 0 && manageOk && optionsOk,
      detail: `parsed=${parsed.prompt}/${parsed.flags['--max-turns']} features=${features.output.split('\n').length} promptResult=${promptJson.result.slice(0, 30)} manage=${manageOk} options=${optionsOk}`,
    };
  },
};