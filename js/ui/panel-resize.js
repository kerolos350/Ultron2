'use strict';
// Ultron — panel resize (shell code).
//
// Adds draggable resize handles so the user can resize:
//   - sidebar width  (--sidebar-width)
//   - right panel width  (--right-width)
//   - terminal height
//
// Persists widths through F078.saveSetting under keys:
//   ul:resize:sidebarWidth, ul:resize:rightWidth, ul:resize:terminalHeight
//
// No Electron APIs — pure DOM.

(function () {
  const KEYS = {
    sidebar: 'ul:resize:sidebarWidth',
    right: 'ul:resize:rightWidth',
    terminal: 'ul:resize:terminalHeight',
  };
  const MIN = { sidebar: 200, right: 220, terminal: 140 };
  const DEFAULT = { sidebar: 288, right: 400, terminal: 260 };
  // Keep the chat pane usable: a panel may never eat more than ~60% of the
  // window, and the terminal may not swallow the composer.
  function maxFor(kind) {
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || 900;
    if (kind === 'sidebar') return Math.max(MIN.sidebar, Math.min(560, Math.round(vw * 0.45)));
    if (kind === 'right') return Math.max(MIN.right, Math.round(vw * 0.62));
    return Math.max(MIN.terminal, Math.round(vh * 0.65));
  }
  function clamp(kind, value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return DEFAULT[kind];
    return Math.min(maxFor(kind), Math.max(MIN[kind], n));
  }
  let state = {
    sidebarWidth: 300,
    rightWidth: 420,
    terminalHeight: 260,
  };

  function $ (sel, root = document) { return root.querySelector(sel); }

  async function load() {
    try {
      const r = await window.ultron.invoke('F078', 'readSetting', { key: KEYS.sidebar });
      if (r && r.ok && r.value && r.value.value != null) state.sidebarWidth = Number(r.value.value);
    } catch {}
    try {
      const r = await window.ultron.invoke('F078', 'readSetting', { key: KEYS.right });
      if (r && r.ok && r.value && r.value.value != null) state.rightWidth = Number(r.value.value);
    } catch {}
    try {
      const r = await window.ultron.invoke('F078', 'readSetting', { key: KEYS.terminal });
      if (r && r.ok && r.value && r.value.value != null) state.terminalHeight = Number(r.value.value);
    } catch {}
    // Guard against corrupt saved values and oversized widths.
    state.sidebarWidth = clamp('sidebar', state.sidebarWidth);
    state.rightWidth = clamp('right', state.rightWidth);
    state.terminalHeight = clamp('terminal', state.terminalHeight);
    apply();
  }

  function save(key, value) {
    try { window.ultron.invoke('F078', 'saveSetting', { key, value }); } catch {}
  }

  function apply() {
    const shell = $('#ultron-shell');
    if (!shell) return;
    document.documentElement.style.setProperty('--sidebar-width', state.sidebarWidth + 'px');
    document.documentElement.style.setProperty('--changes-width', state.rightWidth + 'px');
    document.documentElement.style.setProperty('--terminal-height', state.terminalHeight + 'px');
  }

  let active = null; // { kind, startX, startY, startValue }
  const dragEls = {};

  function start(kind, clientX, clientY) {
    const field = kind === 'terminal' ? 'terminalHeight' : kind === 'sidebar' ? 'sidebarWidth' : 'rightWidth';
    active = { kind, startX: clientX, startY: clientY, startValue: state[field] };
    document.body.classList.add('u-resizing', kind === 'terminal' ? 'u-resizing-y' : 'u-resizing-x');
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    syncAria(kind);
  }

  function onMove(e) {
    if (!active) return;
    e.preventDefault();
    const dx = e.clientX - active.startX;
    const dy = e.clientY - active.startY;
    if (active.kind === 'sidebar') {
      state.sidebarWidth = clamp('sidebar', active.startValue + dx);
    } else if (active.kind === 'right') {
      state.rightWidth = clamp('right', active.startValue - dx);
    } else if (active.kind === 'terminal') {
      state.terminalHeight = clamp('terminal', active.startValue + dy);
    }
    apply();
    syncAria(active.kind);
  }

  function onUp() {
    if (!active) return;
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    document.body.classList.remove('u-resizing', 'u-resizing-x', 'u-resizing-y');
    save(KEYS[active.kind], active.kind === 'terminal' ? state.terminalHeight : (active.kind === 'sidebar' ? state.sidebarWidth : state.rightWidth));
    active = null;
  }

  function syncAria(kind) {
    const handle = dragEls[kind];
    if (!handle) return;
    const value = kind === 'terminal' ? state.terminalHeight : kind === 'sidebar' ? state.sidebarWidth : state.rightWidth;
    handle.setAttribute('aria-valuenow', String(value));
  }

  function addHandle(container, kind, axis = 'x') {
    const handle = document.createElement('div');
    handle.className = `u-resize-handle u-resize-${kind}`;
    handle.setAttribute('aria-label', `Resize ${kind}`);
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-valuenow', String(kind === 'terminal' ? state.terminalHeight : (kind === 'sidebar' ? state.sidebarWidth : state.rightWidth)));
    container.appendChild(handle);

    let pressed = false;
    handle.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      pressed = true;
      start(kind, e.clientX, e.clientY);
    });
    handle.tabIndex = 0;
    // Keyboard resizing uses the handle's own axis, not whichever drag was
    // last active (which may be null).
    handle.addEventListener('keydown', (e) => {
      const keys = axis === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
      if (!keys.includes(e.key)) return;
      e.preventDefault();
      const forward = e.key === 'ArrowRight' || e.key === 'ArrowDown';
      const step = forward ? 8 : -8;
      if (kind === 'terminal') state.terminalHeight = clamp('terminal', state.terminalHeight + step);
      else if (kind === 'sidebar') state.sidebarWidth = clamp('sidebar', state.sidebarWidth + step);
      else state.rightWidth = clamp('right', state.rightWidth - step);
      apply();
      syncAria(kind);
      save(KEYS[kind], kind === 'terminal' ? state.terminalHeight : kind === 'sidebar' ? state.sidebarWidth : state.rightWidth);
    });
    handle.addEventListener('dblclick', (e) => {
      e.preventDefault();
      if (kind === 'terminal') state.terminalHeight = DEFAULT.terminal;
      else if (kind === 'sidebar') state.sidebarWidth = DEFAULT.sidebar;
      else state.rightWidth = DEFAULT.right;
      apply();
      syncAria(kind);
      save(KEYS[kind], kind === 'terminal' ? state.terminalHeight : kind === 'sidebar' ? state.sidebarWidth : state.rightWidth);
    });

    // expose for cleanup/testing
    dragEls[kind] = handle;
    return handle;
  }

  function init() {
    if (window.__ultronPanelResizeInit) return;
    window.__ultronPanelResizeInit = true;
    load();
    const sidebar = $('#u-sidebar');
    const right = $('#u-right-panel');
    const terminal = $('#u-terminal-panel');
    if (sidebar) addHandle(sidebar, 'sidebar', 'x');
    if (right) addHandle(right, 'right', 'x');
    if (terminal) addHandle(terminal, 'terminal', 'y');

    // terminal height via CSS variable already applied; wire terminal panel resize
    const tp = $('#u-terminal-panel');
    if (tp) {
      tp.style.minHeight = state.terminalHeight + 'px';
    }

    window.UltronPanelResize = {
      init,
      state,
      setSidebarWidth: (v) => { state.sidebarWidth = clamp('sidebar', v); apply(); syncAria('sidebar'); save(KEYS.sidebar, state.sidebarWidth); },
      setRightWidth: (v) => { state.rightWidth = clamp('right', v); apply(); syncAria('right'); save(KEYS.right, state.rightWidth); },
      setTerminalHeight: (v) => { state.terminalHeight = clamp('terminal', v); apply(); syncAria('terminal'); save(KEYS.terminal, state.terminalHeight); },
    };
  }

  if (typeof document !== 'undefined' && document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else if (typeof document !== 'undefined') {
    init();
  }
})();
