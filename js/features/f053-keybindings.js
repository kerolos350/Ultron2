'use strict';
// F053 Keybindings: JSON key map with rebinding, unbinding, reset and conflict detection.
const DEFAULTS = {
  submit: 'Enter',
  newline: 'Shift+Enter',
  stop: 'Escape',
  newChat: 'Ctrl+N',
  newChatWindow: 'Ctrl+Shift+N',
  openSettings: 'Ctrl+,',
  toggleTerminal: 'Ctrl+`',
  toggleSidebar: 'Ctrl+B',
  togglePanel: 'Ctrl+Shift+B',
  toggleTheme: 'Ctrl+Shift+L',
  clearChat: 'Ctrl+L',
  commandMenu: 'Ctrl+K',
  shortcuts: 'Ctrl+/',
  viewChat: 'Ctrl+1',
  viewCode: 'Ctrl+2',
  viewRoutines: 'Ctrl+3',
  viewCustomize: 'Ctrl+4',
  toggleArtifacts: '',
  openProjects: '',
  toggleIncognito: '',
  toggleWebSearch: '',
  toggleMemory: '',
  focusComposer: '',
  fileMention: '@',
};

const ACTIONS = [
  { action: 'newChat', label: 'New session', group: 'Session' },
  { action: 'newChatWindow', label: 'New session window', group: 'Session' },
  { action: 'commandMenu', label: 'Search palette', group: 'Session' },
  { action: 'clearChat', label: 'Clear the transcript', group: 'Session' },
  { action: 'focusComposer', label: 'Focus the composer', group: 'Session' },
  { action: 'viewChat', label: 'Chat view', group: 'Views' },
  { action: 'viewCode', label: 'Code view', group: 'Views' },
  { action: 'viewRoutines', label: 'Routines', group: 'Views' },
  { action: 'viewCustomize', label: 'Customize', group: 'Views' },
  { action: 'toggleArtifacts', label: 'Artifacts library', group: 'Views' },
  { action: 'openProjects', label: 'Projects library', group: 'Views' },
  { action: 'toggleSidebar', label: 'Toggle sidebar', group: 'Layout' },
  { action: 'togglePanel', label: 'Toggle side panel', group: 'Layout' },
  { action: 'toggleTheme', label: 'Toggle light / dark', group: 'Layout' },
  { action: 'toggleTerminal', label: 'Toggle terminal', group: 'Layout' },
  { action: 'openSettings', label: 'Open settings', group: 'App' },
  { action: 'shortcuts', label: 'Keyboard shortcuts', group: 'App' },
  { action: 'toggleIncognito', label: 'Incognito chat', group: 'App' },
  { action: 'toggleWebSearch', label: 'Web search', group: 'Composer' },
  { action: 'toggleMemory', label: 'Memory', group: 'Composer' },
  { action: 'submit', label: 'Send message', group: 'Composer' },
  { action: 'newline', label: 'New line', group: 'Composer' },
  { action: 'stop', label: 'Close menus / stop', group: 'Composer' },
  { action: 'fileMention', label: 'Mention a file or skill', group: 'Composer' },
];

function loadKeys(ctx) {
  const overrides = ctx.store('keybindings').get('overrides', {});
  return { status: 'ok', keys: { ...DEFAULTS, ...overrides }, overrides, defaults: DEFAULTS, actions: ACTIONS };
}

function setKeybinding(ctx, args = {}) {
  const action = String(args.action || '');
  const key = String(args.key || '').trim();
  if (!action) return { status: 'error', code: 'EEMPTY', detail: 'action is required' };
  if (!ACTIONS.some((entry) => entry.action === action) && !args.allowCustom) {
    return { status: 'error', code: 'EACTION', detail: `Unknown shortcut action: ${action}` };
  }
  const { keys } = loadKeys(ctx);
  const conflict = key
    ? Object.entries(keys).find(([name, value]) => name !== action && value && value.toLowerCase() === key.toLowerCase())
    : null;
  if (conflict && !args.force) return { status: 'error', code: 'ECONFLICT', detail: `${key} is already bound to ${conflict[0]}`, conflict: conflict[0] };
  const overrides = ctx.store('keybindings').get('overrides', {});
  if (key) overrides[action] = key;
  else overrides[action] = '';
  ctx.store('keybindings').set('overrides', overrides);
  ctx.emit('keybindings:changed', { action, key });
  return { status: 'ok', action, key, keys: { ...DEFAULTS, ...overrides } };
}

function resetKeybinding(ctx, args = {}) {
  const action = String(args.action || '');
  if (!action) return { status: 'error', code: 'EEMPTY', detail: 'action is required' };
  const overrides = ctx.store('keybindings').get('overrides', {});
  if (Object.prototype.hasOwnProperty.call(overrides, action)) delete overrides[action];
  ctx.store('keybindings').set('overrides', overrides);
  ctx.emit('keybindings:changed', { action, key: DEFAULTS[action] || '' });
  return { status: 'ok', action, key: DEFAULTS[action] || '', keys: { ...DEFAULTS, ...overrides } };
}

function resetKeys(ctx) {
  ctx.store('keybindings').set('overrides', {});
  return { status: 'ok', keys: DEFAULTS };
}

function resolveKey(ctx, args = {}) {
  const key = String(args.key || '');
  const { keys } = loadKeys(ctx);
  const action = Object.keys(keys).find((name) => keys[name] && keys[name].toLowerCase() === key.toLowerCase());
  return { status: 'ok', key, action: action || null };
}

module.exports = {
  id: 'F053',
  name: 'Keybindings',
  part: 2,
  description: 'Add, edit, unbind and reset keyboard shortcuts with conflict detection and defaults.',
  functions: ['loadKeys', 'setKeybinding', 'resetKeybinding', 'resetKeys', 'resolveKey'],
  actions: { loadKeys, setKeybinding, resetKeybinding, resetKeys, resolveKey, DEFAULTS, ACTIONS },
  async selftest(ctx) {
    resetKeys(ctx);
    const before = loadKeys(ctx);
    const rebound = setKeybinding(ctx, { action: 'stop', key: 'Ctrl+.', force: true });
    const conflict = setKeybinding(ctx, { action: 'newChat', key: 'Ctrl+.' });
    const resolved = resolveKey(ctx, { key: 'Ctrl+.' });
    const added = setKeybinding(ctx, { action: 'toggleArtifacts', key: 'Ctrl+Alt+A' });
    const unbound = setKeybinding(ctx, { action: 'toggleArtifacts', key: '' });
    const resetOne = resetKeybinding(ctx, { action: 'stop' });
    const afterReset = loadKeys(ctx);
    resetKeys(ctx);
    return {
      ok: before.keys.stop === 'Escape'
        && before.actions.some((entry) => entry.action === 'toggleArtifacts')
        && rebound.status === 'ok'
        && conflict.code === 'ECONFLICT'
        && resolved.action === 'stop'
        && added.status === 'ok'
        && unbound.status === 'ok'
        && resetOne.status === 'ok'
        && afterReset.keys.stop === 'Escape',
      detail: `default=${before.keys.stop} rebound=${rebound.key} conflict=${conflict.code} added=${added.key} reset=${afterReset.keys.stop}`,
    };
  },
};