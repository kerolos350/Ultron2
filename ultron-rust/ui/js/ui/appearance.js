'use strict';
/* Ultron — Appearance runtime.
 * Defines the warm Claude-style skins (alabaster / charcoal / …), accent
 * palettes, interface layouts and density tokens, applies them to the document,
 * and renders the Appearance tab used inside the settings modal.
 *
 * This is shell code, not a feature module: it never touches Electron APIs and
 * all persistence goes through the feature bridge (F078.saveSetting). */

(function () {
  const SKINS = {
    charcoal: {
      label: 'Charcoal',
      mode: 'dark',
      hint: 'Warm dark, the default workspace',
      swatch: ['#21201e', '#d97757'],
      vars: {
        '--bg-main': '#21201e',
        '--bg': '#21201e',
        '--bg-sidebar': '#1b1b1a',
        '--bg-elevated': '#2b2a27',
        '--bg-panel': '#262522',
        '--bg-input': '#2b2a27',
        '--bg-composer': '#2b2a27',
        '--bg-artifact': '#1c1b19',
        '--bg-user-bubble': '#33312e',
        '--bg-hover': 'rgba(255, 255, 255, 0.055)',
        '--bg-active': 'rgba(255, 255, 255, 0.10)',
        '--bg-pill-switch': '#262523',
        '--bg-pill-active': '#3a3936',
        '--text': '#eceae5',
        '--text-primary': '#eceae5',
        '--text-secondary': '#b3aea6',
        '--text-muted': '#97928b',
        '--border': '#33312d',
        '--border-subtle': '#2f2e2b',
        '--border-strong': '#43413c',
        '--danger': '#f0705b',
        '--success': '#6fbf8b',
        '--warning': '#e0b055',
        '--code-bg': '#171614',
        '--shadow': '0 18px 50px rgba(0, 0, 0, 0.5)',
        '--shadow-composer': '0 4px 24px rgba(0, 0, 0, 0.3)',
        '--shadow-dropdown': '0 10px 30px rgba(0, 0, 0, 0.45)',
      },
    },
    alabaster: {
      label: 'Alabaster',
      mode: 'light',
      hint: 'Warm alabaster light',
      swatch: ['#f9f8f6', '#d97757'],
      vars: {
        '--bg-main': '#f9f8f6',
        '--bg': '#f9f8f6',
        '--bg-sidebar': '#f0eee9',
        '--bg-elevated': '#ffffff',
        '--bg-panel': '#f1efe9',
        '--bg-input': '#ffffff',
        '--bg-composer': '#ffffff',
        '--bg-artifact': '#ffffff',
        '--bg-user-bubble': '#eceae4',
        '--bg-hover': 'rgba(0, 0, 0, 0.05)',
        '--bg-active': 'rgba(0, 0, 0, 0.08)',
        '--bg-pill-switch': '#e4e1da',
        '--bg-pill-active': '#ffffff',
        '--text': '#1a1918',
        '--text-primary': '#1a1918',
        '--text-secondary': '#5a5751',
        '--text-muted': '#6c6964',
        '--border': '#e2dfd9',
        '--border-subtle': '#e2dfd9',
        '--border-strong': '#d4d0c8',
        '--danger': '#c0392b',
        '--success': '#2e7d4f',
        '--warning': '#9e6411',
        '--code-bg': '#21201e',
        '--shadow': '0 18px 50px rgba(30, 26, 20, 0.16)',
        '--shadow-composer': '0 4px 24px rgba(0, 0, 0, 0.05)',
        '--shadow-dropdown': '0 8px 28px rgba(0, 0, 0, 0.12)',
      },
    },
    midnight: {
      label: 'Midnight',
      mode: 'dark',
      hint: 'Cool ink blue',
      swatch: ['#11141b', '#6ea8fe'],
      vars: {
        '--bg-main': '#11141b',
        '--bg': '#11141b',
        '--bg-sidebar': '#0d1016',
        '--bg-elevated': '#1a1f29',
        '--bg-panel': '#161b24',
        '--bg-input': '#151a23',
        '--bg-composer': '#1a1f29',
        '--bg-artifact': '#141821',
        '--bg-user-bubble': '#232a36',
        '--bg-hover': 'rgba(255, 255, 255, 0.06)',
        '--bg-active': 'rgba(255, 255, 255, 0.11)',
        '--bg-pill-switch': '#1b212c',
        '--bg-pill-active': '#2b3442',
        '--text': '#e7ebf2',
        '--text-primary': '#e7ebf2',
        '--text-secondary': '#aab4c4',
        '--text-muted': '#8390a3',
        '--border': '#242c38',
        '--border-subtle': '#1f2631',
        '--border-strong': '#33404f',
        '--danger': '#ff7a7a',
        '--success': '#43d19a',
        '--warning': '#f0c05a',
        '--code-bg': '#0b0e13',
        '--shadow': '0 18px 50px rgba(0, 0, 0, 0.55)',
        '--shadow-composer': '0 4px 24px rgba(0, 0, 0, 0.35)',
        '--shadow-dropdown': '0 10px 30px rgba(0, 0, 0, 0.5)',
      },
    },
    parchment: {
      label: 'Parchment',
      mode: 'light',
      hint: 'Paper with clay accents',
      swatch: ['#f4efe6', '#b4552e'],
      vars: {
        '--bg-main': '#f4efe6',
        '--bg': '#f4efe6',
        '--bg-sidebar': '#ece5d8',
        '--bg-elevated': '#fffdf8',
        '--bg-panel': '#f0e9dc',
        '--bg-input': '#fffdf8',
        '--bg-composer': '#fffdf8',
        '--bg-artifact': '#fffdf8',
        '--bg-user-bubble': '#e7ddcc',
        '--bg-hover': 'rgba(80, 55, 25, 0.06)',
        '--bg-active': 'rgba(80, 55, 25, 0.10)',
        '--bg-pill-switch': '#e3d9c8',
        '--bg-pill-active': '#fffdf8',
        '--text': '#2a241c',
        '--text-primary': '#2a241c',
        '--text-secondary': '#574d40',
        '--text-muted': '#6e6454',
        '--border': '#ded3c0',
        '--border-subtle': '#e6dccb',
        '--border-strong': '#cdbfa7',
        '--danger': '#a83b2b',
        '--success': '#3c7849',
        '--warning': '#8f6311',
        '--code-bg': '#241f18',
        '--shadow': '0 18px 50px rgba(60, 45, 25, 0.16)',
        '--shadow-composer': '0 4px 24px rgba(60, 45, 25, 0.08)',
        '--shadow-dropdown': '0 8px 28px rgba(60, 45, 25, 0.16)',
      },
    },
    obsidian: {
      label: 'Obsidian',
      mode: 'dark',
      hint: 'Near-black with amber',
      swatch: ['#141311', '#e5a25f'],
      vars: {
        '--bg-main': '#141311',
        '--bg': '#141311',
        '--bg-sidebar': '#100f0e',
        '--bg-elevated': '#1e1c19',
        '--bg-panel': '#191715',
        '--bg-input': '#1c1a17',
        '--bg-composer': '#1e1c19',
        '--bg-artifact': '#171513',
        '--bg-user-bubble': '#262320',
        '--bg-hover': 'rgba(255, 255, 255, 0.05)',
        '--bg-active': 'rgba(255, 255, 255, 0.09)',
        '--bg-pill-switch': '#1d1b18',
        '--bg-pill-active': '#302c27',
        '--text': '#f0ece5',
        '--text-primary': '#f0ece5',
        '--text-secondary': '#b5aea3',
        '--text-muted': '#8c857a',
        '--border': '#2c2925',
        '--border-subtle': '#262320',
        '--border-strong': '#3d3932',
        '--danger': '#f2705c',
        '--success': '#7bc08c',
        '--warning': '#dcae5f',
        '--code-bg': '#0f0e0c',
        '--shadow': '0 18px 50px rgba(0, 0, 0, 0.6)',
        '--shadow-composer': '0 4px 24px rgba(0, 0, 0, 0.4)',
        '--shadow-dropdown': '0 10px 30px rgba(0, 0, 0, 0.55)',
      },
    },
  };

  // Accents are shared by every skin, so each value is tuned to clear the 3:1
  // non-text contrast rule against both the lightest and the darkest surfaces
  // in the set (see tools/contrast.js).
  const ACCENTS = {
    terracotta: { label: 'Terracotta', swatch: '#c86d50', vars: { '--accent': '#c86d50', '--accent-strong': '#b25c41', '--accent-soft': 'rgba(200, 109, 80, 0.16)' } },
    blue: { label: 'Harbor', swatch: '#4088db', vars: { '--accent': '#4088db', '--accent-strong': '#3472bc', '--accent-soft': 'rgba(64, 136, 219, 0.16)' } },
    violet: { label: 'Iris', swatch: '#8476ea', vars: { '--accent': '#8476ea', '--accent-strong': '#6e60d4', '--accent-soft': 'rgba(132, 118, 234, 0.16)' } },
    green: { label: 'Sage', swatch: '#4c946c', vars: { '--accent': '#4c946c', '--accent-strong': '#3f7f5b', '--accent-soft': 'rgba(76, 148, 108, 0.16)' } },
    amber: { label: 'Amber', swatch: '#a77e32', vars: { '--accent': '#a77e32', '--accent-strong': '#8e6923', '--accent-soft': 'rgba(167, 126, 50, 0.16)' } },
  };

  const LAYOUTS = [
    { id: 'sidebar', label: 'Side tab', hint: 'Sessions on the left, chat in the middle, tool panel on the right.' },
    { id: 'topbar', label: 'Top tab', hint: 'Slim top navigation, more room for the conversation.' },
    { id: 'inbox', label: 'Inbox', hint: 'Three panes with notifications, todos and changes always docked.' },
    { id: 'focus', label: 'Focus', hint: 'No sidebars, wide centred composer for deep work.' },
  ];

  const DENSITIES = [
    { id: 'comfortable', label: 'Comfortable' },
    { id: 'compact', label: 'Compact' },
    { id: 'spacious', label: 'Spacious' },
  ];

  const DEFAULTS = {
    skin: 'charcoal',
    accent: 'terracotta',
    layout: 'sidebar',
    density: 'comfortable',
    fontSize: 0,
    chatWidth: 0,
    radius: 0,
    reduceMotion: false,
    serif: true,
    transitions: true,
  };

  const DENSITY_SCALE = {
    compact: { font: 13, chat: 0.94, gap: 0.85 },
    comfortable: { font: 14, chat: 1, gap: 1 },
    spacious: { font: 15, chat: 1.06, gap: 1.15 },
  };

  function normalise(input) {
    const settings = Object.assign({}, DEFAULTS, input || {});
    if (!SKINS[settings.skin]) settings.skin = DEFAULTS.skin;
    if (!ACCENTS[settings.accent]) settings.accent = DEFAULTS.accent;
    if (!LAYOUTS.some((l) => l.id === settings.layout)) settings.layout = DEFAULTS.layout;
    if (!DENSITIES.some((d) => d.id === settings.density)) settings.density = DEFAULTS.density;
    settings.fontSize = Number(settings.fontSize) || 0;
    settings.chatWidth = Number(settings.chatWidth) || 0;
    settings.radius = Number(settings.radius) || 0;
    return settings;
  }

  function varsFor(input) {
    const settings = normalise(input);
    const skin = SKINS[settings.skin];
    const accent = ACCENTS[settings.accent];
    const density = DENSITY_SCALE[settings.density];
    const baseFont = settings.fontSize || density.font;
    const chatWidth = settings.chatWidth || Math.round(760 * density.chat);
    const radius = settings.radius || (settings.density === 'compact' ? 8 : 12);
    return Object.assign({}, skin.vars, accent.vars, {
      '--font-size': `${baseFont}px`,
      '--chat-max-width': `${chatWidth}px`,
      '--radius': `${radius}px`,
      '--msg-gap': `${Math.round(16 * density.gap)}px`,
      '--font-sans': '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
      '--font-serif': '"Georgia", "Charter", "Times New Roman", serif',
      '--font-mono': '"SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace',
    });
  }

  /* ---------------------------------------------------------------- apply */

  function apply(input, doc) {
    const settings = normalise(input);
    const target = doc || (typeof document !== 'undefined' ? document : null);
    if (!target) return { status: 'error', detail: 'no document' };
    const root = target.documentElement;
    const vars = varsFor(settings);
    for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
    root.dataset.skin = settings.skin;
    root.dataset.theme = SKINS[settings.skin].mode;
    root.dataset.density = settings.density;
    root.dataset.motion = settings.reduceMotion ? 'reduced' : 'full';
    root.dataset.transitions = settings.transitions ? 'on' : 'off';
    root.dataset.serif = settings.serif ? 'on' : 'off';
    const shell = target.getElementById ? target.getElementById('ultron-shell') : null;
    if (shell) {
      shell.dataset.skin = settings.skin;
      shell.dataset.theme = SKINS[settings.skin].mode;
      shell.dataset.layout = settings.layout;
    }
    return {
      status: 'ok',
      settings,
      mode: SKINS[settings.skin].mode,
      vars,
      css: Object.entries(vars).map(([k, v]) => `${k}: ${v};`).join(' '),
    };
  }

  /* -------------------------------------------------------------- render */

  function escapeHtml(text) {
    return String(text == null ? '' : text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function escapeAttr(text) {
    return escapeHtml(text);
  }

  function skinCard(id, skin, active) {
    return `<button type="button" class="appearance-card skin-card${active ? ' active' : ''}" data-skin-set="${escapeAttr(id)}" title="${escapeAttr(skin.hint)}">
      <span class="skin-preview" style="background:${skin.swatch[0]}">
        <span class="skin-side" style="background:${shade(skin.swatch[0], skin.mode === 'dark' ? -12 : -5)}"></span>
        <span class="skin-bar" style="background:${skin.swatch[1]}"></span>
        <span class="skin-line" style="background:${skin.mode === 'dark' ? 'rgba(255,255,255,.18)' : 'rgba(0,0,0,.14)'}"></span>
      </span>
      <span class="appearance-card-label">${escapeHtml(skin.label)}</span>
      <span class="appearance-card-hint">${skin.mode === 'dark' ? 'Dark' : 'Light'}</span>
    </button>`;
  }

  function shade(hex, amount) {
    const n = parseInt(String(hex).replace('#', ''), 16);
    const clamp = (v) => Math.max(0, Math.min(255, v));
    const r = clamp(((n >> 16) & 255) + amount);
    const g = clamp(((n >> 8) & 255) + amount);
    const b = clamp((n & 255) + amount);
    return `rgb(${r}, ${g}, ${b})`;
  }

  function layoutCard(layout, active) {
    const art = layout.id === 'sidebar'
      ? '<span class="mini-side"></span><span class="mini-main"></span>'
      : layout.id === 'topbar'
        ? '<span class="mini-top"></span><span class="mini-main wide"></span>'
        : layout.id === 'inbox'
          ? '<span class="mini-side"></span><span class="mini-main"></span><span class="mini-right"></span>'
          : '<span class="mini-main wide"></span>';
    return `<button type="button" class="appearance-card layout-card${active ? ' active' : ''}" data-layout-set="${escapeAttr(layout.id)}">
      <span class="layout-preview layout-${escapeAttr(layout.id)}">${art}</span>
      <span class="appearance-card-label">${escapeHtml(layout.label)}</span>
      <span class="appearance-card-hint">${escapeHtml(layout.hint)}</span>
    </button>`;
  }

  function renderTab(input) {
    const settings = normalise(input);
    const skinCards = Object.entries(SKINS).map(([id, skin]) => skinCard(id, skin, id === settings.skin)).join('');
    const accentSwatches = Object.entries(ACCENTS)
      .map(([id, accent]) => `<button type="button" class="accent-swatch${id === settings.accent ? ' active' : ''}" data-accent-set="${escapeAttr(id)}" title="${escapeAttr(accent.label)}" aria-label="${escapeAttr(accent.label)}" style="--swatch:${accent.swatch}"></button>`)
      .join('');
    const layoutCards = LAYOUTS.map((layout) => layoutCard(layout, layout.id === settings.layout)).join('');
    const densityOptions = DENSITIES.map((d) => `<option value="${escapeAttr(d.id)}"${d.id === settings.density ? ' selected' : ''}>${escapeHtml(d.label)}</option>`).join('');
    const fontSize = settings.fontSize || DENSITY_SCALE[settings.density].font;
    const chatWidth = settings.chatWidth || Math.round(760 * DENSITY_SCALE[settings.density].chat);
    const radius = settings.radius || (settings.density === 'compact' ? 8 : 12);

    const html = `<div class="settings-screen appearance-screen" id="settings-screen">
      <section class="settings-body appearance-body" data-tab="appearance">
        <div class="appearance-head">
          <div>
            <h3>Appearance</h3>
            <p class="muted">Themes, accents and the interface layout. Changes apply immediately and are saved to your settings.</p>
          </div>
          <button type="button" class="appearance-reset" data-appearance-reset="1">Reset</button>
        </div>

        <h4 class="appearance-title">Color scheme</h4>
        <div class="appearance-grid skins">${skinCards}</div>

        <h4 class="appearance-title">Accent</h4>
        <div class="appearance-row accent-row">
          <div class="accent-swatches">${accentSwatches}</div>
          <span class="muted" id="u-accent-label">${escapeHtml(ACCENTS[settings.accent].label)}</span>
        </div>

        <h4 class="appearance-title">Interface layout</h4>
        <div class="appearance-grid layouts">${layoutCards}</div>

        <h4 class="appearance-title">Text and spacing</h4>
        <label class="setting-row"><span>Density</span><select data-appearance="density">${densityOptions}</select></label>
        <label class="setting-row"><span>Font size <em id="u-fontsize-value">${fontSize}px</em></span><input type="range" min="12" max="18" step="1" value="${fontSize}" data-appearance="fontSize" /></label>
        <label class="setting-row"><span>Chat width <em id="u-chatwidth-value">${chatWidth}px</em></span><input type="range" min="620" max="1120" step="20" value="${chatWidth}" data-appearance="chatWidth" /></label>
        <label class="setting-row"><span>Corner radius <em id="u-radius-value">${radius}px</em></span><input type="range" min="0" max="18" step="1" value="${radius}" data-appearance="radius" /></label>
        <label class="setting-row"><span>Serif assistant replies</span><input type="checkbox" data-appearance="serif"${settings.serif ? ' checked' : ''} /></label>
        <label class="setting-row"><span>Interface animations</span><input type="checkbox" data-appearance="transitions"${settings.transitions ? ' checked' : ''} /></label>
        <label class="setting-row"><span>Reduce motion</span><input type="checkbox" data-appearance="reduceMotion"${settings.reduceMotion ? ' checked' : ''} /></label>

        <div class="appearance-preview">
          <div class="appearance-preview-head"><span class="status-dot on"></span><strong>Preview</strong><span class="muted">live colors</span></div>
          <div class="preview-bubble user" data-i18n="ui.previewUserMsg">Can you check the checkout race condition?</div>
          <div class="preview-bubble assistant"><span class="preview-avatar">U</span><span data-i18n-html="ui.previewAssistantMsg">I traced it to the submit handler — the ref guard now runs before <code>confirmPayment()</code>.</span></div>
        </div>
      </section>
    </div>`;
    return { status: 'ok', settings, html, skins: Object.keys(SKINS), accents: Object.keys(ACCENTS), layouts: LAYOUTS.map((l) => l.id) };
  }

  const api = {
    SKINS,
    ACCENTS,
    LAYOUTS,
    DENSITIES,
    DEFAULTS,
    normalise,
    varsFor,
    apply,
    renderTab,
    shade,
  };

  if (typeof window !== 'undefined') window.UltronAppearance = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();