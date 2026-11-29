'use strict';
// F079 Themes: light and dark palettes exposed as CSS variables.
const THEMES = {
  dark: {
    name: 'dark',
    label: 'Dark',
    vars: {
      '--bg': '#0f1115',
      '--bg-elevated': '#161a21',
      '--bg-panel': '#1b2029',
      '--bg-input': '#11151b',
      '--text': '#e7ebf2',
      '--text-muted': '#97a1b3',
      '--border': '#2a313d',
      '--accent': '#5b9dff',
      '--accent-strong': '#3d7ff0',
      '--danger': '#ff6b6b',
      '--success': '#3ddc97',
      '--warning': '#f2c14e',
      '--code-bg': '#0b0e13',
    },
  },
  light: {
    name: 'light',
    label: 'Light',
    vars: {
      '--bg': '#ffffff',
      '--bg-elevated': '#f7f8fa',
      '--bg-panel': '#f1f3f6',
      '--bg-input': '#ffffff',
      '--text': '#16181d',
      '--text-muted': '#5c6472',
      '--border': '#d8dde5',
      '--accent': '#2563eb',
      '--accent-strong': '#1d4ed8',
      '--danger': '#dc2626',
      '--success': '#059669',
      '--warning': '#b45309',
      '--code-bg': '#f4f5f7',
    },
  },
};

function listThemes(ctx) {
  return { status: 'ok', themes: Object.values(THEMES).map((t) => ({ name: t.name, label: t.label })), active: ctx.settings().get('theme', 'dark') };
}

function setTheme(ctx, args = {}) {
  const name = String(args.theme || args.name || '').toLowerCase();
  if (!THEMES[name]) return { status: 'error', code: 'ENOENT', detail: `Unknown theme: ${name}`, themes: Object.keys(THEMES) };
  ctx.settings().set('theme', name);
  ctx.emit('theme:changed', { theme: name, vars: THEMES[name].vars });
  return { status: 'ok', theme: name, vars: THEMES[name].vars, css: themeCss(name) };
}

function getTheme(ctx) {
  const name = ctx.settings().get('theme', 'dark');
  const theme = THEMES[name] || THEMES.dark;
  return { status: 'ok', theme: theme.name, vars: theme.vars, css: themeCss(theme.name) };
}

function themeCss(name) {
  const theme = THEMES[name] || THEMES.dark;
  const body = Object.entries(theme.vars).map(([key, value]) => `  ${key}: ${value};`).join('\n');
  return `:root[data-theme="${theme.name}"] {\n${body}\n}\n`;
}

function toggleTheme(ctx) {
  const current = ctx.settings().get('theme', 'dark');
  return setTheme(ctx, { theme: current === 'dark' ? 'light' : 'dark' });
}

function contrast(ctx, args = {}) {
  const theme = THEMES[args.theme || ctx.settings().get('theme', 'dark')] || THEMES.dark;
  const ratio = (a, b) => {
    const lum = (hex) => {
      const n = parseInt(hex.replace('#', ''), 16);
      const channels = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };
    const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (l1 + 0.05) / (l2 + 0.05);
  };
  const textOnBg = ratio(theme.vars['--text'], theme.vars['--bg']);
  return { status: 'ok', theme: theme.name, textOnBg: Math.round(textOnBg * 100) / 100, passesAA: textOnBg >= 4.5 };
}

module.exports = {
  id: 'F079',
  name: 'Themes',
  part: 3,
  description: 'Dark and light themes as CSS variable sets with toggle and contrast checks.',
  functions: ['setTheme'],
  actions: { setTheme, getTheme, listThemes, toggleTheme, themeCss, contrast, THEMES },
  async selftest(ctx) {
    const original = ctx.settings().get('theme', 'dark');
    const light = setTheme(ctx, { theme: 'light' });
    const dark = setTheme(ctx, { theme: 'dark' });
    const toggled = toggleTheme(ctx);
    const listed = listThemes(ctx);
    const ratio = contrast(ctx, { theme: 'light' });
    setTheme(ctx, { theme: original });
    return {
      ok: light.theme === 'light' && light.vars['--bg'] === '#ffffff' && dark.vars['--bg'] === '#0f1115' && toggled.theme === 'light' && listed.themes.length === 2 && light.css.includes('--text') && ratio.passesAA,
      detail: `lightBg=${light.vars['--bg']} darkBg=${dark.vars['--bg']} toggled=${toggled.theme} contrast=${ratio.textOnBg}`,
    };
  },
};