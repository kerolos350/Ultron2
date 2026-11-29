'use strict';
// Ultron — built-in browser (shell code).
//
// Browser lives inside the right dock as an iframe, with per-tab history.
// A main-process IPC (`ultron:browser`) opens floating BrowserWindows and
// optional DevTools. Panel-level fullscreen uses a CSS state; split toggles
// right-panel width.
//
// Renderer calls window.ultron.invoke('UltronBrowser', action, args).
//
// Floating-window / DevOps IPC is handled in main.js (ultron:browser) and
// exposed through preload.js (ultron.browser.*).

(function () {
  const state = {
    tabs: [],
    active: null,
    docked: true,
    floatingWin: null,
    fullscreen: false,
  };

  function $ (sel, root = document) { return root.querySelector(sel); }
  function $$ (sel, root = document) { return [...root.querySelectorAll(sel)]; }
  function esc(t) { return String(t == null ? '' : t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

  function api() { return window.ultron; }

  // Inside Electron a <webview> is a real guest page, so sites that send
  // X-Frame-Options/CSP (google.com, GitHub, most of the web) still load. The
  // web build keeps the iframe fallback.
  function useWebview() { return /Electron/i.test(navigator.userAgent); }
  function viewEl() {
    const el = $('#u-browser-iframe');
    return el && el.tagName === 'WEBVIEW' ? el : null;
  }
  function persistSoon() {
    clearTimeout(persistSoon.timer);
    persistSoon.timer = setTimeout(() => { persist(); }, 250);
  }

  function render() {
    const body = $('#u-right-body');
    if (!body) return;
    if (state.fullscreen) {
      $('#ultron-shell').setAttribute('data-browser-fullscreen', 'true');
    } else {
      $('#ultron-shell').removeAttribute('data-browser-fullscreen');
    }
    const tabsHtml = state.tabs.map((t, i) =>
      `<button type="button" class="u-browser-tab${i === state.active ? ' active' : ''}" data-tab="${i}"><span class="u-browser-tab-label">${esc(t.title || t.url)}</span> <span class="u-browser-tab-close" data-close="${i}">×</span></button>`).join('');
    const navDisabled = state.active == null;
    body.innerHTML = `
      <div class="u-browser-chrome">
        <div class="u-browser-tabs">${tabsHtml}</div>
        <div class="u-browser-nav">
          <button type="button" class="u-browser-nav-btn" id="u-browser-back" ${navDisabled ? 'disabled' : ''} title="Back">‹</button>
          <button type="button" class="u-browser-nav-btn" id="u-browser-forward" ${navDisabled ? 'disabled' : ''} title="Forward">›</button>
          <button type="button" class="u-browser-nav-btn" id="u-browser-reload" ${navDisabled ? 'disabled' : ''} title="Reload">↻</button>
          <button type="button" class="u-browser-nav-btn" id="u-browser-newtab" title="New tab">+</button>
          <button type="button" class="u-browser-nav-btn" id="u-browser-preview" title="Preview a local file or URL">▣</button>
          <input type="text" class="u-browser-url" id="u-browser-url" placeholder="Enter a URL or local path" ${navDisabled ? 'disabled' : ''} />
          <button type="button" class="u-browser-nav-btn" id="u-browser-go" title="Go">Go</button>
          <div class="u-browser-actions">
            <button type="button" class="u-browser-nav-btn" id="u-browser-inspect" ${navDisabled ? 'disabled' : ''} title="Inspect page (DevTools)">🔍</button>
            <button type="button" class="u-browser-nav-btn" id="u-browser-float" title="Float window">⤢</button>
            <button type="button" class="u-browser-nav-btn" id="u-browser-split" title="Split / dock">${state.docked ? '⊞' : '⊟'}</button>
            <button type="button" class="u-browser-nav-btn" id="u-browser-fullscreen" title="Full screen (panel)">⛶</button>
            <button type="button" class="u-browser-nav-btn" id="u-browser-close" title="Close browser">✕</button>
          </div>
        </div>
      </div>
      <div class="u-browser-view">
        ${state.fullscreen ? '<button type="button" class="u-browser-exit-fullscreen" id="u-browser-exit-fullscreen" title="Exit full screen (Esc)">✕ Exit full screen</button>' : ''}
        ${state.active == null || !state.tabs[state.active].url
          ? '<div class="u-browser-empty">Enter a URL to start browsing, or preview a local file with ▣.<br /><span class="u-browser-empty-hint">Local files render in a sandboxed preview.</span></div>'
          : useWebview()
            ? `<webview class="u-browser-iframe" id="u-browser-iframe" src="${esc(state.tabs[state.active].url)}" allowpopups></webview>`
            : `<iframe class="u-browser-iframe" id="u-browser-iframe" src="${esc(state.tabs[state.active].url)}" referrerpolicy="no-referrer" sandbox="allow-same-origin allow-scripts allow-popups allow-forms"></iframe>`}
      </div>`;
    bind();
  }

  function bind() {
    $$('.u-browser-tab').forEach((tab) => {
      tab.addEventListener('click', () => { activate(Number(tab.dataset.tab)); });
      const close = tab.querySelector('[data-close]');
      if (close) close.addEventListener('click', (e) => { e.stopPropagation(); closeTab(Number(close.dataset.close)); });
    });
    $('#u-browser-back')?.addEventListener('click', () => navigate('back'));
    $('#u-browser-forward')?.addEventListener('click', () => navigate('forward'));
    $('#u-browser-reload')?.addEventListener('click', () => navigate('reload'));
    $('#u-browser-newtab')?.addEventListener('click', () => addTab());
    $('#u-browser-preview')?.addEventListener('click', () => {
      if (window.UltronPreview) window.UltronPreview.openForm();
    });
    $('#u-browser-go')?.addEventListener('click', () => goUrl());
    $('#u-browser-url')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); goUrl(); } });
    $('#u-browser-inspect')?.addEventListener('click', () => inspect());
    $('#u-browser-float')?.addEventListener('click', () => toggleFloat());
    $('#u-browser-split')?.addEventListener('click', () => toggleSplit());
    $('#u-browser-fullscreen')?.addEventListener('click', () => toggleFullscreen());
    $('#u-browser-close')?.addEventListener('click', () => closeBrowser());
    $('#u-browser-exit-fullscreen')?.addEventListener('click', () => toggleFullscreen());
    const view = viewEl();
    if (view) {
      view.addEventListener('did-navigate', (event) => syncTab({ url: event.url }));
      view.addEventListener('did-navigate-in-page', (event) => syncTab({ url: event.url }));
      view.addEventListener('page-title-updated', (event) => syncTab({ title: event.title }));
      view.addEventListener('did-fail-load', (event) => {
        // -3 is ERR_ABORTED (a navigation superseded another); stay quiet.
        if (event.errorCode !== -3 && event.errorCode !== 0) toast(`Could not load ${event.validatedURL || 'page'} (${event.errorCode})`, 'error');
      });
    }
  }

  /* Keep the tab state in step with the guest page without re-rendering:
   * re-rendering would recreate the webview and reload the site. */
  function syncTab(patch) {
    const tab = state.active == null ? null : state.tabs[state.active];
    if (!tab) return;
    if (patch.url && patch.url !== tab.url) {
      tab.url = patch.url;
      if (tab.history[tab.historyIndex] !== patch.url) tab.history.push(patch.url);
      tab.historyIndex = tab.history.length - 1;
      const input = $('#u-browser-url');
      if (input) input.value = patch.url;
    }
    if (patch.title) {
      tab.title = patch.title;
      const label = $('.u-browser-tab.active .u-browser-tab-label');
      if (label) label.textContent = patch.title;
    }
    persistSoon();
  }

  async function activate(i) {
    if (i < 0 || i >= state.tabs.length) return;
    state.active = i;
    await persist();
    render();
    focusUrl();
  }

  function focusUrl() {
    const input = $('#u-browser-url');
    if (input && !input.disabled) input.focus();
  }

  async function addTab(url = '') {
    const tab = { id: 'tab-' + Date.now(), url, title: url || 'New tab', favicon: null, history: url ? [url] : [], historyIndex: 0 };
    state.tabs.push(tab);
    state.active = state.tabs.length - 1;
    await persist();
    render();
    focusUrl();
    return tab;
  }

  async function closeTab(i) {
    if (state.tabs.length <= 1 && i === state.active) return toast('Keep at least one tab');
    state.tabs.splice(i, 1);
    if (state.active >= state.tabs.length) state.active = state.tabs.length - 1;
    if (state.active < 0) state.active = null;
    await persist();
    render();
  }

  async function navigate(action) {
    const tab = state.active == null ? null : state.tabs[state.active];
    if (!tab) return;
    const view = viewEl();
    const iframe = $('#u-browser-iframe');
    if (view) {
      // The guest owns its own session history; use its navigation methods.
      if (action === 'reload') view.reload();
      else if (action === 'back' && view.canGoBack && view.canGoBack()) view.goBack();
      else if (action === 'forward' && view.canGoForward && view.canGoForward()) view.goForward();
      await persist();
      return;
    }
    if (action === 'reload') {
      if (iframe) iframe.src = iframe.src;
      else { tab.historyIndex = tab.history.length - 1; tab.url = tab.history[tab.historyIndex]; render(); }
    } else if (action === 'back' && tab.historyIndex > 0) {
      tab.historyIndex--;
      tab.url = tab.history[tab.historyIndex];
      if (iframe) iframe.src = tab.url;
      else render();
    } else if (action === 'forward' && tab.historyIndex < tab.history.length - 1) {
      tab.historyIndex++;
      tab.url = tab.history[tab.historyIndex];
      if (iframe) iframe.src = tab.url;
      else render();
    }
    await persist();
  }

  async function goUrl() {
    const input = $('#u-browser-url');
    if (!input) return;
    let url = input.value.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    input.value = url;
    const tab = state.active == null ? await addTab(url) : state.tabs[state.active];
    tab.url = url;
    tab.title = url;
    if (!tab.history.includes(url)) tab.history.push(url);
    tab.historyIndex = tab.history.length - 1;
    await persist();
    const view = viewEl();
    if (view) {
      // Navigate the existing guest instead of rebuilding it, so the page
      // keeps its session and back/forward history. ERR_ABORTED (-3) simply
      // means a newer navigation won.
      Promise.resolve(view.loadURL(url)).catch(() => {});
      focusUrl();
      return;
    }
    render();
    focusUrl();
  }

  async function inspect() {
    const tab = state.active == null ? null : state.tabs[state.active];
    if (!tab) return;
    try {
      await api().browser.inspect({ url: tab.url });
      toast('DevTools opened');
    } catch (e) {
      toast('DevTools unavailable: ' + e.message);
    }
  }

  async function toggleFloat() {
    const tab = state.active == null ? null : state.tabs[state.active];
    if (!tab) return;
    try {
      await api().browser.float({ url: tab.url });
      toast('Browser floated');
    } catch (e) {
      toast('Float failed: ' + e.message);
    }
  }

  function toggleSplit() {
    state.docked = !state.docked;
    const shell = $('#ultron-shell');
    if (!shell) return;
    if (state.docked) shell.removeAttribute('data-browser-split');
    else shell.setAttribute('data-browser-split', 'true');
    persist();
    render();
  }

  /* Esc leaves panel fullscreen even when the floating button is covered by a
   * page. The guest consumes keys once focused, hence the visible button. */
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.fullscreen) {
      event.preventDefault();
      toggleFullscreen();
    }
  });

  function toggleFullscreen() {
    state.fullscreen = !state.fullscreen;
    const shell = $('#ultron-shell');
    if (shell) shell.classList.toggle('u-browser-fullscreen', state.fullscreen);
    persist();
    render();
  }

  async function closeBrowser() {
    const view = viewEl();
    if (view && typeof view.stop === 'function') view.stop();
    state.tabs = [];
    state.active = null;
    await persist();
    render();
  }

  async function persist() {
    try { await api().invoke('F078', 'saveSetting', { key: 'ul:browser:tabs', value: JSON.stringify(state.tabs) }); } catch {}
    try { await api().invoke('F078', 'saveSetting', { key: 'ul:browser:active', value: state.active }); } catch {}
    try { await api().invoke('F078', 'saveSetting', { key: 'ul:browser:fullscreen', value: state.fullscreen }); } catch {}
  }

  async function load() {
    try {
      const t = await api().invoke('F078', 'readSetting', { key: 'ul:browser:tabs' });
      const val = t && t.ok && t.value ? t.value.value : null;
      if (val) {
        // Discard the old seeded placeholder tab so the dock starts empty.
        state.tabs = JSON.parse(val).filter((tab) => tab && tab.url && tab.url !== 'https://example.com');
      }
    } catch {}
    try {
      const a = await api().invoke('F078', 'readSetting', { key: 'ul:browser:active' });
      const val = a && a.ok && a.value ? a.value.value : null;
      if (val != null) state.active = Number(val);
    } catch {}
    try {
      const f = await api().invoke('F078', 'readSetting', { key: 'ul:browser:fullscreen' });
      const val = f && f.ok && f.value ? f.value.value : null;
      if (val != null) state.fullscreen = val === true || val === 'true';
    } catch {}
    // Start with no tabs (an empty dock) rather than a placeholder page.
    if (state.active == null || state.active >= state.tabs.length) state.active = state.tabs.length ? 0 : null;
  }

  async function open(url) {
    const target = String(url || '').trim();
    if (!target) return null;
    // Reuse a tab that already shows the page, otherwise add one. The old code
    // pointed the active tab at the URL and then looked the tab up by URL,
    // which left the panel with no active tab at all.
    let tab = state.tabs.find((t) => t.url === target);
    if (!tab) {
      tab = { id: 'tab-' + Date.now(), url: target, title: target, favicon: null, history: [target], historyIndex: 0 };
      state.tabs.push(tab);
    } else {
      if (!tab.history.includes(target)) tab.history.push(target);
      tab.historyIndex = tab.history.length - 1;
      tab.title = target;
    }
    state.active = state.tabs.indexOf(tab);
    await persist();
    render();
    return tab;
  }

  window.UltronBrowser = {
    render,
    load,
    open,
    addTab,
    activate,
    closeTab,
    navigate,
    goUrl,
    inspect,
    toggleFloat,
    toggleSplit,
    toggleFullscreen,
    closeBrowser,
    getState: () => ({ ...state }),
  };
})();
