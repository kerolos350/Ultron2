'use strict';
// F076 Slash autocomplete: filtered command menu for the composer.
const BUILTINS = [
  ['help', 'List every built-in command'],
  ['clear', 'Clear the current session transcript'],
  ['compact', 'Compact the context window'],
  ['model', 'Show or set the active model'],
  ['cost', 'Show token and cost totals'],
  ['init', 'Create AGENTS.md with project instructions'],
  ['resume', 'List saved sessions or resume one'],
  ['review', 'Run diagnostics on the project'],
  ['config', 'Show layered settings'],
  ['permissions', 'Show mode and allow/deny rules'],
  ['memory', 'Show or add project memory'],
  ['mcp', 'List MCP servers and tools'],
  ['agents', 'List agent definitions'],
  ['hooks', 'List lifecycle hooks'],
  ['doctor', 'Environment health check'],
  ['status', 'Model, mode, sandbox, usage and git status'],
  ['export', 'Export the current chat to markdown'],
];

function escapeHtml(text) {
  return String(text == null ? '' : text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function uiLanguage(ctx) {
  try {
    const lang = (ctx.settings && ctx.settings().get && ctx.settings().get('language')) || 'en';
    if (ctx.features && ctx.features.has('F097')) return ctx.features.get('F097').actions.languageInfo(lang).code;
    return lang;
  } catch {
    return 'en';
  }
}

function commandText(ctx) {
  try {
    if (ctx.features && ctx.features.has('F097')) {
      return ctx.features.get('F097').actions.commandDescriptions(uiLanguage(ctx)).commands;
    }
  } catch {}
  return {};
}

/* Localized command names so the menu shows `/مساعدة` in an Arabic shell; the
 * canonical name is kept on the item so completion still inserts a real alias. */
function commandNames(ctx) {
  try {
    if (ctx.features && ctx.features.has('F097')) {
      const res = ctx.features.get('F097').actions.commandNames(uiLanguage(ctx));
      if (res && res.names) return res.names;
    }
  } catch {}
  return {};
}

function commandList(ctx) {
  // F043 owns the canonical command set; the local BUILTINS only backfill names
  // when that module is unavailable, so their older wording never wins.
  const map = new Map();
  if (ctx.features.has('F043') && ctx.features.get('F043').actions.COMMANDS) {
    for (const [name, description] of Object.entries(ctx.features.get('F043').actions.COMMANDS)) {
      map.set(name, { name, description, source: 'builtin' });
    }
  }
  for (const [name, description] of BUILTINS) {
    if (!map.has(name)) map.set(name, { name, description, source: 'builtin' });
  }
  if (ctx.features.has('F044')) {
    try {
      const custom = ctx.features.get('F044').actions.loadCommands(ctx);
      for (const command of custom.commands) {
        map.set(command.name, { name: command.name, description: command.description || 'Custom command', source: 'custom', file: command.file });
      }
    } catch {}
  }
  const text = commandText(ctx);
  const names = commandNames(ctx);
  return [...map.values()]
    .map((command) => ({ ...command, display: names[command.name] || command.name, description: text[command.name] || command.description }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function detectSlash(ctx, args = {}) {
  const text = String(args.text || '');
  // Any non-space query so localized (e.g. Arabic) command names still trigger
  // the menu as they are typed; a leading `/` at line start is still required.
  const match = /(^|\n)\/([^\s/]*)$/.exec(text);
  if (!match) return { status: 'ok', active: false, query: '', start: -1 };
  return { status: 'ok', active: true, query: match[2], start: text.length - match[2].length - 1 };
}

function slashMenu(ctx, args = {}) {
  const detected = detectSlash(ctx, { text: args.text || (args.query !== undefined ? `/${args.query}` : '') });
  const query = String(args.query !== undefined ? args.query : detected.query || '').replace(/^\//, '').toLowerCase();
  const all = commandList(ctx);
  const matches = all
    .map((command) => {
      // Match both the canonical English name and the localized name, so `/co`
      // still finds "compact" in an Arabic shell.
      const canonical = command.name.toLowerCase();
      const display = String(command.display || command.name);
      const dispLower = display.toLowerCase();
      const score = canonical.startsWith(query) ? 100 - canonical.length
        : dispLower.startsWith(query) ? 100 - dispLower.length
        : canonical.includes(query) ? 50 - canonical.length
        : dispLower.includes(query) ? 50 - dispLower.length
        : 0;
      // The renderer keys and inserts off `name`, so expose the localized name.
      return { ...command, name: display, canonical: command.name, score };
    })
    .filter((command) => command.score > 0)
    .sort((a, b) => b.score - a.score || a.canonical.localeCompare(b.canonical));
  const tr = (key, fallback) => {
    try { return ctx.features.get('F097').actions.translate(uiLanguage(ctx), key) || fallback; } catch { return fallback; }
  };
  const html = [
    `<div class="slash-menu" id="slash-menu" data-query="${escapeHtml(query)}"${matches.length ? '' : ' hidden'}>`,
    ...matches.map((command, index) => `<button type="button" class="slash-item${index === 0 ? ' selected' : ''}" data-command="${escapeHtml(command.name)}"><span class="slash-name">/${escapeHtml(command.name)}</span><span class="slash-desc">${escapeHtml(command.description)}</span>${command.source === 'custom' ? `<span class="slash-badge">${escapeHtml(tr('ui.custom', 'custom'))}</span>` : ''}</button>`),
    matches.length ? '' : `<div class="slash-empty">${escapeHtml(tr('ui.noMatchingCommands', 'No matching commands'))}</div>`,
    '</div>',
  ].join('');
  return { status: 'ok', active: detected.active, query, matches, count: matches.length, html, start: detected.start };
}

function applyCompletion(ctx, args = {}) {
  const text = String(args.text || '');
  const command = String(args.command || '').replace(/^\//, '');
  const detected = detectSlash(ctx, { text });
  if (!detected.active) return { status: 'ok', text: `/${command} `, applied: false, reason: 'no active slash trigger' };
  const next = `${text.slice(0, detected.start)}/${command} `;
  return { status: 'ok', text: next, applied: true, command, start: detected.start };
}

module.exports = {
  id: 'F076',
  name: 'Slash autocomplete',
  part: 3,
  description: 'Filtered /command menu merging built-ins with custom commands, plus completion insertion.',
  functions: ['slashMenu'],
  actions: { slashMenu, commandList, detectSlash, applyCompletion },
  async selftest(ctx) {
    const typed = slashMenu(ctx, { text: '/co' });
    const empty = slashMenu(ctx, { text: 'hello' });
    const applied = applyCompletion(ctx, { text: '/co', command: 'compact' });
    // `name` is the localized label; `canonical` is always the English name.
    const names = typed.matches.map((m) => m.canonical || m.name);
    return {
      ok: typed.active && names.includes('compact') && names.includes('config') && names.includes('cost') && !names.includes('help') && typed.html.includes('slash-item') && !empty.active && applied.text === '/compact ',
      detail: `query="${typed.query}" matches=${names.join(',')} inserted="${applied.text}" active=${typed.active}`,
    };
  },
};