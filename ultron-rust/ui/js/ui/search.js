'use strict';
// Ultron — search palette (Ctrl+K).
//
// One palette for every navigable thing: commands, artifacts, chats from the
// Chat view, sessions from the Code view, projects, tasks and scheduled work.
// Renderer calls window.UltronSearch.open({ onPick }) and the module renders
// its own modal UI. Selection results are returned through onPick.

(function () {
  let modal = null;
  let list = null;
  let input = null;
  let countEl = null;
  let activeCat = 'all';
  let index = 0;
  let pool = [];       // currently displayed items
  let data = { actions: [], chats: [], sessions: [], projects: [], artifacts: [] };
  let onPick = null;
  let visible = false;

  function $ (sel, root = document) { return root.querySelector(sel); }
  function $$ (sel, root = document) { return [...root.querySelectorAll(sel)]; }
  function esc(t) { return String(t == null ? '' : t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

  // The renderer installs window.UltronI18n before any palette is opened.
  function tr(key, fallback, vars) {
    const i = window.UltronI18n;
    return i ? i.t(key, fallback, vars) : (fallback != null ? fallback : key);
  }

  /* Order mirrors the chips: the two file/work lists sit first, then chats and
   * code sessions as separate destinations. */
  const CATEGORIES = [
    { key: 'all', labelKey: 'ui.catAll', label: 'All' },
    { key: 'artifacts', labelKey: 'ui.catArtifacts', label: 'Artifacts' },
    { key: 'chats', labelKey: 'ui.catChats', label: 'Chats' },
    { key: 'projects', labelKey: 'ui.catProjects', label: 'Projects' },
    { key: 'sessions', labelKey: 'ui.catSessions', label: 'Sessions' },
    { key: 'tasks', labelKey: 'ui.catTasks', label: 'Tasks' },
    { key: 'scheduled', labelKey: 'ui.catScheduled', label: 'Scheduled' },
  ];

  /* Long file paths and chat titles would otherwise blow the row out. */
  const LABEL_LIMIT = 64;
  const HINT_LIMIT = 86;
  function clip(text, limit) {
    const value = String(text == null ? '' : text);
    if (value.length <= limit) return value;
    return `${value.slice(0, Math.max(1, limit - 1))}…`;
  }

  const ACTIONS = [
    { labelKey: 'ui.newSession', label: 'New session', value: 'new-session', hintKey: 'ui.startFreshChat', hint: 'Start a fresh chat', kind: 'action' },
    { labelKey: 'ui.settingsEllipsis', label: 'Settings...', value: 'settings', hintKey: 'ui.openSettingsHint', hint: 'Open Ultron settings', kind: 'action' },
    { labelKey: 'ui.appearanceEllipsis', label: 'Appearance...', value: 'appearance', hintKey: 'ui.colorSchemeLayout', hint: 'Color scheme and layout', kind: 'action' },
    { labelKey: 'ui.usageEllipsis', label: 'Usage...', value: 'usage', hintKey: 'ui.tokenUsageDashboard', hint: 'Token usage dashboard', kind: 'action' },
    { labelKey: 'ui.incognito', label: 'Incognito chat', value: 'incognito', hintKey: 'ui.incognitoHint', hint: 'Start a private, unrecorded chat', kind: 'action' },
    { labelKey: 'ui.exportChat', label: 'Export chat', value: 'export', hintKey: 'ui.exportFormats', hint: 'Export as Markdown, JSON or HTML', kind: 'action' },
    { labelKey: 'ui.checkpointsEllipsis', label: 'Checkpoints...', value: 'checkpoints', hintKey: 'ui.restoreSnapshot', hint: 'Restore files from a snapshot', kind: 'action' },
    { labelKey: 'ui.worktreesEllipsis', label: 'Worktrees...', value: 'worktrees', hintKey: 'ui.worktreesHint', hint: 'List or create git worktrees', kind: 'action' },
    { labelKey: 'ui.diagnostics', label: 'Diagnostics', value: 'diagnose', hintKey: 'ui.diagnosticsHint', hint: 'Check the project for problems', kind: 'action' },
    { labelKey: 'ui.runSelfCheck', label: 'Run self-check', value: 'selfcheck', hintKey: 'ui.selfCheckHint', hint: 'Test all feature modules', kind: 'action' },
  ];

  /* Translate an action row while keeping the English fallback for the first
   * paint (before the dictionary is applied). */
  function localizeAction(action) {
    return {
      ...action,
      label: tr(action.labelKey, action.label),
      hint: action.hintKey ? tr(action.hintKey, action.hint) : action.hint,
    };
  }

  function actionsList() {
    return ACTIONS.map(localizeAction);
  }

  /* Human label for an item kind, shown at the right of each row. */
  const KIND_KEYS = {
    action: ['ui.kindAction', 'action'],
    chat: ['ui.kindChat', 'chat'],
    session: ['ui.kindSession', 'session'],
    project: ['ui.kindProject', 'project'],
    artifact: ['ui.kindArtifact', 'artifact'],
  };

  function kindLabel(kind) {
    const entry = KIND_KEYS[kind];
    return entry ? tr(entry[0], entry[1]) : tr('ui.kindAction', 'action');
  }

  function kindIcon(kind) {
    const open = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
    if (kind === 'chat') return `${open}<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8Z"/></svg>`;
    if (kind === 'session') return `${open}<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>`;
    if (kind === 'project') return `${open}<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>`;
    if (kind === 'artifact') return `${open}<path d="M6 3h7l5 5v13H6z"/><path d="M13 3v5h5M9 13h6M9 17h6"/></svg>`;
    if (kind === 'task') return `${open}<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/></svg>`;
    if (kind === 'scheduled') return `${open}<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>`;
    return `${open}<path d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z"/></svg>`;
  }

  function build() {
    if (modal) return modal;
    modal = document.createElement('div');
    modal.className = 'u-search-palette modal-backdrop';
    modal.innerHTML = `
      <div class="modal u-search-modal" role="dialog" aria-modal="true" aria-label="${esc(tr('ui.searchPalette', 'Search palette'))}">
        <div class="u-search-header">
          <span class="u-search-glyph" aria-hidden="true">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/></svg>
          </span>
          <input type="text" class="u-search-input" placeholder="${esc(tr('ui.searchPlaceholder', 'Search artifacts, chats, projects...'))}" autocomplete="off" autocorrect="off" autocapitalize="none" />
          <button type="button" class="u-search-close" title="${esc(tr('ui.close', 'Close'))}">×</button>
        </div>
        <div class="u-search-categories" role="tablist">
          ${CATEGORIES.map((c) => `<button type="button" class="u-search-cat${c.key === 'all' ? ' active' : ''}" data-cat="${esc(c.key)}" role="tab">${esc(tr(c.labelKey, c.label))}</button>`).join('')}
        </div>
        <div class="u-search-list" id="u-search-list" role="listbox"></div>
        <div class="u-search-footer">
          <span class="u-search-count" id="u-search-count">${esc(tr('ui.nResults', '{n} results', { n: 0 }))}</span>
          <span class="u-search-keys"><kbd>↑</kbd><kbd>↓</kbd> ${esc(tr('ui.navigate', 'navigate'))} <kbd>↵</kbd> ${esc(tr('ui.open', 'open'))} <kbd>esc</kbd> ${esc(tr('ui.closeWord', 'close'))}</span>
        </div>
      </div>`;
    document.body.appendChild(modal);
    input = $('.u-search-input', modal);
    list = $('#u-search-list', modal);
    countEl = $('#u-search-count', modal);
    $('.u-search-close', modal).addEventListener('click', () => close());
    $$('.u-search-cat', modal).forEach((cat) => cat.addEventListener('click', () => switchCat(cat.dataset.cat)));
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    input.addEventListener('input', () => render());
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(index); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    list.addEventListener('click', (e) => {
      const node = e.target.closest('[data-i]');
      if (node) choose(Number(node.dataset.i));
    });
    list.addEventListener('mousemove', (e) => {
      const node = e.target.closest('[data-i]');
      if (node) { index = Number(node.dataset.i); highlight(); }
    });
    return modal;
  }

  function switchCat(key) {
    activeCat = key;
    index = 0;
    $$('.u-search-cat', modal).forEach((c) => c.classList.toggle('active', c.dataset.cat === key));
    render();
  }

  function move(delta) {
    if (!pool.length) return;
    index = (index + delta + pool.length) % pool.length;
    highlight();
  }

  function highlight() {
    $$('.u-search-item', list).forEach((node, i) => node.classList.toggle('u-search-item-selected', i === index));
    const active = list.querySelector('.u-search-item-selected');
    if (active) active.scrollIntoView({ block: 'nearest' });
  }

  function choose(i) {
    const item = pool[i];
    if (!item) return;
    // Capture onPick before close(): close() nulls it, and reading the
    // module variable afterwards made every palette pick a silent no-op.
    const pick = onPick;
    close();
    if (pick) pick(item);
  }

  function close() {
    visible = false;
    if (modal) { modal.remove(); }
    modal = null; list = null; input = null; countEl = null;
    pool = []; index = 0; onPick = null;
  }

  async function call(id, action, args) {
    const res = await window.ultron.invoke(id, action, args || {});
    if (!res || res.ok !== true) throw new Error((res && res.error) || `${id}.${action} failed`);
    return res.value;
  }

  /* The three sources are independent, so they load together; the palette can
   * paint actions immediately and fill in the rest when this resolves. */
  async function gather() {
    const actions = actionsList();
    const [sessionResult, settingsResult, globResult] = await Promise.allSettled([
      call('F055', 'listSessions', {}),
      call('F078', 'currentSettings', {}),
      call('F017', 'toolGlob', { pattern: '**/*', limit: 120 }),
    ]);
    let chats = [];
    let sessions = [];
    let projects = [];
    let artifacts = [];
    if (sessionResult.status === 'fulfilled') {
      const res = sessionResult.value;
      const all = Array.isArray(res) ? res : (res && res.sessions) || [];
      const row = (s, kind) => ({ label: s.title || s.id, value: s.id, kind, hint: s.model || (kind === 'session' ? tr('ui.codeSession', 'Code session') : tr('ui.kindChat', 'chat')) });
      // F055 stores the view that wrote the chat. Older files have no tag and
      // are chats, which keeps them out of the Code list.
      chats = all.filter((s) => s.view !== 'code').map((s) => row(s, 'chat'));
      sessions = all.filter((s) => s.view === 'code').map((s) => row(s, 'session'));
    }
    if (settingsResult.status === 'fulfilled') {
      const settings = settingsResult.value;
      const projs = settings && settings.projects ? settings.projects : [];
      projects = projs.map((p) => ({
        label: p.name, value: p.id, kind: 'project', hint: tr('ui.nChats', '{n} chats', { n: (p.sessions || []).length }),
      }));
    }
    if (globResult.status === 'fulfilled') {
      const glob = globResult.value;
      artifacts = ((glob && glob.files) || []).slice(0, 60).map((f) => ({
        label: f.rel, value: f.rel, kind: 'artifact', hint: tr('ui.nKb', '{n} KB', { n: Math.round((f.size || 0) / 1024) }),
      }));
    }
    return { actions, chats, sessions, projects, artifacts };
  }

  function seedData() {
    return { actions: actionsList(), chats: [], sessions: [], projects: [], artifacts: [] };
  }

  /* The palette is a quick jump box, so it opens on cached rows and refreshes
   * behind the user instead of blocking the first paint on three IPC reads. */
  const CACHE_TTL = 8000;
  let cachedData = null;
  let cachedAt = 0;
  let loading = null;

  function refresh(force = false) {
    if (!force && cachedData && Date.now() - cachedAt < CACHE_TTL) return Promise.resolve(cachedData);
    if (loading) return loading;
    loading = gather()
      .then((next) => {
        cachedData = next;
        cachedAt = Date.now();
        return next;
      })
      .catch(() => cachedData || seedData())
      .finally(() => { loading = null; });
    return loading;
  }

  function invalidate() {
    cachedAt = 0;
  }

  function sourceFor(cat) {
    if (cat === 'chats') return data.chats;
    if (cat === 'sessions') return data.sessions;
    if (cat === 'projects') return data.projects;
    if (cat === 'artifacts') return data.artifacts;
    if (cat === 'tasks' || cat === 'scheduled') return [];
    return [...data.actions, ...data.artifacts, ...data.chats, ...data.projects, ...data.sessions];
  }

  function render() {
    if (!list) return;
    const q = String(input.value || '').trim().toLowerCase();
    let source = sourceFor(activeCat);
    if (q) source = source.filter((it) => String(it.label || '').toLowerCase().includes(q) || String(it.hint || '').toLowerCase().includes(q));
    pool = source;
    if (index >= pool.length) index = 0;
    if (countEl) countEl.textContent = tr('ui.nResults', '{n} results', { n: pool.length });
    if (!pool.length) {
      list.innerHTML = `<div class="u-search-empty"><strong>${esc(tr('ui.searchNoResults', 'No results'))}</strong><span>${q ? esc(tr('ui.searchNoMatch', 'Nothing matches “{q}”.', { q: clip(q, 40) })) : esc(tr('ui.searchEmptyCat', 'Nothing in this category yet.'))}</span></div>`;
      return;
    }
    list.innerHTML = pool.map((it, i) => `<div role="option" data-i="${i}" class="u-search-item${i === index ? ' u-search-item-selected' : ''}">
      <span class="u-search-item-icon u-search-icon-${esc(it.kind || 'action')}">${kindIcon(it.kind)}</span>
      <div class="u-search-item-copy">
        <div class="u-search-item-main"><strong title="${esc(it.label)}">${esc(clip(it.label, LABEL_LIMIT))}</strong><span class="u-search-item-kind">${esc(kindLabel(it.kind))}</span></div>
        <div class="u-search-item-hint" title="${esc(it.hint || '')}">${esc(clip(it.hint, HINT_LIMIT))}</div>
      </div>
    </div>`).join('');
    if (visible) {
      const active = list.querySelector('.u-search-item-selected');
      if (active) active.scrollIntoView({ block: 'nearest' });
    }
  }

  function open(opts = {}) {
    if (visible) return;
    onPick = opts.onPick || (() => {});
    data = cachedData || seedData();
    build();
    modal.hidden = false;
    visible = true;
    input.focus();
    render();
    stateOpen(true);
    // Paint first, then swap in fresh sessions/projects/artifacts if they
    // changed while the palette was closed.
    refresh().then((next) => {
      if (!visible || !next) return;
      data = next;
      render();
    }).catch(() => {});
  }

  function stateOpen(v) {
    try {
      if (window.__ultronSearchState) window.__ultronSearchState.open = v;
    } catch {}
  }

  window.UltronSearch = {
    open,
    close,
    isOpen: () => visible,
    // Warm the cache after boot so the first Ctrl+K is instant.
    prewarm: () => refresh().catch(() => {}),
    invalidate,
  };
})();
