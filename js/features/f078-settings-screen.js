'use strict';
// F078 Settings screen: tabbed settings that read layered values and persist edits.
const fs = require('fs');
const path = require('path');
const { createStore } = require('../core/store');
const TABS = ['general', 'rules', 'hooks', 'keys', 'about'];
const PERMISSION_MODES = ['ask', 'accept-edits', 'plan', 'bypass', 'auto'];
// Friendly labels for the same stored values; F039 still validates the ids.
const PERMISSION_MODE_LABELS = {
  ask: 'Ask for approval',
  'accept-edits': 'Accept edits',
  auto: 'Approve for me',
  bypass: 'Full access',
  plan: 'Plan mode (read-only)',
};
const HOOK_EVENTS = ['sessionStart', 'promptSubmit', 'preTool', 'postTool', 'stop', 'notification'];

function currentSettings(ctx) {
  if (ctx.features.has('F050')) {
    try {
      return ctx.features.get('F050').actions.loadSettings(ctx).settings;
    } catch {}
  }
  return { ...ctx.settings().all() };
}

function tabData(ctx, tab) {
  const settings = currentSettings(ctx);
  if (tab === 'general') {
    return {
      fields: [
        { key: 'style', label: 'Output style', type: 'select', options: ['concise', 'explanatory', 'formal', 'playful', 'review'], value: settings.style || 'concise' },
        { key: 'maxTurns', label: 'Max turns', type: 'number', value: settings.maxTurns || 8 },
        { key: 'sandbox', label: 'Sandbox level', type: 'select', options: ['read-only', 'workspace', 'full'], value: settings.sandbox || 'workspace' },
      ],
    };
  }
  if (tab === 'rules') {
    const rules = ctx.store('rules').get('rules', []);
    const mode = settings.mode || 'ask';
    return { mode, rules, count: rules.length };
  }
  if (tab === 'hooks') {
    const hooks = ctx.store('hooks').get('hooks', {});
    return { hooks, events: HOOK_EVENTS, count: Object.values(hooks).reduce((n, list) => n + (Array.isArray(list) ? list.length : 0), 0) };
  }
  if (tab === 'keys') {
    return { keys: ctx.keys.list().map((k) => ({ name: k.name, masked: k.masked, updated: k.updated })) };
  }
  return { name: 'Ultron', version: ctx.version, root: ctx.root, dataDir: ctx.dataDir, features: ctx.features.size };
}

