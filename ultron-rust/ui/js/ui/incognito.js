'use strict';
// Ultron — incognito mode (shell code).
//
// Incognito reuses the normal chat shell: the same transcript, composer and
// model picker, with privacy enforced by the renderer (skip F071 prompt
// history, skip F055 session persistence and skip the memory preamble). This
// module only owns the visual state — the banner and the `data-incognito`
// attribute — so incognito behaves exactly like a normal chat.
//
// Renderer integrates via window.ultron.invoke('UltronIncognito', action, args),
// which dispatches to window.UltronIncognito.{enter,exit,isActive}.

(function () {
  const state = {
    active: false,
    sessionId: null,
    model: 'ultron-local',
    models: [],
  };

  function $ (sel, root = document) { return root.querySelector(sel); }

  function enter(options = {}) {
    if (state.active) return { status: 'ok', already: true };
    state.model = String(options.model || 'ultron-local');
    state.active = true;
    state.sessionId = `incognito-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const shell = $('#ultron-shell');
    if (shell) {
      shell.setAttribute('data-incognito', 'true');
      shell.classList.add('incognito');
    }
    const welcome = $('#u-welcome');
    if (welcome) welcome.hidden = true;

    renderBanner();
    toast('Incognito session started — nothing is saved');
    return { status: 'ok', sessionId: state.sessionId };
  }

  function exit() {
    if (!state.active) return { status: 'ok', already: false };
    state.active = false;
    const shell = $('#ultron-shell');
    if (shell) {
      shell.removeAttribute('data-incognito');
      shell.classList.remove('incognito');
    }
    const banner = $('#u-incognito-banner');
    if (banner) banner.remove();
    toast('Incognito session ended');
    return { status: 'ok' };
  }

  function isActive() {
    return state.active;
  }

  /* Called by the renderer when the topbar/composer model picker changes. */
  function setModel(model) {
    state.model = String(model || state.model);
    const label = $('#u-incognito-model-label');
    if (label) label.textContent = labelFor(state.model);
  }

  /* Called by the renderer after entering incognito and whenever the catalogue
   * refreshes, so the banner picker mirrors the normal chat model chooser. */
  function setModels(models, current) {
    state.models = Array.isArray(models) ? models : [];
    if (current) state.model = String(current);
    const label = $('#u-incognito-model-label');
    if (label) label.textContent = labelFor(state.model);
  }

  function labelFor(model) {
    const found = (state.models || []).find((entry) => entry.id === model);
    return (found && (found.label || found.id)) || model || 'ultron-local';
  }

  /* A slim banner above the transcript. It lives outside #u-messages so
   * re-rendering the timeline never wipes it. The rest of the shell — sidebar,
   * topbar, composer and model picker — stays exactly like a normal chat. */
  function renderBanner() {
    if ($('#u-incognito-banner')) return;
    const view = $('#u-chat-view');
    if (!view) return;
    const banner = document.createElement('div');
    banner.className = 'u-incognito-banner';
    banner.id = 'u-incognito-banner';
    banner.setAttribute('role', 'status');
    banner.innerHTML = `
      <span class="u-incognito-banner-icon" aria-hidden="true">🕶</span>
      <span class="u-incognito-banner-text">
        <strong>Incognito</strong>
        <span>Not saved to history, memory or search. Messages still go to your provider.</span>
      </span>
      <button type="button" class="u-incognito-model" id="u-incognito-model" title="Choose model" aria-haspopup="menu" aria-expanded="false">
        <span class="u-incognito-model-label" id="u-incognito-model-label"></span>
        <span class="u-incognito-model-chev" aria-hidden="true">⌄</span>
      </button>
      <button type="button" class="u-incognito-exit" id="u-incognito-exit">Exit incognito</button>`;
    view.insertBefore(banner, view.firstChild);
    const picker = $('#u-incognito-model');
    if (picker) {
      picker.addEventListener('click', () => {
        window.dispatchEvent(new CustomEvent('ultron:incognito-model-menu', { detail: { anchor: picker } }));
      });
    }
    setModels(window.__ultronModelOptions || [], state.model);
    const exitButton = $('#u-incognito-exit');
    if (exitButton) {
      exitButton.addEventListener('click', () => {
        window.dispatchEvent(new CustomEvent('ultron:incognito-exit'));
      });
    }
  }

  function toast(message) {
    if (typeof window.toast === 'function' && window.toast !== toast) return window.toast(message);
    const host = $('#u-toast');
    if (host) { host.textContent = message; host.hidden = false; host.className = 'toast info'; clearTimeout(toast.t); toast.t = setTimeout(() => { host.hidden = true; }, 2200); }
  }

  window.UltronIncognito = { enter, exit, isActive, setModel, setModels };
})();
