'use strict';
// F080 Layout CSS: single stylesheet contract for the desktop shell.
const fs = require('fs');
const path = require('path');

const REQUIRED_VARS = [
  '--sidebar-width',
  '--changes-width',
  '--terminal-height',
  '--bg',
  '--text',
  '--border',
  '--accent',
  '--radius',
  '--font-size',
];

const DEFAULT_LAYOUT = {
  sidebarWidth: 280,
  changesWidth: 380,
  terminalHeight: 220,
  headerHeight: 48,
  composerMinHeight: 96,
  radius: 10,
  fontSize: 14,
  maxChatWidth: 820,
};

function layoutCssPath(ctx) {
  return path.join(ctx.root, 'css', 'layout.css');
}

function inspect(ctx) {
  const file = layoutCssPath(ctx);
  if (!fs.existsSync(file)) return { status: 'error', code: 'ENOENT', detail: `Missing stylesheet: ${file}` };
  const css = fs.readFileSync(file, 'utf8');
  const found = {};
  for (const name of REQUIRED_VARS) {
    const match = new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(css);
    found[name] = match ? match[1].trim() : null;
  }
  const regions = ['sidebar', 'chat', 'composer', 'changes', 'terminal', 'settings', 'preview']
    .map((region) => ({ region, present: new RegExp(`(\\.|#)${region}`).test(css) }));
  return {
    status: 'ok',
    file,
    bytes: Buffer.byteLength(css),
    lines: css.split('\n').length,
    singleFile: true,
    vars: found,
    missing: REQUIRED_VARS.filter((name) => !found[name]),
    regions,
    regionsPresent: regions.filter((r) => r.present).map((r) => r.region),
  };
}

function resolveLayout(args = {}) {
  const layout = { ...DEFAULT_LAYOUT };
  if (args.layout) Object.assign(layout, args.layout);
  for (const key of Object.keys(DEFAULT_LAYOUT)) {
    if (args[key] !== undefined) layout[key] = Number(args[key]);
  }
  return layout;
}

function generateLayoutCss(ctx, args = {}) {
  const layout = resolveLayout(args);
  const css = [
    ':root {',
    `  --sidebar-width: ${layout.sidebarWidth}px;`,
    `  --changes-width: ${layout.changesWidth}px;`,
    `  --terminal-height: ${layout.terminalHeight}px;`,
    `  --header-height: ${layout.headerHeight}px;`,
    `  --composer-min-height: ${layout.composerMinHeight}px;`,
    `  --radius: ${layout.radius}px;`,
    `  --font-size: ${layout.fontSize}px;`,
    `  --chat-max-width: ${layout.maxChatWidth}px;`,
    '}',
    '.app-shell {',
    '  display: grid;',
    '  grid-template-columns: var(--sidebar-width) minmax(0, 1fr) var(--changes-width);',
    '  grid-template-rows: var(--header-height) minmax(0, 1fr) var(--terminal-height);',
    '  grid-template-areas: "sidebar header header" "sidebar chat changes" "sidebar terminal terminal";',
    '  height: 100vh;',
    '}',
    '.chat-pane { max-width: var(--chat-max-width); margin: 0 auto; }',
    '@media (max-width: 1100px) {',
    '  .app-shell { grid-template-columns: var(--sidebar-width) minmax(0, 1fr); }',
    '  .changes-panel { display: none; }',
    '}',
  ].join('\n');
  return {
    status: 'ok',
    layout,
    css,
    chatWidthExpr: `calc(100vw - ${layout.sidebarWidth}px - ${layout.changesWidth}px)`,
    bytes: Buffer.byteLength(css),
  };
}

function ensureVars(ctx, args = {}) {
  const inspected = inspect(ctx);
  if (inspected.status !== 'ok') return inspected;
  if (!inspected.missing.length) return { status: 'ok', added: [], inspected };
  const block = `\n/* Layout contract additions */\n:root {\n${inspected.missing.map((name) => `  ${name}: ${defaultFor(name)};`).join('\n')}\n}\n`;
  if (args.write) fs.appendFileSync(inspected.file, block);
  return { status: 'ok', added: inspected.missing, css: block, inspected };
}

function defaultFor(name) {
  if (name === '--sidebar-width') return '280px';
  if (name === '--changes-width') return '380px';
  if (name === '--terminal-height') return '220px';
  if (name === '--radius') return '10px';
  if (name === '--font-size') return '14px';
  if (name === '--bg') return 'var(--background, #0f1115)';
  if (name === '--text') return 'var(--foreground, #e7ebf2)';
  if (name === '--border') return '#2a313d';
  return '#5b9dff';
}

module.exports = {
  id: 'F080',
  name: 'Layout CSS',
  part: 3,
  description: 'One stylesheet contract: tokens, grid regions, responsive collapse and variable-driven resizing.',
  functions: ['layoutCss'],
  actions: { layoutCss: inspect, inspect, generateLayoutCss, ensureVars, resolveLayout, REQUIRED_VARS, DEFAULT_LAYOUT },
  async selftest(ctx) {
    const inspected = inspect(ctx);
    const base = generateLayoutCss(ctx);
    const wide = generateLayoutCss(ctx, { sidebarWidth: 360, changesWidth: 420 });
    const changed = wide.css.includes('--sidebar-width: 360px') && wide.css !== base.css;
    const resized = wide.chatWidthExpr.includes('360px') && wide.chatWidthExpr !== base.chatWidthExpr;
    return {
      ok: inspected.status === 'ok' && inspected.lines > 50 && inspected.singleFile && changed && resized && base.css.includes('grid-template-columns: var(--sidebar-width)') && inspected.vars['--sidebar-width'] !== null,
      detail: `file=${inspected.lines} lines missingVars=${inspected.missing.length} base=${base.layout.sidebarWidth}px changed=${changed} chatWidth="${wide.chatWidthExpr}"`,
    };
  },
};