function renderSettings(ctx, args = {}) {
  const tab = TABS.includes(args.tab) ? args.tab : 'general';
  const data = tabData(ctx, tab);
  const sections = TABS.map((name) => `<button type="button" class="settings-tab${name === tab ? ' active' : ''}" data-tab="${name}">${name[0].toUpperCase() + name.slice(1)}</button>`).join('');
  let body = '';
  if (tab === 'general') {
    body = data.fields.map((field) => {
      const control = field.type === 'select'
        ? `<select data-setting="${field.key}">${field.options.map((o) => `<option${o === field.value ? ' selected' : ''}>${o}</option>`).join('')}</select>`
        : field.type === 'toggle'
          ? `<input type="checkbox" data-setting="${field.key}"${field.value ? ' checked' : ''}/>`
          : `<input type="${field.type}" data-setting="${field.key}" value="${escapeAttr(field.value)}"/>`;
      return `<label class="setting-row"><span data-i18n="field.${field.key}">${field.label}</span>${control}</label>`;
    }).join('');
  } else if (tab === 'rules') {
    const modeOptions = PERMISSION_MODES.map((mode) => `<option value="${mode}"${mode === data.mode ? ' selected' : ''}>${PERMISSION_MODE_LABELS[mode] || mode}</option>`).join('');
    const ruleRows = data.rules.length
      ? data.rules.map((rule) => `
        <div class="rule-row" data-rule-id="${escapeAttr(rule.id)}">
          <div class="rule-main">
            <code class="rule-tool">${escapeHtml(rule.tool || '*')}</code>
            <span class="rule-pattern" title="Argument pattern">${escapeHtml(rule.pattern || '*')}</span>
            <em class="rule-action ${escapeAttr(rule.action)}">${escapeHtml(rule.action)}</em>
            ${rule.note ? `<span class="rule-note">${escapeHtml(rule.note)}</span>` : ''}
          </div>
          <div class="row-actions">
            <button type="button" data-action="edit-rule" data-id="${escapeAttr(rule.id)}">Edit</button>
            <button type="button" data-action="remove-rule" data-id="${escapeAttr(rule.id)}">Remove</button>
          </div>
        </div>`).join('')
      : '<div class="muted empty-row">No rules yet — add one below to allow, ask about, or deny a tool call.</div>';
    body = `<label class="setting-row"><span>Permission mode</span><select data-setting="mode">${modeOptions}</select></label>
      <p class="muted settings-hint" data-i18n-html="ui.rulesHelp">Rules are matched against the tool name and a regular expression over its JSON arguments. Deny beats ask, and ask beats allow.</p>
      <div class="rule-list">${ruleRows}</div>`;
  } else if (tab === 'hooks') {
    const groups = data.events.map((event) => {
      const list = Array.isArray(data.hooks[event]) ? data.hooks[event] : [];
      if (!list.length) return '';
      const rows = list.map((hook) => `
        <div class="hook-row" data-hook-id="${escapeAttr(hook.id)}">
          <div class="hook-main">
            <strong class="hook-event">${escapeHtml(event)}</strong>
            <code class="hook-matcher" title="Tool matcher">${escapeHtml(hook.matcher || '*')}</code>
            <code class="hook-command" title="${escapeAttr(hook.command)}">${escapeHtml(hook.command)}</code>
            <span class="hook-timeout">${Math.max(1, Math.round(Number(hook.timeoutMs || 10000) / 1000))}s</span>
          </div>
          <div class="row-actions">
            <button type="button" data-action="edit-hook" data-id="${escapeAttr(hook.id)}">Edit</button>
            <button type="button" data-action="remove-hook" data-id="${escapeAttr(hook.id)}">Remove</button>
          </div>
        </div>`).join('');
      return `<div class="hook-group"><h4 class="hook-group-title">${escapeHtml(event)}</h4>${rows}</div>`;
    }).join('');
    body = `<p class="muted settings-hint" data-i18n-html="ui.hooksHelp">Hooks run a shell command on lifecycle events. The JSON payload arrives on stdin; exiting with status 2 (or printing <code>{"block":true}</code>) blocks the action.</p>
      <div class="hook-list">${groups || '<div class="muted empty-row">No hooks configured — add one below.</div>'}</div>`;
  } else if (tab === 'keys') {
    body = data.keys.length ? data.keys.map((k) => `<div class="key-row"><strong>${escapeHtml(k.name)}</strong><code>${escapeHtml(k.masked)}</code><button data-action="delete-key" data-name="${escapeAttr(k.name)}">Delete</button></div>`).join('') : '<div class="muted">No keys stored</div>';
  } else {
    body = `<div class="about"><h3>${escapeHtml(data.name)} ${escapeHtml(data.version)}</h3><p>${escapeHtml(data.root)}</p><p><span data-i18n="ui.aboutFeatures">Features loaded</span>: ${data.features}</p></div>`;
  }
  const html = `<div class="settings-screen" id="settings-screen"><nav class="settings-tabs">${sections}</nav><section class="settings-body" data-tab="${tab}">${body}</section></div>`;
  return { status: 'ok', tab, tabs: TABS, data, html };
}

/* Extended About data for the desktop app: versions, paths and a couple of
 * live counts. Kept here so the About pane and the CLI can share one source. */
