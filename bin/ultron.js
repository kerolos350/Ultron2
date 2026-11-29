#!/usr/bin/env node
'use strict';
/* Ultron CLI — a Claude-Code-style terminal front end over the same feature modules
 * used by the desktop app. Interactive when TTY, pipe-friendly when not. */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const pkg = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  } catch {
    return { version: '1.0.0' };
  }
})();

const KNOWN_COMMANDS = new Set([
  'help', 'prompt', 'chat', 'features', 'capabilities', 'models', 'providers', 'sessions', 'config',
  'language', 'doctor', 'test', 'mcp', 'skills', 'plugins', 'agents', 'install', 'selfcheck', 'version',
  'checkpoints', 'export', 'diagnose', 'worktrees', 'projects', 'memory',
  'instructions', 'cache', 'usage',
]);

const VALUE_FLAGS = new Set([
  '--print', '-p', '--model', '-m', '--output-format', '--input-format', '--permission-mode',
  '--sandbox', '--cwd', '--max-turns', '--session', '--resume', '--agent', '--style', '--skill',
  '--image', '--search-provider', '--config', '--timeout',
  '--format', '--output', '--name', '--path', '--max-files', '--repo', '--id',
  '--label', '--files', '--text', '--scope', '--lang', '--language',
  // Claude Code / opencode style run options.
  '--session-id', '--add-dir', '--system-prompt', '--append-system-prompt',
  '--allowed-tools', '--allowedTools', '--disallowed-tools', '--disallowedTools',
  '--file', '-f', '--title', '-n', '--settings', '--fallback-model', '--limit', '--feature',
  // Provider / model management (`ultron providers`, `ultron models`).
  '--base-url', '--url', '--key', '--api-key', '--protocol', '--provider',
  '--models', '--default-model', '--to',
]);

function scanFlag(argv, name) {
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === name && i + 1 < argv.length) return argv[i + 1];
    if (token.startsWith(`${name}=`)) return token.slice(name.length + 1);
  }
  return null;
}

/* Turn "ultron fix the bug --model x" into "-p 'fix the bug' --model x".
 * Flag values are consumed as a pair, so `ultron --session-id abc` is a
 * session option rather than a prompt that happens to equal "abc". */
function normalizeArgv(argv) {
  if (!argv.length) return argv;
  if (argv.includes('-p') || argv.includes('--print')) return argv;
  const flagArgs = [];
  const promptParts = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('-')) {
      flagArgs.push(token);
      if (VALUE_FLAGS.has(token) && i + 1 < argv.length) flagArgs.push(argv[++i]);
      continue;
    }
    // The first positional word decides whether this is a command or a prompt.
    if (!promptParts.length && KNOWN_COMMANDS.has(token)) return argv;
    promptParts.push(token);
  }
  if (!promptParts.length) return argv;
  return [...flagArgs, '-p', promptParts.join(' ')];
}

async function readStdin() {
  if (process.stdin.isTTY) return null;
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

/* ── opencode-style terminal UI, copied from a live opencode v2.2.7 capture ──
 * Transcribed from pty-bot captures: near-black canvas 232, panel 234,
 * boxed ┃ prompt closed by a ╹▀▀▀ corner, braille tab-spinner, ⬝⬝⬝ busy meter,
 * "+ Thought · 8ms" / "→ Explored: 1 read" transcript rows, tan 216 accent,
 * bottom path + hint row and a status bar carrying context usage. */
const ANSI = {
  bg: '\x1b[48;5;232m',
  panel: '\x1b[48;5;234m',
  edge: '\x1b[38;5;238m',
  accent: '\x1b[38;5;216m',
  dim: '\x1b[38;5;242m',
  faint: '\x1b[38;5;240m',
  text: '\x1b[38;5;252m',
  bright: '\x1b[38;5;255m',
  warn: '\x1b[38;5;214m',
  quote: '\x1b[38;5;245m',
  quoteBg: '\x1b[48;5;233m',
  bold: '\x1b[1m',
  nobold: '\x1b[22m',
  nobg: '\x1b[49m',
  reset: '\x1b[39m',
  press: '\x1b[38;5;232m\x1b[48;5;216m',
  all: '\x1b[0m',
};
/* Colour one span and clear the colour again, but leave the *background*
 * alone: the row's canvas colour has to survive every span drawn on it, or
 * each span punches a hole of the terminal's default background. */
const paint = (code, text) => `${code}${text}${ANSI.reset}${ANSI.nobold}`;
const stripAnsi = (text) => String(text).replace(/\x1b\[[0-9;]*m/g, '');

/* Usable width: the full window minus one column so writing a row can never
 * trigger the terminal's auto-wrap. Read fresh every time so a resized window
 * is picked up on the next paint. */
function termWidth() {
  return Math.max(process.stdout.columns || 80, 44) - 1;
}

/* Terminal height, clamped so a tiny window still has room for the composer. */
function termHeight() {
  return Math.max(process.stdout.rows || 24, 10);
}

/* Copy the first `max` visible characters of a coloured string, keeping every
 * escape sequence intact, so truncation can never cut an SGR code in half. */
function truncateAnsi(text, max) {
  let out = '';
  let seen = 0;
  let i = 0;
  const s = String(text);
  while (i < s.length && seen < max) {
    if (s[i] === '\x1b') {
      const m = /^\x1b\[[0-9;]*[A-Za-z]/.exec(s.slice(i));
      if (m) { out += m[0]; i += m[0].length; continue; }
    }
    out += s[i];
    seen += 1;
    i += 1;
  }
  return out;
}

/* Make a coloured row exactly `width` visible columns: pad when short, cut with
 * an ellipsis when long. This is what keeps the layout intact in narrow windows. */
function clipRow(colored, width = termWidth()) {
  const vis = stripAnsi(colored);
  if (vis.length === width) return colored;
  if (vis.length < width) return `${colored}${ANSI.bg}${' '.repeat(width - vis.length)}${ANSI.all}`;
  return `${truncateAnsi(colored, width - 1)}${ANSI.nobg}\u2026${ANSI.all}`;
}

const EDGE = paint(ANSI.edge, '┃');

/* Writing direction of the terminal frame, refreshed by the REPL whenever the
 * language changes. Module-level so the banner, echo-quote and alert helpers
 * (which run outside the REPL closure) can mirror with everything else. */
let CLI_DIR = 'ltr';
const isRtl = () => CLI_DIR === 'rtl';

/* Ultron CLI mark: a helmet/visor emblem, replacing the earlier block lettering.
 * The slots are the visor; the crest and chin frame the face. */
const LOGO = [
  ' ▄▄▄▄▄▄▄▄▄ ',
  '█▀▀▀▀▀▀▀▀▀█',
  '█  ▀▀ ▀▀  █',
  '█   ▀▀▀   █',
  ' ▀▀▀▀▀▀▀▀▀ ',
];

/* CLI chrome strings come from the same F097 dictionaries as the app, so the
 * terminal reads in the chosen language. `ctx.cliLang` is set by the REPL and
 * refreshed when `/language` runs. */
function cliText(ctx, key, fallback) {
  try {
    return ctx.features.get('F097').actions.translate(ctx.cliLang || 'en', `cli.${key}`) || fallback;
  } catch {
    return fallback;
  }
}

function banner(ctx) {
  const model = ctx.settings().get('model', 'ultron-local');
  const width = termWidth();
  const pad = (n) => ' '.repeat(Math.max(0, n));
  const centre = (text) => pad(Math.max(0, Math.floor((width - stripAnsi(text).length) / 2)));
  const lines = ['', ''];
  for (const row of LOGO) {
    lines.push(clipRow(`${ANSI.bg}${centre(row)}${paint(ANSI.accent, row)}`, width));
  }
  const title = `Ultron CLI v${ctx.version}`;
  const titleStyled = `${paint(ANSI.bold, 'Ultron')}${ANSI.nobold} ${paint(ANSI.accent, 'CLI')} ${paint(ANSI.faint, `v${ctx.version}`)}`;
  lines.push(clipRow(`${ANSI.bg}${centre(title)}${titleStyled}`, width));
  lines.push('');
  const hint = `${model} · ${ctx.features.size} ${cliText(ctx, 'features', 'features')}`;
  lines.push(clipRow(`${ANSI.bg}${centre(hint)}${paint(ANSI.faint, hint)}`, width));
  lines.push('');
  return lines.join('\n');
}

const BRAILLE = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

function spinnerFrame(i) {
  return BRAILLE[i % BRAILLE.length];
}

function formatTokens(n) {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

/* Context usage: a real fraction below 1% should read `<1%`, not `0%`. */
function formatPercent(pct) {
  if (!(pct > 0)) return '0%';
  if (pct < 1) return '<1%';
  return `${pct.toFixed(0)}%`;
}

/* Alert callout: an opencode-style bordered notice with a warm warning edge.
 * Used for errors, interrupts and the "press ctrl+c again" prompt. */
function alertBox(title, body = '') {
  const width = termWidth();
  const colour = ANSI.warn;
  const bodyLines = String(body || '').split('\n').filter((l) => l.trim().length);
  const plain = [`⚠ ${title}`, ...bodyLines.map((l) => `  ${l}`)];
  const room = Math.max(8, Math.min(width - 6, 76) - 2);
  const contentW = Math.min(room, Math.max(...plain.map((l) => stripAnsi(l).length), 8));
  const top = `  ${paint(colour, `╭${'─'.repeat(contentW + 2)}╮`)}`;
  const bot = `  ${paint(colour, `╰${'─'.repeat(contentW + 2)}╯`)}`;
  const mid = plain.map((line, i) => {
    const text = line.length > contentW ? `${line.slice(0, Math.max(0, contentW - 1))}…` : line;
    const vis = stripAnsi(text).length;
    const styled = i === 0 ? paint(ANSI.bright, text) : paint(ANSI.dim, text);
    return `  ${paint(colour, '│')} ${styled}${' '.repeat(Math.max(0, contentW - vis))} ${paint(colour, '│')}`;
  });
  return [top, ...mid, bot].map((l) => {
    // In RTL the whole callout hugs the right edge, mirroring the composer.
    const vis = stripAnsi(l).length;
    if (isRtl() && vis < width) return clipRow(`${' '.repeat(width - vis)}${l}`, width);
    return clipRow(l, width);
  });
}

function toolRow(call) {
  const name = String(call.name || 'tool').toLowerCase();
  const args = call.args || {};
  const first = Object.values(args).find((v) => typeof v === 'string' && v.length);
  const shown = first ? (first.length > 56 ? `${first.slice(0, 53)}…` : first) : '';
  if (name === 'read') return clipRow(`  ${paint(ANSI.dim, '→')} ${paint(ANSI.text, `Read: ${shown}`)}`);
  if (name === 'grep' || name === 'glob') return clipRow(`  ${paint(ANSI.dim, '→')} ${paint(ANSI.text, `Explored: ${shown}`)}`);
  return clipRow(`  ${paint(ANSI.dim, '→')} ${paint(ANSI.text, `${call.name}${shown ? `: ${shown}` : ''}`)}`);
}

/* Tool results come back as JSON blobs; dumping them verbatim floods the
 * transcript with `{"status":"ok",...}`. Flatten each result to one readable
 * line that depends on which tool produced it. */
function shortText(text, max = 110) {
  const flat = String(text).replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 3)}...` : flat;
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function toolSamples(list) {
  return (Array.isArray(list) ? list : [])
    .slice(0, 4)
    .map((item) => (typeof item === 'string' ? item : (item && (item.file || item.path || item.name)) || ''))
    .filter(Boolean);
}

function summarizeTool(name, content) {
  const tool = String(name || '').toLowerCase();
  const raw = typeof content === 'string' ? content : JSON.stringify(content);
  let data = null;
  try { data = JSON.parse(raw); } catch { data = null; }

  if (Array.isArray(data)) {
    const samples = toolSamples(data);
    return samples.length ? `${data.length} items — ${samples.join(', ')}` : `${data.length} items`;
  }
  if (data && typeof data === 'object') {
    const failed = data.error || (/error|fail/i.test(String(data.status || '')) ? data.detail : null);
    if (failed) return `error: ${shortText(failed, 100)}`;
    if (tool === 'glob' || tool === 'grep') {
      const matched = [data.totalMatches, data.count, data.matches].find((n) => Number.isFinite(n));
      const list = Array.isArray(data.files) ? data.files : Array.isArray(data.results) ? data.results : [];
      const count = Number.isFinite(matched) ? matched : list.length;
      const samples = toolSamples(list);
      const label = `${count} ${count === 1 ? 'match' : 'matches'}`;
      return samples.length ? `${label} — ${samples.join(', ')}` : label;
    }
    if (tool === 'bash') {
      const body = firstString(data.output, data.stdout, data.content);
      return body ? shortText(body) : `exit ${data.code ?? data.status ?? 0}`;
    }
    if (tool === 'read') {
      const body = firstString(data.content, data.output, data.text);
      return body ? shortText(body) : `read ${data.path || data.file || 'file'}`;
    }
    if (tool === 'write' || tool === 'edit' || tool === 'multiedit' || tool === 'patch') {
      return `${data.status || 'ok'}${data.path || data.file ? ` ${data.path || data.file}` : ''}`.trim();
    }
    const pick = firstString(data.detail, data.output, data.content, data.text, data.summary, data.message);
    if (pick) return shortText(pick);
    const scalars = Object.entries(data)
      .filter(([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
      .slice(0, 4)
      .map(([k, v]) => `${k}=${v}`);
    return scalars.length ? shortText(scalars.join(' ')) : shortText(raw);
  }
  return shortText(raw);
}

/* opencode echoes a submitted message as a ┃-edged quote block on bg 233. */
function userEcho(text) {
  const width = termWidth();
  const shown = text.length > width - 6 ? `${text.slice(0, Math.max(0, width - 9))}...` : text;
  const rows = ['', `  ${shown}`, ''];
  return rows
    .map((content) => {
      const visible = 1 + content.length;
      const fill = ' '.repeat(Math.max(0, width - visible));
      const edge = paint(ANSI.quote, '┃');
      if (isRtl()) {
        // Edge on the right, text right-aligned against it.
        const body = `${ANSI.quoteBg}${fill}${content}${edge}`;
        return visible < width
          ? `${body}${ANSI.all}`
          : `${truncateAnsi(body, width)}${ANSI.nobg}${ANSI.all}`;
      }
      const body = `${ANSI.quoteBg}${edge}${content}`;
      return visible < width
        ? `${body}${ANSI.quoteBg}${fill}${ANSI.all}`
        : `${truncateAnsi(body, width)}${ANSI.nobg}${ANSI.all}`;
    })
    .join('\n');
}

/* Wrap text to the terminal width with a hanging indent, as opencode does. */
function wrapText(text, indent) {
  const width = termWidth();
  const words = String(text).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const rows = [];
  let cur = '';
  for (const w of words) {
    if (cur && indent + cur.length + 1 + w.length > width - 1) {
      rows.push(cur);
      cur = w;
    } else {
      cur = cur ? `${cur} ${w}` : w;
    }
  }
  if (cur) rows.push(cur);
  return rows.map((r) => `${' '.repeat(indent)}${r}`);
}

function renderTurn(turn) {
  const lines = [];
  const transcript = turn.transcript || [];
  const toolCount = transcript.filter((t) => t.role === 'tool').length;
  for (const entry of transcript) {
    if (entry.role === 'assistant') {
      if (entry.content) for (const row of wrapText(entry.content, 2)) lines.push(paint(ANSI.text, row));
      for (const call of entry.toolCalls || []) lines.push(toolRow(call));
    } else if (entry.role === 'tool') {
      const preview = summarizeTool(entry.name, entry.content);
      if (preview) for (const row of wrapText(preview, 4)) lines.push(paint(ANSI.faint, row));
    }
  }
  if (toolCount) lines.push(`  ${paint(ANSI.dim, `→ Explored: ${toolCount} ${toolCount === 1 ? 'call' : 'calls'}`)}`);
  return lines.join('\n');
}

function finalAnswer(turn) {
  return (turn.transcript || [])
    .filter((t) => t.role === 'assistant' && t.content)
    .map((t) => t.content)
    .join('\n');
}

async function repl(ctx, initialMessages = []) {
  const out = process.stdout;
  const input = process.stdin;

  /* Take over the whole window: alternate screen buffer, hidden cursor, and
   * SGR mouse reporting so clicks and the wheel arrive as input bytes. */
  out.write('\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1006h');
  if (input.isTTY) input.setRawMode(true);
  input.resume();

  let closed = false;
  let onResize = null;
  let buf = '';
  // A lone ESC is indistinguishable from the start of Alt+<key> until the next
  // byte (or a short pause) arrives. Both timers keep input from wedging.
  let escTimer = null;
  let seqTimer = null;
  const noop = () => {};

  /* ── command catalogue: built-ins (F043) plus user commands (F044) ── */
  /* The terminal follows the same language as the app so command descriptions
   * and chrome never disagree with the GUI; `--lang` / `ULTRON_LANG` override
   * it, and `/language` switches both at once. */
  let cliLang = String(scanFlag(process.argv.slice(2), '--lang') || scanFlag(process.argv.slice(2), '--language') || process.env.ULTRON_LANG || ctx.settings().get('language', 'en') || 'en').toLowerCase();
  /* Writing direction follows the language: an Arabic/Hebrew terminal mirrors
   * the composer edge, the footer rows and the completion menu. */
  let cliDir = 'ltr';
  const resolveDir = (code) => {
    try {
      if (ctx.features.has('F097')) {
        const info = ctx.features.get('F097').actions.languageInfo(code);
        if (info && info.dir) return info.dir;
      }
    } catch { /* fall back to LTR */ }
    return 'ltr';
  };
  const languageCatalogue = () => {
    try {
      if (ctx.features.has('F097')) return ctx.features.get('F097').actions.languages().languages || [];
    } catch { /* English only */ }
    return [{ code: 'en', label: 'English', native: 'English', dir: 'ltr' }];
  };
  let commandList = [];
  const loadCatalogue = async () => {
    const list = [];
    if (ctx.features.has('F043')) {
      try {
        const res = await ctx.invoke('F043', 'runSlash', { lang: cliLang });
        for (const c of res.commands || []) {
          list.push(typeof c === 'string' ? { name: c, description: '' } : { name: c.display || c.name, canonical: c.name, description: c.description || '' });
        }
      } catch { /* keep whatever we have */ }
    }
    if (ctx.features.has('F044')) {
      try {
        const res = await ctx.invoke('F044', 'loadCommands', {});
        for (const c of res.commands || []) list.push({ name: c.name, description: c.description || 'custom command', custom: true });
      } catch { /* no user commands */ }
    }
    commandList = list;
  };
  // Keep every label (banner hint, menu descriptions) in the CLI language; the
  // catalogue reloads whenever /language changes it mid-session.
  ctx.cliLang = cliLang;
  /* Composer/footer/status chrome, re-resolved whenever the language changes so
   * a mid-session `/language ar` repaints the whole terminal, not just menus. */
  let TXT = {};
  const buildChrome = () => {
    TXT = {
      placeholder: cliText(ctx, 'placeholder', 'Ask anything...'),
      complete: cliText(ctx, 'complete', 'complete'),
      run: cliText(ctx, 'run', 'run'),
      agents: cliText(ctx, 'agents', 'shift+tab agents'),
      agent: cliText(ctx, 'agent', 'agent'),
      mode: cliText(ctx, 'mode', 'mode'),
      model: cliText(ctx, 'model', 'model'),
      working: cliText(ctx, 'working', 'working'),
      interrupt: cliText(ctx, 'interrupt', 'esc interrupt'),
    };
  };
  const relang = async (code) => {
    cliLang = String(code || ctx.settings().get('language', 'en') || 'en').toLowerCase();
    ctx.cliLang = cliLang;
    cliDir = resolveDir(cliLang);
    CLI_DIR = cliDir;
    buildChrome();
    return loadCatalogue();
  };
  await relang(cliLang);

  /* ── state ─────────────────────────────────────────────────────── */
  let model = ctx.settings().get('model', 'ultron-local');
  let mode = ctx.settings().get('mode', 'ask');
  let agent = ctx.settings().get('agent', 'build');
  const AGENTS = ['build', 'plan'];
  // `--resume <id>` opens the TUI with the saved conversation already in context.
  const messages = Array.isArray(initialMessages) ? initialMessages.map((m) => ({ ...m })) : [];
  const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);

  let line = '';
  let cursor = 0;
  const hist = [];
  let histIdx = 0;
  let menuSel = 0;
  let scroll = 0;
  let busy = false;
  let spin = 0;
  let flashKey = null;
  let flashTimer = null;
  let spinTimer = null;
  let caretOn = true;
  let caretTimer = null;
  let lastInterrupt = 0;
  let layout = { bodyH: 1, menuLen: 0, menuStart: 0, maxScroll: 0 };

  const CHROME = 7;       // pad ┃, input ┃, pad ┃, footer ┃, corner, hint, status
  const INPUT_ROW = 1;    // 0-based row of the input inside the chrome block
  const MENU_VISIBLE = 8;

  /* ── transcript ────────────────────────────────────────────────── */
  const blocks = [];
  const pushBlock = (b) => blocks.push(b);
  const pushBlank = () => blocks.push({ type: 'blank' });

  function blockLines(b) {
    switch (b.type) {
      case 'blank': return [''];
      case 'banner': return banner(ctx).split('\n');
      case 'user': return userEcho(b.text).split('\n');
      case 'alert': return alertBox(b.title, b.body || '');
      case 'out': return b.lines;
      case 'turn': {
        const head = `  ${paint(ANSI.faint, '+')} ${paint(ANSI.dim, `Thought · ${Math.max(0, Number(b.ms) || 0)}ms`)}`;
        const body = renderTurn(b.turn);
        return body ? [head, ...body.split('\n')] : [head, `  ${paint(ANSI.dim, 'no answer returned')}`];
      }
      default: return [];
    }
  }

  pushBlock({ type: 'banner' });
  pushBlank();
  pushBlank();
  // Replay a resumed conversation so the window shows what was said before.
  for (const message of messages) {
    const text = String(message.content || '').trim();
    if (!text) continue;
    if (message.role === 'user') pushBlock({ type: 'user', text });
    else if (message.role === 'assistant') pushBlock({ type: 'out', lines: wrapText(text, 2).map((row) => paint(ANSI.text, row)) });
    pushBlank();
  }

  /* ── menu ──────────────────────────────────────────────────────── */
  /* The menu completes command names first, then the selected command's
   * subcommands, then its option flags, and finally live provider/model ids
   * from the providers store. All of it is synchronous so render() can stay
   * cheap; provider ids are read from the store instead of fetched. */
  const PROVIDER_SUBS = {
    list: 'List custom providers',
    add: 'Add a provider and check its key',
    edit: 'Edit a provider name, endpoint, protocol, key or models',
    remove: 'Remove a provider and its stored key',
  };
  const MODEL_SUBS = {
    list: 'List models across providers',
    add: 'Add a model to a custom provider',
    edit: 'Rename a model on a custom provider',
    default: 'Set a custom provider default model',
    remove: 'Remove a model from a custom provider',
  };
  const PROVIDER_OPTIONS = {
    '--name': 'Display name',
    '--id': 'Provider id (defaults to the name)',
    '--base-url': 'Endpoint, e.g. https://api.example.com/v1',
    '--key': 'API key (stored encrypted)',
    '--protocol': 'openai | anthropic | gemini',
    '--models': 'Explicit model ids, comma separated',
    '--model': 'Default model id',
  };
  const PROVIDER_EDIT_OPTIONS = { ...PROVIDER_OPTIONS, '--discover': 'Re-fetch the model list' };
  const MODEL_OPTIONS = {
    '--provider': 'Limit the list to one provider',
    '--refresh': 'Bypass the cached catalogue',
    '--default': 'Make the added model the default',
    '--to': 'New model id for edit',
  };
  // Options whose value is free text (nothing useful to suggest) and options
  // whose value has a small enumerated set.
  const VALUE_OPTIONS = new Set(['--name', '--id', '--base-url', '--key', '--models', '--model', '--default-model', '--protocol', '--provider', '--to']);
  const ENUM_OPTIONS = { '--protocol': ['openai', 'anthropic', 'gemini'] };

  const providerRows = () => {
    try { return ctx.store('providers').get('list', []) || []; } catch { return []; }
  };
  const providerItems = (prefix = '') => providerRows()
    .filter((p) => String(p.id || '').startsWith(prefix))
    .map((p) => ({
      label: p.id,
      insert: `${p.id} `,
      description: `${p.name || p.id} · ${(p.models || []).length} model(s)`,
    }));
  const modelItems = (providerId, prefix = '') => {
    const provider = providerRows().find((p) => p.id === providerId || p.name === providerId);
    if (!provider) return [];
    return (provider.models || [])
      .filter((m) => String(m).startsWith(prefix))
      .map((m) => ({ label: m, insert: `${m} `, description: `${provider.id} model` }));
  };
  const optionItems = (map, prefix = '') => Object.entries(map)
    .filter(([flag]) => flag.startsWith(prefix))
    .map(([flag, description]) => ({ label: flag, insert: `${flag} `, description }));
  const subItems = (map, prefix = '') => Object.entries(map)
    .filter(([name]) => name.startsWith(prefix))
    .map(([name, description]) => ({ label: name, insert: `${name} `, description }));
  const commandItems = (prefix) => commandList
    .filter((c) => {
      const label = String(c.name).toLowerCase();
      const canonical = String(c.canonical || c.name).toLowerCase();
      const p = prefix.toLowerCase();
      return label.startsWith(p) || canonical.startsWith(p);
    })
    .map((c) => ({ label: `/${c.name}`, insert: `/${c.name} `, description: c.description, kind: 'command' }));

  function menuMatches() {
    if (!line.startsWith('/')) return [];
    const body = line.slice(1);
    if (!body.includes(' ')) return commandItems(body);

    const endsSpace = /\s$/.test(line);
    const tokens = body.trim().split(/\s+/);
    const cmd = tokens[0];
    const current = endsSpace ? '' : (tokens[tokens.length - 1] || '');
    const prior = endsSpace ? tokens : tokens.slice(0, -1);
    const sub = prior[1] || '';
    const last = prior[prior.length - 1] || '';

    // `/language` completes its argument from F097's catalogue.
    if (cmd === 'language') {
      if (current.startsWith('-')) return [];
      const needle = current.toLowerCase();
      return languageCatalogue()
        .filter((l) => String(l.code).startsWith(needle) || String(l.native || '').toLowerCase().startsWith(needle))
        .map((l) => ({ label: l.code, insert: `${l.code} `, description: `${l.label || l.code}${l.dir === 'rtl' ? ' · rtl' : ''}` }));
    }

    // Only the two management commands have option completion.
    if (cmd !== 'providers' && cmd !== 'models') return [];

    // The value of an enumerated option.
    if (ENUM_OPTIONS[last]) {
      return ENUM_OPTIONS[last]
        .filter((value) => value.startsWith(current))
        .map((value) => ({ label: value, insert: `${value} `, description: `${last} value` }));
    }
    // `--provider` names an existing provider, so complete it.
    if (last === '--provider') return providerItems(current);
    // Other option values are free text: stay out of the way.
    if (VALUE_OPTIONS.has(last) && !current.startsWith('-')) return [];

    // Positionals, ignoring option flags and their values.
    const positionals = [];
    for (let i = 2; i < prior.length; i++) {
      const token = prior[i];
      if (token.startsWith('-')) {
        if (VALUE_OPTIONS.has(token)) i += 1;
        continue;
      }
      positionals.push(token);
    }

    if (cmd === 'providers') {
      if (!sub) {
        if (current.startsWith('-')) return [];
        return subItems(PROVIDER_SUBS, current);
      }
      if (sub === 'add') return optionItems(PROVIDER_OPTIONS, current);
      if (sub === 'edit') {
        if (!positionals.length) return providerItems(current);
        return optionItems(PROVIDER_EDIT_OPTIONS, current);
      }
      if (sub === 'remove') {
        return positionals.length ? [] : providerItems(current);
      }
      return [];
    }

    if (!sub) {
      if (current.startsWith('-')) {
        return optionItems({ '--provider': MODEL_OPTIONS['--provider'], '--refresh': MODEL_OPTIONS['--refresh'] }, current);
      }
      return subItems(MODEL_SUBS, current);
    }
    if (sub === 'list') {
      if (current.startsWith('-')) {
        return optionItems({ '--provider': MODEL_OPTIONS['--provider'], '--refresh': MODEL_OPTIONS['--refresh'] }, current);
      }
      return providerItems(current);
    }
    if (sub === 'add') {
      if (current.startsWith('-')) return optionItems({ '--default': MODEL_OPTIONS['--default'] }, current);
      return positionals.length ? [] : providerItems(current);
    }
    if (sub === 'edit') {
      if (current.startsWith('-')) return optionItems({ '--to': MODEL_OPTIONS['--to'] }, current);
      if (!positionals.length) return providerItems(current);
      if (positionals.length === 1) return modelItems(positionals[0], current);
      return [];
    }
    if (sub === 'default' || sub === 'remove') {
      if (!positionals.length) return providerItems(current);
      if (positionals.length === 1) return modelItems(positionals[0], current);
      return [];
    }
    return [];
  }
  const menuOpen = () => line.startsWith('/') && menuMatches().length > 0;

  /* ── composer chrome ───────────────────────────────────────────── */
  /* Mirroring switch: `cliDir` is refreshed by relang() so a mid-session
   * `/language ar` flips the whole terminal frame, not just its strings. */
  const RTL = () => cliDir === 'rtl';

  /* A two-ended row: a left segment and a right segment separated by flexible
   * space. In RTL the segments swap, so the folder path stays anchored to the
   * right edge and the key hints to the left. */
  const twoCol = (left, right, w, bg) => {
    const gap = Math.max(1, w - stripAnsi(left).length - stripAnsi(right).length);
    const body = RTL() ? `${right}${' '.repeat(gap)}${left}` : `${left}${' '.repeat(gap)}${right}`;
    return clipRow(`${bg}${body}`, w);
  };

  /* A composer row fills every column with the panel background, so the box is
   * one solid block instead of a strip that stops wherever its text ends. The
   * `┃` edge sits on the left in LTR and on the right in RTL. */
  const panelRow = (content, w) => {
    const vis = stripAnsi(content).length;
    const fill = ' '.repeat(Math.max(0, w - 1 - vis));
    const body = RTL()
      ? `${fill}${ANSI.panel}${content}${ANSI.panel}${EDGE}`
      : `${EDGE}${ANSI.panel}${content}${ANSI.panel}${fill}`;
    return clipRow(`${ANSI.panel}${body}${ANSI.all}`, w);
  };

  function inputRow(w) {
    const avail = Math.max(4, w - 3);
    let offset = 0;
    if (cursor > avail) offset = Math.min(cursor - avail, Math.max(0, line.length - avail));
    const shown = line.slice(offset, offset + avail);
    // An empty composer keeps a blinking caret at the field start, matching
    // the desktop input, while the placeholder sits after it.
    const placeholder = TXT.placeholder.slice(0, Math.max(0, avail - 1));
    const caret = caretOn ? paint(ANSI.accent, '▏') : ' ';
    const vis = line ? shown.length : 1 + placeholder.length;
    const styled = line ? shown : `${caret}${ANSI.dim}${placeholder}`;
    const tail = ' '.repeat(Math.max(0, avail - vis));
    const row = RTL()
      ? `${ANSI.panel}${tail}${ANSI.panel}  ${styled}${ANSI.panel}${EDGE}${ANSI.all}`
      : `${ANSI.panel}${EDGE}${ANSI.panel}  ${styled}${ANSI.panel}${tail}${ANSI.all}`;
    const col = RTL() ? 2 + (avail - vis) + (cursor - offset) : 3 + (cursor - offset);
    return { row: clipRow(row, w), col };
  }

  function chip(name, label) {
    return flashKey === name ? `${ANSI.press}${label}${ANSI.all}${ANSI.bg}` : paint(ANSI.faint, label);
  }

  function hintRow(w) {
    const shorten = (p) => {
      const parts = String(p).split('/').filter(Boolean);
      return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : p;
    };
    const left = `  ${paint(ANSI.faint, w < 80 ? shorten(ctx.root) : ctx.root)}`;
    const pieces = [
      `${chip('tab', ' tab ')} ${paint(ANSI.faint, TXT.complete)}`,
      `${chip('enter', ' ⏎ ')} ${paint(ANSI.faint, TXT.run)}`,
    ];
    if (w >= 72) pieces.push(paint(ANSI.faint, TXT.agents));
    return twoCol(left, pieces.join('   '), w, ANSI.bg);
  }

  /* One chip vocabulary for the composer footer and the status bar: labels
   * stay faint, values stay bright, and both rows share the same spacing so
   * agent/mode/model never jump between lines. */
  function footerRow(w) {
    const left = `  ${paint(ANSI.faint, TXT.agent)} ${paint(ANSI.text, cap(agent))}   ${paint(ANSI.faint, TXT.mode)} ${paint(ANSI.text, mode)}`;
    const right = `${paint(ANSI.faint, TXT.model)} ${paint(ANSI.text, model)}  `;
    return twoCol(left, right, w, ANSI.panel);
  }

  function statusRow(w) {
    const limit = Number(ctx.settings().get('contextLimit', 200000)) || 200000;
    const tokens = messages.reduce((sum, m) => sum + Math.ceil(String(m.content || '').length / 4), 0);
    const pct = Math.min(100, (tokens / limit) * 100);
    const left = busy
      ? `  ${paint(ANSI.accent, spinnerFrame(spin))} ${paint(ANSI.faint, TXT.working)} ${paint(ANSI.dim, `· ${TXT.interrupt}`)}`
      : `  ${paint(ANSI.dim, '⊙')} ${paint(ANSI.faint, mode)}`;
    const right = `${paint(ANSI.dim, `${formatTokens(tokens)} (${formatPercent(pct)})`)}  ${paint(ANSI.faint, `v${ctx.version}`)}`;
    return twoCol(left, right, w, ANSI.bg);
  }

  function menuRow(item, selected, w) {
    const room = Math.max(8, w - 22);
    const desc = String(item.description || '');
    const short = desc.length > room ? `${desc.slice(0, room - 1)}…` : desc;
    const label = String(item.label || (item.name ? `/${item.name}` : '')).padEnd(16);
    const marker = selected ? paint(ANSI.accent, '❯') : ' ';
    const labelText = selected ? paint(ANSI.text, label) : paint(ANSI.faint, label);
    const body = RTL()
      ? `${paint(ANSI.dim, short)} ${labelText} ${marker} ${EDGE}`
      : `${EDGE} ${marker} ${labelText} ${paint(ANSI.dim, short)}`;
    return clipRow(`${ANSI.bg}${body}`, w);
  }

  /* ── paint ─────────────────────────────────────────────────────── */
  function render() {
    if (closed) return;
    const w = termWidth();
    const bodyH = Math.max(1, termHeight() - CHROME);

    const all = [];
    for (const b of blocks) for (const l of blockLines(b)) all.push(l);
    const maxScroll = Math.max(0, all.length - bodyH);
    if (scroll > maxScroll) scroll = maxScroll;
    // Transcript flows from the top; once it outgrows the body we show its
    // tail, so new output is always the part that stays on screen.
    const start = all.length <= bodyH ? 0 : Math.max(0, all.length - bodyH - scroll);
    const view = all.slice(start, start + bodyH);
    while (view.length < bodyH) view.push('');

    const items = menuMatches();
    const menuLen = items.length ? Math.min(MENU_VISIBLE, items.length) : 0;
    let menuStart = 0;
    if (menuLen) {
      menuStart = Math.max(0, Math.min(menuSel - Math.floor(menuLen / 2), items.length - menuLen));
      for (let i = 0; i < menuLen; i++) view[bodyH - menuLen + i] = menuRow(items[menuStart + i], menuStart + i === menuSel, w);
    }
    layout = { bodyH, menuLen, menuStart, maxScroll };

    const ir = inputRow(w);
    const blank = panelRow(' '.repeat(Math.max(0, w - 1)), w);
    // The corner tick sits under the composer edge, so it mirrors with it.
    const corner = RTL()
      ? `${paint(ANSI.edge, '▀'.repeat(Math.max(1, w - 1)))}${paint(ANSI.edge, '╹')}`
      : `${paint(ANSI.edge, '╹')}${paint(ANSI.edge, '▀'.repeat(Math.max(1, w - 1)))}`;
    const chrome = [
      { row: blank, bg: ANSI.panel },                                                 // padding above the input
      { row: ir.row, bg: ANSI.panel },                                                // the input row
      { row: blank, bg: ANSI.panel },                                                 // padding below the input
      { row: footerRow(w), bg: ANSI.panel },                                          // agent · mode · model footer
      { row: clipRow(corner, w), bg: ANSI.bg },                                       // corner, under the edge
      { row: hintRow(w), bg: ANSI.bg },
      { row: statusRow(w), bg: ANSI.bg },
    ];

    // Right-align plain transcript rows in RTL; bordered rows (alert boxes,
    // tool lines, the echo quote) are already full width, so they never move.
    const bodyRow = (l) => {
      const text = l || '';
      const vis = stripAnsi(text).length;
      if (RTL() && vis && vis < w) return clipRow(`${ANSI.bg}${' '.repeat(w - vis)}${text}`, w);
      return clipRow(`${ANSI.bg}${text}`, w);
    };
    const rows = view.map((l) => ({ row: bodyRow(l), bg: ANSI.bg })).concat(chrome);
    let frame = '\x1b[H';
    // Set the row background *before* the content (or it inherits the previous
    // row's), then erase the tail with that same background, so the column kept
    // free for the terminal's auto-wrap never shows the terminal colour.
    for (let i = 0; i < rows.length; i++) {
      frame += `\x1b[${i + 1};1H${rows[i].bg}${rows[i].row}${rows[i].bg}\x1b[K`;
    }
    out.write(frame);
    // Show the caret only when there is text under it; over an empty composer the
    // block would sit on the placeholder and hide its first character.
    if (line) out.write(`\x1b[?25h\x1b[${bodyH + INPUT_ROW + 1};${Math.min(ir.col + 1, w)}H`);
    else out.write('\x1b[?25l');
  }

  function flash(name) {
    flashKey = name;
    if (flashTimer) clearTimeout(flashTimer);
    render();
    flashTimer = setTimeout(() => { flashKey = null; render(); }, 160);
  }

  function startBusy() {
    busy = true;
    spin = 0;
    render();
    if (spinTimer) clearInterval(spinTimer);
    spinTimer = setInterval(() => { spin += 1; render(); }, 90);
  }

  function stopBusy() {
    busy = false;
    if (spinTimer) clearInterval(spinTimer);
    spinTimer = null;
    render();
  }

  function exit() {
    if (closed) return;
    closed = true;
    if (spinTimer) clearInterval(spinTimer);
    if (caretTimer) clearInterval(caretTimer);
    if (flashTimer) clearTimeout(flashTimer);
    clearTimers();
    if (onResize) out.off('resize', onResize);
    input.off('data', onData);
    input.off('error', noop);
    try { input.setRawMode(false); } catch { /* not a TTY any more */ }
    out.write('\x1b[?1006l\x1b[?1000l\x1b[?25h\x1b[?1049l');
    input.pause();
    out.write(`${paint(ANSI.faint, 'Continue')} ${ANSI.bold}ultron --resume cli-session${ANSI.nobold}\n`);
  }

  /* ── line editing ──────────────────────────────────────────────── */
  const insert = (text) => { line = line.slice(0, cursor) + text + line.slice(cursor); cursor += text.length; menuSel = 0; };
  const backspace = () => { if (cursor > 0) { line = line.slice(0, cursor - 1) + line.slice(cursor); cursor -= 1; menuSel = 0; } };
  const deleteAt = () => { if (cursor < line.length) { line = line.slice(0, cursor) + line.slice(cursor + 1); menuSel = 0; } };
  const wordLeft = () => { while (cursor > 0 && line[cursor - 1] === ' ') cursor -= 1; while (cursor > 0 && line[cursor - 1] !== ' ') cursor -= 1; };
  const wordRight = () => { while (cursor < line.length && line[cursor] !== ' ') cursor += 1; while (cursor < line.length && line[cursor] === ' ') cursor += 1; };
  // Readline's Alt+Backspace / Alt+d: delete the word before or after the caret.
  const killWordBack = () => {
    const end = cursor;
    while (cursor > 0 && line[cursor - 1] === ' ') cursor -= 1;
    while (cursor > 0 && line[cursor - 1] !== ' ') cursor -= 1;
    if (cursor !== end) { line = line.slice(0, cursor) + line.slice(end); menuSel = 0; }
  };
  const killWordForward = () => {
    const start = cursor;
    while (cursor < line.length && line[cursor] === ' ') cursor += 1;
    while (cursor < line.length && line[cursor] !== ' ') cursor += 1;
    if (cursor !== start) { line = line.slice(0, start) + line.slice(cursor); cursor = start; menuSel = 0; }
  };
  const histPrev = () => { if (!hist.length) return; histIdx = Math.max(0, histIdx - 1); line = hist[histIdx] || ''; cursor = line.length; menuSel = 0; };
  const histNext = () => { if (!hist.length) return; histIdx = Math.min(hist.length, histIdx + 1); line = hist[histIdx] || ''; cursor = line.length; menuSel = 0; };
  const scrollBy = (n) => { scroll = Math.max(0, Math.min(layout.maxScroll || 0, scroll + n)); render(); };
  const acceptMenu = () => {
    const items = menuMatches();
    if (!items.length) return null;
    const pick = items[Math.min(menuSel, items.length - 1)];
    // Replace only the token under the cursor, keeping earlier words and
    // options intact (`/providers add --pr` -> `/providers add --protocol `).
    const start = line.lastIndexOf(' ') + 1;
    line = `${line.slice(0, start)}${pick.insert != null ? pick.insert : `${pick.name} `}`;
    cursor = line.length;
    menuSel = 0;
    return pick;
  };

  function cycleAgent() {
    const i = AGENTS.indexOf(agent);
    agent = AGENTS[(i + 1) % AGENTS.length] || 'build';
    if (ctx.features.has('F065')) ctx.invoke('F065', 'setAgent', { agent }).catch(noop);
  }

  function interrupt() {
    if (busy) {
      if (ctx.features.has('F012')) ctx.invoke('F012', 'abortTurn', {}).catch(noop);
      return;
    }
    if (line) { line = ''; cursor = 0; menuSel = 0; render(); return; }
    const now = Date.now();
    if (now - lastInterrupt < 1200) return exit();
    lastInterrupt = now;
    pushBlock({ type: 'alert', title: 'press ctrl+c again to quit' });
    pushBlank();
    scroll = 0;
    render();
  }

  /* ── running work ──────────────────────────────────────────────── */
  async function runPrompt(prompt) {
    startBusy();
    const started = Date.now();
    try {
      const turn = await ctx.invoke('F001', 'runTurn', { prompt, messages, model });
      messages.push({ role: 'user', content: prompt }, { role: 'assistant', content: finalAnswer(turn) });
      pushBlock({ type: 'turn', turn, ms: Date.now() - started });
      pushBlank();
      if (ctx.features.has('F055')) {
        await ctx.invoke('F055', 'saveSession', { id: 'cli-session', title: prompt, model, messages }).catch(noop);
      }
    } catch (error) {
      pushBlock({ type: 'alert', title: `error: ${error.message}` });
      pushBlank();
    }
    stopBusy();
  }

  async function runLine(text) {
    if (!text.startsWith('/')) return runPrompt(text);
    const body = text.slice(1).trim();
    const [name, ...restParts] = body.split(/\s+/);
    const rest = restParts.join(' ');
    let res = null;
    if (ctx.features.has('F043')) {
      try { res = await ctx.invoke('F043', 'runSlash', { command: text, sessionId: 'cli', messages, lang: cliLang }); }
      catch (error) { res = { status: 'error', detail: error.message }; }
    }
    if ((!res || res.status === 'error') && ctx.features.has('F044') && name) {
      let custom = null;
      try { custom = await ctx.invoke('F044', 'runCustom', { name, args: rest }); } catch { custom = null; }
      if (custom && custom.status === 'ok') {
        pushBlock({ type: 'out', lines: [clipRow(`  ${paint(ANSI.dim, `▸ custom command /${name}`)}`)] });
        pushBlank();
        return runPrompt(custom.prompt);
      }
    }
    if (!res || res.status === 'error') {
      pushBlock({ type: 'alert', title: (res && res.detail) || `unknown command /${name}` });
      pushBlank();
      return;
    }
    if (res.text) {
      // Command output wraps like assistant prose instead of being clipped at
      // the right edge, so long paths, IDs and diagnostics stay readable.
      const rows = [];
      for (const source of String(res.text).split('\n')) {
        if (!source.trim()) { rows.push(''); continue; }
        for (const row of wrapText(source, 2)) rows.push(paint(ANSI.text, row));
      }
      pushBlock({ type: 'out', lines: rows });
      pushBlank();
    }
    if (res.exit) return exit();
    if (res.command === 'clear' || res.command === 'new') messages.length = 0;
    if (res.model) model = res.model;
    if (res.mode) mode = res.mode;
    if (res.agent) agent = res.agent;
    // `/language <code>` swaps the terminal chrome and menu descriptions too,
    // and `/reload` re-reads the catalogue so commands added on disk appear.
    if (res.command === 'language' && res.lang && res.lang.code) await relang(res.lang.code);
    else if (res.command === 'reload') await relang(cliLang);
    if (res.dir) { try { process.chdir(res.dir); ctx.root = res.dir; } catch { /* keep the old cwd */ } }
  }

  async function submit() {
    if (busy) return;
    const text = line.trim();
    flash('enter');
    line = '';
    cursor = 0;
    menuSel = 0;
    if (text) hist.push(text);
    histIdx = hist.length;
    if (!text) { render(); return; }
    pushBlock({ type: 'user', text });
    pushBlank();
    scroll = 0;
    render();
    await runLine(text);
    scroll = 0;
    render();
  }

  /* ── input decoding ────────────────────────────────────────────── */
  const clearTimers = () => {
    if (escTimer) { clearTimeout(escTimer); escTimer = null; }
    if (seqTimer) { clearTimeout(seqTimer); seqTimer = null; }
  };
  /* A bare ESC is held for a moment in case the rest of an Alt+key arrives in
   * the next read; an incomplete CSI/SS3 sequence is dropped after a short
   * pause so terminal noise cannot block the input loop forever. */
  const holdEscape = () => {
    if (escTimer || seqTimer) return;
    escTimer = setTimeout(() => {
      escTimer = null;
      if (closed || buf !== '\x1b') return;
      buf = '';
      onEsc();
    }, 25);
  };
  const holdSequence = () => {
    if (seqTimer) return;
    seqTimer = setTimeout(() => {
      seqTimer = null;
      if (closed || buf[0] !== '\x1b') return;
      buf = ''; // incomplete sequence: discard it
    }, 120);
  };
  function onEsc() {
    if (menuOpen()) { line = ''; cursor = 0; menuSel = 0; render(); return; }
    if (busy) { if (ctx.features.has('F012')) ctx.invoke('F012', 'abortTurn', {}).catch(noop); return; }
    if (line) { line = ''; cursor = 0; render(); }
  }

  /* Alt+<key> arrives as ESC immediately followed by the key. Bind the readline
   * word motions and swallow everything else, so an unbound Alt combination can
   * never leave half a sequence in the buffer and stall all further input. */
  function onAlt(ch) {
    const code = ch.charCodeAt(0);
    if (code === 27) { onEsc(); return; }              // Esc Esc
    if (ch === '\x7f' || code === 8) { killWordBack(); render(); return; }
    const lower = ch.toLowerCase();
    if (lower === 'b') { wordLeft(); render(); return; }
    if (lower === 'f') { wordRight(); render(); return; }
    if (lower === 'd') { killWordForward(); render(); return; }
    if (lower === 'u') { line = line.slice(cursor); cursor = 0; menuSel = 0; render(); return; }
    if (lower === 'k') { line = line.slice(0, cursor); menuSel = 0; render(); return; }
    // Unbound Alt+key: consume it quietly instead of inserting the key itself.
  }

  function onChar(ch) {
    const code = ch.charCodeAt(0);
    if (ch === '\r' || ch === '\n') { submit().catch(noop); return; }
    if (ch === '\t') { if (menuMatches().length) acceptMenu(); flash('tab'); render(); return; }
    if (ch === '\x7f' || code === 8) { backspace(); render(); return; }
    switch (code) {
      case 1: cursor = 0; render(); return;
      case 2: cursor = Math.max(0, cursor - 1); render(); return;
      case 3: interrupt(); return;
      case 4: if (!line) { exit(); return; } deleteAt(); render(); return;
      case 5: cursor = line.length; render(); return;
      case 6: cursor = Math.min(line.length, cursor + 1); render(); return;
      case 11: line = line.slice(0, cursor); menuSel = 0; render(); return;
      case 12: out.write('\x1b[2J'); render(); return;
      case 14: histNext(); render(); return;
      case 16: histPrev(); render(); return;
      case 21: line = ''; cursor = 0; menuSel = 0; render(); return;
      case 23: {
        const head = line.slice(0, cursor);
        const trimmed = head.replace(/\s*\S+\s*$/, '');
        line = trimmed + line.slice(cursor);
        cursor = trimmed.length;
        menuSel = 0;
        render();
        return;
      }
      case 27: onEsc(); return;
      default: break;
    }
    if (code >= 32) { insert(ch); render(); }
  }

  function onCsi(params, final) {
    const parts = params.split(';').map((n) => Number(n) || 0);
    const mod = parts[1] || 0;
    if (final === 'A' || final === 'B') {
      const items = menuMatches();
      if (items.length) {
        menuSel = (menuSel + (final === 'B' ? 1 : -1) + items.length) % items.length;
        render();
      } else if (final === 'A') { histPrev(); render(); } else { histNext(); render(); }
      return;
    }
    if (final === 'C') { if (mod === 3 || mod === 5) wordRight(); else cursor = Math.min(line.length, cursor + 1); render(); return; }
    if (final === 'D') { if (mod === 3 || mod === 5) wordLeft(); else cursor = Math.max(0, cursor - 1); render(); return; }
    if (final === 'H') { cursor = 0; render(); return; }
    if (final === 'F') { cursor = line.length; render(); return; }
    if (final === 'Z') { cycleAgent(); render(); return; }
    if (final === '~') {
      if (parts[0] === 3) { deleteAt(); render(); }
      else if (parts[0] === 5) scrollBy(5);
      else if (parts[0] === 6) scrollBy(-5);
      else if (parts[0] === 1 || parts[0] === 7) { cursor = 0; render(); }
      else if (parts[0] === 4 || parts[0] === 8) { cursor = line.length; render(); }
    }
  }

  function onMouse(b, _x, y, press) {
    if (b & 64) { scrollBy(b & 1 ? -3 : 3); return; } // wheel: 64 up, 65 down
    if (!press || b !== 0) return;                    // only a left-button press
    const row = y - 1;
    const { bodyH, menuLen, menuStart } = layout;
    if (!menuLen || row < bodyH - menuLen || row >= bodyH) return;
    const items = menuMatches();
    const idx = menuStart + (row - (bodyH - menuLen));
    if (!items[idx]) return;
    menuSel = idx;
    const pick = acceptMenu();
    // Clicking a top-level command runs it, matching the previous menu. Clicking
    // a subcommand, option or value only inserts it so the next step can be filled.
    if (pick && pick.kind === 'command') submit().catch(noop);
    else render();
  }

  function onData(chunk) {
    buf += chunk.toString('utf8');
    let guard = 0;
    while (buf.length && guard++ < 512) {
      const mouse = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(buf);
      if (mouse) { buf = buf.slice(mouse[0].length); onMouse(Number(mouse[1]), Number(mouse[2]), Number(mouse[3]), mouse[4] === 'M'); continue; }
      const csi = /^\x1b\[([0-9;]*)([A-Za-z~])/.exec(buf);
      if (csi) { buf = buf.slice(csi[0].length); onCsi(csi[1], csi[2]); continue; }
      const ss3 = /^\x1bO([A-Za-z])/.exec(buf);
      if (ss3) { buf = buf.slice(ss3[0].length); onCsi('', ss3[1]); continue; }
      if (buf[0] === '\x1b') {
        if (buf.length === 1) { holdEscape(); return; }
        if (buf[1] === '[' || buf[1] === 'O') { holdSequence(); return; }
        // ESC + a byte that starts no known sequence is Alt+<key>.
        clearTimers();
        const rest = buf.slice(1);
        const alt = String.fromCodePoint(rest.codePointAt(0));
        buf = buf.slice(1 + alt.length);
        onAlt(alt);
        continue;
      }
      clearTimers();
      const ch = buf[0];
      buf = buf.slice(1);
      onChar(ch);
    }
    if (!buf.length) clearTimers();
  }

  onResize = () => {
    if (closed) return;
    out.write('\x1b[2J');
    render();
  };

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (caretTimer) clearInterval(caretTimer);
    clearTimers();
    try { input.setRawMode(false); } catch { /* already detached */ }
    out.write('\x1b[?1006l\x1b[?1000l\x1b[?25h\x1b[?1049l');
  };

  process.on('exit', cleanup);
  process.on('SIGTERM', () => { cleanup(); process.exit(0); });
  process.on('SIGINT', interrupt);
  out.on('resize', onResize);
  input.on('data', onData);
  input.on('error', noop);
  caretTimer = setInterval(() => {
    caretOn = !caretOn;
    if (!closed) render();
  }, 530);
  render();
}
async function main() {
  const rawArgv = process.argv.slice(2);
  const argv = normalizeArgv(rawArgv);
  const cwd = scanFlag(argv, '--cwd') || scanFlag(argv, '--cwd=') || process.env.ULTRON_ROOT || process.cwd();

  const { createContext } = require('../js/core/context');
  const registry = require('../js/app/registry');
  // The CLI keeps all of its own state — settings, language, sessions, keys and
  // checkpoints — under ~/.ultron-cli (overridable with ULTRON_CLI_DATA), so it
  // never reads or writes the Electron app's ~/.ultron store. CLI language,
  // CLI sessions and CLI settings are therefore fully independent of the GUI.
  const cliDataDir = process.env.ULTRON_CLI_DATA || path.join(os.homedir(), '.ultron-cli');
  const ctx = createContext({
    root: path.resolve(cwd),
    dataDir: cliDataDir,
    version: pkg.version || '1.0.0',
    quiet: true,
    cli: true,
  });
  const loaded = registry.load(ctx);

  if (loaded.failed.length) {
    for (const failure of loaded.failed) process.stderr.write(`[ultron] failed to load ${failure.file}: ${failure.error}\n`);
    if (!loaded.count) process.exit(1);
  }

  const wantsRepl = argv.length === 0 || argv[0] === 'chat';
  if (wantsRepl && process.stdin.isTTY) {
    await repl(ctx);
    return;
  }

  // `ultron --resume [id]`, `-c/--continue` and `--session-id` with no prompt
  // reopen the saved chat in the TUI instead of asking for a prompt.
  const resumeFlag = ['--resume', '-r', '--session'].find((flag) => rawArgv.some((token) => token === flag || token.startsWith(`${flag}=`)));
  const wantsContinue = rawArgv.includes('-c') || rawArgv.includes('--continue');
  const explicitSession = scanFlag(rawArgv, '--session-id');
  const hasPrompt = argv.includes('-p') || argv.includes('--print') || argv.some((token) => token.startsWith('--print='));
  if ((resumeFlag || wantsContinue || explicitSession) && !hasPrompt && process.stdin.isTTY) {
    const resumeId = explicitSession || (resumeFlag ? (scanFlag(rawArgv, resumeFlag) || 'latest') : 'latest');
    const resumed = await ctx.invoke('F055', 'resumeSession', { id: resumeId });
    if (resumed && resumed.status === 'ok') {
      await repl(ctx, resumed.messages || []);
      return;
    }
    // `--session-id` may name a session that does not exist yet; start empty.
    if (explicitSession && !resumeFlag && !wantsContinue) {
      await repl(ctx, []);
      return;
    }
    process.stderr.write(`ultron: could not resume ${resumeId}: ${(resumed && resumed.detail) || 'unknown error'}\n`);
    process.exitCode = 1;
    return;
  }

  const stdin = await readStdin();
  if (argv.length === 0 && stdin) {
    const res = await ctx.invoke('F034', 'cliMain', { argv: ['-p', stdin.trim()], stdin });
    if (res.output) process.stdout.write(`${res.output}\n`);
    process.exitCode = res.exitCode || 0;
    return;
  }

  const res = await ctx.invoke('F034', 'cliMain', { argv, stdin });
  if (res && res.output) process.stdout.write(`${res.output}\n`);
  process.exitCode = (res && res.exitCode) || 0;

  if (ctx.features.has('F088')) {
    await ctx.invoke('F088', 'logStep', {
      feature: 'CLI',
      status: process.exitCode === 0 ? 'done' : 'failed',
      message: `ultron ${rawArgv.join(' ') || '(interactive)'} exited ${process.exitCode}`,
    }).catch(() => {});
  }
}

main().catch((error) => {
  process.stderr.write(`ultron: ${error.message}\n`);
  process.exit(1);
});