function info(ctx) {
  let sessions = 0;
  try {
    const listed = ctx.features.get('F055').actions.listSessions(ctx);
    sessions = Array.isArray(listed.sessions) ? listed.sessions.length : 0;
  } catch {}
  return {
    status: 'ok',
    name: 'Ultron',
    version: ctx.version || '',
    root: ctx.root || '',
    dataDir: ctx.dataDir || '',
    features: ctx.features.size,
    sessions,
    platform: process.platform,
    arch: process.arch,
    node: process.versions.node || '',
    electron: process.versions.electron || '',
    chrome: process.versions.chrome || '',
    v8: process.versions.v8 || '',
    locale: Intl.DateTimeFormat().resolvedOptions().locale || '',
    uptime: Math.round(process.uptime()),
  };
}

function saveSetting(ctx, args = {}) {
  const key = String(args.key || '').trim();
  if (!key) return { status: 'error', code: 'EEMPTY', detail: 'key is required' };
  // Permission mode has dedicated validation and emits mode:changed so the
  // status bar and agent loop pick it up immediately.
  if (key === 'mode' && ctx.features.has('F039')) {
    const res = ctx.features.get('F039').actions.setMode(ctx, { mode: args.value });
    if (res.status === 'ok') return { status: 'ok', key, value: res.mode, persisted: true, layer: 'user' };
    return res;
  }
  if (ctx.features.has('F050')) {
    const res = ctx.features.get('F050').actions.setSetting(ctx, { key, value: args.value, layer: args.layer || 'user' });
    if (res.status === 'ok') return { status: 'ok', key, value: args.value, persisted: true, layer: res.layer };
  }
  ctx.settings().set(key, args.value);
  return { status: 'ok', key, value: args.value, persisted: true, layer: 'runtime' };
}

function readSetting(ctx, args = {}) {
  const settings = currentSettings(ctx);
  return { status: 'ok', key: args.key, value: settings[args.key], exists: Object.prototype.hasOwnProperty.call(settings, args.key) };
}

function escapeHtml(text) {
  return String(text == null ? '' : text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function escapeAttr(text) {
  return escapeHtml(text);
}

module.exports = {
  id: 'F078',
  name: 'Settings screen',
  part: 3,
  description: 'Tabbed settings (general, rules, hooks, keys, about) with persisted edits.',
  functions: ['renderSettings', 'info'],
  actions: { renderSettings, saveSetting, readSetting, currentSettings, info, TABS },
  async selftest(ctx) {
    const general = renderSettings(ctx, { tab: 'general' });
    const rules = renderSettings(ctx, { tab: 'rules' });
    const about = renderSettings(ctx, { tab: 'about' });
    const before = ctx.settings().get('selftest-setting', 'unset');
    const saved = saveSetting(ctx, { key: 'selftest-setting', value: 'persisted-value', layer: 'user' });
    const read = readSetting(ctx, { key: 'selftest-setting' });
    ctx.settings().set('selftest-setting', before === 'unset' ? undefined : before);

    /* A store file left as a bare array by another writer (the Rust build shares
     * ~/.ultron) used to swallow every later write; it must be usable again. */
    const probeFile = path.join(ctx.dataDir, 'selftest-store.json');
    fs.writeFileSync(probeFile, '[]');
    let storeRecovered = false;
    try {
      createStore(ctx.dataDir, 'selftest-store').set('rules', [{ action: 'ask' }]);
      const reread = createStore(ctx.dataDir, 'selftest-store').get('rules', []);
      storeRecovered = Array.isArray(reread) && reread.length === 1;
    } finally {
      fs.rmSync(probeFile, { force: true });
    }

    return {
      ok: general.tabs.length === 5 && general.html.includes('data-tab="general"') && general.html.includes('data-setting="style"') && rules.html.includes('Permission mode') && rules.html.includes('Ask for approval') && rules.html.includes('Full access') && about.html.includes('Ultron') && saved.persisted && read.value === 'persisted-value' && storeRecovered,
      detail: `tabs=${general.tabs.length} fields=${general.data.fields.length} persisted=${read.value} about=${about.html.includes('Ultron')} storeRecovered=${storeRecovered}`,
    };
  },
};