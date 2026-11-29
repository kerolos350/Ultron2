'use strict';
/* Ultron — renderer.
 * The desktop shell is plain DOM: every panel is driven through window.ultron.invoke()
 * into a feature module, so the UI and the CLI exercise exactly the same code. */

(function () {
  const api = window.ultron || null;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  const state = {
    manifest: [],
    features: new Map(),
    loaded: 0,
    sessionId: `session-${stamp()}`,
    sessionTitle: '',
    messages: [],
    timeline: [],
    running: false,
    runToken: 0,
    turnId: null,
    attachments: [],
    model: 'ultron-local',
    /* F100 chat auto-compaction settings, loaded at boot. */
    compaction: { enabled: true, maxTokens: 6000, keepRecent: 6, stats: { compactions: 0, savedTokens: 0 } },
    /* Per-chat model memory: each session id remembers the model it used, and
     * `lastModel` is the default handed to brand-new chats. */
    sessionModels: {},
    /* Per-session workspace overrides. A project session falls back to its
     * project folder; an override lets one Code session point somewhere else. */
    sessionFolders: {},
    /* Shortcut map loaded from F053; the keydown handler resolves through it. */
    keybindings: {},
    keyActions: [],
    keybindingsLoaded: false,
    lastModel: '',
    modelInitialized: false,
    mode: 'ask',
    agent: 'build',
    theme: 'dark',
    slash: { open: false, index: 0, matches: [] },
    mention: { open: false, index: 0, matches: [], start: -1, query: '' },
    skillsCache: { at: 0, list: [] },
    /* Last marketplace browse result for the Customize → Plugins/Skills pane. */
    marketplaceView: null,
    shellMode: false,
    terminal: { id: null, since: 0, timer: null, open: false },
    panel: 'changes',
    panelOpen: false,
    /* Git side panel: one snapshot per open/refresh, plus the diff the user is
     * looking at. Kept out of settings — it is view state, not a preference. */
    git: { loading: false, data: null, error: '', selected: '', diff: null },
    /* The bell has its own drawer; it never shares the Changes/Browser dock. */
    notificationsOpen: false,
    browserMode: '',
    preview: null,
    historyIndex: -1,
    root: '',
    workspaceFolder: '',
    modelOptions: [],
    /* Claude-style shell. Chat is always the startup view; Customize is a
     * per-view overlay so opening it never replaces chat or code. Chat and Code
     * keep independent live sessions in `viewSessions`; only configuration and
     * project context are shared. */
    view: 'chat',
    viewSessions: { chat: '', code: '' },
    sessionView: 'chat',
    viewRestoreToken: 0,
    /* Composer + menu toggles: both default on and persist in settings. */
    webSearchEnabled: true,
    memoryEnabled: true,
    customizeOpen: { chat: false, code: false },
    customizeScroll: { chat: 0, code: 0 },
    /* Active category in the two-pane Customize screen, per view. */
    customizeTab: { chat: 'mcp', code: 'mcp' },
    sessions: [],
    designSystems: [],
    sessionQuery: '',
    pinned: [],
    projects: [],
    groups: [],
    routines: [],
    /* Ids ticked in the Routines list; kept out of settings on purpose. */
    routineSelection: [],
    /* Ids ticked in the Projects library and the Customize grids. */
    projectsLibrarySelection: [],
    customizeSelection: { chat: [], code: [] },
    defaultFolder: '',
    chatCollapsed: { projects: false, pinned: false, tasks: false },
    sidebarCollapsed: { projects: false, groups: false, recents: false },
    recentsSort: 'recent',
    /* Recents filter/sort menu (Type / Status / Last activity / Group by / Sort by). */
    recentsFilter: { type: 'all', status: 'active', activity: 'all', groupBy: 'none', sortBy: 'recent' },
    toastsEnabled: false,
    /* Interface language from F097. Arabic flips the document to RTL. */
    language: 'en',
    i18n: null,
    /* Spoken language for local dictation (F095), separate from the UI language. */
    voiceLanguage: 'en',
    appearance: {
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
    },
    nav: [],
    navIndex: -1,
    artifact: null,
    artifactFilter: '',
    artifactFiles: [],
    artifactLibrary: [],
    artifactLibrarySelection: [],
    artifactLibraryOpen: false,
    artifactLibraryQuery: '',
    artifactLibrarySort: 'recent',
    artifactLibraryFilter: 'all',
    /* Projects use the same overlay pattern and its own search/sort/filter. */
    projectsLibraryOpen: false,
    designLibraryOpen: false,
    designQuery: '',
    designSort: 'recent',
    designFilter: 'all',
    designSystemBySession: {},
    projectsQuery: '',
    projectsSort: 'recent',
    projectsFilter: 'all',
    profile: { name: 'Ultron', you: '', avatar: '' },
    extendedThinking: true,
    booted: false,
    mobileSidebar: false,
    turnFiles: [],
    incognito: false,
    usageOpen: false,
    searchOpen: false,
    browserPanel: false,
  };

  function stamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  }

  function esc(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function attr(text) {
    return esc(text);
  }

  async function call(id, action, args) {
    if (!api) throw new Error('Ultron desktop bridge is unavailable');
    const res = await api.invoke(id, action, args || {});
    if (!res || res.ok !== true) throw new Error((res && res.error) || `${id}.${action} failed`);
    return res.value;
  }

  async function safe(id, action, args) {
    try {
      return await call(id, action, args);
    } catch (error) {
      console.warn(`[ultron] ${id}.${action}: ${error.message}`);
      return null;
    }
  }

  /* ------------------------------------------------------------------ boot */

  async function boot() {
    hideLegacy();
    installShellButtons();
    bindGlobalEvents();
    bindPanelResizers();
    bindArtifactLibrary();
    bindProjectsLibrary();
    bindDesignLibrary();
    subscribeEvents();
    bootStep('Loading appearance…', 18);
    await loadAppearance();
    applyAppearance();
    applyLanguage();
    await loadVoiceLanguage();
    await loadCompaction();
    await loadProfileIdentity();

    if (!api) {
      bootStep('Desktop bridge unavailable', 70);
      renderBridgeError();
      finishBoot();
      return;
    }

    bootStep('Loading feature modules…', 34);
    const info = await api.manifest().catch(() => null);
    if (info && info.ok) {
      state.manifest = info.value.features || [];
      state.loaded = info.value.loaded || state.manifest.length;
      state.root = info.value.root || '';
      state.manifest.forEach((f) => state.features.set(f.id, f));
    }

    const count = $('#u-feature-count');
    if (count) {
      count.textContent = `${state.loaded}/${state.manifest.length}`;
      count.title = t('ui.loadedExpected', 'Loaded / expected feature modules');
    }
    const banner = $('#u-banner-text');
    const expected = state.manifest.length;
    if (banner) banner.textContent = expected && state.loaded === expected ? t('ui.allReady', 'All features ready') : t('ui.checkingFeatures', 'Checking features...');
    if (expected && state.loaded < expected) {
      setTimeout(() => showAlert({
        kind: 'warning',
        title: `Only ${state.loaded} of ${expected} feature modules loaded`,
        body: 'Some modules did not load. Open the coverage report to see which ones.',
        actions: [{ label: 'View features', action: () => openFeatures() }],
      }), 500);
    }

    bootStep('Restoring theme…', 50);
    await applyThemeFromStore();
    await loadKeybindings();
    applyAppearance();
    bootStep('Restoring chats…', 64);
    await loadUserMemory();
    await refreshModels();
    await refreshSettingsChips();
    await refreshSessions(state.sessionQuery);
    // Groups whose last chat was deleted while the app was closed must not
    // linger as empty headings. Project sections are exempt below.
    await pruneEmptyGroups();
    // A new window can boot directly into a specific saved chat (?session=<id>).
    const requestedSession = new URLSearchParams(window.location.search).get('session');
    if (requestedSession) await loadSession(requestedSession);
    else await newSession({ silent: true });
    await syncWorkspaceRoot();
    renderComposer();
    bindComposer();
    await initShellModules();
    await refreshStatus();
    await refreshTodos();

    bootStep('Arranging the workspace…', 84);
    applyLayout(state.appearance.layout, { initial: true });
    switchView(state.view, { silent: true, push: false });
    // A tab opened as its own window carries ?view=<name>.
    const requestedView = new URLSearchParams(window.location.search).get('view');
    if (requestedView) await applyToolView(requestedView);
    bootStep('Ready', 100);

    await call('F088', 'logStep', { feature: 'UI', status: 'done', message: 'renderer booted with the Claude-style workspace shell' }).catch(() => {});
    state.booted = true;
    // Late chrome (sidebar search fields, tool panes) mounts during boot; one
    // final pass keeps every label in the active language.
    applyLanguage();
    // Scheduled routines start checking once the shell is up; boot-time
    // normalization rolls anything missed while the app was closed forward.
    await normalizeRoutines();
    ensureRoutineScheduler();
    // Warm the search palette index once the shell is idle so Ctrl+K is instant.
    setTimeout(() => {
      if (window.UltronSearch && typeof window.UltronSearch.prewarm === 'function') window.UltronSearch.prewarm();
    }, 1200);
    requestAnimationFrame(() => setTimeout(finishBoot, 120));
  }

  function bootStep(text, percent) {
    if (window.UltronBoot) window.UltronBoot.step(text, percent);
  }

  function finishBoot() {
    if (window.UltronBoot) window.UltronBoot.done();
  }

  function hideLegacy() {
    const legacyIds = ['sidebar', 'session-list', 'new-chat', 'model-picker', 'model-select', 'claude-code-panel', 'claude-status', 'toggle-cc', 'main', 'chat-pane', 'messages', 'prompt-input'];
    for (const id of legacyIds) {
      const el = document.getElementById(id);
      if (el) el.id = `legacy-${id}`;
    }
    const legacy = document.getElementById('app');
    if (legacy) {
      legacy.style.display = 'none';
      legacy.setAttribute('aria-hidden', 'true');
    }
    document.body.dataset.shell = 'ready';
  }

  function installShellButtons() {
    // The shell ships its own topbar buttons in index.html. Only the terminal
    // toggle is injected, for older markup builds that predate it.
    const right = $('.topbar-right');
    if (!right) return;
    if (!$('#u-terminal-toggle')) {
      const term = document.createElement('button');
      term.type = 'button';
      term.className = 'tb-btn';
      term.id = 'u-terminal-toggle';
      term.title = 'Terminal (Ctrl+`)';
      term.textContent = '>_';
      right.insertBefore(term, $('#u-theme'));
    }
  }

  function renderBridgeError() {
    const host = $('#u-messages');
    if (host) {
      host.innerHTML = '<div class="system-note error">The Electron bridge is unavailable. Start the desktop app with <code>npm start</code>.</div>';
    }
  }

  /* --------------------------------------------------------------- theme */

  async function applyThemeFromStore() {
    const res = await safe('F079', 'getTheme', {});
    if (res && res.theme) applyTheme(res);
  }

  function applyTheme(res) {
    state.theme = res.theme || 'dark';
    document.documentElement.dataset.theme = state.theme;
    const shell = $('#ultron-shell');
    if (shell) shell.dataset.theme = state.theme;
    let style = document.getElementById('u-theme-vars');
    if (!style) {
      style = document.createElement('style');
      style.id = 'u-theme-vars';
      document.head.appendChild(style);
    }
    style.textContent = res.css || '';
    applyAppearance();
  }

  async function toggleTheme() {
    const A = window.UltronAppearance;
    const skin = A && A.SKINS[state.appearance.skin] ? A.SKINS[state.appearance.skin] : null;
    const next = skin && skin.mode === 'light' ? 'charcoal' : 'alabaster';
    await setAppearance({ skin: next }, { quiet: true });
    const res = await safe('F079', 'setTheme', { theme: A && A.SKINS[next] ? A.SKINS[next].mode : 'dark' });
    if (res && res.theme) state.theme = res.theme;
    applyAppearance();
    await refreshStatus();
    toast(`Theme: ${next[0].toUpperCase()}${next.slice(1)}`);
  }

  /* ----------------------------------------------------------- appearance */

  const APPEARANCE_KEYS = {
    skin: 'appearanceSkin',
    accent: 'appearanceAccent',
    layout: 'layoutMode',
    density: 'appearanceDensity',
    fontSize: 'appearanceFontSize',
    chatWidth: 'appearanceChatWidth',
    radius: 'appearanceRadius',
    reduceMotion: 'appearanceReduceMotion',
    serif: 'appearanceSerif',
    transitions: 'appearanceTransitions',
  };

  async function loadKeybindings(force) {
    if (state.keybindingsLoaded && !force) return state.keybindings;
    const res = await safe('F053', 'loadKeys', {});
    if (res) {
      state.keybindings = res.keys && typeof res.keys === 'object' ? { ...res.keys } : {};
      state.keyActions = Array.isArray(res.actions) ? res.actions : [];
      state.keybindingsLoaded = true;
    }
    return state.keybindings;
  }

  const DEFAULT_FOLDER_VERSION = 1;

  async function loadAppearance() {
    const settings = (await safe('F078', 'currentSettings', {})) || {};
    state.appearance = {
      skin: settings.appearanceSkin || 'charcoal',
      accent: settings.appearanceAccent || 'terracotta',
      layout: settings.layoutMode || 'sidebar',
      density: settings.appearanceDensity || 'comfortable',
      fontSize: Number(settings.appearanceFontSize) || 0,
      chatWidth: Number(settings.appearanceChatWidth) || 0,
      radius: Number(settings.appearanceRadius) || 0,
      reduceMotion: settings.appearanceReduceMotion === true,
      serif: settings.appearanceSerif !== false,
      transitions: settings.appearanceTransitions !== false,
    };
    state.pinned = Array.isArray(settings.pinnedSessions) ? settings.pinnedSessions.map(String) : [];
    state.projects = Array.isArray(settings.projects) ? settings.projects : [];
    state.groups = Array.isArray(settings.groups) ? settings.groups : [];
    state.routines = Array.isArray(settings.routines) ? settings.routines : [];
    state.designSystems = Array.isArray(settings.designSystems) ? settings.designSystems.map(normalizeDesignSystem) : [];
    // Seed the built-in design systems on first run, and refresh them once when
    // DS_SEED_VERSION moves so an existing install gets the corrected palettes.
    // A system the user deleted is never re-added.
    const dsSeeded = Number(settings.designSystemsSeeded) || 0;
    if (dsSeeded < DS_SEED_VERSION) {
      const index = new Map(state.designSystems.map((system, at) => [system.id, at]));
      let changed = false;
      for (const def of defaultDesignSystems()) {
        const at = index.get(def.id);
        if (at == null) {
          // Only a first-ever seed adds them; a version bump leaves deletions alone.
          if (dsSeeded === 0) { state.designSystems.push(def); changed = true; }
        } else {
          const existing = state.designSystems[at];
          state.designSystems[at] = { ...def, createdAt: existing.createdAt || def.createdAt, updatedAt: existing.updatedAt || def.updatedAt };
          changed = true;
        }
      }
      await persistSetting('designSystemsSeeded', DS_SEED_VERSION);
      if (changed) await persistSetting('designSystems', state.designSystems);
    }
    state.designSystemBySession = settings.designSystemBySession && typeof settings.designSystemBySession === 'object'
      ? settings.designSystemBySession
      : {};
    state.defaultFolder = (settings.defaultFolder && String(settings.defaultFolder)) || '';
    // Installs created before the dedicated workspace default inherited the home
    // folder (or Documents on Windows). Move those onto ~/Ultron /
    // AppData\Ultron once; a folder the user picked explicitly is kept.
    const folderVersion = Number(settings.defaultFolderVersion) || 0;
    // The global default folder is managed by the app itself: the folder a
    // user picks lives on the project or the session, never here. So anything
    // still pointing at a legacy auto folder (the home directory, Documents)
    // is an old install and is moved onto the dedicated Ultron folder again.
    let folderTarget = '';
    try {
      if (window.ultron && typeof window.ultron.defaultFolder === 'function') {
        const res = await window.ultron.defaultFolder();
        if (res && res.ok && res.path) folderTarget = String(res.path);
      }
    } catch {}
    const currentFolder = state.defaultFolder;
    const legacyFolder = Boolean(currentFolder) && Boolean(folderTarget)
      && legacyAutoFolders(folderTarget).some((folder) => sameFolder(folder, currentFolder));
    if (folderVersion < DEFAULT_FOLDER_VERSION || legacyFolder) {
      if (folderTarget && (!currentFolder || legacyFolder)) {
        state.defaultFolder = folderTarget;
        await persistSetting('defaultFolder', folderTarget);
      }
      if (folderVersion < DEFAULT_FOLDER_VERSION) await persistSetting('defaultFolderVersion', DEFAULT_FOLDER_VERSION);
    }
    state.extendedThinking = settings.extendedThinking !== false;
    state.webSearchEnabled = settings.webSearchEnabled !== false;
    state.memoryEnabled = settings.memoryEnabled !== false;
    state.sidebarCollapsed = settings.sidebarCollapsed && typeof settings.sidebarCollapsed === 'object'
      ? { projects: false, groups: false, recents: false, ...settings.sidebarCollapsed }
      : { projects: false, groups: false, recents: false };
    if (typeof settings.recentsSort === 'string') state.recentsSort = settings.recentsSort;
    if (settings.recentsFilter && typeof settings.recentsFilter === 'object') {
      state.recentsFilter = { ...state.recentsFilter, ...settings.recentsFilter };
    }
    state.toastsEnabled = settings.toastsEnabled === true;
    state.sessionModels = settings.sessionModels && typeof settings.sessionModels === 'object'
      ? { ...settings.sessionModels }
      : {};
    state.sessionFolders = settings.sessionFolders && typeof settings.sessionFolders === 'object'
      ? Object.fromEntries(Object.entries(settings.sessionFolders).map(([id, folder]) => [String(id), String(folder || '')]))
      : {};
    state.viewSessions = settings.viewSessions && typeof settings.viewSessions === 'object'
      ? {
        chat: settings.viewSessions.chat ? String(settings.viewSessions.chat) : '',
        code: settings.viewSessions.code ? String(settings.viewSessions.code) : '',
      }
      : { chat: '', code: '' };
    state.lastModel = settings.lastModel ? String(settings.lastModel) : '';
    state.language = typeof settings.language === 'string' ? settings.language : 'en';
    await loadLanguage();
  }

  /* F097 owns the dictionaries; the renderer only applies them. The language
   * list and direction come from the module so the shell never hardcodes a
   * locale table. */
  async function loadLanguage() {
    const res = await safe('F097', 'status', { lang: state.language });
    if (res && res.status === 'ok') {
      state.i18n = res;
      state.language = res.lang || state.language;
      // The splash screen paints before the renderer can query settings, so
      // cache the choice for boot.js to translate it on the next start.
      try { window.localStorage.setItem('ultron:language', state.language); } catch {}
    }
  }

  async function loadVoiceLanguage() {
    const res = await safe('F095', 'status', {});
    if (res && res.status === 'ok') state.voiceLanguage = res.language || 'en';
  }

  async function loadCompaction() {
    const res = await safe('F100', 'status', {});
    if (res && res.status === 'ok') {
      state.compaction = {
        enabled: res.enabled !== false,
        maxTokens: Number(res.maxTokens) || 6000,
        keepRecent: Number(res.keepRecent) || 6,
        stats: res.stats || { compactions: 0, lastSaved: 0 },
      };
    }
  }

  function t(key, fallback, vars) {
    let text = (state.i18n && state.i18n.dictionary && state.i18n.dictionary[key] != null)
      ? state.i18n.dictionary[key]
      : (fallback != null ? fallback : key);
    if (vars && typeof vars === 'object') {
      text = String(text).replace(/\{(\w+)\}/g, (match, name) => (vars[name] == null ? match : String(vars[name])));
    }
    return text;
  }

  /* Translate a sentence that embeds inline markup. {placeholders} are replaced
   * with raw HTML (already-escaped by the caller), so the result is safe to set
   * as innerHTML. */
  function helpText(key, fallback, vars) {
    let text = (state.i18n && state.i18n.dictionary && state.i18n.dictionary[key] != null)
      ? state.i18n.dictionary[key]
      : (fallback != null ? fallback : key);
    if (vars && typeof vars === 'object') {
      for (const [name, value] of Object.entries(vars)) {
        text = text.split(`{${name}}`).join(value);
      }
    }
    return text;
  }

  // Alias used across the shell; identical to t().
  function tr(key, fallback, vars) {
    return t(key, fallback, vars);
  }

  // Small bridge so the other shell scripts (settings-extra) share one translator.
  window.UltronI18n = { t, tr, help: helpText, esc };

  function paneLabel(pane) {
    return t(`pane.${pane === 'youraultron' ? 'profile' : pane}`, SETTINGS_PANE_LABELS[pane] || pane);
  }

  function groupLabel(group) {
    return t(`group.${group.key}`, group.label);
  }

  /* Dates and times follow the interface language, not the OS locale, so a
   * Spanish shell shows Spanish month names even on an English system. */
  function appLocale() {
    return state.language && state.language !== 'en' ? state.language : undefined;
  }

  /* Chrome strings that are not worth a data-i18n attribute (dynamic labels,
   * panel headings, menu rows) are translated in place. Chat content, code and
   * form values are deliberately excluded. */
  const LOCALIZE_SKIP = '#u-messages, .messages, pre, code, textarea, input, select, [contenteditable="true"], .terminal, .terminal-body, .diff, .md, script, style, [data-i18n], [data-i18n-placeholder], .session-title, .project-name, .artifact-name, .design-name, [data-user-content]';

  function localizeValue(value) {
    const ui = state.i18n && state.i18n.ui;
    if (!ui) return null;
    const trimmed = String(value == null ? '' : value).trim();
    if (!trimmed) return null;
    let translated = ui[trimmed];
    // Source markup mixes "..." and the "…" glyph, and card copy often ends in
    // a period the dictionary key omits; try both shapes before giving up.
    if (!translated && trimmed.includes('\u2026')) translated = ui[trimmed.split('\u2026').join('...')];
    if (!translated && /[.?!:]+$/.test(trimmed)) translated = ui[trimmed.replace(/[.?!:]+$/, '')];
    if (!translated && /[.?!:]+$/.test(trimmed)) {
      const bare = trimmed.replace(/[.?!:]+$/, '');
      if (bare.includes('\u2026')) translated = ui[bare.split('\u2026').join('...')];
    }
    // Dynamic labels keep a trailing count in parentheses ("Delete selected
    // (2)"); translate the stable label and re-attach the number.
    if (!translated) {
      const withCount = trimmed.match(/^(.+?)\s*\((\d+)\)$/);
      if (withCount) {
        const inner = ui[withCount[1].trim()];
        if (inner && inner !== withCount[1].trim()) translated = `${inner} (${withCount[2]})`;
      }
    }
    // "3 of 8 selected" and "2 chats" carry counts the dictionary cannot key on.
    if (!translated) {
      const ofTotal = trimmed.match(/^(\d+)\s+of\s+(\d+)\s+selected$/);
      if (ofTotal) {
        const tpl = ui['{n} of {m} selected'];
        if (tpl) translated = tpl.split('{n}').join(ofTotal[1]).split('{m}').join(ofTotal[2]);
      }
    }
    if (!translated) {
      const chats = trimmed.match(/^(\d+)\s+chats?$/);
      if (chats) {
        const word = ui[Number(chats[1]) === 1 ? 'chat' : 'chats'];
        if (word) translated = `${chats[1]} ${word}`;
      }
    }
    // Summary lines assembled in the renderer: "3 of 9 files · 2 chats" and
    // "101 of 101 feature modules loaded · 8 areas · 101 features". Each has a
    // per-language template so the word order stays natural in RTL.
    if (!translated) {
      const fill = (tpl, vars) => tpl.replace(/\{(\w+)\}/g, (match, name) => (vars[name] == null ? match : String(vars[name])));
      let match = trimmed.match(/^(\d+)\s+of\s+(\d+)\s+files?\s+·\s+(\d+)\s+chats?$/);
      if (match) {
        const tpl = ui['{n} of {m} files · {k} chats'];
        if (tpl) translated = fill(tpl, { n: match[1], m: match[2], k: match[3] });
      }
      if (!translated) {
        match = trimmed.match(/^(\d+)\s+files?\s+·\s+(\d+)\s+chats?$/);
        if (match) {
          const tpl = ui['{n} files · {k} chats'];
          if (tpl) translated = fill(tpl, { n: match[1], k: match[2] });
        }
      }
      if (!translated) {
        match = trimmed.match(/^(\d+)\s+of\s+(\d+)\s+feature modules loaded\s+·\s+(\d+)\s+areas\s+·\s+(\d+)\s+features$/);
        if (match) {
          const tpl = ui['{n} of {m} feature modules loaded · {a} areas · {f} features'];
          if (tpl) translated = fill(tpl, { n: match[1], m: match[2], a: match[3], f: match[4] });
        }
      }
    }
    return translated && translated !== trimmed ? translated : null;
  }

  // Messages that concatenate a dynamic detail ("Add failed: <reason>")
  // translate only their heading and leave the rest untouched.
  const LOCALIZE_MESSAGE_PREFIXES = [
    'Add failed: ', 'Delete failed: ', 'DevTools unavailable: ',
    'Float failed: ', 'Could not open a new window: ', 'Project: ',
  ];

  function localizeMessage(value) {
    if (value == null) return value;
    const text = String(value);
    const exact = localizeValue(text);
    if (exact) return exact;
    const ui = state.i18n && state.i18n.ui;
    if (ui) {
      for (const prefix of LOCALIZE_MESSAGE_PREFIXES) {
        if (text.startsWith(prefix)) {
          const head = ui[prefix];
          if (head) return head + text.slice(prefix.length);
        }
      }
    }
    return text;
  }

  function localizeTextNode(node) {
    const parent = node.parentElement;
    if (!parent || parent.closest(LOCALIZE_SKIP)) return;
    const translated = localizeValue(node.nodeValue);
    if (!translated) return;
    const lead = (node.nodeValue.match(/^\s*/) || [''])[0];
    const tail = (node.nodeValue.match(/\s*$/) || [''])[0];
    node.nodeValue = `${lead}${translated}${tail}`;
  }

  function localizeElementAttrs(el) {
    for (const name of ['placeholder', 'title', 'aria-label']) {
      const value = el.getAttribute(name);
      const translated = value ? localizeValue(value) : null;
      if (translated) el.setAttribute(name, translated);
    }
  }

  /* Elements marked data-i18n-html carry a whole translated sentence with
   * inline markup, so the dictionary value is set as innerHTML. */
  function applyHtmlI18n(el) {
    const key = el && el.getAttribute && el.getAttribute('data-i18n-html');
    if (!key) return;
    const text = (state.i18n && state.i18n.dictionary && state.i18n.dictionary[key] != null)
      ? state.i18n.dictionary[key]
      : null;
    if (text && text !== key) el.innerHTML = text;
  }

  // A <select> hides its options from the text walk, so translate each option
  // label directly. Options can also be inserted on their own into an existing
  // select (innerHTML on the select), which never reaches the subtree walk.
  function localizeOption(opt) {
    if (!opt || opt.tagName !== 'OPTION') return;
    const translated = localizeValue(opt.textContent);
    if (translated) opt.textContent = translated;
  }

  function localizeTree(root) {
    if (!root || !(state.i18n && state.i18n.ui)) return;
    if (root.nodeType === 3) {
      const parent = root.parentElement;
      if (parent && parent.tagName === 'OPTION') {
        const translated = localizeValue(root.nodeValue);
        if (translated) root.nodeValue = translated;
        return;
      }
      return localizeTextNode(root);
    }
    if (root.nodeType !== 1) return;
    if (root.tagName === 'OPTION') return localizeOption(root);
    if (root.tagName === 'SELECT') {
      for (const opt of root.options) localizeOption(opt);
      return;
    }
    // Inputs/textareas are excluded from the text walk, but their chrome
    // attributes (placeholder, title, aria-label) still carry UI strings.
    localizeElementAttrs(root);
    if (root.closest && root.closest(LOCALIZE_SKIP)) return;
    if (root.hasAttribute && root.hasAttribute('data-i18n')) return;
    if (root.hasAttribute && root.hasAttribute('data-i18n-html')) applyHtmlI18n(root);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      localizeTextNode(node);
      node = walker.nextNode();
    }
    for (const el of root.querySelectorAll('[title],[placeholder],[aria-label]')) localizeElementAttrs(el);
    for (const el of root.querySelectorAll('[data-i18n-html]')) applyHtmlI18n(el);
    // Select options are closed elements whose text the tree walk skips, so
    // translate the visible label directly when it matches known chrome.
    for (const opt of root.querySelectorAll('option')) localizeOption(opt);
  }

  /* Apply language + direction to the document, then translate every node that
   * opted in with data-i18n. Nodes are looked up by key rather than index, so
   * newly rendered markup just needs the attribute. */
  function applyLanguage() {
    const info = state.i18n || { lang: state.language || 'en', dir: 'ltr' };
    const root = document.documentElement;
    root.lang = info.lang || 'en';
    root.dir = info.dir || 'ltr';
    document.body.classList.toggle('rtl', (info.dir || 'ltr') === 'rtl');

    // Each language ships its own direction/typography stylesheet next to its
    // translation file; link it so Arabic and the CJK/Arabic scripts render
    // with their own line box and font stack.
    const lang = info.lang || 'en';
    const href = `lang/${lang}/language.css`;
    let langCss = document.getElementById('u-lang-css');
    if (!langCss) {
      langCss = document.createElement('link');
      langCss.id = 'u-lang-css';
      langCss.rel = 'stylesheet';
      (document.head || root).appendChild(langCss);
    }
    if (langCss.getAttribute('href') !== href) langCss.setAttribute('href', href);

    for (const node of document.querySelectorAll('[data-i18n]')) {
      const key = node.getAttribute('data-i18n');
      const text = t(key);
      if (text && text !== key) node.textContent = text;
    }
    for (const node of document.querySelectorAll('[data-i18n-placeholder]')) {
      const key = node.getAttribute('data-i18n-placeholder');
      const text = t(key);
      if (text && text !== key) node.setAttribute('placeholder', text);
    }
    for (const node of document.querySelectorAll('[data-i18n-title]')) {
      const key = node.getAttribute('data-i18n-title');
      const text = t(key);
      if (text && text !== key) node.setAttribute('title', text);
    }
    for (const node of document.querySelectorAll('[data-i18n-aria-label]')) {
      const key = node.getAttribute('data-i18n-aria-label');
      const text = t(key);
      if (text && text !== key) node.setAttribute('aria-label', text);
    }
    for (const node of document.querySelectorAll('[data-i18n-html]')) applyHtmlI18n(node);

    const lead = $('#u-welcome-lead');
    if (lead) {
      const key = state.view === 'code' ? 'welcome.codeLead' : 'welcome.chatLead';
      lead.textContent = t(key, lead.textContent);
    }
    const input = composerInput();
    if (input) input.setAttribute('placeholder', t('composer.placeholder', 'Write a message...'));

    // Settings pane labels are generated, so refresh an open settings screen.
    const paneTitle = $('.settings-pane-title');
    if (paneTitle) {
      const pane = paneTitle.closest('.settings-pane');
      const name = pane && pane.dataset.pane;
      if (name) paneTitle.textContent = paneLabel(name);
    }

    localizeTree(document.body);
    // The heading embeds the profile name, so it cannot be a static key.
    personalizeWelcome();
  }

  async function setLanguage(code) {
    state.language = code || 'en';
    await safe('F078', 'saveSetting', { key: 'language', value: state.language });
    await loadLanguage();
    applyLanguage();
    const settings = (await safe('F078', 'currentSettings', {})) || {};
    // Re-render open settings if the language select lives inside it.
    const select = $('#u-language-select');
    if (select) select.value = state.language;
    // Switching language re-creates the whole interface: a reload rebuilds every
    // pane, menu and cached label in the new language and reading direction, so
    // nothing is left half-translated.
    clearTimeout(setLanguage.timer);
    setLanguage.timer = setTimeout(() => {
      try { window.location.reload(); } catch {}
    }, 220);
    return settings;
  }

  function applyAppearance() {
    const A = window.UltronAppearance;
    if (A) A.apply(state.appearance);
    const skin = A && A.SKINS[state.appearance.skin] ? A.SKINS[state.appearance.skin] : null;
    const mode = skin ? skin.mode : state.theme;
    const button = $('#u-theme');
    if (button) {
      button.textContent = mode === 'light' ? '☀' : '☾';
      button.title = t('ui.themeToggleTitle', 'Theme: {skin} · click to toggle light/dark', { skin: state.appearance.skin });
    }
    const shell = $('#ultron-shell');
    if (shell) shell.dataset.skin = state.appearance.skin;
  }

  async function setAppearance(patch, options = {}) {
    Object.assign(state.appearance, patch);
    applyAppearance();
    const writes = [];
    for (const [key, value] of Object.entries(patch)) {
      const settingKey = APPEARANCE_KEYS[key];
      if (settingKey) writes.push(safe('F078', 'saveSetting', { key: settingKey, value }));
    }
    await Promise.all(writes);
    if (Object.prototype.hasOwnProperty.call(patch, 'layout') && !options.noLayout) applyLayout(patch.layout);
    if (!options.quiet) {
      const label = Object.keys(patch)
        .map((key) => `${key}: ${patch[key]}`)
        .join(' · ');
      toast(`Appearance — ${label}`);
    }
    return state.appearance;
  }

  async function persistSetting(key, value) {
    return safe('F078', 'saveSetting', { key, value });
  }

  function renderAppearance() {
    const A = window.UltronAppearance;
    if (!A) return '<div class="panel-empty">Appearance module missing.</div>';
    return A.renderTab(state.appearance).html;
  }

  function bindAppearance(body) {
    $$('[data-skin-set]', body).forEach((button) => {
      button.addEventListener('click', async () => {
        await setAppearance({ skin: button.dataset.skinSet });
        await openSettings('appearance');
      });
    });
    $$('[data-accent-set]', body).forEach((button) => {
      button.addEventListener('click', async () => {
        await setAppearance({ accent: button.dataset.accentSet }, { quiet: true });
        const label = $('#u-accent-label');
        const A = window.UltronAppearance;
        if (label && A) label.textContent = A.ACCENTS[button.dataset.accentSet].label;
        $$('[data-accent-set]', body).forEach((node) => node.classList.toggle('active', node === button));
        toast(`Accent: ${button.title}`);
      });
    });
    $$('[data-layout-set]', body).forEach((button) => {
      button.addEventListener('click', async () => {
        await setAppearance({ layout: button.dataset.layoutSet });
        await openSettings('appearance');
      });
    });
    $$('[data-appearance]', body).forEach((control) => {
      control.addEventListener('input', () => {
        if (control.type === 'range') {
          const value = Number(control.value);
          const label = control.dataset.appearance === 'fontSize' ? '#u-fontsize-value' : control.dataset.appearance === 'chatWidth' ? '#u-chatwidth-value' : '#u-radius-value';
          const node = $(label);
          if (node) node.textContent = `${value}px`;
          state.appearance[control.dataset.appearance] = value;
          applyAppearance();
        }
      });
      control.addEventListener('change', async () => {
        const key = control.dataset.appearance;
        const value = control.type === 'checkbox' ? control.checked : control.type === 'range' ? Number(control.value) : control.value;
        await setAppearance({ [key]: value }, { quiet: true });
      });
    });
    const reset = $('[data-appearance-reset]', body);
    if (reset) {
      reset.addEventListener('click', async () => {
        const A = window.UltronAppearance;
        await setAppearance(A.DEFAULTS, { quiet: true, noLayout: false });
        await openSettings('appearance');
        toast('Appearance reset');
      });
    }
  }

  /* ------------------------------------------------------------- shell modules */

async function initShellModules() {
  // Resizable panels (sidebar / right dock / terminal).
  if (window.UltronPanelResize) window.UltronPanelResize.init();
  if (window.UltronChatExtras) window.UltronChatExtras.initScrollButton('#u-chat-scroll', '#u-messages');

  // Enhance native selects with search.
  if (window.UltronSearchableSelectEnhance) window.UltronSearchableSelectEnhance();
  await enhanceModelSelect();

  // Incognito entry points are wired in bindGlobalEvents.

  // Browser panel: load persisted tabs.
  if (window.UltronBrowser) {
    try { await window.UltronBrowser.load(); } catch {}
  }

  // Status line click opens the usage dashboard.
  const status = $('#u-status');
  if (status && !status.dataset.usageWired) {
    status.dataset.usageWired = 'true';
    status.style.cursor = 'pointer';
    status.title = 'Token usage dashboard';
    status.addEventListener('click', () => openUsageFromStatus());
  }

  // Skill / plugin dialogs dispatched by settings-extra.js.
  window.addEventListener('ultron:settings-refresh', (event) => {
    const tab = (event.detail && event.detail.tab) || 'general';
    openSettings(tab);
  });
  window.addEventListener('ultron:settings-open', (event) => {
    const tab = (event.detail && event.detail.tab) || 'general';
    openSettings(tab);
  });
  // Live-update shell state when a settings control changes (e.g. toggling the
  // classic toast, which otherwise lives only in the persisted settings blob).
  window.addEventListener('ultron:setting-changed', (event) => {
    const detail = event.detail || {};
    if (detail.key === 'toastsEnabled') state.toastsEnabled = detail.value === true;
    if (detail.key === 'profileAvatar') {
      state.profile.avatar = String(detail.value || '');
      applyProfileIdentity();
    }
    if (detail.key === 'profileName' || detail.key === 'profileYou') {
      state.profile[detail.key === 'profileName' ? 'name' : 'you'] = String(detail.value || '');
      applyProfileIdentity();
      personalizeWelcome();
    }
  });
  // The incognito welcome's exit button hands control back to the normal shell.
  window.addEventListener('ultron:incognito-exit', () => {
    if (state.incognito || (window.UltronIncognito && window.UltronIncognito.isActive())) exitIncognito();
  });
  // The incognito banner carries a real model picker, mirroring the normal one.
  // It reuses the standard model menu so the list stays identical, but always
  // opens upward because the banner sits just above the composer.
  window.addEventListener('ultron:incognito-model-menu', (event) => {
    const anchor = (event.detail && event.detail.anchor) || $('#u-incognito-model');
    if (anchor) showModelMenu(anchor);
  });
}

async function enhanceModelSelect() {
  const select = $('#u-model-select');
  if (!select || select.dataset.searchableEnhanced === 'true') return;
  select.setAttribute('data-searchable-select', 'true');
  select.setAttribute('data-searchable-placeholder', 'Model');
  select.setAttribute('data-searchable-width', '170px');
  if (window.UltronSearchableSelectEnhance) window.UltronSearchableSelectEnhance();
}

/* ------------------------------------------------------------- sidebar */

  async function refreshSessions(query) {
    state.sessionQuery = query == null ? state.sessionQuery : query;
    const res = await safe('F069', 'sessionIndex', {});
    state.sessions = Array.isArray(res) ? res : (res && res.sessions) || [];
    renderSidebarSections();
    syncTrayChats();
    // Chat rows feed the Ctrl+K palette, so drop its cache when they change.
    if (window.UltronSearch && typeof window.UltronSearch.invalidate === 'function') window.UltronSearch.invalidate();
  }

  /* Mirror the ten most recent chats into the system tray menu so a freshly
   * named session shows up there without reopening the app. */
  function syncTrayChats() {
    if (!window.ultron || typeof window.ultron.setTrayChats !== 'function') return;
    const chats = state.sessions.slice(0, 10).map((session) => ({ id: session.id, title: trayLabel(session) }));
    try {
      window.ultron.setTrayChats(chats);
    } catch {}
  }

  function filteredSessions() {
    const query = String(state.sessionQuery || '').trim().toLowerCase();
    // Archived chats keep their files and history but leave the working lists.
    // Each surface lists only its own sessions; Chat never shows Code agents.
    const live = state.sessions.filter((s) => !sessionArchived(s.id) && sessionBelongsToView(s, state.view));
    if (!query) return live;
    return live.filter((s) => `${s.id} ${s.title || ''} ${s.model || ''}`.toLowerCase().includes(query));
  }

  /* A short, human stamp ("14:32", "Nov 16") so several untitled chats stay
   * distinguishable without putting a raw session id in front of the user. */
  function shortStamp(iso) {
    const ms = Date.parse(String(iso || ''));
    if (!Number.isFinite(ms)) return '';
    const date = new Date(ms);
    const now = new Date();
    if (date.toDateString() === now.toDateString()) {
      return date.toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit' });
    }
    const sameYear = date.getFullYear() === now.getFullYear();
    return date.toLocaleDateString(appLocale(), sameYear ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function sessionLabel(session) {
    if (!session) return 'Untitled chat';
    if (session.title) return String(session.title);
    // A brand-new chat is shown in the sidebar before it is persisted.
    if (session.draft) return 'New chat';
    const stamp = shortStamp(session.updatedAt || session.createdAt);
    return stamp ? `Untitled chat · ${stamp}` : 'Untitled chat';
  }

  /* The tray's "Recent chats" submenu is a flat list, so an unnamed chat reads
   * better as "Untitled chat" than as its raw session id (which the sidebar,
   * with more room for context, is free to show). */
  function trayLabel(session) {
    if (!session) return 'Untitled chat';
    if (session.title) return String(session.title);
    if (session.draft) return 'New chat';
    return 'Untitled chat';
  }

  function findSession(id) {
    return state.sessions.find((s) => s.id === id) || null;
  }

  /* The saved surface is authoritative. Legacy sessions without a view belong
   * to Chat, so existing histories keep showing up in the same place. */
  function sessionViewOf(session) {
    return session && session.view === 'code' ? 'code' : 'chat';
  }

  function surfaceForView(view) {
    return view === 'code' || view === 'routines' ? 'code' : 'chat';
  }

  function sessionBelongsToView(session, view) {
    return sessionViewOf(session) === surfaceForView(view);
  }

  function persistViewSessions() {
    // Fire-and-forget on purpose: tab switches must stay synchronous.
    try { persistSetting('viewSessions', state.viewSessions); } catch {}
  }

  function rememberViewSession(view, sessionId) {
    const surface = surfaceForView(view);
    if (!sessionId) return;
    state.viewSessions[surface] = String(sessionId);
    state.sessionView = surface;
    persistViewSessions();
  }

  /* Like findSession, but also returns the active (not-yet-persisted) chat so it
   * can appear in Pinned / Projects / Groups before its first message is saved. */
  function resolveSession(id) {
    return findSession(id) || (id === state.sessionId ? { id, title: state.sessionTitle || '', model: state.model, view: state.sessionView || 'chat', draft: true } : null);
  }

  /* --------------------------------------------------------- project folders */

  /* Attachments travel with the message: a markdown file is rendered as
   * markdown (F104), everything else keeps its plain badge. */
  async function renderUserAttachments(attachments) {
    const list = Array.isArray(attachments) ? attachments : [];
    const out = [];
    for (const item of list) {
      const entry = { name: item.name, kind: item.kind || 'file', bytes: item.bytes || 0 };
      if (item.kind === 'file' && item.content) {
        const res = await safe('F104', 'renderAttachment', { name: item.name, content: item.content });
        if (res && res.status === 'ok' && res.kind === 'markdown') entry.html = res.html;
      }
      out.push(entry);
    }
    return out;
  }

  /* The live thought chain and the live answer are updated while the provider
   * streams. Re-rendering the whole timeline on every fragment is wasteful, so
   * the updates are throttled to one frame. */
  function scheduleLiveRender() {
    if (state.liveRenderTimer) return;
    state.liveRenderTimer = setTimeout(() => {
      state.liveRenderTimer = null;
      renderTimeline();
      scrollToBottom();
    }, 60);
  }

  function updateLiveReasoning(text) {
    const entry = state.liveThinking;
    if (!entry) return;
    entry.reasoning = String(text || '');
    if (entry.reasoning) entry.content = 'Thinking…';
    scheduleLiveRender();
  }

  function updateLiveContent(text) {
    const value = String(text || '');
    let bubble = state.liveReply;
    if (!bubble || !state.timeline.includes(bubble)) {
      bubble = { kind: 'assistant', content: '', html: '', live: true, streamed: true, at: Date.now() };
      state.liveReply = bubble;
      state.timeline.push(bubble);
    }
    bubble.streamed = true;
    bubble.content = value;
    scheduleLiveRender();
  }

  function sameFolder(a, b) {
    const norm = (value) => String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    return Boolean(a) && norm(a) === norm(b);
  }

  /* The folders older builds used as the implicit default: the home directory,
   * and Documents for the Windows fallback. Derived from the new default so the
   * renderer does not need to know the platform. */
  function legacyAutoFolders(target) {
    const app = String(target || '').replace(/[\\/]+$/, '');
    if (!app) return [];
    const parent = app.replace(/[\\/][^\\/]+$/, '');
    const home = /[\\/]AppData[\\/]Ultron$/i.test(app) ? parent.replace(/[\\/]AppData$/i, '') : parent;
    return [home, `${home}/Documents`];
  }

  async function getDefaultFolder() {
    if (state.defaultFolder) return state.defaultFolder;
    let folder = '';
    try {
      if (window.ultron && typeof window.ultron.defaultFolder === 'function') {
        const res = await window.ultron.defaultFolder();
        if (res && res.ok && res.path) folder = String(res.path);
      }
    } catch {}
    state.defaultFolder = folder || '~';
    persistSetting('defaultFolder', state.defaultFolder);
    return state.defaultFolder;
  }

  async function pickFolder(current, title) {
    if (!window.ultron || typeof window.ultron.chooseDirectory !== 'function') {
      toast('Folder picker is unavailable', 'error');
      return null;
    }
    try {
      const res = await window.ultron.chooseDirectory({ default: current || state.defaultFolder || '', title: title || 'Choose a folder' });
      if (res && res.ok && res.path) return String(res.path);
      return null;
    } catch (error) {
      toast(`Could not choose a folder: ${error.message}`, 'error');
      return null;
    }
  }

  /* The folder the file tools work in for the active chat: an explicit
   * per-session override, its project's folder, otherwise the default folder. */
  function workspaceFolderFor(sessionId) {
    const override = sessionId ? state.sessionFolders[sessionId] : '';
    if (override) return override;
    const owner = sessionId ? sessionOwner(sessionId) : null;
    if (owner && owner.kind === 'project') {
      const project = state.projects.find((entry) => entry.id === owner.id);
      if (project && project.folder) return project.folder;
    }
    return state.defaultFolder || '';
  }

  /* Repoint the main-process sandbox at the active project folder so the model
   * writes its files inside the project itself rather than the app directory. */
  async function syncWorkspaceRoot() {
    if (!window.ultron || typeof window.ultron.setWorkspaceRoot !== 'function') return;
    let folder = workspaceFolderFor(state.sessionId);
    if (!folder) folder = await getDefaultFolder();
    if (!folder || folder === state.workspaceFolder) return;
    try {
      const res = await window.ultron.setWorkspaceRoot(folder);
      if (res && res.ok) {
        state.workspaceFolder = res.root || folder;
        state.root = state.workspaceFolder;
        updateRepoHeader();
      }
    } catch (error) {
      // A stale project folder must not break the chat; keep the current root.
    }
  }

  function sessionItemHtml(session) {
    const pinned = state.pinned.includes(session.id);
    const active = session.id === state.sessionId ? ' active' : '';
    return `<div class="session-item${active}" role="button" tabindex="0" data-session="${attr(session.id)}" data-title="${attr(sessionLabel(session))}">
      <span class="status-dot" aria-hidden="true"></span>
      <span class="session-title">${esc(sessionLabel(session))}</span>
      <span class="session-row-actions">
        ${pinned ? '<span class="session-pin-flag" title="Pinned" aria-label="Pinned">📌</span>' : ''}
        <button type="button" class="item-hover-action" data-session-menu="${attr(session.id)}" data-session-anchor="row" title="Chat actions" aria-label="Chat actions" aria-haspopup="menu">⋯</button>
      </span>
    </div>`;
  }

  /* Projects are grouped by their optional section, with pinned projects first. */
  function renderProjectsHtml() {
    // Archived projects live only in the Projects window's Archived tab. The
    // sidebar is for active work, so filter them out before grouping.
    const projects = state.projects.filter((project) => !project.archived);
    if (!projects.length) return `<div class="projects-empty">${esc(t('ui.noProjects', 'No projects yet. Use + to group related chats.'))}</div>`;
    const sections = new Map();
    for (const project of projects) {
      const key = project.section || '';
      if (!sections.has(key)) sections.set(key, []);
      sections.get(key).push(project);
    }
    const keys = [...sections.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : String(a).localeCompare(String(b))));
    return keys.map((key) => {
      const list = sections.get(key).slice().sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
      const name = key ? ((state.groups.find((group) => group.id === key) || {}).name || 'Section') : '';
      const label = key ? `<div class="project-section-label">${esc(name)}</div>` : '';
      return label + list.map(projectHtml).join('');
    }).join('');
  }

  const PENCIL_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M4 20h4l10-10-4-4L4 16v4Z"/><path d="M13.5 6.5l4 4"/></svg>';

  function projectHtml(project) {
    const members = (project.sessions || []).map((id) => resolveSession(id)).filter((session) => session && sessionBelongsToView(session, state.view));
    const classes = ['project-group'];
    if (!project.collapsed) classes.push('expanded');
    if (project.pinned) classes.push('pinned');
    if (project.archived) classes.push('archived');
    const folderIcon = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>';
    return `<div class="${classes.join(' ')}" data-project-group="${attr(project.id)}">
      <div class="project-head">
        <button type="button" class="project-row" data-project-toggle="${attr(project.id)}">
          <span class="project-row-left"><span class="project-folder-icon" aria-hidden="true">${folderIcon}</span><span class="project-name">${esc(project.name)}</span>${project.pinned ? '<span class="project-pin-flag" title="Pinned" aria-label="Pinned">📌</span>' : ''}</span>
          <span class="project-count">${members.length}</span>
        </button>
        <button type="button" class="item-hover-action project-edit-btn" data-project-edit="${attr(project.id)}" title="Edit project" aria-label="Edit project">${PENCIL_SVG}</button>
        <button type="button" class="item-hover-action project-menu-btn" data-project-menu="${attr(project.id)}" title="Project actions" aria-label="Project actions" aria-haspopup="menu">⋯</button>
      </div>
      <div class="project-subchats">${members.length ? members.map((session) => sessionItemHtml(session)).join('') : '<div class="projects-empty">No chats in this project yet.</div>'}</div>
    </div>`;
  }

  function groupHtml(group) {
    const members = (group.sessions || []).map((id) => resolveSession(id)).filter((session) => session && sessionBelongsToView(session, state.view));
    const expanded = group.collapsed ? '' : ' expanded';
    const classes = `project-group group-group${expanded}${group.pinned ? ' pinned' : ''}${group.archived ? ' archived' : ''}`;
    return `<div class="${classes}" data-group-group="${attr(group.id)}">
      <div class="project-head group-head">
        <button type="button" class="project-row" data-group-toggle="${attr(group.id)}">
          <span class="project-row-left">
            <span class="project-chevron" aria-hidden="true">▾</span>
            <span class="project-name">${esc(group.name)}</span>${group.pinned ? '<span class="project-pin-flag" title="Pinned" aria-label="Pinned">📌</span>' : ''}
          </span>
          <span class="project-count">${members.length}</span>
        </button>
        <button type="button" class="item-hover-action group-edit-btn" data-group-edit="${attr(group.id)}" title="Rename group" aria-label="Rename group">${PENCIL_SVG}</button>
        <button type="button" class="item-hover-action group-menu-btn" data-group-menu="${attr(group.id)}" title="Group actions" aria-label="Group actions" aria-haspopup="menu">⋯</button>
      </div>
      <div class="project-subchats">${members.length ? members.map((session) => sessionItemHtml(session)).join('') : '<div class="projects-empty">No chats in this group yet.</div>'}</div>
    </div>`;
  }

  /* Collapse/expand the two chat-panel sections. `forceCollapsed` lets the
   * renderer auto-collapse a section (e.g. Pinned with no items) without
   * overwriting the user's remembered choice. */
  function applyChatSection(kind, forceCollapsed) {
    const isProjects = kind === 'projects';
    const isPinned = kind === 'pinned';
    const list = isProjects ? $('#u-projects-chat') : isPinned ? $('#u-pinned-chat') : $('#u-chats-tasks-list');
    const chevron = isProjects ? $('#u-chat-projects-chevron') : isPinned ? $('#u-chat-pinned-chevron') : $('#u-chat-tasks-chevron');
    const collapsed = forceCollapsed == null ? Boolean(state.chatCollapsed && state.chatCollapsed[kind]) : forceCollapsed;
    if (list) list.classList.toggle('collapsed', collapsed);
    if (!isPinned && collapsed) {
      const bar = $('#u-chat-search-bar');
      if (bar) bar.classList.remove('open');
    }
    if (chevron) chevron.textContent = collapsed ? '›' : '⌄';
  }

  function renderSidebarSections() {
    const pinnedSessions = state.pinned.map((id) => resolveSession(id)).filter((session) => session && !sessionArchived(session.id) && sessionBelongsToView(session, state.view));
    const pinnedHtml = pinnedSessions.map((session) => sessionItemHtml(session)).join('');
    const pinnedSection = $('#u-pinned-section');
    const pinnedHost = $('#u-pinned');
    const pinnedCount = $('#u-pinned-count');
    if (pinnedSection && pinnedHost) {
      pinnedSection.hidden = pinnedSessions.length === 0;
      pinnedHost.innerHTML = pinnedHtml;
      if (pinnedCount) pinnedCount.textContent = String(pinnedSessions.length);
    }
    // The Pinned header only exists while something is pinned; an empty
    // section is noise, so hide it completely instead of showing a dead row.
    const pinnedChatHost = $('#u-pinned-chat');
    if (pinnedChatHost) pinnedChatHost.innerHTML = pinnedHtml;
    const pinnedChatSection = $('#u-chat-pinned-section');
    if (pinnedChatSection) pinnedChatSection.hidden = pinnedSessions.length === 0;
    applyChatSection('pinned', pinnedSessions.length === 0 ? true : undefined);

    const list = filteredSessions();
    // Show the active chat in the list as soon as it has a message, so its
    // actions ("⋯") and pin toggle are reachable before the save round-trips.
    // A brand-new, still-empty chat is intentionally omitted (no phantom tab).
    const activeHasContent = state.messages.length > 0
      || state.timeline.some((e) => e.kind === 'user' || e.kind === 'assistant');
    if (!state.sessionQuery && state.sessionId && activeHasContent && sessionBelongsToView({ view: state.sessionView }, state.view) && !list.some((s) => s.id === state.sessionId)) {
      list.unshift({ id: state.sessionId, title: state.sessionTitle || '', model: state.model, view: state.sessionView || 'chat', draft: true, updatedAt: new Date().toISOString() });
    }
    const listHtml = sessionListHtml(list, 40);
    renderRecentsList(list);
    const tasksHost = $('#u-chats-tasks-list');
    if (tasksHost) tasksHost.innerHTML = listHtml;
    applyChatSection('tasks');

    const projectsHost = $('#u-projects');
    if (projectsHost) projectsHost.innerHTML = renderProjectsHtml();
    const projectsChatHost = $('#u-projects-chat');
    if (projectsChatHost) projectsChatHost.innerHTML = renderProjectsHtml();
    applyChatSection('projects');

    $$('.session-item', document).forEach((item) => {
      item.classList.toggle('active', item.dataset.session === state.sessionId);
      const pin = item.querySelector('[data-pin-session]');
      if (pin) pin.classList.toggle('pinned', state.pinned.includes(item.dataset.session));
    });
    applySidebarSectionCollapse();
    updateSessionHeading();
  }

  function flatSessionListHtml(list, cap) {
    const items = cap ? list.slice(0, cap) : list;
    return items.length
      ? items.map((session) => sessionItemHtml(session)).join('')
      : `<div class="recents-empty">${state.sessionQuery ? 'No chats match that filter.' : 'No chats yet. Start a session and it will appear here.'}</div>`;
  }

  /* Both sidebars show the same chats, so both honour the Recents filter/sort
   * menu: Type, Status, Last activity, Group by and Sort by. */
  function sessionListHtml(list, cap) {
    const f = state.recentsFilter || {};
    const scoped = recentsSortedList(recentsScopedList(list));
    if (f.groupBy !== 'group' && f.groupBy !== 'project') return flatSessionListHtml(scoped, cap || 60);
    const buckets = new Map();
    const order = [];
    for (const session of scoped) {
      const bucket = recentsBucket(session, f.groupBy);
      if (!buckets.has(bucket.key)) { buckets.set(bucket.key, { name: bucket.name, items: [] }); order.push(bucket.key); }
      buckets.get(bucket.key).items.push(session);
    }
    // Keep the source collection order for named buckets, "Ungrouped" last.
    const source = f.groupBy === 'group' ? state.groups : state.projects;
    const keyed = source.map((entry) => `${f.groupBy}:${entry.id}`).filter((key) => buckets.has(key));
    const finalOrder = [...keyed, ...(buckets.has('ungrouped') ? ['ungrouped'] : [])];
    const html = finalOrder.map((key) => {
      const bucket = buckets.get(key);
      return `<div class="recents-group-label">${esc(bucket.name)}</div>${bucket.items.map(sessionItemHtml).join('')}`;
    }).join('');
    return html || flatSessionListHtml([], 0);
  }

  /* Which group or project a chat belongs to (groups win over projects). */
  function sessionOwner(sessionId) {
    const group = state.groups.find((entry) => (entry.sessions || []).includes(sessionId));
    if (group) return { kind: 'group', id: group.id, name: group.name };
    const project = state.projects.find((entry) => (entry.sessions || []).includes(sessionId));
    if (project) return { kind: 'project', id: project.id, name: project.name };
    return null;
  }

  function recentsFilterLabels() {
    const f = state.recentsFilter || {};
    return {
      type: { all: 'All', pinned: 'Pinned', unpinned: 'Unpinned' }[f.type] || 'All',
      status: { active: 'Active', all: 'All' }[f.status] || 'Active',
      activity: { all: 'All', today: 'Today', week: 'Last 7 days', month: 'Last 30 days' }[f.activity] || 'All',
      groupBy: { none: 'None', group: 'Group', project: 'Project' }[f.groupBy] || 'None',
      sortBy: { recent: 'Last activity', name: 'Name', created: 'Created' }[f.sortBy] || 'Last activity',
    };
  }

  /* True when the chat belongs to an archived group or project. */
  function sessionArchived(sessionId) {
    return state.groups.some((g) => g.archived && (g.sessions || []).includes(sessionId))
      || state.projects.some((p) => p.archived && (p.sessions || []).includes(sessionId));
  }

  function activityCutoff(activity) {
    const now = Date.now();
    if (activity === 'today') {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    }
    if (activity === 'week') return now - 7 * 86400000;
    if (activity === 'month') return now - 30 * 86400000;
    return 0;
  }

  function recentsScopedList(list) {
    const f = state.recentsFilter || {};
    let out = list.slice();
    if (f.type === 'pinned') out = out.filter((s) => state.pinned.includes(s.id));
    else if (f.type === 'unpinned') out = out.filter((s) => !state.pinned.includes(s.id));
    if (f.status !== 'all') out = out.filter((s) => !sessionArchived(s.id));
    if (f.activity && f.activity !== 'all') {
      const cutoff = activityCutoff(f.activity);
      out = out.filter((s) => {
        const t = Date.parse(s.updatedAt || '');
        return !t || t >= cutoff;
      });
    }
    return out;
  }

  function recentsSortedList(list) {
    const f = state.recentsFilter || {};
    const out = list.slice();
    if (f.sortBy === 'name') out.sort((a, b) => sessionLabel(a).localeCompare(sessionLabel(b)));
    else if (f.sortBy === 'created') out.sort((a, b) => String(a.createdAt || a.updatedAt || '').localeCompare(String(b.createdAt || b.updatedAt || '')));
    else out.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    return out;
  }

  /* The owning group/project name for a chat under the given "Group by" mode. */
  function recentsBucket(session, mode) {
    const owner = sessionOwner(session.id);
    if (mode === 'group' && owner && owner.kind === 'group') return { key: `group:${owner.id}`, name: owner.name };
    if (mode === 'project' && owner && owner.kind === 'project') return { key: `project:${owner.id}`, name: owner.name };
    if (mode === 'project' && owner && owner.kind === 'group') return { key: 'ungrouped', name: 'Ungrouped' };
    return { key: 'ungrouped', name: 'Ungrouped' };
  }

  function renderRecentsList(list) {
    const host = $('#u-recents');
    if (!host) return;
    host.innerHTML = sessionListHtml(list, 60);
    const title = $('#u-recents-title');
    if (title) title.textContent = 'Recents';
  }

  /* Recents menu mirroring the reference filter menu: Type / Status / Last
   * activity, then Group by / Sort by. Each row opens a flyout on hover. */
  function showRecentsMenu(anchor) {
    const labels = recentsFilterLabels();
    const f = state.recentsFilter || {};
    const opts = (key, pairs, current) => pairs.map(([value, label]) => ({ label, value: `${key}:${value}`, active: value === current }));
    const items = [
      { label: 'Type', value: '__recents-type', valueLabel: labels.type, submenu: opts('type', [['all', 'All'], ['pinned', 'Pinned'], ['unpinned', 'Unpinned']], f.type) },
      { label: 'Status', value: '__recents-status', valueLabel: labels.status, submenu: opts('status', [['active', 'Active'], ['all', 'All']], f.status) },
      { label: 'Last activity', value: '__recents-activity', valueLabel: labels.activity, submenu: opts('activity', [['all', 'All'], ['today', 'Today'], ['week', 'Last 7 days'], ['month', 'Last 30 days']], f.activity) },
      { separator: true },
      { label: 'Group by', value: '__recents-groupby', valueLabel: labels.groupBy, submenu: opts('groupBy', [['none', 'None'], ['group', 'Group'], ['project', 'Project']], f.groupBy) },
      { label: 'Sort by', value: '__recents-sortby', valueLabel: labels.sortBy, submenu: opts('sortBy', [['recent', 'Last activity'], ['name', 'Name'], ['created', 'Created']], f.sortBy) },
    ];
    showPopover(anchor, items, async (value) => {
      const [key, val] = String(value).split(':');
      if (!['type', 'status', 'activity', 'groupBy', 'sortBy'].includes(key)) return;
      state.recentsFilter = { ...state.recentsFilter, [key]: val };
      await persistSetting('recentsFilter', state.recentsFilter);
      renderSidebarSections();
    });
  }

  /* Collapsible sidebar sections: Projects / Groups / Recents (plus the older
   * Pinned and chat-panel sections). */
  function toggleSidebarSection(name) {
    if (name === 'chat-projects') {
      state.chatCollapsed.projects = !state.chatCollapsed.projects;
      applyChatSection('projects');
      return;
    }
    if (name === 'chat-pinned') {
      state.chatCollapsed.pinned = !state.chatCollapsed.pinned;
      applyChatSection('pinned');
      return;
    }
    if (name === 'chat-tasks') {
      state.chatCollapsed.tasks = !state.chatCollapsed.tasks;
      applyChatSection('tasks');
      return;
    }
    if (name === 'pinned') return togglePinned();
    if (!state.sidebarCollapsed) state.sidebarCollapsed = { projects: false, groups: false, recents: false };
    state.sidebarCollapsed[name] = !state.sidebarCollapsed[name];
    applySidebarSectionCollapse();
    persistSetting('sidebarCollapsed', state.sidebarCollapsed);
  }

  function applySidebarSectionCollapse() {
    const collapsed = state.sidebarCollapsed || {};
    const apply = (name, list, chevron) => {
      const isCollapsed = Boolean(collapsed[name]);
      if (list) list.classList.toggle('collapsed', isCollapsed);
      if (chevron) chevron.classList.toggle('collapsed', isCollapsed);
    };
    apply('projects', $('#u-projects'), $('#u-projects-chevron'));
    apply('groups', $('#u-groups'), $('#u-groups-chevron'));
    apply('recents', $('#u-recents'), $('#u-recents-chevron'));
    if (collapsed.recents) {
      const bar = $('#u-search-bar');
      if (bar) bar.classList.remove('open');
    }
  }

  function updateSessionHeading() {
    const heading = $('#u-session-title');
    if (heading) heading.textContent = state.sessionTitle || findSession(state.sessionId)?.title || 'New session';
    // Highlight the Customize nav item whenever the overlay is actually on
    // screen, whichever view it was opened from. Routines never highlights it.
    const customizeShown = state.view !== 'routines' && customizeOpenFor(currentMainView());
    $$('.sidebar-action-item').forEach((item) => item.classList.toggle('active',
      (item.id === 'u-open-routines' && state.view === 'routines') ||
      ((item.id === 'u-open-customize' || item.id === 'u-chat-customize') && customizeShown)));
    updateDesignChip();
  }

  async function newSession(options = {}) {
    // A new session belongs to the surface it was started from. Routines and
    // non-main pages fall back to Chat; Code keeps its own independent history.
    const surface = options.view ? surfaceForView(options.view) : (state.view === 'code' ? 'code' : 'chat');
    state.sessionId = `session-${stamp()}-${Math.random().toString(36).slice(2, 6)}`;
    state.sessionView = surface;
    state.viewSessions[surface] = state.sessionId;
    persistViewSessions();
    if (options.folder) state.sessionFolders[state.sessionId] = String(options.folder);
    else delete state.sessionFolders[state.sessionId];
    state.sessionTitle = '';
    state.messages = [];
    state.timeline = [];
    state.attachments = [];
    state.historyIndex = -1;
    state.artifact = null;
    // A new chat inherits the model last chosen anywhere.
    const desiredModel = availableModel(state.lastModel) || availableModel(state.model) || state.model;
    if (desiredModel && desiredModel !== state.model) await selectModel(desiredModel, { record: false, toast: false });
    renderTimeline();
    updateWelcome();
    updateSessionHeading();
    await refreshSessions(state.sessionQuery);
    await refreshTodos();
    await syncWorkspaceRoot();
    if (!options.silent) {
      // New sessions stay in the view the user is already working in; the
      // composer is shared by chat and code. A subpage falls back to chat.
      if (!['chat', 'code'].includes(state.view)) switchView('chat', { push: true });
      // Library overlays cover the chat, so starting a new chat has to dismiss
      // them or the fresh composer stays hidden underneath.
      closeCustomize();
      closeArtifactLibrary();
      closeProjectsLibrary();
      closeDesignLibrary();
      updateRepoHeader();
      const input = composerInput();
      if (input) input.focus();
    }
  }

  async function loadSession(id, options = {}) {
    const res = await safe('F055', 'resumeSession', { id });
    if (!res || res.status !== 'ok') {
      // The active chat may not be persisted yet; re-selecting it is a no-op.
      if (id === state.sessionId) return;
      return toast('Could not open that chat', 'error');
    }
    // Keep the outgoing view's pointer before adopting the session's own view.
    if ((state.view === 'chat' || state.view === 'code') && state.sessionId && state.sessionView === state.view) {
      state.viewSessions[state.view] = state.sessionId;
    }
    const savedView = sessionViewOf(res.meta);
    state.sessionId = id;
    state.sessionView = savedView;
    state.viewSessions[savedView] = id;
    if (res.meta && res.meta.folder) state.sessionFolders[id] = String(res.meta.folder);
    persistViewSessions();
    persistSetting('sessionFolders', state.sessionFolders);
    state.messages = (res.messages || []).map((m) => ({ role: m.role || 'assistant', content: m.content || '', toolCalls: m.toolCalls }));
    state.timeline = [];
    state.sessionTitle = (res.meta && res.meta.title) || '';
    state.attachments = [];
    for (const message of state.messages) {
      if (message.role === 'user' || message.role === 'assistant') {
        state.timeline.push(await makeEntry(message.role, message.content, res.meta && res.meta.model));
      }
    }
    // Restore the model this chat last used (its own memory → the saved meta →
    // the last pick anywhere), quietly: no toast and no "model changed" line.
    const remembered = availableModel(state.sessionModels[id])
      || availableModel(res.meta && res.meta.model)
      || availableModel(state.lastModel)
      || state.model;
    if (remembered && remembered !== state.model) await selectModel(remembered, { record: false, toast: false });
    // Code sessions can receive @session-name messages while they are closed.
    if (savedView === 'code') await drainCrossSessionMessages(id);
    renderTimeline();
    updateWelcome();
    updateSessionHeading();
    await refreshSessions(state.sessionQuery);
    await refreshTodos();
    // Opening a session from the other surface follows it there, so Chat and
    // Code never show a transcript from the wrong surface under the wrong tab.
    if (options.adoptView !== false && ['chat', 'code', 'routines'].includes(state.view) && state.view !== savedView) {
      switchView(savedView, { silent: true, push: false, skipRestore: true });
    }
    closeCustomize();
    closeArtifactLibrary();
    closeProjectsLibrary();
    closeDesignLibrary();
    if (!options.noNav) pushNav({ view: savedView, sessionId: state.sessionId });
    await syncWorkspaceRoot();
    updateRepoHeader();
    if (!options.noToast) toast(`Opened ${sessionLabel({ id, title: state.sessionTitle })}`);
    if (window.innerWidth <= 760) setSidebar(false);
  }

  /* Restore the live session that belongs to a surface. Called after the tab's
   * DOM is swapped, so each view shows its own independent history. */
  async function restoreViewSession(view, options = {}) {
    const surface = surfaceForView(view);
    const token = options.token;
    const target = state.viewSessions[surface];
    if (target && target === state.sessionId && state.sessionView === surface) {
      await syncWorkspaceRoot();
      if (options.push !== false && !options.silent) pushNav({ view: surface, sessionId: state.sessionId });
      return;
    }
    if (token != null && token !== state.viewRestoreToken) return;
    if (target) {
      const known = findSession(target);
      if (!known || sessionBelongsToView(known, surface)) {
        const res = await safe('F055', 'resumeSession', { id: target });
        if (token != null && token !== state.viewRestoreToken) return;
        if (res && res.status === 'ok' && sessionViewOf(res.meta) === surface) {
          await loadSession(target, { adoptView: false, noNav: true, noToast: true });
          if (token != null && token !== state.viewRestoreToken) return;
          if (options.push !== false && !options.silent) pushNav({ view: surface, sessionId: state.sessionId });
          return;
        }
      }
    }
    // No saved session for this surface yet (or its file was deleted): start a
    // fresh one without touching the other surface's live session.
    await newSession({ silent: true, view: surface });
    if (token != null && token !== state.viewRestoreToken) return;
    if (options.push !== false && !options.silent) pushNav({ view: surface, sessionId: state.sessionId });
  }

  async function togglePin(id) {
    if (!id) return;
    if (state.pinned.includes(id)) state.pinned = state.pinned.filter((entry) => entry !== id);
    else state.pinned = [id, ...state.pinned];
    await persistSetting('pinnedSessions', state.pinned);
    renderSidebarSections();
    toast(state.pinned.includes(id) ? 'Session pinned' : 'Session unpinned');
  }

  async function renameSession(id) {
    const session = resolveSession(id);
    if (!session) return;
    showDialog(
      `<h2>Rename chat</h2>
       <label class="field"><span>Title</span><input id="u-rename-value" value="${attr(session.title || '')}" placeholder="Untitled chat" /></label>
       <div class="dialog-actions"><button type="button" class="primary" data-dialog="save">Save</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'save') return hideDialog(false);
        const value = (($('#u-rename-value') || {}).value || '').trim();
        if (!value) return toast('A title is required', 'error');
        const res = await safe('F055', 'resumeSession', { id });
        const messages = (res && res.messages) || (id === state.sessionId ? state.messages : []);
        const view = sessionViewOf(res && res.meta ? res.meta : session);
        const folder = (res && res.meta && res.meta.folder) || state.sessionFolders[id] || '';
        await safe('F055', 'saveSession', { id, title: value.slice(0, 80), model: (res && res.meta && res.meta.model) || state.model, view, folder, messages });
        if (id === state.sessionId) state.sessionTitle = value.slice(0, 80);
        hideDialog(false);
        await refreshSessions(state.sessionQuery);
        updateSessionHeading();
        toast('Chat renamed');
      }
    );
  }

  async function deleteSessionById(id) {
    const session = resolveSession(id);
    showDialog(
      `<h2>Delete chat</h2>
       <p>Remove <strong>${esc(sessionLabel(session || { id }))}</strong>? This cannot be undone.</p>
       <div class="dialog-actions"><button type="button" class="danger" data-dialog="delete">Delete</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'delete') return hideDialog(false);
        await safe('F055', 'deleteSession', { id });
        await safe('F093', 'removeSessionArtifacts', { sessionId: id });
        state.pinned = state.pinned.filter((entry) => entry !== id);
        state.projects = state.projects.map((project) => ({ ...project, sessions: (project.sessions || []).filter((entry) => entry !== id) }));
        state.groups = state.groups.map((group) => ({ ...group, sessions: (group.sessions || []).filter((entry) => entry !== id) }));
        delete state.sessionFolders[id];
        for (const surface of ['chat', 'code']) {
          if (state.viewSessions[surface] === id) state.viewSessions[surface] = '';
        }
        await persistSetting('pinnedSessions', state.pinned);
        await persistSetting('projects', state.projects);
        await persistSetting('groups', state.groups);
        await persistSetting('sessionFolders', state.sessionFolders);
        persistViewSessions();
        await pruneEmptyGroups();
        hideDialog(false);
        if (state.sessionId === id) await newSession({ silent: true });
        await refreshSessions(state.sessionQuery);
        toast('Chat deleted');
      }
    );
  }

  /* --------------------------------------------------------- design systems */

  /* --------------------------------------------------------- design systems */

  const DS_DEFAULT_COLORS = {
    background: '#1f1e1d', surface: '#2a2927', text: '#f5f4ef', accent: '#d97757',
    muted: '#a7a29a', border: '#3a3835',
  };
  const DS_DEFAULT_TYPE = { display: 'serif', body: 'sans', scale: 'default' };
  const DS_DEFAULT_SHAPE = { radius: 12, border: 'hairline', shadow: 'soft' };
  const DS_DEFAULT_LAYOUT = { density: 'comfortable', width: 'standard' };
  const DS_DEFAULT_STYLE = { icons: 'line', imagery: 'photographic', motion: 'subtle', surface: 'flat' };
  const COPY_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg>';
  const PLAY_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 4 13 8-13 8Z"/></svg>';
  const PAUSE_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M9 5v14M15 5v14"/></svg>';

  function safeColor(value, fallback) {
    return /^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value) : fallback;
  }

  function pickEnum(value, allowed, fallback) {
    return allowed.includes(value) ? value : fallback;
  }

  function normalizeDesignSystem(entry = {}) {
    const colors = entry.colors || {};
    const typography = entry.typography || {};
    const shape = entry.shape || {};
    const layout = entry.layout || {};
    const style = entry.style || {};
    const radius = Number.isFinite(Number(shape.radius)) ? Number(shape.radius)
      : Number.isFinite(Number(entry.radius)) ? Number(entry.radius) : DS_DEFAULT_SHAPE.radius;
    return {
      id: String(entry.id || `ds-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
      name: String(entry.name || 'Untitled design system').slice(0, 80),
      description: String(entry.description || ''),
      sessionId: entry.sessionId || null,
      sessionTitle: String(entry.sessionTitle || ''),
      mode: pickEnum(entry.mode, ['dark', 'light', 'auto'], 'dark'),
      colors: {
        background: safeColor(colors.background, DS_DEFAULT_COLORS.background),
        surface: safeColor(colors.surface, DS_DEFAULT_COLORS.surface),
        text: safeColor(colors.text, DS_DEFAULT_COLORS.text),
        accent: safeColor(colors.accent, DS_DEFAULT_COLORS.accent),
        muted: safeColor(colors.muted, DS_DEFAULT_COLORS.muted),
        border: safeColor(colors.border, DS_DEFAULT_COLORS.border),
      },
      typography: {
        display: pickEnum(typography.display, ['serif', 'sans', 'mono'], DS_DEFAULT_TYPE.display),
        body: pickEnum(typography.body, ['serif', 'sans', 'mono'], DS_DEFAULT_TYPE.body),
        scale: pickEnum(typography.scale, ['compact', 'default', 'generous'], DS_DEFAULT_TYPE.scale),
      },
      shape: {
        radius: Math.max(0, Math.min(28, radius)),
        border: pickEnum(shape.border, ['none', 'hairline', 'strong'], DS_DEFAULT_SHAPE.border),
        shadow: pickEnum(shape.shadow, ['none', 'soft', 'elevated'], DS_DEFAULT_SHAPE.shadow),
      },
      layout: {
        density: pickEnum(layout.density, ['compact', 'comfortable', 'spacious'], DS_DEFAULT_LAYOUT.density),
        width: pickEnum(layout.width, ['narrow', 'standard', 'wide'], DS_DEFAULT_LAYOUT.width),
      },
      style: {
        icons: pickEnum(style.icons, ['line', 'filled', 'duotone'], DS_DEFAULT_STYLE.icons),
        imagery: pickEnum(style.imagery, ['photographic', 'illustrated', 'abstract', 'none'], DS_DEFAULT_STYLE.imagery),
        motion: pickEnum(style.motion, ['none', 'subtle', 'lively'], DS_DEFAULT_STYLE.motion),
        surface: pickEnum(style.surface, ['flat', 'layered', 'glass'], DS_DEFAULT_STYLE.surface),
      },
      voice: String(entry.voice || ''),
      instructions: String(entry.instructions || ''),
      createdAt: Number(entry.createdAt) || Date.now(),
      updatedAt: Number(entry.updatedAt) || Number(entry.createdAt) || Date.now(),
    };
  }

  /* Bump when the built-in palettes below change so an existing install picks
   * the new definition up once (without re-adding a system the user deleted). */
  const DS_SEED_VERSION = 2;

  /* Two well-known systems ship as starting points. They are seeded while the
   * stored list has never been created, and refreshed once when the seed
   * version moves, so a user who deletes them keeps them deleted. The palettes
   * are the systems' real published tokens, not an app-tinted approximation. */
  function defaultDesignSystems() {
    return [
      {
        // shadcn/ui "zinc" dark theme: a strictly monochrome scale with a white
        // primary. --background 240 10% 3.9%, --surface 240 10% 3.9%,
        // --muted-foreground 240 5% 64.9%, --primary 0 0% 98%, --border 240 3.7% 15.9%.
        id: 'ds-builtin-shadcn',
        name: 'ShadCN',
        description: 'shadcn/ui “zinc” dark: a monochrome scale of near-black surfaces, hairline borders, tight corners and a white primary built on Radix and Tailwind.',
        mode: 'dark',
        colors: { background: '#09090b', surface: '#18181b', text: '#fafafa', accent: '#fafafa', muted: '#a1a1aa', border: '#27272a' },
        typography: { display: 'sans', body: 'sans', scale: 'compact' },
        shape: { radius: 8, border: 'hairline', shadow: 'soft' },
        layout: { density: 'comfortable', width: 'standard' },
        style: { icons: 'line', imagery: 'abstract', motion: 'subtle', surface: 'layered' },
        instructions: 'Compose with accessible primitives (Radix), 1px hairline borders, subtle elevation and generous whitespace. The palette is monochrome: white primary on near-black, muted greys for secondary text. Avoid gradients, colour accents and heavy shadows.',
      },
      {
        // Material Design 3 (Material You) baseline dark scheme. Primary #D0BCFF
        // on surface #141218, outline #938F99, surface-variant #49454F.
        id: 'ds-builtin-material3',
        name: 'Material Design 3',
        description: 'Material You baseline dark: tonal purple surfaces, dynamic colour roles, large radii and filled icons with expressive motion.',
        mode: 'dark',
        colors: { background: '#141218', surface: '#211f26', text: '#e6e0e9', accent: '#d0bcff', muted: '#938f99', border: '#49454f' },
        typography: { display: 'sans', body: 'sans', scale: 'generous' },
        shape: { radius: 16, border: 'none', shadow: 'elevated' },
        layout: { density: 'comfortable', width: 'standard' },
        style: { icons: 'filled', imagery: 'photographic', motion: 'lively', surface: 'layered' },
        instructions: 'Use Material colour roles (primary, on-primary, primary-container, surface, surface-variant, outline), tonal elevation rather than drop shadows, 16-28px radii and filled Material symbols.',
      },
    ].map(normalizeDesignSystem);
  }

  function designSystemForSession(sessionId) {
    if (!sessionId) return null;
    return (state.designSystems || []).find((system) => system.sessionId === sessionId) || null;
  }

  function activeDesignSystem() {
    const id = state.designSystemBySession && state.sessionId ? state.designSystemBySession[state.sessionId] : '';
    return (state.designSystems || []).find((system) => system.id === id) || null;
  }

  function dsFontStack(kind) {
    if (kind === 'serif') return "Georgia, 'Iowan Old Style', 'Times New Roman', serif";
    if (kind === 'mono') return "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
    return "-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif";
  }

  function dsFontLabel(kind) {
    return kind === 'serif' ? 'Serif' : kind === 'mono' ? 'Mono' : 'Sans';
  }

  async function persistDesignSystems() {
    await persistSetting('designSystems', state.designSystems);
  }

  async function persistDesignSystemSessions() {
    await persistSetting('designSystemBySession', state.designSystemBySession || {});
  }

  async function setActiveDesignSystem(id) {
    const system = (state.designSystems || []).find((entry) => entry.id === id);
    if (!system || !state.sessionId) return;
    state.designSystemBySession = { ...(state.designSystemBySession || {}), [state.sessionId]: system.id };
    await persistDesignSystemSessions();
    updateDesignChip();
    if (state.designLibraryOpen) renderDesignLibrary();
    toast(`Using “${system.name}” design system`);
  }

  async function clearActiveDesignSystem() {
    if (!state.sessionId || !state.designSystemBySession) return;
    const next = { ...state.designSystemBySession };
    delete next[state.sessionId];
    state.designSystemBySession = next;
    await persistDesignSystemSessions();
    updateDesignChip();
    if (state.designLibraryOpen) renderDesignLibrary();
    toast('Design system removed from this chat');
  }

  function updateDesignChip() {
    const chip = $('#u-design-chip');
    if (!chip) return;
    const system = activeDesignSystem();
    chip.hidden = !system;
    chip.classList.toggle('on', Boolean(system));
    const label = $('#u-design-chip-label');
    if (label && system) label.textContent = system.name;
    chip.title = system ? `Design system: ${system.name}` : 'Design system';
  }

  /* The selected design system travels as a system preamble, like Claude
   * styles: it shapes UI work without being echoed into the user's message. */
  function designSystemPreamble(system) {
    if (!system) return '';
    const c = system.colors;
    const lines = [
      `The user selected the “${system.name}” design system (${system.mode} mode) for this conversation.`,
      'Apply its visual language to any UI, component, artifact or styling work you produce.',
      'Do not mention the design system unless the user asks about it.',
    ];
    if (system.description) lines.push(`Intent: ${system.description}`);
    lines.push(`Palette: background ${c.background}, surface ${c.surface}, text ${c.text}, accent ${c.accent}, muted ${c.muted}, border ${c.border}.`);
    lines.push(`Typography: ${dsFontLabel(system.typography.display)} display, ${dsFontLabel(system.typography.body)} body, ${system.typography.scale} type scale.`);
    lines.push(`Shape: ${system.shape.radius}px radius, ${system.shape.border} borders, ${system.shape.shadow} shadows.`);
    lines.push(`Layout: ${system.layout.density} density, ${system.layout.width} content width.`);
    lines.push(`Style: ${system.style.icons} icons, ${system.style.imagery} imagery, ${system.style.motion} motion, ${system.style.surface} surfaces.`);
    if (system.sessionTitle) lines.push(`Reference chat: “${system.sessionTitle}” (${system.sessionId}).`);
    if (system.voice) lines.push(`Voice and tone: ${system.voice}`);
    if (system.instructions) lines.push(`Guidelines: ${system.instructions}`);
    return lines.join('\n');
  }

  /* A chat can be promoted to a design system from its session menu, and
   * demoted the same way. Quick-marking uses the default warm palette; the
   * editor can refine or replace it. */
  async function toggleDesignSystemForSession(sessionId) {
    const existing = designSystemForSession(sessionId);
    if (existing) {
      state.designSystems = (state.designSystems || []).filter((system) => system.id !== existing.id);
      if (state.designSystemBySession) {
        state.designSystemBySession = Object.fromEntries(Object.entries(state.designSystemBySession).filter(([, id]) => id !== existing.id));
        await persistDesignSystemSessions();
      }
      await persistDesignSystems();
      updateDesignChip();
      if (state.designLibraryOpen) renderDesignLibrary();
      toast(`Removed “${existing.name}” design system`);
      return;
    }
    const session = (state.sessions || []).find((entry) => entry.id === sessionId);
    const name = (session && session.title) || 'Untitled chat';
    const system = normalizeDesignSystem({
      id: `ds-${Date.now()}`,
      name,
      description: 'Visual language captured from a chat.',
      sessionId,
      sessionTitle: session ? session.title || '' : '',
      createdAt: Date.now(),
    });
    state.designSystems = [...(state.designSystems || []), system];
    await persistDesignSystems();
    if (state.designLibraryOpen) renderDesignLibrary();
    toast(`Marked “${name}” as a design system`);
  }

  function designColorField(key, label, value) {
    return `<label class="ds-color-field"><span>${esc(label)}</span>
      <span class="ds-color-input"><input type="color" id="u-design-${key}" data-ds-field value="${attr(value)}" /><code>${esc(value)}</code></span>
    </label>`;
  }

  function designPreviewHtml(tokens) {
    const colors = tokens.colors;
    const display = dsFontStack(tokens.typography.display);
    const body = dsFontStack(tokens.typography.body);
    const radius = Number(tokens.shape.radius) || 0;
    const pad = { compact: 10, comfortable: 16, spacious: 22 }[tokens.layout.density] || 16;
    const typeScale = { compact: 0.92, default: 1, generous: 1.1 }[tokens.typography.scale] || 1;
    const shadow = {
      none: 'none',
      soft: '0 12px 30px rgba(0, 0, 0, 0.22)',
      elevated: '0 22px 50px rgba(0, 0, 0, 0.38)',
    }[tokens.shape.shadow] || 'none';
    const borderWidth = tokens.shape.border === 'none' ? '0' : tokens.shape.border === 'strong' ? '2px' : '1px';
    const meta = [
      `${cap(tokens.style.icons)} icons`,
      cap(tokens.style.imagery),
      `${cap(tokens.style.motion)} motion`,
      `${cap(tokens.mode)} mode`,
      `${cap(tokens.layout.width)} width`,
    ];
    return `<div class="ds-preview ds-surface-${tokens.style.surface}" style="--ds-bg:${colors.background};--ds-surface:${colors.surface};--ds-text:${colors.text};--ds-accent:${colors.accent};--ds-muted:${colors.muted};--ds-border:${colors.border};--ds-radius:${radius}px;--ds-display:${display};--ds-body:${body};--ds-pad:${pad}px;--ds-type:${typeScale};--ds-shadow:${shadow};--ds-bw:${borderWidth}">
      <div class="ds-preview-top">
        <span class="ds-preview-mark"></span>
        <strong>${esc(tokens.name || 'Design system')}</strong>
        <span class="ds-preview-menu">Overview · Work · Contact</span>
      </div>
      <div class="ds-preview-body">
        <div class="ds-preview-eyebrow">New collection</div>
        <h4>${esc(tokens.name || 'Make it unmistakably yours')}</h4>
        <p>${esc(tokens.description || 'A short paragraph shows how body text, spacing and colour work together.')}</p>
        <div class="ds-preview-actions">
          <span class="ds-preview-primary">Get started</span>
          <span class="ds-preview-secondary">Learn more</span>
        </div>
        <div class="ds-preview-card">
          <span class="ds-preview-card-dot"></span>
          <span>Components inherit the ${esc(dsFontLabel(tokens.typography.display).toLowerCase())} display and ${esc(dsFontLabel(tokens.typography.body).toLowerCase())} body faces.</span>
        </div>
        <div class="ds-preview-swatches">${Object.values(colors).map((color) => `<span style="background:${color}"></span>`).join('')}</div>
        <div class="ds-preview-meta">${meta.map((entry) => `<span>${esc(entry)}</span>`).join('')}</div>
      </div>
    </div>`;
  }

  function readDesignForm() {
    const value = (id) => (($(id) || {}).value || '').trim();
    const sessionId = value('#u-design-session');
    const sessionSelect = $('#u-design-session');
    const session = (state.sessions || []).find((entry) => entry.id === sessionId)
      || (sessionId && sessionSelect && sessionSelect.selectedOptions[0]
        ? { id: sessionId, title: sessionSelect.selectedOptions[0].textContent.trim() }
        : null);
    const parsed = normalizeDesignSystem({
      name: value('#u-design-name'),
      description: value('#u-design-desc'),
      sessionId: sessionId || null,
      sessionTitle: session ? session.title || '' : '',
      mode: value('#u-design-mode'),
      colors: {
        background: value('#u-design-background'),
        surface: value('#u-design-surface'),
        text: value('#u-design-text'),
        accent: value('#u-design-accent'),
        muted: value('#u-design-muted'),
        border: value('#u-design-border'),
      },
      typography: {
        display: value('#u-design-display'),
        body: value('#u-design-body'),
        scale: value('#u-design-scale'),
      },
      shape: {
        radius: Number(value('#u-design-radius') || 12),
        border: value('#u-design-borderstyle'),
        shadow: value('#u-design-shadow'),
      },
      layout: {
        density: value('#u-design-density'),
        width: value('#u-design-width'),
      },
      style: {
        icons: value('#u-design-icons'),
        imagery: value('#u-design-imagery'),
        motion: value('#u-design-motion'),
        surface: value('#u-design-surface-style'),
      },
      voice: (($('#u-design-voice') || {}).value || '').trim(),
      instructions: (($('#u-design-instructions') || {}).value || '').trim(),
    });
    // Keep an empty name empty so the save validation can reject it instead of
    // silently persisting normalizeDesignSystem's fallback label.
    parsed.name = value('#u-design-name').slice(0, 80);
    return parsed;
  }

  function updateDesignPreview() {
    const host = $('#u-design-preview');
    if (!host) return;
    const tokens = readDesignForm();
    host.innerHTML = designPreviewHtml(tokens);
    const radiusLabel = $('#u-design-radius-value');
    if (radiusLabel) radiusLabel.textContent = `${tokens.radius}px`;
    $$('.ds-color-field', $('#u-action-body')).forEach((field) => {
      const code = field.querySelector('code');
      const input = field.querySelector('input[type="color"]');
      if (code && input) code.textContent = input.value;
    });
  }

  async function showDesignSystemDialog(systemId) {
    const existing = systemId ? (state.designSystems || []).find((entry) => entry.id === systemId) : null;
    const res = await safe('F055', 'listSessions', {});
    const sessions = (res && res.sessions) || state.sessions || [];
    const current = sessions.find((session) => session.id === state.sessionId);
    const baseSession = existing && existing.sessionId ? existing.sessionId : (current && current.id) || '';
    const options = [
      '<option value="">No source chat</option>',
      ...sessions.slice(0, 60).map((session) => `<option value="${attr(session.id)}"${session.id === baseSession ? ' selected' : ''}>${esc(session.title || session.id)}</option>`),
    ].join('');
    const tokens = normalizeDesignSystem(existing || {
      description: '',
      sessionId: baseSession || null,
      sessionTitle: current ? current.title || '' : '',
    });
    // A fresh dialog starts with an empty name; an existing one keeps its name.
    tokens.name = existing ? existing.name : (current ? current.title || '' : '');
    const typeOptions = (selected) => ['serif', 'sans', 'mono'].map((kind) => `<option value="${kind}"${kind === selected ? ' selected' : ''}>${dsFontLabel(kind)}</option>`).join('');
    const enumOptions = (entries, selected) => entries.map(([value, label]) => `<option value="${value}"${value === selected ? ' selected' : ''}>${label}</option>`).join('');
    showDialog(
      `<h2>${existing ? 'Edit design system' : 'Create design system'}</h2>
       <p class="muted">Design systems capture a complete visual language. Apply one from the composer to shape every UI answer in that chat.</p>
       <div class="ds-editor">
         <div class="ds-editor-form">
           <div class="ds-editor-subhead">Identity</div>
           <label class="field"><span>Name</span><input id="u-design-name" data-ds-field maxlength="80" placeholder="Storefront UI" value="${attr(tokens.name)}" /></label>
           <label class="field"><span>Description</span><textarea id="u-design-desc" data-ds-field rows="2" placeholder="Warm editorial commerce with generous spacing.">${esc(tokens.description)}</textarea></label>
           <div class="ds-editor-row">
             <label class="field"><span>Source chat</span><select id="u-design-session" data-ds-field>${options}</select></label>
             <label class="field"><span>Mode</span><select id="u-design-mode" data-ds-field>${enumOptions([['dark', 'Dark'], ['light', 'Light'], ['auto', 'Auto']], tokens.mode)}</select></label>
           </div>

           <div class="ds-editor-subhead">Palette</div>
           <div class="ds-colors">
             ${designColorField('background', 'Background', tokens.colors.background)}
             ${designColorField('surface', 'Surface', tokens.colors.surface)}
             ${designColorField('text', 'Text', tokens.colors.text)}
             ${designColorField('accent', 'Accent', tokens.colors.accent)}
             ${designColorField('muted', 'Muted text', tokens.colors.muted)}
             ${designColorField('border', 'Border', tokens.colors.border)}
           </div>

           <div class="ds-editor-subhead">Typography</div>
           <div class="ds-editor-row">
             <label class="field"><span>Display type</span><select id="u-design-display" data-ds-field>${typeOptions(tokens.typography.display)}</select></label>
             <label class="field"><span>Body type</span><select id="u-design-body" data-ds-field>${typeOptions(tokens.typography.body)}</select></label>
           </div>
           <label class="field"><span>Type scale</span><select id="u-design-scale" data-ds-field>${enumOptions([['compact', 'Compact'], ['default', 'Default'], ['generous', 'Generous']], tokens.typography.scale)}</select></label>

           <div class="ds-editor-subhead">Shape &amp; elevation</div>
           <label class="field"><span>Corner radius <code id="u-design-radius-value">${tokens.shape.radius}px</code></span><input id="u-design-radius" data-ds-field type="range" min="0" max="28" step="1" value="${tokens.shape.radius}" /></label>
           <div class="ds-editor-row">
             <label class="field"><span>Borders</span><select id="u-design-borderstyle" data-ds-field>${enumOptions([['none', 'None'], ['hairline', 'Hairline'], ['strong', 'Strong']], tokens.shape.border)}</select></label>
             <label class="field"><span>Shadows</span><select id="u-design-shadow" data-ds-field>${enumOptions([['none', 'None'], ['soft', 'Soft'], ['elevated', 'Elevated']], tokens.shape.shadow)}</select></label>
           </div>

           <div class="ds-editor-subhead">Layout</div>
           <div class="ds-editor-row">
             <label class="field"><span>Density</span><select id="u-design-density" data-ds-field>${enumOptions([['compact', 'Compact'], ['comfortable', 'Comfortable'], ['spacious', 'Spacious']], tokens.layout.density)}</select></label>
             <label class="field"><span>Content width</span><select id="u-design-width" data-ds-field>${enumOptions([['narrow', 'Narrow'], ['standard', 'Standard'], ['wide', 'Wide']], tokens.layout.width)}</select></label>
           </div>

           <div class="ds-editor-subhead">Style</div>
           <div class="ds-editor-row">
             <label class="field"><span>Icons</span><select id="u-design-icons" data-ds-field>${enumOptions([['line', 'Line'], ['filled', 'Filled'], ['duotone', 'Duotone']], tokens.style.icons)}</select></label>
             <label class="field"><span>Imagery</span><select id="u-design-imagery" data-ds-field>${enumOptions([['photographic', 'Photographic'], ['illustrated', 'Illustrated'], ['abstract', 'Abstract'], ['none', 'None']], tokens.style.imagery)}</select></label>
           </div>
           <div class="ds-editor-row">
             <label class="field"><span>Motion</span><select id="u-design-motion" data-ds-field>${enumOptions([['none', 'None'], ['subtle', 'Subtle'], ['lively', 'Lively']], tokens.style.motion)}</select></label>
             <label class="field"><span>Surfaces</span><select id="u-design-surface-style" data-ds-field>${enumOptions([['flat', 'Flat'], ['layered', 'Layered'], ['glass', 'Glass']], tokens.style.surface)}</select></label>
           </div>

           <div class="ds-editor-subhead">Voice &amp; guidelines</div>
           <label class="field"><span>Voice and tone</span><textarea id="u-design-voice" data-ds-field rows="2" placeholder="Direct, warm and specific. Prefer short sentences.">${esc(tokens.voice)}</textarea></label>
           <label class="field"><span>Guidelines</span><textarea id="u-design-instructions" data-ds-field rows="3" placeholder="Use generous whitespace, sentence case, and one accent per screen.">${esc(tokens.instructions)}</textarea></label>
         </div>
         <div class="ds-editor-preview">
           <div class="ds-editor-preview-head">Live preview</div>
           <div id="u-design-preview">${designPreviewHtml(tokens)}</div>
         </div>
       </div>
       <div class="dialog-actions ds-editor-actions"><button type="button" class="primary" data-dialog="save">${existing ? 'Save changes' : 'Create design system'}</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'save') return hideDialog(false);
        const fields = readDesignForm();
        if (!fields.name) return toast('Name is required', 'error');
        hideDialog(false);
        const now = Date.now();
        if (existing) {
          state.designSystems = state.designSystems.map((entry) => entry.id === existing.id
            ? { ...fields, id: existing.id, createdAt: existing.createdAt, updatedAt: now }
            : entry);
          toast(`Saved “${fields.name}”`);
        } else {
          state.designSystems = [...(state.designSystems || []), { ...fields, id: `ds-${now}`, createdAt: now, updatedAt: now }];
          toast(`Created “${fields.name}”`);
        }
        await persistDesignSystems();
        updateDesignChip();
        if (state.designLibraryOpen) renderDesignLibrary();
      },
      null,
      { wide: true },
    );
    const host = $('#u-action-body');
    if (host) {
      $$('[data-ds-field]', host).forEach((field) => {
        field.oninput = updateDesignPreview;
        field.onchange = updateDesignPreview;
      });
    }
  }

  /* --------------------------------------------------- design system manager */

  function syncDesignLibraryPanel() {
    const panel = $('#u-design-view');
    if (!panel) return;
    const onMainView = state.view === 'chat' || state.view === 'code';
    const open = onMainView && state.designLibraryOpen;
    setOverlayVisible(panel, open);
    panel.classList.toggle('active', open);
  }

  async function openDesignLibrary() {
    if (state.view === 'routines') switchView('code', { silent: true, push: false });
    else if (!['chat', 'code'].includes(state.view)) switchView('chat', { silent: true, push: false });
    const view = currentMainView();
    if (state.customizeOpen[view]) {
      state.customizeOpen[view] = false;
      syncCustomizePanel();
    }
    state.artifactLibraryOpen = false;
    state.projectsLibraryOpen = false;
    state.designLibraryOpen = true;
    syncArtifactLibraryPanel();
    syncProjectsLibraryPanel();
    syncDesignLibraryPanel();
    renderDesignLibrary();
  }

  function closeDesignLibrary() {
    state.designLibraryOpen = false;
    syncDesignLibraryPanel();
  }

  function designLibraryItems() {
    const query = String(state.designQuery || '').trim().toLowerCase();
    const filter = state.designFilter || 'all';
    const active = activeDesignSystem();
    const items = (state.designSystems || []).filter((system) => {
      if (filter === 'chats' && !system.sessionId) return false;
      if (filter === 'manual' && system.sessionId) return false;
      if (filter === 'active' && (!active || active.id !== system.id)) return false;
      if (!query) return true;
      return `${system.name} ${system.description} ${system.instructions} ${system.sessionTitle}`.toLowerCase().includes(query);
    });
    return items.slice().sort((a, b) => {
      if (state.designSort === 'name') return a.name.localeCompare(b.name);
      if (state.designSort === 'updated') return b.updatedAt - a.updatedAt;
      if (state.designSort === 'oldest') return a.createdAt - b.createdAt;
      return b.createdAt - a.createdAt;
    });
  }

  function designSwatch(color) {
    return `<span class="design-lib-swatch" style="background:${safeColor(color, '#000000')}"></span>`;
  }

  function designLibraryRowHtml(system) {
    const active = activeDesignSystem();
    const inUse = Boolean(active && active.id === system.id);
    const meta = [system.description, system.sessionId && system.sessionTitle ? `From “${system.sessionTitle}”` : 'Manual']
      .filter(Boolean)
      .join(' · ');
    const badges = [
      inUse ? '<span class="cc-badge accent">In use</span>' : '',
      `<span class="cc-badge">${esc(dsFontLabel(system.typography.display))}</span>`,
      `<span class="cc-badge">${esc(cap(system.layout.density))}</span>`,
      `<span class="cc-badge">${esc(artifactDate(new Date(system.createdAt || Date.now()).toISOString()))}</span>`,
    ].filter(Boolean).join('');
    return `<div class="cc-card${inUse ? ' selected' : ''}" data-design-row="${attr(system.id)}">
      <span class="cc-card-actions">
        <button type="button" data-design-use="${attr(system.id)}" title="Use in this chat" aria-label="Use in this chat">${PLAY_SVG}</button>
        <button type="button" data-design-edit="${attr(system.id)}" title="Edit design system" aria-label="Edit design system">${PENCIL_SVG}</button>
        <button type="button" data-design-duplicate="${attr(system.id)}" title="Duplicate design system" aria-label="Duplicate design system">${COPY_SVG}</button>
        <button type="button" class="danger" data-design-delete="${attr(system.id)}" title="Delete design system" aria-label="Delete design system">${artifactIcon('trash')}</button>
      </span>
      <button type="button" class="cc-card-main" data-design-use="${attr(system.id)}" title="Use ${attr(system.name)} in this chat">
        <span class="cc-card-top">
          <span class="design-lib-swatches" title="${attr(`${tr('ui.palette', 'Palette')}: ${system.colors.background} ${system.colors.surface} ${system.colors.border} ${system.colors.muted} ${system.colors.accent}`)}">
            ${designSwatch(system.colors.background)}${designSwatch(system.colors.surface)}${designSwatch(system.colors.border)}${designSwatch(system.colors.muted)}${designSwatch(system.colors.accent)}
          </span>
          <span class="cc-card-name">${esc(system.name)}</span>
        </span>
        <span class="cc-card-desc">${esc(meta || 'No description')}</span>
        <span class="cc-card-foot"><span class="cc-card-tags">${badges}</span></span>
      </button>
    </div>`;
  }

  function renderDesignLibrary() {
    const list = $('#u-design-lib-list');
    if (!list) return;
    const items = designLibraryItems();
    const badge = $('#u-design-view-badge');
    if (badge) badge.textContent = String((state.designSystems || []).length);
    const summary = $('#u-design-summary');
    if (summary) {
      const total = (state.designSystems || []).length;
      const inUse = activeDesignSystem();
      const filtered = items.length !== total;
      const noun = localizeValue(items.length === 1 ? 'design system' : 'design systems')
        || (items.length === 1 ? 'design system' : 'design systems');
      const ofWord = localizeValue('of') || 'of';
      const count = `${items.length}${filtered ? ` ${ofWord} ${total}` : ''} ${noun}`;
      summary.innerHTML = total
        ? `<span>${esc(count)}</span>${inUse
          ? `<span class="design-lib-summary-use">In use: <strong>${esc(inUse.name)}</strong><button type="button" class="quiet" data-design-clear title="Use no design system in this chat">Clear</button></span>`
          : ''}`
        : '';
    }
    list.innerHTML = items.length
      ? items.map(designLibraryRowHtml).join('')
      : (state.designSystems || []).length
        ? `<div class="cc-empty">
            <span class="cc-empty-icon">${artifactTypeIcon('folder')}</span>
            <strong>No design systems match</strong>
            <span>Try another search or filter.</span>
          </div>`
        : `<button type="button" class="cc-new" data-design-empty-new>
            <span class="cc-new-plus">+</span>
            <span>Create design system</span>
          </button>
          <div class="cc-empty">
            <span class="cc-empty-icon">${artifactTypeIcon('folder')}</span>
            <strong>No design systems yet</strong>
            <span>Create one from a palette and type pairing, or mark any chat from its ••• menu.</span>
          </div>`;
  }

  async function duplicateDesignSystem(id) {
    const source = (state.designSystems || []).find((entry) => entry.id === id);
    if (!source) return;
    const copy = normalizeDesignSystem({
      ...source,
      id: `ds-${Date.now()}`,
      name: `${source.name} copy`,
      sessionId: null,
      sessionTitle: '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    state.designSystems = [...(state.designSystems || []), copy];
    await persistDesignSystems();
    renderDesignLibrary();
    toast(`Duplicated “${source.name}”`);
  }

  async function deleteDesignSystem(id) {
    const system = (state.designSystems || []).find((entry) => entry.id === id);
    if (!system) return;
    if (!window.confirm(`Delete the ${system.name} design system?`)) return;
    state.designSystems = state.designSystems.filter((entry) => entry.id !== id);
    if (state.designSystemBySession) {
      state.designSystemBySession = Object.fromEntries(Object.entries(state.designSystemBySession).filter(([, value]) => value !== id));
      await persistDesignSystemSessions();
    }
    await persistDesignSystems();
    updateDesignChip();
    renderDesignLibrary();
    toast(`Deleted “${system.name}”`);
  }

  function bindDesignLibrary() {
    const list = $('#u-design-lib-list');
    if (list) {
      list.onclick = async (event) => {
        const empty = event.target.closest('[data-design-empty-new]');
        if (empty) return showDesignSystemDialog();
        const use = event.target.closest('[data-design-use]');
        if (use) return setActiveDesignSystem(use.dataset.designUse);
        const edit = event.target.closest('[data-design-edit]');
        if (edit) return showDesignSystemDialog(edit.dataset.designEdit);
        const duplicate = event.target.closest('[data-design-duplicate]');
        if (duplicate) return duplicateDesignSystem(duplicate.dataset.designDuplicate);
        const remove = event.target.closest('[data-design-delete]');
        if (remove) return deleteDesignSystem(remove.dataset.designDelete);
      };
    }
    const search = $('#u-design-search');
    if (search) search.oninput = () => {
      state.designQuery = search.value;
      renderDesignLibrary();
    };
    const sort = $('#u-design-sort');
    if (sort) {
      sort.value = state.designSort;
      sort.onchange = () => {
        state.designSort = sort.value;
        renderDesignLibrary();
      };
    }
    $$('#u-design-chips .library-chip').forEach((chip) => chip.addEventListener('click', () => {
      state.designFilter = chip.dataset.designFilter;
      $$('#u-design-chips .library-chip').forEach((entry) => entry.classList.toggle('active', entry === chip));
      renderDesignLibrary();
    }));
    const create = $('#u-design-new');
    if (create) create.onclick = () => showDesignSystemDialog();
    const summary = $('#u-design-summary');
    if (summary) summary.onclick = (event) => {
      if (event.target.closest('[data-design-clear]')) clearActiveDesignSystem();
    };
    const close = $('#u-design-view-close');
    if (close) close.onclick = closeDesignLibrary;
  }

  function showDesignSystemMenu(anchor) {
    const active = activeDesignSystem();
    const systems = (state.designSystems || []).slice().sort((a, b) => b.updatedAt - a.updatedAt);
    const items = [
      ...systems.map((system) => ({ label: system.name, value: system.id, active: Boolean(active && active.id === system.id) })),
      ...(systems.length ? [{ separator: true }] : []),
      { label: 'Create design system...', value: '__new' },
      { label: 'Manage design systems...', value: '__manage' },
      ...(active ? [{ separator: true }, { label: 'Remove from this chat', value: '__none' }] : []),
    ];
    showPopover(anchor, items, async (value) => {
      if (value === '__new') return showDesignSystemDialog();
      if (value === '__manage') return openDesignLibrary();
      if (value === '__none') return clearActiveDesignSystem();
      return setActiveDesignSystem(value);
    });
  }

  async function createProject(prefillSessionId) {
    const targetSession = prefillSessionId ? String(prefillSessionId) : '';
    const fallback = await getDefaultFolder();
    showDialog(
      `<h2>New project</h2>
       <p class="muted">${targetSession ? 'The chat you picked is added to the new project.' : 'Projects group related chats and keep their own working folder.'}</p>
       <label class="field"><span>Project name</span><input id="u-project-name" placeholder="Storefront app" /></label>
       <label class="field"><span>Project folder</span>
         <span class="folder-picker">
           <input id="u-project-folder" readonly title="${attr(fallback)}" />
           <button type="button" class="ghost" id="u-project-folder-choose">Choose...</button>
         </span>
       </label>
       <p class="muted small">Defaults to your home folder. Pick a directory to scope the project.</p>
       <label class="field"><span>Custom instructions</span><textarea id="u-project-instructions" rows="3" placeholder="How should every chat in this project behave?">${''}</textarea></label>
       <div class="dialog-actions"><button type="button" class="primary" data-dialog="create">Create project</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'create') return hideDialog(false);
        const name = (($('#u-project-name') || {}).value || '').trim();
        if (!name) return toast('A project name is required', 'error');
        const folder = (($('#u-project-folder') || {}).value || fallback).trim() || fallback;
        // A chat chosen from its menu is assigned immediately, so the project
        // is populated as soon as it is created instead of on a second pick.
        const project = { id: `project-${Date.now()}`, name: name.slice(0, 60), folder, sessions: targetSession ? [targetSession] : [], collapsed: false, instructions: (($('#u-project-instructions') || {}).value || '').trim(), knowledge: [] };
        state.projects.push(project);
        await persistSetting('projects', state.projects);
        hideDialog(false);
        if (state.projectsLibraryOpen) renderProjectsLibrary();
        if (targetSession) {
          renderSidebarSections();
          if (targetSession === state.sessionId) await syncWorkspaceRoot();
          toast(`Chat added to ${project.name}`);
          return;
        }
        // Creating a project without a chat starts it: a fresh chat is attached
        // and focused so typing can begin immediately.
        await newSessionInProject(project, { silentToast: true });
        toast(`Project ${name} created`);
      }
    );
    const field = $('#u-project-folder');
    if (field) field.value = fallback;
    const choose = $('#u-project-folder-choose');
    if (choose) {
      choose.addEventListener('click', async () => {
        const picked = await pickFolder(field ? field.value : fallback, 'Choose project folder');
        if (picked && field) field.value = picked;
      });
    }
  }

function openProjectMenu(anchor, projectId) {
    const project = state.projects.find((entry) => entry.id === projectId);
    if (!project) return;
    const sectionItems = [
      { label: 'No section', value: '__none', active: !project.section },
      ...state.groups.map((group) => ({ label: group.name, value: group.id, active: project.section === group.id })),
      { label: '+ New section...', value: '__new' },
    ];
    const chatCount = (project.sessions || []).length;
    const chatWord = chatCount === 1 ? (localizeValue('chat') || 'chat') : (localizeValue('chats') || 'chats');
    const header = { header: true, label: `${chatCount} ${chatWord}${project.folder ? ` · ${project.folder}` : ''}` };
    const items = [
      header,
      { label: project.pinned ? 'Unpin' : 'Pin', value: 'pin', active: Boolean(project.pinned) },
      { label: 'Edit project', value: 'edit' },
      { label: 'Section', value: 'section', submenu: sectionItems },
      { label: 'Open in File Manager', value: 'open' },
      { label: 'New chat in project', value: 'chat' },
      { label: project.archived ? 'Unarchive chats' : 'Archive chats', value: 'archive', active: Boolean(project.archived) },
      { separator: true },
      { label: 'Remove project', value: 'delete', danger: true },
    ];
    showPopover(anchor, items, async (value) => {
      if (value === 'pin') await toggleProjectPin(project);
      else if (value === 'edit') await editProject(project);
      else if (value === 'open') await openProjectFolder(project);
      else if (value === 'chat') await newSessionInProject(project);
      else if (value === 'archive') await toggleProjectArchive(project);
      else if (value === 'delete') await deleteProject(project);
      else if (value === '__none') await setProjectSection(project, '');
      else if (value === '__new') await newProjectSection(project);
      else if (String(value).startsWith('group-')) await setProjectSection(project, value);
    });
  }

  function openGroupMenu(anchor, groupId) {
    const group = state.groups.find((entry) => entry.id === groupId);
    if (!group) return;
    const count = (group.sessions || []).length;
    const chatWord = count === 1 ? (localizeValue('chat') || 'chat') : (localizeValue('chats') || 'chats');
    const items = [
      { header: true, label: `${count} ${chatWord}` },
      { label: 'Open in new window', value: 'window' },
      { label: group.pinned ? 'Unpin' : 'Pin', value: 'pin', active: Boolean(group.pinned), shortcut: 'P' },
      { label: 'Edit / rename group', value: 'rename', shortcut: 'R' },
      { label: 'New chat in group', value: 'chat' },
      { label: group.archived ? 'Unarchive chats' : 'Archive chats', value: 'archive', active: Boolean(group.archived) },
      { separator: true },
      { label: 'Remove group', value: 'delete', danger: true, shortcut: 'D' },
    ];
    showPopover(anchor, items, async (value) => {
      if (value === 'window') {
        const first = (group.sessions || []).map((id) => resolveSession(id)).find(Boolean);
        if (first) await openInNewWindow(first.id);
        else toast('Create a chat in this group before opening a new window', 'error');
      } else if (value === 'pin') await toggleGroupPin(group);
      else if (value === 'rename') await renameGroup(group);
      else if (value === 'chat') await newSessionInGroup(group);
      else if (value === 'archive') await toggleGroupArchive(group);
      else if (value === 'delete') await deleteGroup(group);
    }, { shortcuts: { p: 'pin', r: 'rename', d: 'delete' } });
  }

  async function persistGroupsAndRender() {
    await persistSetting('groups', state.groups);
    renderSidebarSections();
  }

  async function toggleGroupPin(group) {
    group.pinned = !group.pinned;
    await persistGroupsAndRender();
    toast(group.pinned ? `Pinned ${group.name}` : `Unpinned ${group.name}`);
  }

  async function toggleGroupArchive(group) {
    group.archived = !group.archived;
    await persistGroupsAndRender();
    toast(group.archived ? `Archived chats in ${group.name}` : `Restored ${group.name}`);
  }

  async function renameGroup(group) {
    showDialog(
      `<h2>Rename group</h2>
       <label class="field"><span>Group name</span><input id="u-group-rename" value="${attr(group.name)}" /></label>
       <div class="dialog-actions"><button type="button" class="primary" data-dialog="save">Save</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'save') return hideDialog(false);
        const name = (($('#u-group-rename') || {}).value || '').trim();
        if (!name) return toast('A group name is required', 'error');
        group.name = name.slice(0, 60);
        await persistGroupsAndRender();
        hideDialog(false);
        toast('Group renamed');
      }
    );
  }

  async function deleteGroup(group) {
    showDialog(
      `<h2>Remove group</h2><p>Remove <strong>${esc(group.name)}</strong>? Its chats stay in Recents.</p>
       <div class="dialog-actions"><button type="button" class="danger" data-dialog="delete">Remove group</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'delete') return hideDialog(false);
        state.groups = state.groups.filter((entry) => entry.id !== group.id);
        await persistGroupsAndRender();
        hideDialog(false);
        toast('Group removed');
      }
    );
  }

  async function newSessionInGroup(group) {
    await newSession({ silent: true });
    group.sessions = [...new Set([...(group.sessions || []), state.sessionId])];
    group.collapsed = false;
    await persistGroupsAndRender();
    toast(`New chat in ${group.name}`);
  }

  async function toggleProjectPin(project) {
    project.pinned = !project.pinned;
    await persistSetting('projects', state.projects);
    renderSidebarSections();
    if (state.projectsLibraryOpen) renderProjectsLibrary();
    toast(project.pinned ? `Pinned ${project.name}` : `Unpinned ${project.name}`);
  }

  async function toggleProjectArchive(project) {
    project.archived = !project.archived;
    await persistSetting('projects', state.projects);
    renderSidebarSections();
    // The Projects window can be open on the Archived tab while the archive
    // action comes from the sidebar menu; refresh it so the row moves at once.
    if (state.projectsLibraryOpen) renderProjectsLibrary();
    toast(project.archived ? `Archived chats in ${project.name}` : `Restored ${project.name}`);
  }

  async function setProjectSection(project, sectionId) {
    const previous = project.section;
    project.section = sectionId;
    await persistSetting('projects', state.projects);
    // Moving the last project out of a section leaves an empty heading behind.
    if (previous && previous !== sectionId) await pruneEmptyGroups();
    renderSidebarSections();
    const label = state.groups.find((group) => group.id === sectionId);
    toast(label ? `Section: ${label.name}` : 'Section cleared');
  }

  async function newProjectSection(project) {
    showDialog(
      `<h2>New section</h2>
       <p class="muted">Sections group projects in the sidebar.</p>
       <label class="field"><span>Section name</span><input id="u-section-name" placeholder="Clients" /></label>
       <div class="dialog-actions"><button type="button" class="primary" data-dialog="create">Create section</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'create') return hideDialog(false);
        const name = (($('#u-section-name') || {}).value || '').trim();
        if (!name) return toast('A section name is required', 'error');
        const id = `section-${Date.now()}`;
        state.groups.push({ id, name: name.slice(0, 60), sessions: [], collapsed: true });
        project.section = id;
        await persistSetting('groups', state.groups);
        await persistSetting('projects', state.projects);
        hideDialog(false);
        renderSidebarSections();
        toast(`Section ${name} created`);
      }
    );
  }

  async function openProjectFolder(project) {
    const folder = project.folder || state.defaultFolder || '';
    if (!folder) return toast('No folder is set for this project', 'error');
    if (!window.ultron || typeof window.ultron.openPath !== 'function') {
      return toast(`Project folder: ${folder}`);
    }
    try {
      const res = await window.ultron.openPath(folder);
      if (res && res.error) toast(res.error, 'error');
    } catch (error) {
      toast(`Could not open folder: ${error.message}`, 'error');
    }
  }

  async function editProject(project) {
    const fallback = project.folder || await getDefaultFolder();
    let knowledge = Array.isArray(project.knowledge) ? project.knowledge.slice() : [];
    const knowledgeHtml = () => knowledge.length
      ? knowledge.map((file) => `<div class="project-knowledge-row"><span class="project-knowledge-path" title="${attr(file)}">${esc(file)}</span><button type="button" class="ghost sm" data-knowledge-remove="${attr(file)}" title="Remove">✕</button></div>`).join('')
      : '<p class="muted small">No knowledge files yet. Attach specs, briefs or research notes.</p>';
    showDialog(
      `<h2>Edit project</h2>
       <label class="field"><span>Project name</span><input id="u-project-edit-name" value="${attr(project.name)}" /></label>
       <label class="field"><span>Project folder</span>
         <span class="folder-picker">
           <input id="u-project-edit-folder" readonly value="${attr(fallback)}" title="${attr(fallback)}" />
           <button type="button" class="ghost" id="u-project-edit-folder-choose">Choose...</button>
         </span>
       </label>
       <label class="field"><span>Custom instructions</span><textarea id="u-project-edit-instructions" rows="3" placeholder="How should every chat in this project behave?">${esc(project.instructions || '')}</textarea></label>
       <div class="field"><span>Project knowledge</span>
         <div class="project-knowledge-list" id="u-project-knowledge-list">${knowledgeHtml()}</div>
         <button type="button" class="ghost project-knowledge-add" id="u-project-knowledge-add"><span aria-hidden="true">+</span> Attach files...</button>
       </div>
       <div class="dialog-actions"><button type="button" class="primary" data-dialog="save">Save</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'save') return hideDialog(false);
        const name = (($('#u-project-edit-name') || {}).value || '').trim();
        if (!name) return toast('A project name is required', 'error');
        const folder = (($('#u-project-edit-folder') || {}).value || fallback).trim() || fallback;
        project.name = name.slice(0, 60);
        project.folder = folder;
        project.instructions = (($('#u-project-edit-instructions') || {}).value || '').trim();
        project.knowledge = knowledge.slice(0, 24);
        await persistSetting('projects', state.projects);
        hideDialog(false);
        renderSidebarSections();
        if (state.projectsLibraryOpen) renderProjectsLibrary();
        await syncWorkspaceRoot();
        toast('Project updated');
      }
    );
    const field = $('#u-project-edit-folder');
    const choose = $('#u-project-edit-folder-choose');
    if (choose) {
      choose.addEventListener('click', async () => {
        const picked = await pickFolder(field ? field.value : fallback, 'Choose project folder');
        if (picked && field) field.value = picked;
      });
    }
    const list = $('#u-project-knowledge-list');
    const refresh = () => { if (list) list.innerHTML = knowledgeHtml(); };
    if (list) {
      list.addEventListener('click', (event) => {
        const remove = event.target.closest('[data-knowledge-remove]');
        if (!remove) return;
        knowledge = knowledge.filter((file) => file !== remove.dataset.knowledgeRemove);
        refresh();
      });
    }
    const addFiles = $('#u-project-knowledge-add');
    if (addFiles) {
      addFiles.addEventListener('click', async () => {
        const picked = await chooseKnowledgeFiles();
        if (!picked.length) return;
        knowledge = [...new Set([...knowledge, ...picked])];
        refresh();
      });
    }
  }

  async function chooseKnowledgeFiles() {
    if (window.ultron && typeof window.ultron.chooseFiles === 'function') {
      const res = await window.ultron.chooseFiles({ title: 'Attach project knowledge' });
      return (res && res.ok && Array.isArray(res.paths)) ? res.paths : [];
    }
    return [];
  }
  async function setProjectFolder(project) {
    const picked = await pickFolder(project.folder || state.defaultFolder, `Folder for ${project.name}`);
    if (!picked) return;
    project.folder = picked;
    await persistSetting('projects', state.projects);
    renderSidebarSections();
    await syncWorkspaceRoot();
    toast('Project folder updated');
  }

  async function renameProject(project) {
    showDialog(
      `<h2>Rename project</h2>
       <label class="field"><span>Project name</span><input id="u-project-rename" value="${attr(project.name)}" /></label>
       <div class="dialog-actions"><button type="button" class="primary" data-dialog="save">Save</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'save') return hideDialog(false);
        const value = (($('#u-project-rename') || {}).value || '').trim();
        if (!value) return toast('A project name is required', 'error');
        project.name = value.slice(0, 60);
        await persistSetting('projects', state.projects);
        hideDialog(false);
        renderSidebarSections();
        toast('Project renamed');
      }
    );
  }

  async function deleteProject(project) {
    showDialog(
      `<h2>Delete project</h2>
       <p>Remove <strong>${esc(project.name)}</strong>? Its chats stay in Recents.</p>
       <div class="dialog-actions"><button type="button" class="danger" data-dialog="delete">Delete</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'delete') return hideDialog(false);
        state.projects = state.projects.filter((entry) => entry.id !== project.id);
        await persistSetting('projects', state.projects);
        hideDialog(false);
        renderSidebarSections();
        if (state.projectsLibraryOpen) renderProjectsLibrary();
        toast('Project deleted');
      }
    );
  }

  async function newSessionInProject(project, options = {}) {
    // Starting a project always hands the user a fresh, focused composer:
    // the chat is created first, attached to the project, then the prompt
    // field is focused so typing can begin immediately.
    if (!['chat', 'code'].includes(state.view)) switchView('chat', { silent: true, push: false });
    await newSession({ silent: true });
    project.sessions = [...new Set([...(project.sessions || []), state.sessionId])];
    project.collapsed = false;
    await persistSetting('projects', state.projects);
    renderSidebarSections();
    await syncWorkspaceRoot();
    closeCustomize();
    closeArtifactLibrary();
    closeProjectsLibrary();
    closeDesignLibrary();
    updateSessionHeading();
    updateRepoHeader();
    if (window.innerWidth <= 760) setSidebar(false);
    const input = composerInput();
    if (input) input.focus();
    if (!options.silentToast) toast(`New chat in ${project.name}`);
  }

  /* The old modal overview is superseded by the Projects window, which has
   * search, sorting and per-row actions. Keep the name as a thin alias. */
  function openProjectsOverview() {
    return openProjectsLibrary();
  }

  function assignProject(sessionId, anchor) {
    const items = state.projects.map((project) => ({ label: project.name, value: project.id, active: (project.sessions || []).includes(sessionId) }));
    items.push({ label: '+ New project…', value: '__new' });
    if (items.length === 1) return createProject(sessionId);
    showPopover(anchor || $('#u-session-heading'), items, async (value) => {
      if (value === '__new') return createProject(sessionId);
      state.projects = state.projects.map((project) => ({
        ...project,
        sessions: project.id === value
          ? [...new Set([...(project.sessions || []), sessionId])]
          : (project.sessions || []).filter((id) => id !== sessionId),
      }));
      await persistSetting('projects', state.projects);
      renderSidebarSections();
      if (sessionId === state.sessionId) await syncWorkspaceRoot();
      toast('Chat moved to project');
    });
  }

  /* A group with no chats is dead weight in the sidebar. Remove it as soon as
   * its last chat leaves, but keep groups that are used as project sections
   * (those legitimately have no chats of their own). */
  async function pruneEmptyGroups() {
    const sectioned = new Set(state.projects.map((project) => project.section).filter(Boolean));
    const next = state.groups.filter((group) => (group.sessions || []).length > 0 || sectioned.has(group.id));
    if (next.length === state.groups.length) return false;
    state.groups = next;
    await persistSetting('groups', state.groups);
    return true;
  }

  function createGroup(prefillSessionId) {
    showDialog(
      `<h2>New group</h2>
       <p class="muted">Groups are a lightweight way to collect related chats.</p>
       <label class="field"><span>Group name</span><input id="u-group-name" placeholder="Release work" /></label>
       <div class="dialog-actions"><button type="button" class="primary" data-dialog="create">Create group</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'create') return hideDialog(false);
        const name = (($('#u-group-name') || {}).value || '').trim();
        if (!name) return toast('A group name is required', 'error');
        const id = `group-${Date.now()}`;
        const target = prefillSessionId || state.sessionId;
        state.groups.push({ id, name: name.slice(0, 60), sessions: target ? [target] : [], collapsed: false });
        await persistSetting('groups', state.groups);
        hideDialog(false);
        renderSidebarSections();
        toast(`Group ${name} created`);
        return id;
      }
    );
  }

  function assignGroup(sessionId, anchor) {
    const items = state.groups.map((group) => ({
      label: group.name,
      value: group.id,
      active: (group.sessions || []).includes(sessionId),
    }));
    items.push({ label: '+ New group…', value: '__new' });
    const target = anchor || $('#u-session-heading');
    if (items.length === 1) return createGroup(sessionId);
    showPopover(target, items, async (value) => {
      if (value === '__new') return createGroup(sessionId);
      state.groups = state.groups.map((group) => ({
        ...group,
        sessions: group.id === value
          ? [...new Set([...(group.sessions || []), sessionId])]
          : (group.sessions || []).filter((id) => id !== sessionId),
      }));
      await persistSetting('groups', state.groups);
      await pruneEmptyGroups();
      renderSidebarSections();
      toast('Chat added to group');
    });
  }

  async function openInNewWindow(sessionId) {
    if (!window.ultron || typeof window.ultron.openSessionWindow !== 'function') {
      return toast('New windows are unavailable', 'error');
    }
    try {
      const res = await window.ultron.openSessionWindow({ id: sessionId });
      if (res && res.ok === false) toast(res.error || 'Could not open a new window', 'error');
      else toast('Opened chat in a new window');
    } catch (error) {
      toast('Could not open a new window: ' + error.message, 'error');
    }
  }

  /* Resolve a ?view=<name> tab request into the matching shell surface. */
  async function applyToolView(view) {
    const name = String(view || '').toLowerCase();
    if (name === 'customize') {
      await openCustomize();
      return;
    }
    if (['chat', 'code', 'routines'].includes(name)) {
      switchView(name, { silent: true, push: false });
      return;
    }
    if (name === 'projects') {
      switchView('chat', { silent: true, push: false });
      openProjectsOverview();
      return;
    }
    if (name === 'search') {
      switchView('chat', { silent: true, push: false });
      state.searchOpen = true;
      openSearchPalette();
      return;
    }
    if (['artifacts', 'changes', 'inbox', 'browser'].includes(name)) {
      switchView('code', { silent: true, push: false });
      openPanel(name);
      return;
    }
    if (name === 'terminal') {
      switchView('code', { silent: true, push: false });
      if (!state.terminal.open) await toggleTerminal();
      return;
    }
    if (name === 'settings') {
      switchView('code', { silent: true, push: false });
      await openSettings('general');
      return;
    }
    if (name === 'usage') {
      switchView('code', { silent: true, push: false });
      await openSettings('usage');
      return;
    }
    switchView('code', { silent: true, push: false });
  }

  /* Open a sidebar tab (chat, code, artifacts, customize, projects…) as its own
   * Electron window; the shell reads ?view= on boot. */
  async function openToolWindow(view, sessionId) {
    if (!window.ultron || typeof window.ultron.openToolWindow !== 'function') {
      return toast('New windows are unavailable', 'error');
    }
    try {
      const res = await window.ultron.openToolWindow({ view, session: sessionId || undefined });
      if (res && res.ok === false) toast(res.error || 'Could not open a new window', 'error');
      else toast(`Opened ${view} in a new window`);
    } catch (error) {
      toast('Could not open a new window: ' + error.message, 'error');
    }
  }

  async function moveSessionToProject(sessionId, projectId) {
    state.projects = state.projects.map((project) => ({
      ...project,
      sessions: project.id === projectId
        ? [...new Set([...(project.sessions || []), sessionId])]
        : (project.sessions || []).filter((id) => id !== sessionId),
    }));
    await persistSetting('projects', state.projects);
    renderSidebarSections();
    toast('Chat moved to project');
  }

  async function moveSessionToGroup(sessionId, groupId) {
    state.groups = state.groups.map((group) => ({
      ...group,
      sessions: group.id === groupId
        ? [...new Set([...(group.sessions || []), sessionId])]
        : (group.sessions || []).filter((id) => id !== sessionId),
    }));
    await persistSetting('groups', state.groups);
    await pruneEmptyGroups();
    renderSidebarSections();
    toast('Chat moved to group');
  }

  /* A session can point at its own folder without changing its project. This
   * is what keeps two Code sessions independent while still letting project
   * chats share the project's memory and files by default. */
  async function writeSessionFolder(id, folder) {
    const value = String(folder || '');
    if (value) state.sessionFolders[id] = value;
    else delete state.sessionFolders[id];
    await persistSetting('sessionFolders', state.sessionFolders);
    const res = await safe('F055', 'resumeSession', { id });
    if (res && res.status === 'ok') {
      const messages = id === state.sessionId ? state.messages : (res.messages || []);
      await safe('F055', 'saveSession', {
        id,
        title: res.meta.title,
        model: res.meta.model,
        view: sessionViewOf(res.meta),
        folder: value,
        messages,
      });
    }
    if (id === state.sessionId) await syncWorkspaceRoot();
    updateRepoHeader();
    renderSidebarSections();
  }

  async function setSessionFolder(id) {
    const current = state.sessionFolders[id] || workspaceFolderFor(id) || await getDefaultFolder();
    const picked = await pickFolder(current, 'Folder for this session');
    if (!picked) return;
    await writeSessionFolder(id, picked);
    toast('Session folder updated');
  }

  async function clearSessionFolder(id) {
    await writeSessionFolder(id, '');
    toast('Session uses its project folder again');
  }

  function openSessionMenu(anchor, sessionId, align = 'left') {
    const id = sessionId || state.sessionId;
    const pinned = state.pinned.includes(id);
    const projectItems = [
      ...state.projects.map((project) => ({ label: project.name, value: project.id, active: (project.sessions || []).includes(id) })),
      { label: '+ New project...', value: '__new-project' },
    ];
    const groupItems = [
      ...state.groups.map((group) => ({ label: group.name, value: group.id, active: (group.sessions || []).includes(id) })),
      { label: '+ New group...', value: '__new-group' },
    ];
    const folderItems = [
      { label: state.sessionFolders[id] ? 'Change folder...' : 'Choose folder...', value: '__folder_choose' },
      { label: 'Use project / default', value: '__folder_clear', active: !state.sessionFolders[id] },
    ];
    const items = [
      { label: 'Open in new window', value: 'window' },
      { label: pinned ? 'Unpin' : 'Pin', value: 'pin', shortcut: 'P', active: pinned },
      { label: 'Rename', value: 'rename', shortcut: 'R' },
      { label: 'Add to project', value: 'project', submenu: projectItems },
      { label: 'Move to group', value: 'group', submenu: groupItems },
      { label: 'Session folder', value: 'folder', submenu: folderItems },
      { separator: true },
      { label: 'Delete', value: 'delete', shortcut: 'D', danger: true },
    ];
    const target = anchor || $('#u-session-heading');
    showPopover(target, items, async (value) => {
      if (value === 'pin') await togglePin(id);
      else if (value === 'rename') await renameSession(id);
      else if (value === 'window') await openInNewWindow(id);
      else if (value === 'delete') await deleteSessionById(id);
      else if (value === '__new-project') await createProject(id);
      else if (value === '__new-group') await createGroup(id);
      else if (value === '__folder_choose') await setSessionFolder(id);
      else if (value === '__folder_clear') await clearSessionFolder(id);
      else if (String(value).startsWith('project-')) await moveSessionToProject(id, value);
      else if (String(value).startsWith('group-')) await moveSessionToGroup(id, value);
    }, { align, shortcuts: { p: 'pin', r: 'rename', d: 'delete' } });
  }

  /* -------------------------------------------------------------- composer */

  /* Plus-menu glyphs. Small stroked icons keep the menu readable in both
   * themes and match the rest of the shell instead of emoji. */
  function plusMenuIcon(name) {
    const open = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
    if (name === 'files') return `${open}<path d="m4 20 4-1 9.5-9.5a2.1 2.1 0 0 0-3-3L5 16l-1 4Z"/><path d="m13.5 6.5 3 3"/></svg>`;
    if (name === 'project') return `${open}<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M12 11v5M9.5 13.5h5"/></svg>`;
    if (name === 'skills') return `${open}<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5Z"/><path d="M8 7h8M8 11h6"/></svg>`;
    if (name === 'connectors') return `${open}<rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/></svg>`;
    if (name === 'design') return `${open}<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3"/><path d="M12 3.5v4M12 16.5v4M3.5 12h4M16.5 12h4"/></svg>`;
    if (name === 'plugins') return `${open}<path d="M9 3v5M15 3v5"/><path d="M7 8h10v5a5 5 0 0 1-10 0Z"/><path d="M12 18v3"/></svg>`;
    if (name === 'web') return `${open}<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.4 3.8 5.3 3.8 8.5S14.5 18.1 12 20.5c-2.5-2.4-3.8-5.3-3.8-8.5S9.5 5.9 12 3.5Z"/></svg>`;
    if (name === 'memory') return `${open}<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2.5v3.5M15 2.5v3.5M9 18v3.5M15 18v3.5M2.5 9H6M2.5 15H6M18 9h3.5M18 15h3.5"/></svg>`;
    return `${open}<circle cx="12" cy="12" r="8"/></svg>`;
  }

  function plusMenuItem({ action, icon, label, hint, submenu, toggle }) {
    const stateOn = toggle === 'websearch' ? state.webSearchEnabled : toggle === 'memory' ? state.memoryEnabled : false;
    const check = toggle ? `<svg class="plus-menu-check${stateOn ? ' on' : ''}" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 12.5 9.5 18 20 6.5"/></svg>` : '';
    const button = `<button type="button" class="plus-menu-item" role="menuitem" data-action="${action}"${toggle ? ` data-plus-toggle="${toggle}" aria-pressed="${stateOn}"` : ''}>
      <span class="plus-menu-icon plus-icon-${icon}">${plusMenuIcon(icon)}</span>
      <span class="plus-menu-label">${esc(label)}</span>
      <span class="plus-menu-tail">${hint ? `<kbd>${esc(hint)}</kbd>` : submenu ? '<span class="plus-menu-chev" aria-hidden="true">›</span>' : check}</span>
    </button>`;
    // Submenus are hover/focus panels anchored to the right of their row.
    if (!submenu) return button;
    return `<div class="plus-menu-row" data-plus-submenu="${submenu}">${button}<div class="plus-submenu-panel" role="menu"></div></div>`;
  }

  function plusSubmenuItem(label, action, value, hint) {
    return `<button type="button" class="plus-submenu-item" role="menuitem" data-action="${action}"${value ? ` data-plus-value="${attr(value)}"` : ''}>
      <span class="plus-submenu-label">${esc(label)}</span>
      ${hint ? `<span class="plus-submenu-hint">${esc(hint)}</span>` : ''}
    </button>`;
  }

  /* Submenu data is filled lazily: projects are local, skills and connectors
   * come from their feature modules. Each panel hydrates once. */
  async function hydratePlusSubmenu(kind, panel) {
    if (!panel || panel.dataset.loaded === '1') return;
    panel.dataset.loaded = '1';
    if (kind === 'projects') {
      const projects = state.projects.filter((project) => !project.archived);
      panel.innerHTML = [
        ...projects.slice(0, 8).map((project) => plusSubmenuItem(project.name, 'plus-move-project', project.id, t('ui.nChats', '{n} chats', { n: (project.sessions || []).length }))),
        projects.length ? '' : `<div class="plus-submenu-empty">${esc(t('ui.noProjectsShort', 'No projects yet.'))}</div>`,
        '<div class="plus-submenu-divider"></div>',
        plusSubmenuItem(t('ui.attachWorkspaceFile', 'Attach workspace file...'), 'attach-project'),
        plusSubmenuItem(t('ui.newProjectMenu', 'New project...'), 'plus-new-project'),
      ].join('');
      return;
    }
    if (kind === 'skills') {
      const res = await safe('F045', 'loadSkills', {});
      const skills = (res && res.skills) || [];
      // The web-search skill is built in: it is always there, it needs no
      // install, and it opens its search in the live browser.
      const builtin = await safe('F103', 'defaultSkill', {});
      const defaultSkill = builtin && builtin.skill;
      panel.innerHTML = [
        ...(defaultSkill ? [plusSubmenuItem(defaultSkill.label || defaultSkill.name, 'plus-skill', 'search')] : []),
        ...skills.slice(0, 8).map((skill) => plusSubmenuItem(skill.name, 'plus-skill', skill.name)),
        skills.length ? '' : `<div class="plus-submenu-empty">${esc(t('ui.noSkills', 'No skills loaded.'))}</div>`,
        '<div class="plus-submenu-divider"></div>',
        plusSubmenuItem(t('ui.createSkill', 'Create skill...'), 'plus-new-skill'),
        plusSubmenuItem(t('ui.manageSkills', 'Manage skills...'), 'open-skills'),
      ].join('');
      return;
    }
    if (kind === 'connectors') {
      const res = await safe('F048', 'listMcp', {});
      const servers = (res && res.servers) || [];
      panel.innerHTML = [
        ...servers.slice(0, 8).map((server) => plusSubmenuItem(server.name || server.id, 'plus-connector', server.id, server.status || '')),
        servers.length ? '' : `<div class="plus-submenu-empty">${esc(t('ui.noConnectors', 'No connectors yet.'))}</div>`,
        '<div class="plus-submenu-divider"></div>',
        plusSubmenuItem(t('ui.addServer', 'Add server...'), 'plus-new-connector'),
        plusSubmenuItem(t('ui.manageConnectors', 'Manage connectors...'), 'open-connectors'),
      ].join('');
      return;
    }
    // Design systems are chats/sessions promoted to a reusable visual spec.
    const systems = Array.isArray(state.designSystems) ? state.designSystems : [];
    const active = activeDesignSystem();
    panel.innerHTML = [
      ...(active ? [plusSubmenuItem(t('ui.noDesignSystem', 'No design system'), 'plus-design-none', '', t('ui.designClear', 'clear'))] : []),
      ...systems.slice(0, 8).map((system) => plusSubmenuItem(
        system.name,
        'plus-design',
        system.id,
        active && active.id === system.id ? t('ui.designInUse', 'in use') : system.sessionTitle ? t('ui.designChat', 'chat') : t('ui.designManual', 'manual'),
      )),
      systems.length ? '' : `<div class="plus-submenu-empty">${esc(t('ui.noDesignSystems', 'No design systems yet. Create one to reuse a palette and type pairing.'))}</div>`,
      '<div class="plus-submenu-divider"></div>',
      plusSubmenuItem(t('ui.createDesignSystem', 'Create design system...'), 'plus-new-design'),
      plusSubmenuItem(t('ui.manageDesignSystems', 'Manage design systems...'), 'open-design-manager'),
    ].join('');
  }

  function hydrateAllPlusSubmenus() {
    $$('#u-plus-menu [data-plus-submenu]').forEach((row) => {
      hydratePlusSubmenu(row.dataset.plusSubmenu, row.querySelector('.plus-submenu-panel'));
    });
  }

  function renderComposer() {
    const thinking = state.extendedThinking;
    const html = `
      <div class="composer" id="prompt-box">
        <div class="composer-attachments" id="u-attachments"></div>
        <textarea id="prompt-input" rows="1" spellcheck="true" placeholder="Write a message..."></textarea>
        <div class="composer-bar">
          <div class="composer-left">
            <div class="plus-wrap">
              <button type="button" class="icon-btn plus-btn" data-action="plus" id="u-plus-btn" title="Add context or attachments" aria-haspopup="true" aria-expanded="false">+</button>
              <div class="plus-dropdown" id="u-plus-menu" role="menu">
                ${plusMenuItem({ action: 'attach-file', icon: 'files', label: 'Upload or add files', hint: 'Ctrl+U' })}
                ${plusMenuItem({ action: 'attach-project', icon: 'project', label: 'Add to project', submenu: 'projects' })}
                ${plusMenuItem({ action: 'open-skills', icon: 'skills', label: 'Skills', submenu: 'skills' })}
                ${plusMenuItem({ action: 'open-connectors', icon: 'connectors', label: 'Connectors', submenu: 'connectors' })}
                ${plusMenuItem({ action: 'open-design', icon: 'design', label: 'Design system', submenu: 'design' })}
                ${plusMenuItem({ action: 'open-plugins', icon: 'plugins', label: 'Add plugins' })}
                <div class="plus-menu-divider" role="separator"></div>
                ${plusMenuItem({ action: 'toggle-websearch', icon: 'web', label: 'Web search', toggle: 'websearch' })}
                ${plusMenuItem({ action: 'toggle-memory', icon: 'memory', label: 'Memory', toggle: 'memory' })}
              </div>
            </div>
            <button type="button" class="control-chip" data-action="agent" id="u-agent-chip2" title="Agent"><span class="chip-label">${esc(cap(state.agent))}</span><span class="chip-chev" aria-hidden="true">⌄</span></button>
            <button type="button" class="control-chip" data-action="mode" id="u-mode-chip2" title="Permission mode"><span class="chip-label">${esc(modeChipLabel(state.mode))}</span><span class="chip-chev" aria-hidden="true">⌄</span></button>
            <button type="button" class="control-chip model-chip" data-action="model" id="u-model-chip" title="Model"><span class="chip-label" id="u-composer-model">${esc(modelDisplay(state.model))}</span><span class="chip-chev" aria-hidden="true">⌄</span></button>
            <button type="button" class="control-chip design-chip" data-action="design" id="u-design-chip" title="Design system" hidden><span class="design-chip-mark" aria-hidden="true">◈</span><span class="chip-label" id="u-design-chip-label">Design system</span><span class="chip-chev" aria-hidden="true">⌄</span></button>
          </div>
          <div class="composer-right">
            <span class="queue-hint" title="Messages are queued while Ultron works">Queue</span>
            <span class="send-hint" aria-hidden="true">CTRL ↵</span>
            <button type="button" class="icon-btn voice-btn" data-action="voice" id="u-voice" title="Voice input" aria-label="Voice input" aria-pressed="false"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><line x1="12" y1="17.5" x2="12" y2="21"/><line x1="8.5" y1="21" x2="15.5" y2="21"/></svg></button>
            <button type="button" class="btn-stop" id="stop-btn" data-action="stop" title="Stop" hidden>■</button>
            <button type="button" class="send-btn" id="send-btn" data-action="send" title="Send (Enter)" aria-label="Send"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="m5.5 11.5 6.5-6.5 6.5 6.5"/></svg></button>
          </div>
        </div>
        <div class="composer-footer">
          <span class="foot-note">Ultron can make mistakes. Please double-check important information.</span>
          <button type="button" class="pill-toggle thinking-pill${thinking ? ' on' : ''}" data-action="thinking" id="u-thinking" title="Toggle extended thinking" aria-pressed="${thinking}">✦ <span>${thinking ? 'Extended thinking' : 'Thinking off'}</span></button>
        </div>
      </div>`;
    const host = $('#u-composer');
    if (host) host.innerHTML = html;
    renderAttachments();
    updateDesignChip();
  }

  function composerInput() {
    return $('#prompt-input');
  }

  function bindComposer() {
    const host = $('#u-composer');
    if (!host) return;

    host.addEventListener('keydown', onComposerKeydown);
    host.addEventListener('input', onComposerInput);
    host.addEventListener('paste', onComposerPaste);
    host.addEventListener('dragover', (e) => e.preventDefault());
    host.addEventListener('drop', onComposerDrop);
    host.addEventListener('click', onComposerClick);
    host.addEventListener('change', onComposerChange);
    const openSubmenu = (event) => {
      const row = event.target.closest('#u-plus-menu [data-plus-submenu]');
      if (row) hydratePlusSubmenu(row.dataset.plusSubmenu, row.querySelector('.plus-submenu-panel'));
    };
    host.addEventListener('pointerover', openSubmenu);
    host.addEventListener('focusin', openSubmenu);
    hydrateAllPlusSubmenus();

    bindMenus();
  }

  async function onComposerClick(event) {
    const action = event.target.closest('[data-action]');
    if (!action) return;
    const name = action.dataset.action;
    // Rows with a flyout use the click to pin the submenu open (touch/keyboard);
    // only the items inside the flyout run actions.
    const submenuRow = action.closest('#u-plus-menu .plus-menu-row');
    if (submenuRow && !action.closest('.plus-submenu-panel')) {
      const isOpen = submenuRow.classList.contains('is-open');
      $$('#u-plus-menu .plus-menu-row.is-open').forEach((row) => row.classList.remove('is-open'));
      submenuRow.classList.toggle('is-open', !isOpen);
      return;
    }
    if (name === 'send') return submitPrompt();
    if (name === 'stop') return stopTurn();
    if (name === 'attach') return pickFiles();
    if (name === 'plus') return togglePlusMenu();
    if (name === 'attach-file') { closePlusMenu(); return pickFiles(); }
    if (name === 'attach-image') { closePlusMenu(); return pickFiles('image/*'); }
    if (name === 'attach-project') { closePlusMenu(); return showProjectFilePicker(); }
    if (name === 'plus-move-project') {
      closePlusMenu();
      if (!state.sessionId) return toast('Start a chat first', 'error');
      await moveSessionToProject(state.sessionId, action.dataset.plusValue);
      return;
    }
    if (name === 'plus-new-project') {
      closePlusMenu();
      await createProject(state.sessionId || '');
      return;
    }
    if (name === 'plus-skill') {
      closePlusMenu();
      const input = composerInput();
      const skill = action.dataset.plusValue;
      if (input && skill) {
        input.value = `${input.value ? `${input.value} ` : ''}/${skill} `;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
      }
      return;
    }
    if (name === 'plus-connector') { closePlusMenu(); return openCustomizeSection('mcp'); }
    if (name === 'plus-new-skill') {
      closePlusMenu();
      await openCustomizeSection('skills');
      return showSkillDialog();
    }
    if (name === 'plus-new-connector') {
      closePlusMenu();
      await openCustomizeSection('mcp');
      const field = $('#u-custom-mcp-name');
      if (field) { field.scrollIntoView({ block: 'nearest' }); field.focus(); }
      return;
    }
    if (name === 'plus-new-design') { closePlusMenu(); return showDesignSystemDialog(); }
    if (name === 'plus-design-none') { closePlusMenu(); return clearActiveDesignSystem(); }
    if (name === 'plus-design') {
      closePlusMenu();
      return setActiveDesignSystem(action.dataset.plusValue);
    }
    if (name === 'open-design-manager') { closePlusMenu(); return openDesignLibrary(); }
    if (name === 'open-general') { closePlusMenu(); return openSettings('general'); }
    if (name === 'open-skills') { closePlusMenu(); return openCustomizeSection('skills'); }
    if (name === 'open-connectors') { closePlusMenu(); return openCustomizeSection('mcp'); }
    if (name === 'open-design') { closePlusMenu(); return openSettings('appearance'); }
    if (name === 'open-plugins') { closePlusMenu(); return openCustomizeSection('plugins'); }
    if (name === 'connect-mcp') { closePlusMenu(); return openCustomizeSection('mcp'); }
    if (name === 'toggle-websearch' || name === 'toggle-memory') {
      const key = name === 'toggle-websearch' ? 'webSearchEnabled' : 'memoryEnabled';
      state[key] = !state[key];
      await persistSetting(key, state[key]);
      action.classList.toggle('is-on', state[key]);
      action.setAttribute('aria-pressed', String(state[key]));
      const check = action.querySelector('.plus-menu-check');
      if (check) check.classList.toggle('on', state[key]);
      toast(name === 'toggle-websearch'
        ? (state[key] ? 'Web search on' : 'Web search off')
        : (state[key] ? 'Memory on' : 'Memory off'));
      return;
    }
    // Clicking the same chip again closes its menu instead of rebuilding it.
    if (['design', 'mode', 'agent', 'model'].includes(name) && popover && popover.__anchor === action) {
      closePopover();
      return;
    }
    if (name === 'design') return showDesignSystemMenu(action);
    if (name === 'thinking') return toggleThinking();
    if (name === 'mode') return showModeMenu(action);
    if (name === 'agent') return showAgentMenu(action);
    if (name === 'model') return showModelMenu(action);
    if (name === 'voice') return startVoiceInput();
    if (name === 'remove-attachment') return removeAttachment(action.dataset.id);
  }

  /* Composer microphone. Audio is recorded with MediaRecorder and, in the
   * desktop app, transcribed on this device by F095 (Whisper via
   * transformers.js + ffmpeg). The browser build uses the Web Speech API when
   * available; a provider transcription is only a web fallback, never a
   * desktop path, so recorded audio never leaves the machine in Electron. */
  let voiceRecorder = null;
  let voiceStream = null;
  let voiceChunks = [];
  let voiceDiscard = false;
  let voiceTimer = null;

  function speechRecognitionCtor() {
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
  }

  function isElectronShell() {
    return /Electron/i.test(navigator.userAgent);
  }

  function setVoiceButton(active, title) {
    const button = $('#u-voice');
    if (!button) return;
    button.classList.toggle('listening', Boolean(active));
    button.setAttribute('aria-pressed', String(Boolean(active)));
    const label = title || 'Voice input';
    button.title = label;
    button.setAttribute('aria-label', label);
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('Could not read the recording'));
      reader.readAsDataURL(blob);
    });
  }

  async function startVoiceInput() {
    if (voiceRecorder) return stopVoiceRecording(false);
    if (isElectronShell() || !speechRecognitionCtor()) return startRecordedVoice();
    return startBrowserRecognition();
  }

  function stopVoiceRecording(discard) {
    voiceDiscard = Boolean(discard);
    if (voiceTimer) {
      clearTimeout(voiceTimer);
      voiceTimer = null;
    }
    if (voiceRecorder && voiceRecorder.state !== 'inactive') {
      try {
        voiceRecorder.stop();
        return;
      } catch {}
    }
    cleanupVoiceRecording();
  }

  function cleanupVoiceRecording() {
    if (voiceStream) {
      voiceStream.getTracks().forEach((track) => track.stop());
      voiceStream = null;
    }
    voiceRecorder = null;
    voiceChunks = [];
    voiceDiscard = false;
    if (voiceTimer) {
      clearTimeout(voiceTimer);
      voiceTimer = null;
    }
    setVoiceButton(false);
  }

  async function startRecordedVoice() {
    if (voiceRecorder) return;
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      return toast('Voice recording is not available in this build', 'error');
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      return toast('Allow microphone access to use voice input', 'error');
    }
    const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
    const mimeType = types.find((type) => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(type)) || '';
    let recorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch (error) {
      stream.getTracks().forEach((track) => track.stop());
      return toast('Voice recording could not start', 'error');
    }
    voiceChunks = [];
    voiceDiscard = false;
    voiceStream = stream;
    voiceRecorder = recorder;
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size) voiceChunks.push(event.data);
    };
    recorder.onstop = () => finishVoiceRecording(recorder);
    recorder.onerror = () => {
      cleanupVoiceRecording();
      toast('Voice recording stopped unexpectedly', 'error');
    };
    try {
      recorder.start(250);
    } catch (error) {
      cleanupVoiceRecording();
      return toast('Voice recording could not start', 'error');
    }
    setVoiceButton(true, 'Stop recording and transcribe');
    toast('Recording… click the mic again to stop');
    voiceTimer = setTimeout(() => stopVoiceRecording(false), 120000);
  }

  async function finishVoiceRecording(recorder) {
    // A recorder error already cleaned up; ignore the trailing stop event.
    if (voiceRecorder !== recorder) return;
    const chunks = voiceChunks;
    const discard = voiceDiscard;
    cleanupVoiceRecording();
    if (discard) return;
    const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
    if (!blob.size) return toast('No audio was recorded — try again', 'error');
    if (blob.size > 23 * 1024 * 1024) return toast('Recording is too long — keep it under two minutes', 'error');
    let audio;
    try {
      audio = await blobToDataUrl(blob);
    } catch (error) {
      return toast('Could not read the recording', 'error');
    }
    toast('Transcribing on device…');
    const local = await safe('F095', 'transcribeLocal', {
      audio,
      mime: blob.type || 'audio/webm',
      language: state.voiceLanguage || 'en',
    });
    if (local && local.status === 'ok' && local.text) {
      insertVoiceText(local.text);
      return;
    }
    if (isElectronShell() || (local && local.status !== 'ok')) {
      const code = local && local.code;
      if (code === 'ENOFFMPEG') toast('On-device voice needs ffmpeg — install it, then try again', 'error');
      else if (code === 'EENGINE') toast('On-device voice engine is missing — reinstall the desktop app', 'error');
      else if (code === 'EMODEL' || code === 'ELOAD') toast('Could not load the local speech model — see Settings → Voice input', 'error');
      else if (code === 'EEMPTY') toast('No speech detected — try again', 'error');
      else if (code === 'EDECODE' || code === 'ETOOLARGE') toast((local && local.detail) || 'Could not read the recording', 'error');
      else toast((local && local.detail) || 'On-device transcription failed', 'error');
      return;
    }
    // Web build without on-device support: use the configured provider.
    const res = await safe('F066', 'transcribeAudio', {
      audio,
      mime: blob.type || 'audio/webm',
      language: state.voiceLanguage || 'en',
    });
    if (!res || res.status !== 'ok') {
      const code = res && res.code;
      if (code === 'ENOPROVIDER') toast('Voice needs a provider key — add one in Settings → Models & keys', 'error');
      else if (code === 'EUNSUPPORTED') toast('This provider cannot transcribe audio — add an OpenAI-compatible or Gemini key', 'error');
      else if (code === 'ENETWORK') toast('Voice transcription could not reach the provider', 'error');
      else if (code === 'EEMPTY') toast('No speech detected — try again', 'error');
      else toast('Voice transcription failed — check the provider key', 'error');
      return;
    }
    insertVoiceText(res.text);
  }

  function insertVoiceText(value) {
    const text = String(value || '').trim();
    if (!text) return toast('No speech detected — try again', 'error');
    const input = composerInput();
    if (input) {
      input.value = input.value ? `${input.value} ${text}` : text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    }
    toast('Voice added to the composer');
  }

  async function startBrowserRecognition() {
    const Recognition = speechRecognitionCtor();
    if (!Recognition) return startRecordedVoice();
    const lang = navigator.language || 'en-US';

    // On-device recognition works offline and avoids sending audio anywhere.
    // Try it first, and let Chromium fetch the language pack when it is known
    // but not downloaded yet.
    let local = false;
    if (typeof Recognition.available === 'function') {
      try {
        const availability = await Recognition.available({ langs: [lang], processLocally: true });
        if (availability === 'available') local = true;
        else if (availability === 'downloadable' && typeof Recognition.install === 'function') {
          toast('Downloading the on-device speech pack…');
          try {
            await Recognition.install({ langs: [lang], processLocally: true });
            local = true;
          } catch {}
        }
      } catch {}
    }

    if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((track) => track.stop());
      } catch (error) {
        return toast('Allow microphone access to use voice input', 'error');
      }
    }
    try {
      const recognition = new Recognition();
      if (local && 'processLocally' in recognition) recognition.processLocally = true;
      recognition.lang = lang;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.onstart = () => {
        setVoiceButton(true, 'Listening…');
        toast(local ? 'Listening (on-device)...' : 'Listening...');
      };
      recognition.onresult = (event) => {
        const text = [...event.results].map((result) => result[0].transcript).join(' ').trim();
        const input = composerInput();
        if (input && text) {
          input.value = input.value ? `${input.value} ${text}` : text;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.focus();
        }
      };
      recognition.onerror = (event) => {
        const code = (event && event.error) || '';
        if (code === 'not-allowed' || code === 'service-not-allowed') toast('Microphone permission was denied', 'error');
        else if (code === 'no-speech') toast('No speech detected — try again', 'error');
        else if (code === 'network') toast('This build has no speech service — type instead.', 'error');
        else if (code === 'audio-capture') toast('No microphone was found', 'error');
        else toast('Voice input failed', 'error');
      };
      recognition.onend = () => setVoiceButton(false);
      recognition.start();
    } catch (error) {
      setVoiceButton(false);
      toast('Voice input failed', 'error');
    }
  }

  function togglePlusMenu(force) {
    const menu = $('#u-plus-menu');
    const button = $('#u-plus-btn');
    if (!menu || !button) return;
    const open = force == null ? !menu.classList.contains('open') : force;
    menu.classList.toggle('open', open);
    button.classList.toggle('open', open);
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      // Submenu contents are live (new projects, skills, design systems), so
      // forget the cached HTML and hydrate again on every open.
      $$('.plus-submenu-panel', menu).forEach((panel) => { panel.dataset.loaded = ''; });
      hydrateAllPlusSubmenus();
    }
  }

  function closePlusMenu() {
    togglePlusMenu(false);
  }

  async function toggleThinking() {
    state.extendedThinking = !state.extendedThinking;
    const button = $('#u-thinking');
    if (button) {
      button.classList.toggle('on', state.extendedThinking);
      button.setAttribute('aria-pressed', String(state.extendedThinking));
      const label = button.querySelector('span');
      if (label) label.textContent = state.extendedThinking ? 'Extended thinking' : 'Thinking off';
    }
    await persistSetting('extendedThinking', state.extendedThinking);
    toast(state.extendedThinking ? 'Extended thinking enabled' : 'Extended thinking disabled');
  }

  function onComposerChange() { /* reserved for the hidden file input */ }

  function onComposerKeydown(event) {
    if (voiceRecorder && event.key === 'Escape') {
      event.preventDefault();
      stopVoiceRecording(true);
      toast('Recording cancelled');
      return;
    }
    if (state.shellMode && event.key === 'Escape') {
      event.preventDefault();
      closeMenus();
      return;
    }
    if (state.slash.open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        moveMenu('slash', event.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        applySlash();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMenus();
        return;
      }
    }
    if (state.mention.open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        moveMenu('mention', event.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        applyMention();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMenus();
        return;
      }
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submitPrompt();
      return;
    }
    if (event.key === 'ArrowUp' && !event.shiftKey) {
      const input = composerInput();
      if (input && input.value.length === 0) {
        event.preventDefault();
        recallHistory();
      }
    }
  }

  let inputTimer = null;
  function onComposerInput() {
    const input = composerInput();
    if (!input) return;
    autosize(input);
    clearTimeout(inputTimer);
    inputTimer = setTimeout(() => refreshMenus(input.value), 60);
  }

  function autosize(input) {
    input.style.height = 'auto';
    input.style.height = `${Math.min(220, Math.max(30, input.scrollHeight))}px`;
  }

  async function refreshMenus(text) {
    // Shell mode owns the composer: no slash or mention menus compete with it.
    const shell = /^\s*!([\s\S]*)$/.exec(text);
    if (shell) {
      // closeMenus() clears shellMode, so close first and re-enter shell mode
      // after it so the flag survives until the text stops starting with `!`.
      closeMenus();
      state.shellMode = true;
      renderShellHint(shell[1]);
      return;
    }
    if (state.shellMode) {
      state.shellMode = false;
      renderShellHint(null);
    }

    const slash = await safe('F076', 'slashMenu', { text });
    if (slash && slash.active) {
      state.slash = { open: true, index: 0, matches: slash.matches };
      const host = $('#u-slash');
      if (host) {
        host.innerHTML = slash.html;
        markSelected(host, 0);
      }
      state.mention = { open: false, index: 0, matches: [] };
      const mhost = $('#u-mentions');
      if (mhost) mhost.innerHTML = '';
      return;
    }
    const detected = await safe('F072', 'detectMention', { text });
    if (detected && detected.active) {
      const found = await safe('F072', 'mentionFiles', { query: detected.query, limit: 10 });
      const skills = filterSkills(await composerSkills(), detected.query);
      const sessionItems = state.view === 'code'
        ? state.sessions
          .filter((session) => sessionViewOf(session) === 'code' && session.id !== state.sessionId)
          .filter((session) => {
            const haystack = `${sessionLabel(session)} ${sessionMentionKey(session)}`.toLowerCase();
            return !detected.query || haystack.includes(String(detected.query).toLowerCase());
          })
          .slice(0, 6)
          .map((session) => ({ type: 'session', id: session.id, name: sessionLabel(session) }))
        : [];
      const items = [
        ...sessionItems,
        ...skills.map((skill) => ({ type: 'skill', name: skill.name, description: skill.description || '' })),
        ...((found && found.matches) || []).map((match) => ({ type: 'file', ...match })),
      ];
      state.mention = { open: items.length > 0, index: 0, matches: items, start: detected.start, query: detected.query };
      state.slash = { open: false, index: 0, matches: [] };
      const host = $('#u-mentions');
      if (host) host.innerHTML = mentionMenuHtml(items, detected.query);
      const shost = $('#u-slash');
      if (shost) shost.innerHTML = '';
      return;
    }
    closeMenus();
  }

  async function composerSkills() {
    if (state.skillsCache.list.length && Date.now() - state.skillsCache.at < 30000) return state.skillsCache.list;
    const res = await safe('F045', 'loadSkills', {});
    const list = (res && res.skills) || [];
    state.skillsCache = { at: Date.now(), list };
    return list;
  }

  function filterSkills(skills, query) {
    const needle = String(query || '').toLowerCase();
    if (!needle) return skills.slice(0, 6);
    return skills
      .filter((skill) => `${skill.name} ${skill.description || ''}`.toLowerCase().includes(needle))
      .slice(0, 6);
  }

  /* `@` opens skills first (they are what people reach for), then files so the
   * existing file mention flow stays available in the same menu. */
  function mentionMenuHtml(items, query) {
    if (!items.length) {
      return `<div class="slash-menu mention-menu empty" id="mention-menu"><div class="menu-empty">${query ? `No skills or files match “${esc(query)}”` : 'No skills or files found'}</div></div>`;
    }
    const row = (item, index) => {
      if (item.type === 'session') {
        const key = String(item.name || '').trim().toLowerCase().replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');
        return `<button type="button" class="slash-item menu-session-item${index === 0 ? ' selected' : ''}" data-session-mention="${attr(item.id)}" data-session-name="${attr(key || item.name)}">
          <span class="slash-name">@${esc(key || item.name)}</span>
          <span class="slash-desc">${esc(item.name)}</span>
          <span class="slash-badge">session</span>
        </button>`;
      }
      if (item.type === 'skill') {
        return `<button type="button" class="slash-item menu-skill-item${index === 0 ? ' selected' : ''}" data-skill="${attr(item.name)}" data-skill-desc="${attr(item.description)}">
          <span class="slash-name">${esc(item.name)}</span>
          <span class="slash-desc">${esc(item.description || 'Skill')}</span>
          <span class="slash-badge">skill</span>
        </button>`;
      }
      return `<button type="button" class="slash-item${index === 0 ? ' selected' : ''}" data-mention="${attr(item.rel)}"><span class="slash-name">@${esc(item.rel)}</span><span class="slash-desc">${esc(item.path)}</span></button>`;
    };
    const sessions = items.filter((item) => item.type === 'session');
    const skills = items.filter((item) => item.type === 'skill');
    const files = items.filter((item) => item.type === 'file');
    return `<div class="slash-menu mention-menu" id="mention-menu">
      ${sessions.length ? '<div class="menu-section-label">Code sessions</div>' : ''}
      ${sessions.map((item) => row(item, items.indexOf(item))).join('')}
      ${skills.length ? '<div class="menu-section-label">Skills</div>' : ''}
      ${skills.map((item) => row(item, items.indexOf(item))).join('')}
      ${files.length ? '<div class="menu-section-label">Files</div>' : ''}
      ${files.map((item) => row(item, items.indexOf(item))).join('')}
      <div class="menu-foot-hint">↑↓ navigate · Enter insert · Esc close</div>
    </div>`;
  }

  function renderShellHint(command) {
    const host = $('#u-shell-hint');
    if (!host) return;
    if (command == null) {
      host.hidden = true;
      host.innerHTML = '';
      return;
    }
    host.hidden = false;
    host.innerHTML = `<span class="shell-hint-icon" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m5 7 4 5-4 5M12 17h7"/></svg></span>
      <span class="shell-hint-label">Shell</span>
      <code class="shell-hint-command">${esc(command.trim() || '…')}</code>
      <span class="shell-hint-keys"><kbd>Enter</kbd> run <kbd>Esc</kbd> cancel</span>`;
  }

  async function runShellCommand(command) {
    if (!terminalAllowed()) {
      toast('Shell commands are available in Code', 'error');
      return;
    }
    const input = composerInput();
    const cmd = String(command || '').trim();
    if (!input || !cmd) return;
    input.value = '';
    autosize(input);
    state.shellMode = false;
    renderShellHint(null);
    closeMenus();
    state.historyIndex = -1;
    state.timeline.push({ kind: 'user', content: `!${cmd}`, shell: true });
    renderTimeline();
    setWelcome(false);
    const res = await safe('F019', 'toolBash', {
      command: cmd,
      cwd: state.root || undefined,
      allowNonZero: true,
      timeoutMs: 120000,
    });
    if (!res) {
      state.timeline.push({ kind: 'system', content: 'Shell command failed to start.', variant: 'error' });
    } else {
      const output = [res.stdout, res.stderr].map((part) => String(part || '').trim()).filter(Boolean).join('\n');
      const code = Number(res.exitCode || 0);
      const label = code ? `exit ${code}` : 'done';
      state.timeline.push({ kind: 'system', content: output ? `${output}\n\n(${label})` : `(${label}, no output)`, shell: true, variant: code ? 'error' : '' });
    }
    renderTimeline();
    await refreshStatus();
  }

  function bindMenus() {
    document.addEventListener('click', (event) => {
      const item = event.target.closest('.slash-item');
      if (!item) return;
      if (item.dataset.command) {
        const match = state.slash.matches.find((m) => m.name === item.dataset.command);
        applySlash(match && match.name);
      } else if (item.dataset.skill) {
        applyMentionChoice({ type: 'skill', name: item.dataset.skill, description: item.dataset.skillDesc || '' });
      } else if (item.dataset.sessionMention) {
        applyMentionChoice({ type: 'session', id: item.dataset.sessionMention, name: item.dataset.sessionName });
      } else if (item.dataset.mention) {
        applyMentionChoice({ type: 'file', rel: item.dataset.mention });
      }
    });
  }

  function markSelected(host, index) {
    const items = $$('.slash-item', host);
    items.forEach((item, i) => item.classList.toggle('selected', i === index));
  }

  function moveMenu(kind, delta) {
    const menu = state[kind];
    if (!menu.matches.length) return;
    menu.index = (menu.index + delta + menu.matches.length) % menu.matches.length;
    const host = kind === 'slash' ? $('#u-slash') : $('#u-mentions');
    if (host) {
      markSelected(host, menu.index);
      const active = $$('.slash-item', host)[menu.index];
      if (active) active.scrollIntoView({ block: 'nearest' });
    }
  }

  async function applySlash(name) {
    const input = composerInput();
    if (!input || !state.slash.matches.length) return;
    const chosen = name || (state.slash.matches[state.slash.index] && state.slash.matches[state.slash.index].name);
    if (!chosen) return;
    const res = await safe('F076', 'applyCompletion', { text: input.value, command: chosen });
    if (res && res.text !== undefined) {
      input.value = res.text;
      input.setSelectionRange(input.value.length, input.value.length);
    }
    closeMenus();
    input.focus();
  }

  async function applyMentionChoice(choice) {
    const input = composerInput();
    if (!input) return;
    const picked = choice || state.mention.matches[state.mention.index];
    if (!picked) return;
    if (picked.type === 'session') {
      const start = state.mention.start >= 0 ? state.mention.start : input.value.length;
      const before = input.value.slice(0, start).replace(/@[^\s@]*$/, '');
      input.value = `${before}@${picked.name} `;
      input.setSelectionRange(input.value.length, input.value.length);
      closeMenus();
      autosize(input);
      input.focus();
      return;
    }
    if (picked.type === 'skill') {
      // A skill is inserted as a natural-language directive anchored where the
      // @ trigger sat, so the model receives the name and its one-line scope.
      const start = state.mention.start >= 0 ? state.mention.start : input.value.length;
      const before = input.value.slice(0, start).replace(/@[^\s@]*$/, '');
      const directive = `Use the “${picked.name}” skill${picked.description ? ` (${picked.description})` : ''}: `;
      input.value = `${before}${directive}`;
      input.setSelectionRange(input.value.length, input.value.length);
      closeMenus();
      autosize(input);
      input.focus();
      return;
    }
    const res = await safe('F072', 'insertMention', { text: input.value, file: picked.rel });
    if (res && res.text !== undefined) {
      input.value = res.text;
      input.setSelectionRange(input.value.length, input.value.length);
      autosize(input);
    }
    closeMenus();
    input.focus();
  }

  async function applyMention(rel) {
    return applyMentionChoice(rel ? { type: 'file', rel } : null);
  }

  function closeMenus() {
    state.slash = { open: false, index: 0, matches: [] };
    state.mention = { open: false, index: 0, matches: [], start: -1, query: '' };
    if (state.shellMode) {
      state.shellMode = false;
      renderShellHint(null);
    }
    const slash = $('#u-slash');
    const mentions = $('#u-mentions');
    if (slash) slash.innerHTML = '';
    if (mentions) mentions.innerHTML = '';
  }

  async function recallHistory() {
    const res = await safe('F071', 'recallPrompt', { sessionId: state.sessionId, index: state.historyIndex < 0 ? undefined : state.historyIndex });
    if (!res || res.status !== 'ok') return;
    const input = composerInput();
    if (!input) return;
    input.value = res.text;
    state.historyIndex = res.index;
    autosize(input);
  }

  /* ------------------------------------------------------------ attachments */

  function pickFiles(accept) {
    let picker = document.getElementById('u-file-picker');
    if (!picker) {
      picker = document.createElement('input');
      picker.type = 'file';
      picker.id = 'u-file-picker';
      picker.multiple = true;
      picker.style.display = 'none';
      picker.addEventListener('change', async () => {
        for (const file of [...picker.files]) await attachFile(file);
        picker.value = '';
      });
      document.body.appendChild(picker);
    }
    picker.accept = accept || '';
    picker.click();
  }

  async function showProjectFilePicker() {
    const glob = await safe('F017', 'toolGlob', { pattern: '**/*', limit: 400 });
    const files = ((glob && glob.files) || []).filter((file) => file.size < 512 * 1024 && !/node_modules|[\\/]\.git[\\/]/.test(file.rel));
    if (!files.length) return toast('No project files available', 'error');
    showDialog(
      `<h2>Add from project</h2>
       <p class="muted">Attach a workspace file to the next message as context.</p>
       <label class="field"><span>File</span><select id="u-project-file">${files.map((file) => `<option value="${attr(file.rel)}">${esc(file.rel)} (${Math.max(1, Math.round(file.size / 1024))} KB)</option>`).join('')}</select></label>
       <div class="dialog-actions"><button type="button" class="primary" data-dialog="attach">Attach file</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'attach') return hideDialog(false);
        const rel = (($('#u-project-file') || {}).value || '').trim();
        hideDialog(false);
        if (!rel) return;
        const res = await safe('F013', 'toolRead', { path: rel, limit: 6000 });
        if (!res || res.status !== 'ok') return toast((res && res.detail) || 'Could not read that file', 'error');
        state.attachments.push({ kind: 'file', id: `file-${Date.now()}`, name: rel, content: res.content, bytes: res.bytes || 0 });
        renderAttachments();
        toast(`Attached ${rel}`);
      }
    );
  }

  async function attachFile(file) {
    if (!file) return;
    if (file.type.startsWith('image/')) {
      const dataUrl = await readDataUrl(file);
      const res = await safe('F073', 'pasteImage', { dataUrl, mime: file.type });
      if (res && res.status === 'ok') {
        state.attachments.push({ kind: 'image', id: res.id, name: res.name || file.name, path: res.file, width: res.width, height: res.height, thumbnail: res.thumbnail, bytes: res.bytes });
      } else {
        toast(res && res.detail ? res.detail : 'Could not attach image', 'error');
      }
    } else {
      if (file.size > 512 * 1024) {
        toast(`${file.name} is larger than 512 KB`, 'error');
        return;
      }
      const content = await readText(file);
      state.attachments.push({ kind: 'file', id: `file-${Date.now()}`, name: file.name, content, bytes: file.size });
    }
    renderAttachments();
  }

  async function onComposerPaste(event) {
    const items = [...((event.clipboardData && event.clipboardData.items) || [])];
    const images = items.filter((item) => item.kind === 'file' && item.type.startsWith('image/'));
    if (!images.length) return;
    event.preventDefault();
    for (const item of images) {
      const file = item.getAsFile();
      if (!file) continue;
      const dataUrl = await readDataUrl(file);
      const res = await safe('F073', 'pasteImage', { dataUrl, mime: file.type });
      if (res && res.status === 'ok') {
        state.attachments.push({ kind: 'image', id: res.id, name: res.name, path: res.file, width: res.width, height: res.height, thumbnail: res.thumbnail, bytes: res.bytes });
      }
    }
    renderAttachments();
    toast('Image attached');
  }

  async function onComposerDrop(event) {
    event.preventDefault();
    const files = [...((event.dataTransfer && event.dataTransfer.files) || [])];
    if (!files.length) return;
    for (const file of files) await attachFile(file);
  }

  function removeAttachment(id) {
    state.attachments = state.attachments.filter((a) => a.id !== id);
    renderAttachments();
  }

  function renderAttachments() {
    const host = $('#u-attachments');
    if (!host) return;
    if (!state.attachments.length) {
      host.innerHTML = '';
      return;
    }
    host.innerHTML = state.attachments
      .map((a) => {
        const preview = a.kind === 'image' && a.thumbnail ? `<img src="${attr(a.thumbnail)}" alt="${attr(a.name)}" />` : '<span class="attachment-icon">▤</span>';
        const meta = a.kind === 'image' ? `${a.width}×${a.height}` : `${Math.round((a.bytes || 0) / 1024)} KB`;
        return `<span class="attachment" data-id="${attr(a.id)}">${preview}<span class="attachment-name">${esc(a.name)}</span><span class="attachment-meta">${esc(meta)}</span><button type="button" data-action="remove-attachment" data-id="${attr(a.id)}" aria-label="Remove attachment">×</button></span>`;
      })
      .join('');
  }

  function readDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  function readText(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(file);
    });
  }

  /* ---------------------------------------------------------------- prompt */

  function buildPrompt(text) {
    let prompt = text;
    for (const attachment of state.attachments) {
      if (attachment.kind === 'image') {
        prompt += `\n\n[Image attached: ${attachment.name} (${attachment.width}×${attachment.height}) at ${attachment.path}]`;
      } else if (attachment.kind === 'file') {
        prompt += `\n\n[File attached: ${attachment.name}]\n\`\`\`\n${attachment.content.slice(0, 60000)}\n\`\`\``;
      }
    }
    return prompt;
  }

  /* A choice button under an assistant reply continues the conversation by
   * sending the chosen text as the next user message. */
  function sendChoice(text) {
    if (state.running) return toast('Stop the current turn first', 'error');
    const input = composerInput();
    if (!input) return;
    input.value = String(text || '');
    autosize(input);
    input.focus();
    submitPrompt();
  }

  function sessionMentionKey(session) {
    return String((session && session.title) || '').trim().toLowerCase().replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');
  }

  function findSessionByMention(token) {
    const wanted = String(token || '').replace(/^@/, '').trim().toLowerCase();
    if (!wanted) return null;
    return state.sessions.find((session) => {
      if (sessionViewOf(session) !== 'code' || session.id === state.sessionId) return false;
      const title = String(session.title || '').trim().toLowerCase();
      return session.id.toLowerCase() === wanted || title === wanted || sessionMentionKey(session) === wanted;
    }) || null;
  }

  async function sendCrossSessionMessage(raw) {
    const match = /^@([^\s]+)[,:]?\s+([\s\S]+)$/.exec(raw);
    if (!match) return false;
    const target = findSessionByMention(match[1]);
    if (!target) return false;
    const text = match[2].trim();
    const input = composerInput();
    const res = await safe('F096', 'send', {
      from: state.sessionId,
      fromName: sessionMentionKey({ title: state.sessionTitle }) || state.sessionId,
      to: target.id,
      text,
    });
    if (!res || res.status !== 'ok') {
      toast((res && res.detail) || 'Could not send that message', 'error');
      return true;
    }
    if (input) {
      input.value = '';
      autosize(input);
    }
    closeMenus();
    const name = sessionLabel(target);
    // An untitled session should be named for the hand-off, not for the raw
    // "[Message to @...]" line that persistSession would otherwise promote.
    if (!state.sessionTitle) state.sessionTitle = `Messages to @${name}`;
    const note = `Sent to @${name}: ${text}`;
    state.messages.push({ role: 'user', content: `[Message to @${name}] ${text}` });
    state.timeline.push({ kind: 'system', content: note });
    renderTimeline();
    await persistSession();
    toast(`Message queued for @${name}`);
    return true;
  }

  async function drainCrossSessionMessages(sessionId) {
    if (!sessionId) return;
    const inbox = await safe('F096', 'drain', { sessionId });
    const messages = (inbox && inbox.messages) || [];
    if (!messages.length) return;
    for (const message of messages) {
      const note = `Message from @${message.fromName || message.from}: ${message.text}`;
      state.messages.push({ role: 'user', content: note });
      state.timeline.push({ kind: 'system', content: note });
    }
    await safe('F061', 'notify', {
      title: 'Ultron',
      body: `${messages.length} message${messages.length === 1 ? '' : 's'} from another Code session`,
    }).catch(() => {});
    await persistSession();
    toast(`${messages.length} message${messages.length === 1 ? '' : 's'} from another Code session`);
  }

  async function submitPrompt() {
    if (state.running) return;
    const input = composerInput();
    if (!input) return;
    const raw = input.value.trim();
    if (!raw) return;
    if (raw.startsWith('/')) return runCommand(raw);
    // `!command` runs a shell command immediately instead of asking the model.
    if (raw.startsWith('!')) {
      if (!terminalAllowed()) {
        toast('Shell commands are available in Code', 'error');
        return;
      }
      return runShellCommand(raw.slice(1));
    }
    // In Code, `@session-name message` hands work to another Code session.
    if (state.sessionView === 'code' && await sendCrossSessionMessage(raw)) return;

    const text = raw;
    const prompt = buildPrompt(text);
    const attachments = state.attachments.slice();
    input.value = '';
    autosize(input);
    state.attachments = [];
    renderAttachments();
    closeMenus();
    state.historyIndex = -1;
    state.turnFiles = [];

    // Incognito turns are never recorded: skip the prompt-history store too.
    if (!state.incognito) await safe('F071', 'pushPrompt', { sessionId: state.sessionId, text });
    await startTurn(text, prompt, attachments);
  }

  /* One gated agent turn. Shared by the composer, message edit-resend,
     regenerate and the usage-limit Continue card. */
  async function startTurn(text, prompt, attachments) {
    if (state.running) return;
    const token = ++state.runToken;
    state.running = true;
    updateRunningUI();
    setWelcome(false);
    const isFirstTurn = state.messages.length === 0;
    // Give a brand-new chat a readable title immediately from the first prompt;
    // a model-generated short title refines it once the turn finishes.
    if (isFirstTurn && !state.sessionTitle) {
      state.sessionTitle = fallbackSessionTitle(text);
      updateSessionHeading();
    }

    const userEntry = { kind: 'user', content: text, attachments: await renderUserAttachments(attachments), at: Date.now() };
    if (window.UltronSound) window.UltronSound.play('send');
    state.timeline.push(userEntry);
    // Live thinking entry: shown inside the chat window while the model thinks,
    // replaced by the actual thought block once the reply arrives. While the
    // provider streams, the reasoning text lands here in real time.
    const liveThinking = { kind: 'thinking', content: 'Thinking…', status: 'thinking', reasoning: '', at: Date.now() };
    state.timeline.push(liveThinking);
    state.liveThinking = liveThinking;
    state.liveReply = null;
    renderTimeline();
    const setProcessingState = (status, label) => {
      if (status !== 'working') return;
      liveThinking.status = status;
      liveThinking.content = label;
      renderTimeline();
    };

    try {
      const created = await safe('F012', 'createTurn', {});
      state.turnId = created && created.turnId;
      let prior = state.messages.map((m) => ({ role: m.role, content: m.content }));
      // Auto-compaction only changes the context sent to the model; the full
      // transcript stays in the UI and on disk.
      if (state.compaction && state.compaction.enabled && prior.length > 4) {
        const compacted = await safe('F100', 'maybeCompact', { messages: prior });
        if (compacted && compacted.status === 'compacted') {
          prior = compacted.messages;
          state.timeline.push(await compactionEntry(compacted));
          renderTimeline();
        }
      }
      const turn = await runGatedTurn(prompt, prior, token, setProcessingState);
      if (token !== state.runToken) return;
      // Replace the live thinking entry with the actual thought block if the
      // model returned reasoning; otherwise remove the live entry.
      const reasoningEntry = turn.transcript.find((t) => t.role === 'reasoning');
      const thinkingIdx = state.timeline.indexOf(liveThinking);
      const streamedReasoning = String(liveThinking.reasoning || '').trim();
      if (reasoningEntry || streamedReasoning) {
        const seconds = Number((reasoningEntry && reasoningEntry.seconds) || 0);
        const reasoning = (reasoningEntry && reasoningEntry.reasoning) || streamedReasoning;
        const block = await safe('F067', 'renderThinking', { reasoning, seconds, collapsed: true });
        if (block && block.html) {
          const thoughtHtml = block.html.replace(
            /<summary>([^<]*)<\/summary>/,
            `<summary>Thought ${seconds}s</summary>`
          );
          if (thinkingIdx >= 0) state.timeline[thinkingIdx] = { kind: 'thought', html: thoughtHtml, seconds, at: Date.now() };
          else state.timeline.push({ kind: 'thought', html: thoughtHtml, seconds, at: Date.now() });
        } else if (thinkingIdx >= 0) {
          state.timeline.splice(thinkingIdx, 1);
        }
      } else if (thinkingIdx >= 0) {
        state.timeline.splice(thinkingIdx, 1);
      }
      state.liveThinking = null;
      state.messages.push({ role: 'user', content: text });
      await renderTranscript(turn.transcript.filter((t) => t.role !== 'reasoning'), token);
      // Refine the title with a model-generated short description of the first
      // prompt. If the model is unavailable the opening-words title stands.
      if (isFirstTurn) {
        const generated = await generateSessionTitle(text);
        if (generated) {
          state.sessionTitle = generated;
          updateSessionHeading();
          persistSetting('sessionTitle', state.sessionTitle);
        }
      }
      if (token !== state.runToken) return;
      if (window.UltronSound) window.UltronSound.play('receive');
      updateWelcome();
      await persistSession();
      await afterTurn();
    } catch (error) {
      if (token === state.runToken) {
        if (isUsageLimit(error.message)) {
          // Claude-style pause: the provider ran out of usage; offer Continue
          // to re-run the exact same prompt instead of a dead error note.
          state.timeline.push({
            kind: 'paused',
            message: 'Paused when your usage ran out. Continue to pick up where Ultron stopped.',
            detail: error.message,
            prompt: text,
            at: Date.now(),
          });
        } else {
          state.timeline.push({ kind: 'system', content: `Error: ${error.message}`, variant: 'error' });
          showAlert({ kind: 'error', title: 'Chat turn failed', body: error.message, timeout: 12000 });
        }
        renderTimeline();
      }
    } finally {
      if (token === state.runToken) {
        state.running = false;
        state.turnId = null;
        updateRunningUI();
      }
    }
  }

  function isUsageLimit(message) {
    return /429|402|rate.?limit|quota|credit|insufficient|billing|usage.?limit|exceeded/i.test(String(message || ''));
  }

  /* Edit-and-resend / regenerate: drop everything from the target user entry
     onward and start a fresh turn with the (possibly edited) same prompt. */
  async function resendFrom(idx, newText) {
    if (state.running) return toast('Stop the current turn first', 'error');
    const entry = state.timeline[idx];
    if (!entry || entry.kind !== 'user') return;
    const text = (newText != null ? String(newText) : entry.content).trim();
    if (!text) return;
    const userCount = state.timeline.slice(idx).filter((e) => e.kind === 'user').length;
    let removed = 0;
    let cut = state.messages.length;
    for (let i = state.messages.length - 1; i >= 0 && removed < userCount; i--) {
      if (state.messages[i].role === 'user') { removed++; cut = i; }
    }
    state.messages = state.messages.slice(0, cut);
    state.timeline = state.timeline.slice(0, idx);
    state.attachments = [];
    renderAttachments();
    await startTurn(text, buildPrompt(text), []);
  }

  /* Gated agent loop: same model/tool features as F001, but every tool call goes
 * through permission modes, rules, the plan gate and the approval dialog first. */
const TOOL_ROUTES = {
  read: ['F013', 'toolRead'],
  write: ['F014', 'toolWrite'],
  edit: ['F015', 'toolEdit'],
  multiedit: ['F016', 'toolMultiEdit'],
  glob: ['F017', 'toolGlob'],
  grep: ['F018', 'toolGrep'],
  bash: ['F019', 'toolBash'],
  patch: ['F063', 'toolPatch'],
  todo: ['F023', 'toolTodo'],
  task: ['F024', 'toolTask'],
  webfetch: ['F021', 'toolWebFetch'],
  // The web-search skill also opens the search in the side-panel browser.
  websearch: ['F103', 'searchWeb'],
  notebook: ['F025', 'toolNotebookEdit'],
  notebookedit: ['F025', 'toolNotebookEdit'],
  ask: ['F026', 'toolAsk'],
  exit_plan: ['F027', 'toolExitPlan'],
  skill: ['F031', 'toolSkill'],
  worktree: ['F032', 'toolWorktree'],
  diagnostics: ['F033', 'toolDiagnostics'],
  memory: ['F054', 'memoryTool'],
};

async function executeTool(call) {
  const route = TOOL_ROUTES[call.name];
  if (!route) return { status: 'error', detail: `Unknown tool ${call.name}` };
  try {
    return await callFeature(route[0], route[1], call.args || {});
  } catch (error) {
    return { status: 'error', detail: error.message };
  }
}

async function callFeature(id, action, args) {
  return call(id, action, args);
}

/* Project memory and instruction files belong to the session's folder. They are
 * shared by every conversation in a project, regardless of Chat or Code. */
async function projectContextPreamble() {
  const folder = state.workspaceFolder || workspaceFolderFor(state.sessionId) || state.root;
  if (!folder) return '';
  const loaded = await safe('F064', 'loadAgentsMd', { cwd: folder });
  const prompt = loaded && loaded.prompt ? String(loaded.prompt) : '';
  const project = state.projects.find((entry) => (entry.sessions || []).includes(state.sessionId))
    || state.projects.find((entry) => entry.folder && entry.folder === folder)
    || null;
  const lines = [];
  if (prompt) lines.push(prompt);
  if (project && project.instructions) {
    lines.push(`Project custom instructions:\n${project.instructions}`);
  }
  const knowledge = (project && Array.isArray(project.knowledge)) ? project.knowledge.slice(0, 8) : [];
  if (knowledge.length) {
    const docs = [];
    for (const file of knowledge) {
      const res = await safe('F091', 'openFile', { path: file, lines: 400 });
      if (res && res.status === 'ok' && res.content) {
        docs.push(`--- ${file} ---\n${String(res.content).slice(0, 6000)}`);
      }
    }
    if (docs.length) lines.push(`Project knowledge files (read-only reference):\n${docs.join('\n\n')}`);
  }
  return lines.length ? `Project context for this session:\n${lines.join('\n\n')}` : '';
}

async function runGatedTurn(prompt, prior, token, setProcessingState = () => {}) {
  const maxTurns = 8;
  const surface = state.sessionView === 'code' ? 'code' : 'chat';
  const profile = (await safe('F094', 'profileFor', { view: surface })) || {
    view: surface,
    tools: surface === 'chat' ? ['read', 'glob', 'grep', 'websearch', 'webfetch', 'ask', 'todo', 'memory'] : null,
  };
  const surfacePrompt = (await safe('F094', 'promptFor', { view: surface })) || '';
  const allowedTools = Array.isArray(profile.tools) ? new Set(profile.tools) : null;
  // Incognito sessions intentionally omit personal memory, preserving the
  // privacy promise of an unrecorded/private chat.
  const preamble = state.incognito || !state.memoryEnabled ? '' : memoryPreamble();
  // Project instructions are shared context, not personal memory: both
  // surfaces read the same ULTRON.md/AGENTS.md from the project folder.
  const projectText = await projectContextPreamble();
  // Design systems ride with the turn as a system preamble, the way Claude
  // styles apply to replies without polluting the user's prompt.
  const designSystem = state.incognito ? null : activeDesignSystem();
  const designText = designSystem ? designSystemPreamble(designSystem) : '';
  const messages = [
    ...(surfacePrompt ? [{ role: 'system', content: surfacePrompt }] : []),
    ...(preamble ? [{ role: 'system', content: preamble }] : []),
    ...(projectText ? [{ role: 'system', content: projectText }] : []),
    ...(designText ? [{ role: 'system', content: designText }] : []),
    ...prior.map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content: prompt },
  ];
  const transcript = [];
  const usage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
  let turns = 0;

  while (turns < maxTurns) {
    if (token !== state.runToken) break;
    turns++;
    const reasoningStart = Date.now();
    const reply = await call('F001', 'callModel', {
      messages,
      model: state.model,
      // Chat advertises only its restricted toolset; Code gets the full set.
      tools: Array.isArray(profile.tools) ? profile.tools : undefined,
      // F001 supplies protocol-ready tool schemas, including websearch.
      // Do not silently turn a real-provider failure into a fake local answer.
      // The plus menu can switch optional capabilities off per run.
      disabledTools: state.webSearchEnabled ? [] : ['websearch', 'webfetch'],
      strictProvider: state.model !== 'ultron-local',
      // Streaming lets the chat show the reasoning and the answer while the
      // model is still working. Providers that cannot stream ignore this.
      stream: true,
      streamTag: state.runToken,
    });
    if (token !== state.runToken) break;
    usage.inputTokens += (reply.usage && reply.usage.inputTokens) || 0;
    usage.outputTokens += (reply.usage && reply.usage.outputTokens) || 0;
    usage.cachedTokens += (reply.usage && reply.usage.cachedTokens) || 0;
    const reasoningSeconds = Math.max(0, Math.round((Date.now() - reasoningStart) / 1000));
    const assistant = {
      role: 'assistant',
      content: reply.content || '',
      toolCalls: reply.toolCalls || [],
      // Optional follow-up buttons the model offers (e.g. "Continue?").
      choices: Array.isArray(reply.choices) ? reply.choices : [],
    };
    if (reply.reasoning || reply.reasoning_content) transcript.push({ role: 'reasoning', reasoning: String(reply.reasoning || reply.reasoning_content), seconds: reasoningSeconds });
    messages.push(assistant);
    transcript.push(assistant);
    if (!assistant.toolCalls.length) break;

    for (const toolCall of assistant.toolCalls) {
      if (token !== state.runToken) break;
      const toolLabel = toolCall.name === 'websearch' ? 'Searching the web…'
        : toolCall.name === 'webfetch' ? 'Reading the web page…'
          : toolCall.name === 'bash' ? 'Running a command…'
            : `Working: ${toolCall.name}…`;
      setProcessingState('working', toolLabel);
      let output;
      if (allowedTools && !allowedTools.has(toolCall.name)) {
        output = {
          status: 'error',
          code: 'EVIEWTOOL',
          detail: `${toolCall.name} is not available in the ${surface === 'chat' ? 'Chat' : 'Code'} view`,
        };
      } else {
        const gate = await safe('F065', 'gateTool', { tool: toolCall.name });
        if (gate && gate.allowed === false) {
          output = { status: 'error', code: gate.code || 'EBLOCKED', detail: `Blocked by ${gate.agent} agent` };
        } else {
          const permission = await safe('F039', 'requirePerm', { tool: toolCall.name, args: toolCall.args || {} });
          if (permission && (permission.decision === 'deny' || permission.status === 'denied')) {
            output = { status: 'error', code: 'EPERM', detail: permission.reason || 'Tool denied by permission mode' };
          } else if (permission && permission.status === 'timeout') {
            output = { status: 'error', code: 'ETIMEOUT', detail: 'Approval timed out' };
          } else {
            output = await executeTool(toolCall);
          }
        }
      }
      messages.push({ role: 'tool', toolCallId: toolCall.id, tool: toolCall.name, content: JSON.stringify(output) });
      transcript.push({ role: 'tool', name: toolCall.name, content: output });
      const filePath = (toolCall.args && (toolCall.args.path || toolCall.args.file_path || toolCall.args.notebook_path)) ||
        (output && (output.relativePath || (typeof output.path === 'string' ? output.path : null)));
      if (filePath && ['read', 'write', 'edit', 'multiedit', 'patch', 'notebook', 'notebookedit'].includes(toolCall.name)) {
        const rel = String(filePath).replace(/\\/g, '/');
        if (!state.turnFiles.includes(rel)) state.turnFiles.push(rel);
        if (['write', 'edit', 'multiedit', 'patch', 'notebook', 'notebookedit'].includes(toolCall.name)
          && (!output || output.status !== 'error')) {
          await safe('F093', 'recordArtifact', {
            path: rel,
            sessionId: state.sessionId,
            sessionTitle: state.sessionTitle || 'Untitled chat',
            action: toolCall.name,
          });
        }
      }
    }
  }

  await safe('F010', 'trackUsage', { model: state.model, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens });
  try {
    if (window.UltronUsage) {
      window.UltronUsage.record({
        model: state.model,
        inputTokens: usage.inputTokens,
        cachedTokens: usage.cachedTokens,
        outputTokens: usage.outputTokens,
      });
    }
  } catch {}
  return { status: 'done', messages, transcript, turns, usage };
}

async function renderTranscript(transcript, token) {
    const toolResults = transcript.filter((t) => t.role === 'tool');
    const used = new Set();
    for (const entry of transcript) {
      if (entry.role === 'reasoning') {
        const seconds = Number(entry.seconds || 0);
        const block = await safe('F067', 'renderThinking', { reasoning: entry.reasoning, seconds, collapsed: true });
        if (block && block.html) {
          const thoughtHtml = block.html.replace(
            /<summary>([^<]*)<\/summary>/,
            `<summary>Thought ${seconds}s</summary>`
          );
          state.timeline.push({ kind: 'thought', html: thoughtHtml, seconds });
        }
        continue;
      }
      if (entry.role === 'assistant') {
        if (entry.content) {
          // A streamed answer already has a bubble in the timeline: fill that
          // one instead of adding a second copy.
          let bubble = state.liveReply;
          if (!bubble || !state.timeline.includes(bubble)) {
            bubble = { kind: 'assistant', content: '', html: '', live: true, at: Date.now(), model: state.model };
            state.timeline.push(bubble);
          }
          bubble.live = true;
          renderTimeline();
          // The stream already typed the answer; only the typing effect is
          // replayed when the provider answered in one go.
          if (!bubble.streamed) await streamInto(bubble, token, String(entry.content));
          bubble.live = false;
          bubble.content = String(entry.content);
          bubble.html = await md(entry.content);
          bubble.model = state.model;
          if (Array.isArray(entry.choices) && entry.choices.length) bubble.choices = entry.choices.slice(0, 6);
          state.messages.push({ role: 'assistant', content: bubble.content, ...(entry.toolCalls && entry.toolCalls.length ? { toolCalls: entry.toolCalls } : {}) });
          state.liveReply = null;
          renderTimeline();
        }
        if (Array.isArray(entry.toolCalls) && entry.toolCalls.length) {
          for (const toolCall of entry.toolCalls) {
            const result = toolResults.find((r) => !used.has(r) && r.name === toolCall.name);
            if (result) used.add(result);
            const created = await safe('F074', 'createCard', { tool: toolCall.name, args: toolCall.args || {} });
            if (!created) continue;
            const output = result ? result.content : { status: 'no-result' };
            const status = output && output.status === 'error' ? 'error' : 'done';
            const updated = await safe('F074', 'updateCard', {
              id: created.card.id,
              status,
              output: status === 'error' ? undefined : output,
              error: status === 'error' ? (output.detail || 'tool failed') : undefined,
            });
            state.timeline.push({ kind: 'tool', html: (updated && updated.html) || created.html, name: toolCall.name, cardId: created.card.id, summary: summarizeToolArgs(toolCall.args) });
            const filePath = (toolCall.args && (toolCall.args.path || toolCall.args.file_path || toolCall.args.notebook_path)) ||
              (output && (output.relativePath || (typeof output.path === 'string' ? output.path : null)));
            if (filePath && ['read', 'write', 'edit', 'multiedit', 'patch', 'notebook', 'notebookedit'].includes(toolCall.name)) {
              state.timeline.push({ kind: 'artifact', path: String(filePath).replace(/\\/g, '/'), tool: toolCall.name });
            }
          }
        }
      }
    }
    renderTimeline();
  }

  async function streamInto(entry, token, text) {
    const full = text != null ? String(text) : String(entry.content || '');
    const node = document.getElementById('u-live');
    if (!node) {
      entry.content = full;
      return;
    }
    node.classList.add('streaming');
    node.textContent = '';
    const chunkSize = Math.max(4, Math.ceil(full.length / 90));
    const chunks = [];
    for (let i = 0; i < full.length; i += chunkSize) chunks.push(full.slice(i, i + chunkSize));
    for (const chunk of chunks) {
      if (token !== state.runToken) return;
      if (!node.isConnected) break;
      node.textContent += chunk;
      node.scrollIntoView({ block: 'nearest' });
      await sleep(8);
    }
    node.classList.remove('streaming');
    entry.content = full;
  }

  function removeTimelineEntry(entry) {
    state.timeline = state.timeline.filter((e) => e !== entry);
  }

  async function runExtraCommand(raw) {
    const [name, ...rest] = raw.replace(/^\//, '').trim().split(/\s+/);
    const arg = rest.join(' ').trim();
    const text = (value) => ({ command: name, text: value });

    if (name === 'files') {
      openPanel('artifacts');
      return text(state.artifact ? `Viewing ${state.artifact.path}` : 'Workspace files opened in the right panel');
    }
    if (name === 'view') {
      if (!arg) return text('Usage: /view <path>');
      await openArtifact(arg);
      return text(state.artifact ? `Viewing ${state.artifact.path}` : `Could not open ${arg}`);
    }
    if (name === 'theme') {
      const res = await safe('F079', arg ? 'setTheme' : 'getTheme', arg ? { theme: arg } : {});
      if (!res) return text('Theme unavailable');
      if (res.theme) applyTheme(res);
      return text(`Theme: ${res.theme}`);
    }
    if (name === 'terminal') {
      await toggleTerminal();
      return text('Terminal toggled');
    }
    if (name === 'changes') {
      openPanel('changes');
      return text('Changes panel opened');
    }
    if (name === 'preview') {
      if (!arg) return text('Usage: /preview <url|path>');
      const res = await safe('F077', 'openPreview', /^https?:\/\//i.test(arg) ? { url: arg } : { path: arg });
      if (!res || res.status !== 'ok') return text((res && res.detail) || 'Preview failed');
      state.preview = res;
      state.browserMode = 'preview';
      openPanel('preview');
      return text(`Previewing ${res.state.url}`);
    }
    if (name === 'skills') {
      const res = await safe('F045', 'loadSkills', {});
      const skills = (res && res.skills) || [];
      return text(skills.length ? skills.map((s) => `- ${s.name}: ${s.description || ''}`).join('\n') : 'No skills found');
    }
    if (name === 'plugins') {
      const res = await safe('F049', 'listPlugins', {});
      const plugins = (res && res.plugins) || [];
      return text(plugins.length ? plugins.map((p) => `- ${p.name} ${p.version || ''} ${p.description || ''}`).join('\n') : 'No plugins installed');
    }
    if (name === 'notifications') {
      const res = await safe('F061', 'listNotifications', {});
      const list = (res && res.notifications) || [];
      return text(list.length ? list.slice(0, 10).map((n) => `- ${n.at} ${n.title}: ${n.body}`).join('\n') : 'No notifications');
    }
    if (name === 'checkpoints') {
      const res = await safe('F056', 'listCheckpoints', {});
      const list = (res && res.checkpoints) || [];
      return text(list.length ? list.map((c) => `- ${c.id} ${c.createdAt} (${(c.files || []).length} files)`).join('\n') : 'No checkpoints');
    }
    if (name === 'checkpoint') {
      if (!arg) return text('Usage: /checkpoint <file[,file]>');
      const res = await safe('F056', 'snapshot', { files: arg.split(',').map((s) => s.trim()).filter(Boolean) });
      return text(res && res.id ? `Checkpoint ${res.id} saved (${res.files} files)` : (res && res.detail) || 'Checkpoint failed');
    }
    if (name === 'rewind') {
      if (!arg) return text('Usage: /rewind <checkpoint-id>');
      const res = await safe('F056', 'rewind', { id: arg });
      return text(res && res.status === 'ok' ? `Rewound ${(res.restored || []).length} files` : (res && res.detail) || 'Rewind failed');
    }
    if (name === 'compare') {
      if (rest.length < 2) return text('Usage: /compare <a.png> <b.png>');
      const res = await safe('F086', 'compareShots', { a: rest[0], b: rest[1], write: true });
      if (!res || res.status === 'error') return text((res && res.detail) || 'Compare failed');
      return text(`Similarity ${res.score}% · differing ${res.differingPixels}/${res.totalPixels} px · ${res.passed ? 'pass' : 'below threshold'}`);
    }
    if (name === 'version-save') {
      if (!arg) return text('Usage: /version-save <feature-id> [label]');
      const parts = arg.split(/\s+/);
      const res = await safe('F087', 'saveVersion', { feature: parts[0], label: parts.slice(1).join(' ') || undefined });
      return text(res && res.status === 'ok' ? `Saved ${res.tag} (${res.mode})` : (res && res.detail) || 'Version save failed');
    }
    if (name === 'log') {
      const res = await safe('F088', 'tailLog', { lines: Number(arg) || 12 });
      return text(res && res.entries && res.entries.length ? res.entries.join('\n') : 'No log entries yet');
    }
    if (name === 'sweep') {
      const res = await safe('F089', 'sweep', {});
      return text(res ? `Sweep: ${res.passed}/${res.total} passed · checklist written` : 'Sweep failed');
    }
    if (name === 'git') {
      const sub = rest[0] || 'status';
      if (sub === 'status') {
        const res = await safe('F058', 'gitStatus', {});
        return text(res && res.status === 'ok' ? `${res.branch} · ${res.clean ? 'clean' : `${res.count} changes`}\n${(res.changes || []).map((c) => `${c.code} ${c.path}`).join('\n')}` : (res && res.detail) || 'Not a git repository');
      }
      if (sub === 'diff') {
        const res = await safe('F058', 'gitDiff', {});
        return text(res && res.patch ? res.patch : (res && res.detail) || 'No diff');
      }
      if (sub === 'commit') {
        const message = rest.slice(1).join(' ');
        if (!message) return text('Usage: /git commit <message>');
        const res = await safe('F058', 'gitCommit', { message });
        return text(res && res.status === 'ok' ? `Committed ${res.hash}` : (res && res.detail) || 'Commit failed');
      }
      if (sub === 'branch') {
        const res = await safe('F058', 'gitBranch', rest[1] ? { create: rest[1] } : {});
        return text(res && res.status === 'ok' ? `Branch: ${res.branch}` : (res && res.detail) || 'Branch failed');
      }
      return text('Usage: /git status|diff|commit <msg>|branch [name]');
    }
    if (name === 'remember') {
      if (!arg) return text('Usage: /remember <fact about you>');
      const res = await rememberFact(arg, 'slash');
      if (!res || !res.ok) return text((res && res.error) || 'Could not save memory');
      return text(res.duplicate ? 'Already in memory.' : 'Remembered. Every model now sees this fact.');
    }
    if (name === 'memory') {
      await loadUserMemory(true);
      const facts = memoryState.facts;
      return text(facts.length ? facts.map((f, i) => `${i + 1}. ${f.text}`).join('\n') : 'No memory saved yet. Use /remember <fact>.');
    }
    if (name === 'forget') {
      if (!arg) return text('Usage: /forget <number|all>');
      if (arg === 'all') {
        await window.ultron.memory.clear();
        await loadUserMemory(true);
        return text('All memory cleared.');
      }
      const index = Number(arg) - 1;
      const fact = memoryState.facts[index];
      if (!fact) return text(`No memory at position ${arg}`);
      await window.ultron.memory.remove(fact.id);
      await loadUserMemory(true);
      return text(`Forgot: ${fact.text}`);
    }
    if (name === 'subagent') {
      if (!arg) return text('Usage: /subagent <task>');
      const res = await safe('F024', 'toolTask', { agent: 'explore', task: arg, query: arg, useModel: false });
      return text(res && res.summary ? res.summary : JSON.stringify(res, null, 2));
    }
    return null;
  }

  async function runCommand(raw) {
    const input = composerInput();
    if (input) {
      input.value = '';
      autosize(input);
    }
    closeMenus();
    state.timeline.push({ kind: 'user', content: raw });
    renderTimeline();
    setWelcome(false);
    const extra = await runExtraCommand(raw);
    const res = extra ? { status: 'ok', ...extra } : await safe('F043', 'runSlash', { command: raw, sessionId: state.sessionId, messages: state.messages });
    if (!res) {
      state.timeline.push({ kind: 'system', content: `Command failed: ${raw}`, variant: 'error' });
    } else if (res.status === 'error') {
      state.timeline.push({ kind: 'system', content: res.detail || 'Command failed', variant: 'error' });
    } else if (res.command === 'compact' && res.result && res.result.compacted) {
      state.timeline.push(await compactionEntry(res.result));
      await handleCommandSideEffects(raw, res);
    } else {
      state.timeline.push({ kind: 'system', content: res.text || `/${res.command} ok` });
      await handleCommandSideEffects(raw, res);
    }
    renderTimeline();
    await refreshStatus();
  }

  async function handleCommandSideEffects(raw, res) {
    const name = String(res.command || raw.replace(/^\//, '').split(/\s+/)[0]);
    if (name === 'clear') {
      state.messages = [];
      state.timeline = [];
      await refreshTodos();
    }
    if (name === 'model') await refreshSettingsChips();
    if (name === 'resume' && res.session && res.session.status !== 'error') {
      await loadSession(res.session.id);
    }
    if (name === 'export' && res.result && res.result.path) toast(`Exported to ${res.result.path}`);
    // `/language <code>` re-creates the interface in the new language; setting
    // it here also keeps the setting in sync when the command ran through F043.
    if (name === 'language' && res.lang && res.lang.code && res.lang.code !== state.language) {
      await setLanguage(res.lang.code);
    }
    // `/refresh` re-reads the catalogues; redraw the Customize panes so the new
    // commands, skills, plugins and MCP servers appear without leaving the view.
    if (name === 'refresh' && state.view === 'customize') await renderCustomize();
  }

  async function stopTurn() {
    state.runToken++;
    state.running = false;
    if (state.turnId) {
      await safe('F012', 'abortTurn', { turnId: state.turnId });
      state.turnId = null;
    }
    state.timeline = state.timeline.filter((e) => e.kind !== 'thinking');
    for (const entry of state.timeline) {
      if (entry.kind === 'assistant' && entry.live) {
        entry.html = await md(entry.content);
        entry.live = false;
      }
    }
    state.timeline.push({ kind: 'system', content: 'Stopped.' });
    renderTimeline();
    updateRunningUI();
    toast('Turn stopped');
  }

  function updateRunningUI() {
    const send = $('#send-btn');
    const stop = $('#stop-btn');
    if (send) send.hidden = state.running;
    if (stop) stop.hidden = !state.running;
    const status = $('#u-status');
    if (status) status.classList.toggle('busy', state.running);
  }

  async function afterTurn() {
    await refreshTodos();
    await refreshStatus();
    if (state.panelOpen && state.panel === 'changes') await refreshChanges(false);
    if (document.hidden) await safe('F061', 'notify', { title: 'Ultron', body: 'Reply ready' });
  }

  async function persistSession() {
    // Incognito promises "nothing is saved to Ultron history": skip session
    // persistence entirely (F055 never sees incognito turns).
    if (state.incognito) return;
    if (!state.messages.length) return;
    const title = state.sessionTitle || (state.messages.find((m) => m.role === 'user') || {}).content || 'New chat';
    state.sessionTitle = String(title).slice(0, 80);
    state.viewSessions[state.sessionView] = state.sessionId;
    persistViewSessions();
    await safe('F055', 'saveSession', {
      id: state.sessionId,
      title: state.sessionTitle,
      model: state.model,
      // The session's own surface, not whichever tab happens to be active.
      view: state.sessionView,
      folder: state.sessionFolders[state.sessionId] || '',
      messages: state.messages,
    });
    await refreshSessions(state.sessionQuery);
  }

  /* --------------------------------------------------------------- render */

  async function makeEntry(role, content, model) {
    if (role === 'assistant') return { kind: 'assistant', content: String(content || ''), html: await md(content), live: false, at: Date.now(), model: model || state.model };
    return { kind: 'user', content: String(content || ''), at: Date.now() };
  }

  async function md(text) {
    const res = await safe('F070', 'renderMarkdown', { text: String(text || '') });
    if (res && res.html) return res.html;
    return `<p>${esc(text).replace(/\n/g, '<br />')}</p>`;
  }

  /* Pull the narrative summary out of a compacted message list (F009/F100 both
   * store it as the leading `[compacted] ...` system message). */
  function compactionSummary(result) {
    const messages = Array.isArray(result && result.messages) ? result.messages : [];
    const head = messages.find((m) => m && m.role === 'system' && String(m.content || '').startsWith('[compacted]'));
    if (head) return String(head.content).replace(/^\[compacted\]\s*/, '');
    return String((result && result.summary) || '');
  }

  /* A timeline entry that renders like opencode: "Session compaction started",
   * the model's summary, then "Session compacted · X in · Y out". */
  async function compactionEntry(result) {
    const summary = compactionSummary(result);
    return {
      kind: 'compaction',
      summary,
      html: summary ? await md(summary) : '',
      before: Number(result && result.before) || 0,
      after: Number(result && result.after) || 0,
      at: Date.now(),
    };
  }

  /* Ask the active model for a short chat title derived from the user's first
   * prompt. Returns '' when the model is unavailable so callers can fall back. */
  async function generateSessionTitle(prompt) {
    const first = String(prompt || '').trim();
    if (!first) return '';
    const reply = await safe('F001', 'callModel', {
      messages: [
        { role: 'system', content: 'Write a concise 3-6 word title for this chat based on the user message. Reply with the title only, no quotes and no trailing punctuation.' },
        { role: 'user', content: first.slice(0, 2000) },
      ],
      model: state.model,
      tools: [],
      strictProvider: state.model !== 'ultron-local',
    });
    const raw = reply && (reply.content || reply.text);
    const title = String(raw || '')
      .replace(/^["'`\s]+|["'`\s]+$/g, '')
      .split('\n')[0]
      .trim();
    return title ? title.slice(0, 80) : '';
  }

  /* Deterministic fallback: the opening words of the first prompt. */
  function fallbackSessionTitle(prompt) {
    const line = String(prompt || '').replace(/\s+/g, ' ').trim();
    if (!line) return 'New chat';
    return line.split(' ').slice(0, 7).join(' ').slice(0, 60);
  }

  function summarizeToolArgs(args) {
    if (!args || typeof args !== 'object') return '';
    const value = args.path || args.file_path || args.command || args.query || args.pattern || args.url || args.prompt || args.task || '';
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    return text.length > 56 ? `${text.slice(0, 56)}…` : text;
  }

  function renderTimeline() {
    const host = $('#u-messages');
    if (!host) return;
    const parts = [];
    state.timeline.forEach((entry, index) => {
      if (entry.kind === 'user') {
        parts.push(`<div class="message user"><div class="bubble">${esc(entry.content).replace(/\n/g, '<br />')}</div>${renderAttachmentBadges(entry.attachments)}${renderMarkdownAttachments(entry.attachments)}</div>`);
      } else if (entry.kind === 'assistant') {
        // The model name is only surfaced by the "Switched to …" divider when
        // the user changes models — not under every reply.
        parts.push(`<div class="message assistant"><div class="bubble md"${entry.live ? ' id="u-live"' : ''}>${entry.live ? esc(entry.content) : entry.html || ''}</div></div>`);
      } else if (entry.kind === 'tool') {
        parts.push(`<div class="message tool">${entry.html}</div>`);
      } else if (entry.kind === 'artifact') {
        parts.push(`<div class="message artifact-message">${artifactCardHtml(entry.path)}</div>`);
      } else if (entry.kind === 'thinking') {
        // While the provider streams, the reasoning text is shown in an open,
        // expandable block so the user can read the thought as it happens.
        if (entry.reasoning) {
          parts.push(`<div class="message assistant thought-entry processing-${attr(entry.status || 'thinking')}" aria-live="polite"><div class="bubble thought"><details class="thinking live-thinking" open><summary><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="processing-label">${esc(entry.content || 'Thinking…')}</span></summary><pre>${esc(entry.reasoning)}</pre></details></div></div>`);
        } else {
          parts.push(`<div class="message assistant processing-${attr(entry.status || 'thinking')}" aria-live="polite"><div class="bubble thinking-live"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="processing-label">${esc(entry.content)}</span></div></div>`);
        }
      } else if (entry.kind === 'thought') {
        parts.push(`<div class="message assistant thought-entry"><div class="bubble thought">${entry.html}</div></div>`);
      } else if (entry.kind === 'model-change') {
        parts.push(`<div class="chat-divider model-change-divider"><span class="chat-divider-label"><svg class="divider-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3.2" y="5.2" width="17.6" height="13.6" rx="2.6" stroke="currentColor" stroke-width="1.5"/><path d="M7.5 9.5h9M7.5 14h5.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>Switched to ${esc(modelShortName(entry.model))}</span></div>`);
      } else if (entry.kind === 'compaction') {
        const inK = entry.before ? `${(entry.before / 1000).toFixed(1)}K in` : '';
        const outK = entry.after ? `${(entry.after / 1000).toFixed(1)}K out` : '';
        const meta = [inK, outK].filter(Boolean).join(' · ');
        parts.push(`<div class="compaction-entry"><div class="chat-divider"><span class="chat-divider-label">Session compaction started</span></div><div class="compaction-summary md">${entry.html || ''}</div><div class="chat-divider"><span class="chat-divider-label">Session compacted${meta ? ` · ${meta}` : ''}</span></div></div>`);
      } else if (entry.kind === 'system') {
        parts.push(`<div class="system-note ${entry.variant === 'error' ? 'error' : ''}${entry.shell ? ' shell-note' : ''}">${esc(entry.content).replace(/\n/g, '<br />')}</div>`);
      } else if (entry.kind === 'paused') {
        parts.push(`<div class="system-note paused-note"><span class="paused-icon" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9.2" stroke="currentColor" stroke-width="1.6"/><path d="M12 11v5.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="7.9" r="1.15" fill="currentColor"/></svg></span><span class="paused-text">${esc(entry.message)}</span><button type="button" class="continue-btn" data-act="continue" data-idx="${index}" title="${attr(entry.detail || '')}">Continue</button></div>`);
      }
    });
    host.innerHTML = parts.join('');
    if (window.UltronChatExtras) {
      window.UltronChatExtras.enhance({
        host,
        entries: state.timeline,
        sessionId: state.sessionId,
        actions: {
          copy: async (text) => { try { await navigator.clipboard.writeText(String(text || '')); } catch {} },
          edit: (idx) => inlineEditEntry(idx),
          retry: (idx) => {
            let userIdx = -1;
            for (let i = idx - 1; i >= 0; i--) {
              if (state.timeline[i] && state.timeline[i].kind === 'user' && state.timeline[i].at) { userIdx = i; break; }
            }
            if (userIdx >= 0) resendFrom(userIdx, null);
          },
          continueTurn: (idx) => {
            const entry = state.timeline[idx];
            if (!entry || entry.kind !== 'paused' || state.running) return;
            state.timeline.splice(idx, 1);
            startTurn(entry.prompt, buildPrompt(entry.prompt), []);
          },
          download: async (filePath) => {
            const res = await window.ultron.downloadFile({ path: filePath });
            if (res && res.ok === false && res.error) toast(res.error, 'error');
            else if (res && res.canceled) return;
            else toast(`Saved ${String(filePath).split(/[\\/]/).pop()}`);
          },
          vote: (idx, value) => { if (value) toast(value === 'up' ? 'Marked as a good reply' : 'Marked as a bad reply'); },
        },
      });
    }
    // (Re)bind the floating scroll-to-bottom button; idempotent, and the boot
    // call can run before the scroll container exists.
    if (window.UltronChatExtras) window.UltronChatExtras.initScrollButton('#u-chat-scroll', '#u-messages');
    scrollToBottom();
    bindCopyButtons(host);
    renderChoiceDock();
    syncChoicesPlaceholder();
  }

  /* The card offers choices, so the composer underneath invites a direct reply.
   * Restore the normal hint once nothing is pending. */
  function syncChoicesPlaceholder() {
    const input = composerInput();
    if (!input) return;
    const pending = state.timeline.some((entry) => entry.kind === 'assistant' && Array.isArray(entry.choices) && entry.choices.length);
    input.placeholder = pending
      ? t('composer.reply', 'Or reply directly...')
      : t('composer.placeholder', 'Write a message...');
  }

  function dismissChoices(at) {
    const entry = state.timeline[Number(at)];
    if (entry && entry.kind === 'assistant') entry.choices = null;
    renderTimeline();
  }

  /* Choices dock above the composer, like the reference: the question becomes
   * the card's title, options are numbered rows, and "Something else" hands the
   * user back a normal reply box. */
  function renderChoiceDock() {
    const dock = $('#u-choice-dock');
    if (!dock) return;
    let entry = null;
    for (let i = state.timeline.length - 1; i >= 0; i--) {
      const candidate = state.timeline[i];
      if (candidate && candidate.kind === 'assistant' && Array.isArray(candidate.choices) && candidate.choices.length && !candidate.live) {
        entry = candidate;
        break;
      }
    }
    if (!entry) {
      dock.hidden = true;
      dock.innerHTML = '';
      return;
    }
    const at = state.timeline.indexOf(entry);
    const rows = entry.choices.map((choice, i) => `<button type="button" class="msg-choice" data-choice="${attr(choice)}" data-choice-at="${at}"><span class="msg-choice-num">${i + 1}</span><span class="msg-choice-label">${esc(choice)}</span></button>`).join('');
    dock.innerHTML = `<div class="msg-choice-card">
      <div class="msg-choice-head">
        <span class="msg-choice-title">${esc(String(entry.content || 'Choose an option').trim())}</span>
        <button type="button" class="msg-choice-close" data-choice-dismiss="${at}" aria-label="Dismiss choices" title="Dismiss">&times;</button>
      </div>
      <div class="msg-choice-list">
        ${rows}
        <div class="msg-choice-custom">
          <button type="button" class="msg-choice-other" data-choice-other="${at}">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
            <span>Something else</span>
          </button>
          <button type="button" class="msg-choice-skip" data-choice-dismiss="${at}">Skip</button>
        </div>
      </div>
    </div>`;
    dock.hidden = false;
  }

  /* In-place user message edit: swap the bubble for a textarea and let the
     user Save & resend (runs resendFrom with the new text) or Cancel. */
  function inlineEditEntry(idx) {
    if (state.running) return toast('Stop the current turn first', 'error');
    const entry = state.timeline[idx];
    if (!entry || entry.kind !== 'user') return;
    renderTimeline();
    const host = $('#u-messages');
    const el = host && host.children[idx];
    const bubble = el && $('.bubble', el);
    if (!bubble) return;
    const orig = entry.content;
    bubble.innerHTML = `
      <textarea id="u-msg-edit" rows="4">${esc(orig)}</textarea>
      <div class="msg-edit-actions">
        <button type="button" class="primary" data-act="edit-save" data-idx="${idx}">Save &amp; resend</button>
        <button type="button" data-act="edit-cancel">Cancel</button>
      </div>`;
    const area = $('#u-msg-edit');
    area.focus();
    area.selectionStart = area.value.length;
    area.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        resendFrom(idx, area.value);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        renderTimeline();
      }
    });
    $('[data-act="edit-save"]', bubble).addEventListener('click', () => resendFrom(idx, area.value));
    $('[data-act="edit-cancel"]', bubble).addEventListener('click', () => renderTimeline());
  }

  function renderAttachmentBadges(names) {
    if (!names || !names.length) return '';
    const label = (n) => (typeof n === 'string' ? n : (n && n.name) || '');
    return `<div class="message-attachments">${names.map((n) => `<span class="badge">${esc(label(n))}</span>`).join('')}</div>`;
  }

  /* A markdown file that came with the message is shown as markdown, in its own
   * collapsible block under the message. */
  function renderMarkdownAttachments(items) {
    if (!items || !items.length) return '';
    const blocks = items
      .filter((item) => item && item.html)
      .map((item) => `<details class="markdown-attachment" open>
        <summary><span class="markdown-attachment-icon" aria-hidden="true">M↓</span><span class="markdown-attachment-name">${esc(item.name || 'markdown')}</span></summary>
        <div class="bubble md markdown-attachment-body">${item.html}</div>
      </details>`);
    return blocks.length ? `<div class="message-markdown-files">${blocks.join('')}</div>` : '';
  }

  function bindCopyButtons(host) {
    $$('[data-copy]', host).forEach((button) => {
      button.addEventListener('click', async () => {
        const code = document.getElementById(button.dataset.copy);
        if (!code) return;
        await navigator.clipboard.writeText(code.textContent).catch(() => {});
        button.innerHTML = '<span aria-hidden="true">✓</span>';
        button.title = 'Copied';
        setTimeout(() => {
          button.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>';
          button.title = 'Copy code';
        }, 1200);
      });
    });
    // Hover copy control on shell/tool cards: copies the command text.
    $$('[data-copy-text]', host).forEach((button) => {
      button.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        const text = button.getAttribute('data-copy-text') || '';
        await navigator.clipboard.writeText(text).catch(() => {});
        const original = button.innerHTML;
        button.innerHTML = '<span aria-hidden="true">✓</span>';
        button.title = 'Copied';
        setTimeout(() => { button.innerHTML = original; button.title = 'Copy command'; }, 1200);
      });
    });
  }

  function scrollToBottom() {
    const scroll = $('#u-chat-scroll');
    if (scroll) scroll.scrollTop = scroll.scrollHeight;
  }

  function setWelcome(visible) {
    const welcome = $('#u-welcome');
    if (!welcome) return;
    welcome.hidden = !visible;
    // While the surface is empty the welcome is centered in the room above the
    // composer, so short windows never scroll the cards under the input.
    const view = $('#u-chat-view');
    if (view) view.classList.toggle('is-empty', Boolean(visible));
    if (visible) personalizeWelcome();
  }

  async function loadProfileIdentity() {
    const settings = (await safe('F078', 'currentSettings', {})) || {};
    state.profile = {
      name: String(settings.profileName || 'Ultron'),
      you: String(settings.profileYou || ''),
      avatar: String(settings.profileAvatar || ''),
    };
    applyProfileIdentity();
  }

  function applyProfileIdentity() {
    const name = $('#u-profile-name');
    if (name) name.textContent = state.profile.name || 'Ultron';
    const avatar = $('#u-profile .user-avatar-blue');
    if (!avatar) return;
    if (state.profile.avatar) {
      avatar.style.backgroundImage = `url("${state.profile.avatar}")`;
      avatar.textContent = '';
      avatar.classList.add('has-image');
    } else {
      avatar.style.backgroundImage = '';
      avatar.textContent = 'U';
      avatar.classList.remove('has-image');
    }
  }

  async function personalizeWelcome() {
    const heading = $('#u-welcome h1');
    if (!heading) return;
    try {
      const settings = await safe('F078', 'currentSettings', {});
      const you = (settings && settings.profileYou) || '';
      const name = (settings && settings.profileName) || 'Ultron';
      const template = t('welcome.title', 'Welcome back, {name}');
      heading.textContent = template.replace('{name}', you || name);
    } catch {}
  }

  function updateWelcome() {
    syncWelcomeSurface();
    setWelcome(state.timeline.length === 0);
  }

  /* Chat and Code advertise their own jobs on the empty screen instead of
   * sharing one coding-first card grid. The shared line keeps the boundary
   * explicit: configuration is shared, live sessions are not. */
  const WELCOME_SURFACES = {
    chat: {
      lead: 'Think, ask and draft — then hand the work to Code when a change is ready.',
      cards: [
        { title: 'Brainstorm', prompt: 'Brainstorm three approaches to the next improvement, compare their trade-offs and recommend one.', copy: 'Explore options before you commit.' },
        { title: 'Draft', prompt: 'Draft a concise project brief that captures the goal, constraints and open questions.', copy: 'Write and polish prose, specs and plans.' },
        { title: 'Ask', prompt: 'Answer questions using the project knowledge in this folder and cite the files you read.', copy: 'Q&A grounded in project knowledge.' },
      ],
      capabilities: 'Brainstorming · Q&A · drafting · multi-step tasks · project knowledge files · project memory',
      hints: '<code>@</code> skills &amp; files · <code>!</code> shell · <code>/</code> commands · <code>Ctrl+2</code> Code view',
    },
    code: {
      lead: 'Run the full development loop: terminal, visual diffs, file edits and verification.',
      cards: [
        { title: 'Build', prompt: 'Read SPEC.md and summarise the architecture of this repository.', copy: 'Read, edit and verify a repository.' },
        { title: 'Plan', prompt: 'Make a plan for the next change, read-only, and wait for my approval.', copy: 'Read-only analysis before you approve changes.' },
        { title: 'Review', prompt: 'Review the current working tree diff, explain the risks and run the project checks.', copy: 'Inspect the diff and run the checks.' },
      ],
      capabilities: 'Terminal · visual diffs · file editing · local and SSH folders · repository rules from ULTRON.md',
      hints: '<code>@session-name</code> message another Code session · <code>!</code> shell · <code>Ctrl+1</code> Chat view',
    },
  };

  /* The hint row mixes key caps with prose; build it from translations so the
   * labels follow the interface language while the keys stay literal. */
  function welcomeHintsHtml() {
    if (state.view === 'code') {
      return `<code>@session-name</code> ${esc(t('ui.hintMessage', 'message another Code session'))} · <code>!</code> ${esc(t('ui.hintShell', 'shell'))} · <code>Ctrl+1</code> ${esc(t('ui.hintChatView', 'Chat view'))}`;
    }
    return `<code>@</code> ${esc(t('ui.hintSkills', 'skills & files'))} · <code>!</code> ${esc(t('ui.hintShell', 'shell command'))} · <code>/</code> ${esc(t('ui.hintCommands', 'commands'))} · <code>Ctrl+2</code> ${esc(t('ui.hintCodeView', 'Code view'))}`;
  }

  function syncWelcomeSurface() {
    const lead = $('#u-welcome-lead');
    const cards = $('#u-welcome-cards');
    const capabilities = $('#u-welcome-capabilities');
    const hints = $('#u-welcome-hints');
    const surface = WELCOME_SURFACES[state.view === 'code' ? 'code' : 'chat'];
    if (lead) {
      const key = state.view === 'code' ? 'welcome.codeLead' : 'welcome.chatLead';
      lead.textContent = state.i18n ? t(key, surface.lead) : surface.lead;
    }
    if (capabilities) capabilities.textContent = surface.capabilities;
    if (hints) hints.innerHTML = welcomeHintsHtml();
    if (cards && cards.dataset.surface !== (state.view === 'code' ? 'code' : 'chat')) {
      cards.dataset.surface = state.view === 'code' ? 'code' : 'chat';
      cards.dataset.count = String(surface.cards.length + (state.view === 'code' ? 1 : 0));
      cards.innerHTML = surface.cards.map((card) => `<button type="button" class="welcome-card" data-prompt="${attr(card.prompt)}"><strong>${esc(card.title)}</strong><span>${esc(card.copy || '')}</span></button>`).join('');
      if (state.view === 'code') {
        cards.innerHTML += '<button type="button" class="welcome-card" data-projects-open="1"><strong>Projects</strong><span>Run parallel threads across repositories.</span></button>';
      }
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /* --------------------------------------------------------------- status */

  /* The models actually offered by the catalogue, or '' when `id` is unknown. */
  function availableModel(id) {
    const list = state.modelOptions || [];
    if (!id) return '';
    if (!list.length) return id;
    return list.some((m) => m && m.id === id) ? id : '';
  }

  /* Point the topbar model control at `state.model` (native value + the
   * searchable-select pill's label, which does not follow a programmatic set). */
  function syncModelSelect() {
    const select = $('#u-model-select');
    if (!select || !state.model) return;
    select.value = state.model;
    if (select.__searchable) {
      try { select.__searchable.refreshItems(); select.__searchable.syncLabel(); } catch {}
    }
  }

  /* Switch the active model.
   *   record: true (default) marks a user-driven pick — it is remembered for
   *           this chat and as the default for new chats, and a centred
   *           "model changed" line is added when the chat already has content.
   *   toast:  false suppresses the confirmation toast (used on session load). */
  async function selectModel(model, options = {}) {
    const pick = availableModel(model) || (state.modelOptions && state.modelOptions.length ? '' : model);
    if (!pick) return '';
    const previous = state.model;
    const res = await safe('F007', 'setModel', { model: pick });
    if (!res || res.status !== 'ok') return '';
    state.model = res.model;
    if (options.record !== false) {
      if (state.sessionId) {
        state.sessionModels[state.sessionId] = res.model;
        persistSetting('sessionModels', state.sessionModels);
      }
      state.lastModel = res.model;
      persistSetting('lastModel', res.model);
      const hasContent = state.timeline.some((e) => e.kind === 'user' || e.kind === 'assistant');
      if (hasContent && previous && previous !== res.model) {
        state.timeline.push({ kind: 'model-change', model: res.model, from: previous, at: Date.now() });
        renderTimeline();
      }
    }
    syncModelSelect();
    if (state.incognito && window.UltronIncognito && typeof window.UltronIncognito.setModel === 'function') {
      window.UltronIncognito.setModel(res.model);
    }
    await refreshSettingsChips();
    await refreshStatus();
    if (options.toast !== false) toast(`Model: ${modelDisplay(res.model)}`);
    return state.model;
  }

  async function refreshModels(force) {
    // force bypasses F007's 15-minute catalogue cache (used after a provider
    // was added/removed, otherwise the new `provider:model` ids stay hidden).
    const list = await safe('F007', 'listModels', force ? { refresh: true } : {});
    if (!list) return;
    state.modelOptions = list.models || [];
    window.__ultronModelOptions = state.modelOptions;
    if (state.incognito && window.UltronIncognito && typeof window.UltronIncognito.setModels === 'function') {
      window.UltronIncognito.setModels(state.modelOptions, state.model);
    }
    const models = list.models || [];
    const current = await safe('F007', 'getModel', {});
    const globalModel = (current && current.model) || 'ultron-local';
    // Keep the model the active chat is already using; before the first session
    // is chosen fall back to the configured default. Correct only when neither
    // is offered by the catalogue.
    let next = state.modelInitialized ? state.model : globalModel;
    if (models.length && !models.some((m) => m.id === next)) next = globalModel;
    if (models.length && !models.some((m) => m.id === next)) {
      next = models[0].id;
      await safe('F007', 'setModel', { model: next });
    }
    state.model = next || state.model;
    state.modelInitialized = true;
    const select = $('#u-model-select');
    if (!select) return;
    // OpenCode-style catalogue: one <optgroup> per provider, bare model names
    // inside, so the picker reads like "NVIDIA / llama-3.3-70b" instead of a
    // flat list of opaque ids.
    const providerNames = { local: 'Ultron', nvidia: 'NVIDIA', gemini: 'Google Gemini', openrouter: 'OpenRouter', anthropic: 'Anthropic' };
    const groups = new Map();
    for (const model of models) {
      const providerId = model.provider || 'other';
      const name = providerNames[providerId] || model.providerName || providerId;
      const label = String(model.label || model.id || '');
      const suffix = ` (${model.providerName || name})`;
      let bare = label.endsWith(suffix) ? label.slice(0, -suffix.length) : label;
      // The offline model is already called "Ultron Local (offline)"; inside
      // the Ultron group that prefix would repeat.
      if (providerId === 'local') bare = bare.replace(/^Ultron\s+/i, '');
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push({ id: model.id, label: bare });
    }
    select.innerHTML = [...groups.entries()].map(([name, items]) =>
      `<optgroup label="${attr(name)}">${items.map((m) => `<option value="${attr(m.id)}"${m.id === state.model ? ' selected' : ''}>${esc(m.label)}</option>`).join('')}</optgroup>`).join('');
    select.onchange = () => selectModel(select.value);
    syncModelSelect();
  }

  async function refreshSettingsChips() {
    const settings = await safe('F078', 'currentSettings', {});
    if (settings) {
      // `state.model` is authoritative here: it tracks the active chat's model
      // (see selectModel / loadSession), which the merged settings layers must
      // not overwrite on every unrelated refresh.
      if (settings.mode) state.mode = settings.mode;
      if (settings.agent) state.agent = settings.agent;
      if (settings.theme && settings.theme !== state.theme) await applyThemeFromStore();
    }
    syncModelSelect();
    const modeTop = $('#u-mode-chip');
    if (modeTop) {
      modeTop.textContent = modeChipLabel(state.mode);
      modeTop.title = `Permission mode: ${modeLabel(state.mode)}`;
    }
    const agentTop = $('#u-agent-chip');
    if (agentTop) agentTop.textContent = state.agent;
    const modeChip = $('#u-mode-chip2 .chip-label');
    if (modeChip) modeChip.textContent = modeChipLabel(state.mode);
    const modeChipButton = $('#u-mode-chip2');
    if (modeChipButton) modeChipButton.title = `Permission mode: ${modeLabel(state.mode)}`;
    const agentLabel = $('#u-agent-chip2 .chip-label');
    if (agentLabel) agentLabel.textContent = cap(state.agent);
    syncComposerMeta();
  }

  async function refreshStatus() {
    const res = await safe('F052', 'renderStatus', { model: modelDisplay(state.model) });
    const line = $('#u-status');
    if (line && res) line.textContent = res.text;
    const branch = $('#u-branch');
    if (branch && res && res.fields && res.fields.branch) {
      branch.hidden = false;
      branch.textContent = res.fields.branch;
    }
    updateRepoHeader();
  }

  async function refreshTodos() {
    const res = await safe('F075', 'renderTodos', { sessionId: state.sessionId });
    const host = $('#u-todos');
    if (host && res) host.innerHTML = res.html;
  }

  /* ----------------------------------------------------------- mode/agent */

  /* Friendly names for the ask chip. Stored values stay ask/accept-edits/
   * plan/bypass/auto so settings, rules and F039 are unaffected. */
  const MODE_OPTIONS = [
    { mode: 'ask', label: 'Ask for approval', chip: 'Ask' },
    { mode: 'auto', label: 'Approve for me', chip: 'Approve' },
    { mode: 'accept-edits', label: 'Accept edits', chip: 'Accept edits' },
    { mode: 'bypass', label: 'Full access', chip: 'Full access' },
    { mode: 'plan', label: 'Plan mode (read-only)', chip: 'Plan' },
  ];

  function modeOption(mode) {
    return MODE_OPTIONS.find((entry) => entry.mode === mode)
      || { mode, label: cap(String(mode == null ? '' : mode)), chip: cap(String(mode == null ? '' : mode)) };
  }

  function modeLabel(mode) {
    return modeOption(mode).label;
  }

  function modeChipLabel(mode) {
    return modeOption(mode).chip;
  }

  async function showModeMenu(anchor) {
    const res = await safe('F039', 'getMode', {});
    const modes = (res && res.modes) || ['ask', 'accept-edits', 'plan', 'bypass', 'auto'];
    const rows = MODE_OPTIONS.map((entry) => ({ label: entry.label, value: entry.mode, active: entry.mode === state.mode, warning: entry.mode === 'bypass' }));
    // Surface any future F039 mode that this table does not know yet.
    const known = new Set(MODE_OPTIONS.map((entry) => entry.mode));
    for (const mode of modes) {
      if (!known.has(mode)) rows.push({ label: cap(mode), value: mode, active: mode === state.mode });
    }
    showPopover(anchor, rows, async (mode) => {
      const set = await safe('F039', 'setMode', { mode });
      if (set && set.mode) {
        state.mode = set.mode;
        await refreshSettingsChips();
        await refreshStatus();
        toast(`Mode: ${modeLabel(set.mode)}`);
      }
    });
  }

  async function showAgentMenu(anchor) {
    const res = await safe('F065', 'listAgents', {});
    const agents = (res && res.agents) || [{ name: 'build' }, { name: 'plan' }];
    showPopover(anchor, agents.map((agent) => ({ label: `${agent.name}${agent.canWrite === false ? ' (read-only)' : ''}`, value: agent.name, active: agent.name === state.agent })), async (name) => {
      const set = await safe('F065', 'setAgent', { agent: name });
      if (set && set.agent) {
        state.agent = set.agent;
        await refreshSettingsChips();
        await refreshStatus();
        toast(`Agent: ${set.agent}`);
      }
    });
  }

  /* Model chooser for the composer's model control (provider / model). */
  async function showModelMenu(anchor, options = {}) {
    const list = await safe('F007', 'listModels', {});
    const models = (list && list.models) || [];
    if (!models.length) return toast('No models available', 'error');
    state.modelOptions = models;
    window.__ultronModelOptions = models;
    // Open upward when the anchor sits in the lower half of the window (the
    // composer chip and the incognito banner's picker), downward otherwise.
    const rect = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : null;
    const nearBottom = rect ? rect.top > window.innerHeight * 0.5 : Boolean(state.incognito);
    const align = options.align || (nearBottom ? 'top' : 'auto');
    const rows = [];
    for (const model of models) {
      const providerId = model.provider || 'other';
      const providerName = model.providerName || ({ local: 'Ultron', nvidia: 'NVIDIA', 'nvidia-nim': 'NVIDIA NIM', gemini: 'Google Gemini', openrouter: 'OpenRouter' })[providerId] || providerId;
      const label = String(model.label || model.id || '');
      const suffix = ` (${providerName})`;
      const idText = String(model.id || '');
      rows.push({
        label: label.endsWith(suffix) ? label.slice(0, -suffix.length) : label,
        value: model.id,
        active: model.id === state.model,
        // Name the provider on every row: the list mixes local, hosted and
        // custom OpenAI-compatible providers, and the model id alone is opaque.
        valueLabel: providerName,
        // OpenRouter and OpenCode-style configs mark free models with `:free`.
        free: model.free === true || /:free(?:\b|$)/i.test(`${idText} ${label}`),
      });
    }
    showPopover(anchor, rows, async (id) => {
      await selectModel(id);
    }, { align, search: true, freeOnly: true, searchPlaceholder: 'Search models...', className: 'model-popover' });
  }

  let popover = null;
  const popoverStack = [];
  let popoverShortcuts = null;
  let popoverPick = null;

  /* A single popover item. Supports an optional icon, a right-aligned keyboard
   * shortcut, a danger style, a separator and a nested submenu. */
  function popoverItemHtml(item) {
    if (!item) return '';
    if (item.separator) return '<div class="popover-sep" role="separator"></div>';
    if (item.header) return `<div class="popover-header">${esc(localizeValue(item.label) || item.label)}</div>`;
    const classes = ['popover-item'];
    if (item.active) classes.push('active');
    if (item.danger) classes.push('danger');
    if (item.warning) classes.push('warning');
    if (item.submenu) classes.push('has-submenu');
    if (item.disabled) classes.push('disabled');
    const icon = item.icon ? `<span class="popover-icon" aria-hidden="true">${esc(item.icon)}</span>` : '';
    const shortcut = item.shortcut ? `<span class="popover-shortcut">${esc(item.shortcut)}</span>` : '';
    const valueLabel = item.valueLabel != null ? `<span class="popover-value">${esc(localizeValue(item.valueLabel) || item.valueLabel)}</span>` : '';
    const arrow = item.submenu ? '<span class="popover-arrow" aria-hidden="true">›</span>' : '';
    // Menu rows carry fixed UI labels ("Pin", "Open in new window") next to
    // user data (project and session names), so translate only known literals.
    const label = localizeValue(item.label) || item.label;
    return `<button type="button" class="${classes.join(' ')}" data-value="${attr(item.value == null ? '' : item.value)}"${item.free ? ' data-free="1"' : ''}${item.disabled ? ' disabled' : ''}>${icon}<span class="popover-label">${esc(label)}</span>${shortcut}${valueLabel}${arrow}</button>`;
  }

  function positionPopover(el, anchor, options = {}) {
    const rect = anchor.getBoundingClientRect();
    const width = Math.max(200, Math.min(320, el.offsetWidth || 240));
    const margin = 8;
    // Menus grow along the inline axis, which flips in an RTL shell.
    const rtl = (document.documentElement.dir || '').toLowerCase() === 'rtl';
    if (options.submenu) {
      // In LTR a flyout opens to the right of its parent row; in RTL it opens
      // to the left, flipping back when there is not enough room.
      let left = rtl ? rect.left - width - 4 : rect.right + 4;
      const fits = rtl ? left >= margin : left + width <= window.innerWidth - margin;
      if (!fits) left = rtl ? rect.right + 4 : rect.left - width - 4;
      const height = el.offsetHeight || 240;
      let top = rect.top - 4;
      if (top + height > window.innerHeight - margin) top = Math.max(margin, window.innerHeight - height - margin);
      el.style.left = `${Math.max(margin, Math.min(left, window.innerWidth - width - margin))}px`;
      el.style.top = `${Math.max(margin, top)}px`;
      el.style.bottom = 'auto';
      return;
    }
    const align = options.align || 'auto';
    let left = align === 'right' ? rect.right - width : (rtl ? rect.right - width : rect.left);
    left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));
    // Prefer opening downward, but flip above when there is no room below.
    const menuHeight = Math.min(el.offsetHeight || 240, 380);
    const below = window.innerHeight - rect.bottom;
    const openUp = align === 'top' || (below < menuHeight + 12 && rect.top > below);
    el.style.maxHeight = `${Math.max(160, Math.min(380, openUp ? rect.top - 10 : below - 10))}px`;
    el.style.overflowY = 'auto';
    el.style.left = `${left}px`;
    el.style.top = openUp ? 'auto' : `${rect.bottom + 6}px`;
    el.style.bottom = openUp ? `${window.innerHeight - rect.top + 6}px` : 'auto';
  }

  function openPopover(anchor, items, onPick, options = {}) {
    const el = document.createElement('div');
    el.__anchor = anchor || null;
    el.className = `popover${options.className ? ` ${options.className}` : ''}`;
    el.innerHTML = items.map(popoverItemHtml).join('');
    if (options.search) {
      // Long lists (the model catalogue) get a filter field inside the
      // popover so the picker reads as a small panel, not a bare menu.
      const wrap = document.createElement('div');
      wrap.className = 'popover-search';
      const input = document.createElement('input');
      input.type = 'search';
      input.placeholder = options.searchPlaceholder || 'Search...';
      input.setAttribute('aria-label', options.searchPlaceholder || 'Search');
      input.spellcheck = false;
      wrap.appendChild(input);
      let freeBox = null;
      if (options.freeOnly) {
        const label = document.createElement('label');
        label.className = 'popover-filter';
        freeBox = document.createElement('input');
        freeBox.type = 'checkbox';
        freeBox.dataset.freeFilter = 'true';
        label.appendChild(freeBox);
        label.appendChild(document.createTextNode('Free models only'));
        wrap.appendChild(label);
      }
      el.prepend(wrap);
      const empty = document.createElement('div');
      empty.className = 'popover-empty';
      empty.textContent = 'No matches';
      empty.hidden = true;
      el.appendChild(empty);
      const filter = () => {
        const query = input.value.trim().toLowerCase();
        const freeOnly = Boolean(freeBox && freeBox.checked);
        let header = null;
        let headerHasItems = false;
        let matches = 0;
        for (const child of [...el.children]) {
          if (child === wrap || child === empty) continue;
          if (child.classList.contains('popover-header')) {
            if (header) header.hidden = !headerHasItems;
            header = child;
            headerHasItems = false;
            continue;
          }
          const match = (!query || child.textContent.toLowerCase().includes(query))
            && (!freeOnly || child.dataset.free === '1');
          child.hidden = !match;
          if (match) {
            matches += 1;
            if (header) {
              header.hidden = false;
              headerHasItems = true;
            }
          }
        }
        if (header) header.hidden = !headerHasItems;
        empty.hidden = matches > 0;
      };
      input.addEventListener('input', filter);
      if (freeBox) freeBox.addEventListener('change', filter);
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          const first = el.querySelector('.popover-item:not([hidden]):not([disabled])');
          if (first) first.click();
        }
      });
      setTimeout(() => input.focus(), 0);
    }
    document.body.appendChild(el);
    positionPopover(el, anchor, options);
    popoverStack.push(el);
    popover = el;

    const findItem = (button) => items.find((entry) => entry && !entry.separator && !entry.header && String(entry.value) === button.dataset.value);
    // Hovering a submenu parent opens its flyout (like the session menu's
    // "Add to project"); hovering a plain item closes any open flyout.
    el.addEventListener('mouseover', (event) => {
      const button = event.target.closest('.popover-item');
      if (!button || button.disabled) return;
      const index = popoverStack.indexOf(el);
      if (index < 0) return;
      if (button.classList.contains('has-submenu')) {
        if (el.__openSubmenuFor === button) return;
        const item = findItem(button);
        if (!item || !item.submenu) return;
        while (popoverStack.length > index + 1) popoverStack.pop().remove();
        el.__openSubmenuFor = button;
        openPopover(button, item.submenu, onPick, { submenu: true });
      } else if (el.__openSubmenuFor && el.__openSubmenuFor !== button) {
        el.__openSubmenuFor = null;
        while (popoverStack.length > index + 1) popoverStack.pop().remove();
      }
    });

    el.addEventListener('click', (event) => {
      const button = event.target.closest('.popover-item');
      if (!button || button.disabled) return;
      const item = items.find((entry) => entry && !entry.separator && !entry.header && String(entry.value) === button.dataset.value);
      if (!item) return;
      if (item.submenu) {
        // Replace any deeper flyouts, then open this item's submenu.
        const index = popoverStack.indexOf(el);
        while (popoverStack.length > index + 1) popoverStack.pop().remove();
        el.__openSubmenuFor = button;
        openPopover(button, item.submenu, onPick, { submenu: true });
        return;
      }
      closePopover();
      onPick(item.value);
    });
    return el;
  }

  function showPopover(anchor, items, onPick, options = {}) {
    closePopover();
    popoverShortcuts = options.shortcuts || null;
    popoverPick = onPick;
    openPopover(anchor, items, onPick, options);
    setTimeout(() => document.addEventListener('click', outsideClose), 0);
    document.addEventListener('keydown', popoverKeydown, true);
  }

  function popoverKeydown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closePopover();
      return;
    }
    if (!popoverShortcuts) return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return;
    const value = popoverShortcuts[event.key.toLowerCase()];
    if (!value) return;
    event.preventDefault();
    const pick = popoverPick;
    closePopover();
    if (pick) pick(value);
  }

  function outsideClose(event) {
    if (popoverStack.some((el) => el.contains(event.target))) return;
    closePopover();
  }

  function closePopover() {
    while (popoverStack.length) {
      const el = popoverStack.pop();
      if (el && el.parentNode) el.remove();
    }
    if (popover) popover.remove();
    popover = null;
    popoverShortcuts = null;
    popoverPick = null;
    document.removeEventListener('click', outsideClose);
    document.removeEventListener('keydown', popoverKeydown, true);
  }

  /* --------------------------------------------------------------- panels */

  function togglePanel() {
    // Clicking the side-panel control always dismisses the notification
    // drawer, even when the dock itself is being closed.
    if (state.notificationsOpen) closeNotifications();
    if (state.panelOpen) closePanel();
    else openPanel(state.panel);
  }

  function closePanel() {
    state.panelOpen = false;
    const host = $('#u-right-panel');
    if (host) setOverlayVisible(host, false);
    const shell = $('#ultron-shell');
    if (shell) shell.classList.remove('right-open');
    const toggle = $('#u-panel-toggle');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
    updateAlertControls();
  }

  function openPanel(panel) {
    // Notifications live in their own drawer (see openNotifications), so the
    // shared side panel only carries Changes, Browser and Inbox.
    if (panel === 'alerts') return openNotifications();
    // Preview and Browser were two tabs for the same job. Browser now owns both:
    // a http(s) URL works in the browser, a local file renders in the preview
    // frame, and the panel keeps whichever the user chose last.
    if (panel === 'preview') { state.panel = 'browser'; state.browserMode = state.preview ? 'preview' : 'preview-form'; }
    else state.panel = panel || 'changes';
    if (state.panel !== 'browser') state.browserMode = '';
    state.panelOpen = true;
    closeNotifications();
    const host = $('#u-right-panel');
    if (host) setOverlayVisible(host, true);
    $('#ultron-shell').classList.add('right-open');
    const toggle = $('#u-panel-toggle');
    if (toggle) toggle.setAttribute('aria-expanded', 'true');
    updateAlertControls();
    $$('.right-tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.panel === state.panel));
    if (state.panel === 'changes') refreshChanges(true);
    else if (state.panel === 'artifacts') renderArtifactsPanel();
    else if (state.panel === 'inbox') renderInboxPanel();
    else if (state.panel === 'browser') renderBrowserPanel();
    else if (state.panel === 'git') {
      // Always re-read on open: commits can land from the terminal while the
      // dock is closed.
      state.git.diff = null;
      refreshGitPanel();
    }
    else renderPreviewPanel();
  }

  /* --------------------------------------------------------------- git dock */

  const GIT_STATE_LABELS = {
    M: 'Modified',
    A: 'Added',
    D: 'Deleted',
    R: 'Renamed',
    C: 'Copied',
    U: 'Conflicted',
    '?': 'Untracked',
  };

  function gitChangeLabel(change) {
    if (change.untracked) return 'Untracked';
    const code = change.index || change.worktree || '?';
    return GIT_STATE_LABELS[code] || code;
  }

  async function refreshGitPanel() {
    state.git.loading = true;
    state.git.error = '';
    renderGitPanel();
    const res = await safe('F058', 'gitSnapshot', { limit: 12 });
    state.git.loading = false;
    if (!res || res.status !== 'ok') {
      state.git.error = (res && (res.detail || res.code)) || 'Could not read git status';
      state.git.data = null;
    } else {
      state.git.data = res;
    }
    renderGitPanel();
  }

  function gitEmptyState(title, copy) {
    return `<div class="panel-empty git-empty"><strong>${esc(title)}</strong><span>${esc(copy)}</span></div>`;
  }

  function renderGitPanel() {
    const host = $('#u-right-body');
    if (!host) return;
    const data = state.git.data;
    if (state.git.loading && !data) {
      host.innerHTML = '<div class="panel-empty">Reading git status...</div>';
      return;
    }
    if (state.git.error) {
      host.innerHTML = `<div class="panel-empty git-empty"><strong>Git unavailable</strong><span>${esc(state.git.error)}</span><button type="button" class="ghost" data-git="refresh">Try again</button></div>`;
      bindGitPanel(host);
      return;
    }
    if (!data) {
      host.innerHTML = '<div class="panel-empty">Open a repository to see its git status.</div>';
      setTimeout(() => { if (state.panel === 'git' && !state.git.data && !state.git.loading) refreshGitPanel(); }, 0);
      return;
    }
    if (!data.inside) {
      host.innerHTML = `<div class="panel-empty git-empty"><strong>No repository here</strong><span>${esc(data.detail || 'This folder is not a git repository')}. Open a project folder that is one, then refresh.</span><button type="button" class="ghost" data-git="refresh">Refresh</button></div>`;
      bindGitPanel(host);
      return;
    }
    const staged = data.changes.filter((change) => change.staged);
    const working = data.changes.filter((change) => !change.staged);
    const row = (change) => `
      <div class="git-row${state.git.selected === change.path ? ' active' : ''}" data-git-path="${attr(change.path)}" data-git-staged="${change.staged ? '1' : '0'}" role="button" tabindex="0">
        <span class="git-state git-state-${esc((change.index || change.worktree || '?').toLowerCase())}" title="${attr(gitChangeLabel(change))}">${esc((change.index || change.worktree || '?').toUpperCase())}</span>
        <code class="git-path" title="${attr(change.path)}">${esc(change.path)}</code>
        <span class="git-row-actions">
          ${change.staged
            ? '<button type="button" class="git-mini" data-git="unstage" title="Unstage">−</button>'
            : `<button type="button" class="git-mini" data-git="stage" title="Stage">+</button><button type="button" class="git-mini danger" data-git="discard" title="Discard changes">⟲</button>`}
        </span>
      </div>`;
    const diffBlock = state.git.diff
      ? `<div class="git-diff-head"><span class="git-diff-name">${esc(state.git.diff.path)}${state.git.diff.staged ? ' (staged)' : ''}</span><button type="button" class="ghost sm" data-git="close-diff">Close</button></div>
         <pre class="git-diff">${esc(state.git.diff.text || 'No textual diff.')}</pre>`
      : '';
    host.innerHTML = `
      <div class="git-head">
        <span class="git-branch"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="7" r="2.5"/><path d="M6 7.5v9M18 9.5c0 4-4.5 3.5-9 5"/></svg>${esc(data.branch || 'detached')}</span>
        <span class="git-sync">${data.ahead ? `↑${data.ahead}` : ''}${data.behind ? ` ↓${data.behind}` : ''}${data.stash ? ` ⚑${data.stash}` : ''}${data.clean ? ' clean' : ''}</span>
        <button type="button" class="ghost sm git-refresh" data-git="refresh" title="Refresh git status">Refresh</button>
      </div>
      <div class="git-repo" title="${attr(data.repo || '')}">${esc(data.repo || '')}</div>
      ${data.clean ? '<div class="panel-empty git-clean">Working tree clean.</div>' : ''}
      ${staged.length ? `<div class="git-section"><h4>Staged <span>${staged.length}</span><button type="button" class="git-link" data-git="unstage-all">Unstage all</button></h4>${staged.map(row).join('')}</div>` : ''}
      ${working.length ? `<div class="git-section"><h4>Changes <span>${working.length}</span><button type="button" class="git-link" data-git="stage-all">Stage all</button></h4>${working.map(row).join('')}</div>` : ''}
      <div class="git-commit">
        <label class="git-commit-field"><span>Commit message</span><input id="u-git-message" type="text" placeholder="Describe this change" autocomplete="off" /></label>
        <button type="button" class="primary git-commit-btn" data-git="commit"${data.clean ? ' disabled' : ''}>Commit all</button>
      </div>
      <div class="git-section git-log"><h4>Recent commits <span>${(data.commits || []).length}</span></h4>
        ${(data.commits || []).length
          ? data.commits.map((commit) => `<div class="git-commit-row"><code>${esc(commit.hash)}</code><span class="git-commit-subject" title="${attr(commit.subject)}">${esc(commit.subject)}</span><span class="git-commit-meta">${esc(commit.author)} · ${esc(commit.date)}</span></div>`).join('')
          : '<div class="panel-empty">No commits yet.</div>'}
      </div>
      ${diffBlock}`;
    bindGitPanel(host);
  }

  function bindGitPanel(host) {
    if (!host) return;
    host.onclick = async (event) => {
      const button = event.target.closest('[data-git]');
      const row = event.target.closest('[data-git-path]');
      if (button) {
        event.stopPropagation();
        const action = button.dataset.git;
        const path = button.closest('[data-git-path]')?.dataset.gitPath || state.git.selected;
        if (action === 'refresh') return refreshGitPanel();
        if (action === 'stage') {
          const res = await safe('F058', 'gitStage', { files: path ? [path] : [] });
          if (!res || res.status !== 'ok') return toast((res && res.detail) || 'Could not stage the file', 'error');
          return refreshGitPanel();
        }
        if (action === 'unstage') {
          const res = await safe('F058', 'gitUnstage', { files: path ? [path] : [] });
          if (!res || res.status !== 'ok') return toast((res && res.detail) || 'Could not unstage the file', 'error');
          return refreshGitPanel();
        }
        if (action === 'stage-all') {
          const res = await safe('F058', 'gitStage', {});
          if (!res || res.status !== 'ok') return toast((res && res.detail) || 'Could not stage changes', 'error');
          return refreshGitPanel();
        }
        if (action === 'unstage-all') {
          const res = await safe('F058', 'gitUnstage', {});
          if (!res || res.status !== 'ok') return toast((res && res.detail) || 'Could not unstage changes', 'error');
          return refreshGitPanel();
        }
        if (action === 'discard') {
          return confirmGitDiscard(path);
        }
        if (action === 'close-diff') {
          state.git.diff = null;
          state.git.selected = '';
          return renderGitPanel();
        }
        if (action === 'commit') {
          const input = $('#u-git-message', host);
          const message = (input && input.value || '').trim();
          if (!message) return toast('Write a commit message first', 'error');
          button.disabled = true;
          const res = await safe('F058', 'gitCommit', { message });
          if (!res || res.status !== 'ok') {
            button.disabled = false;
            return toast((res && res.detail) || 'Commit failed', 'error');
          }
          toast(`Committed ${res.hash}`);
          state.git.diff = null;
          return refreshGitPanel();
        }
        return;
      }
      if (row) openGitDiff(row.dataset.gitPath, row.dataset.gitStaged === '1');
    };
    host.onkeydown = (event) => {
      if (event.key !== 'Enter') return;
      const row = event.target.closest('[data-git-path]');
      if (!row) return;
      event.preventDefault();
      openGitDiff(row.dataset.gitPath, row.dataset.gitStaged === '1');
    };
  }

  async function openGitDiff(file, staged) {
    const res = await safe('F058', 'gitDiff', { path: file, staged });
    state.git.selected = file;
    state.git.diff = {
      path: file,
      staged,
      text: res && res.status === 'ok' ? (res.patch || res.stat || '') : ((res && res.detail) || 'Could not diff that file'),
    };
    renderGitPanel();
  }

  function confirmGitDiscard(file) {
    showDialog(
      `<h2>Discard changes</h2>
       <p class="muted">This permanently removes the working-tree changes in <code>${esc(file)}</code>. Committed history is kept.</p>
       <div class="dialog-actions"><button type="button" class="danger" data-dialog="discard">Discard changes</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'discard') return hideDialog(false);
        const res = await safe('F058', 'gitDiscard', { files: [file] });
        hideDialog(false);
        if (!res || res.status !== 'ok') return toast((res && res.detail) || 'Could not discard the changes', 'error');
        toast('Changes discarded');
        await refreshGitPanel();
      }
    );
  }

  /* Browser is the single home for web pages and local previews. */
  function renderBrowserPanel() {
    if (state.browserMode === 'preview') { renderPreviewPanel(); return; }
    if (state.browserMode === 'preview-form') { renderPreviewPanel(); return; }
    state.browserPanel = true;
    if (window.UltronBrowser) window.UltronBrowser.render();
  }

  /* The web-search skill hands a URL over: open it in the live browser in the
   * side panel so the user watches the search the agent ran. */
  async function openSearchBrowser(url) {
    const target = String(url || '').trim();
    if (!target) return;
    state.browserMode = '';
    state.panel = 'browser';
    state.panelOpen = true;
    const host = $('#u-right-panel');
    if (host) setOverlayVisible(host, true);
    $('#ultron-shell').classList.add('right-open');
    const toggle = $('#u-panel-toggle');
    if (toggle) toggle.setAttribute('aria-expanded', 'true');
    $$('.right-tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.panel === 'browser'));
    if (window.UltronBrowser) {
      try { await window.UltronBrowser.open(target); } catch {}
      renderBrowserPanel();
      return;
    }
    renderBrowserPanel();
  }

  /* ------------------------------------------------------------- artifacts */

  async function loadArtifactFiles() {
    const glob = await safe('F017', 'toolGlob', { pattern: '**/*', limit: 500 });
    state.artifactFiles = ((glob && glob.files) || []).filter((file) => file.size < 1024 * 1024 && !/node_modules|[\\/]\.git[\\/]/.test(file.rel));
    renderArtifactRows();
  }

  function artifactRowHtml(file) {
    const size = file.size >= 1024 ? `${Math.round(file.size / 1024)} KB` : `${file.size} B`;
    const ext = (String(file.rel).split('.').pop() || 'file').toUpperCase().slice(0, 4);
    return `<button type="button" class="artifact-row" data-artifact="${attr(file.rel)}"><span class="artifact-file-ext" aria-hidden="true">${esc(ext)}</span><code>${esc(file.rel)}</code><span class="artifact-size">${size}</span></button>`;
  }

  function renderArtifactRows() {
    const list = $('#u-artifact-list');
    const count = $('#u-artifact-count');
    if (!list) return;
    const query = state.artifactFilter.trim().toLowerCase();
    const files = state.artifactFiles.filter((file) => !query || file.rel.toLowerCase().includes(query)).slice(0, 200);
    list.innerHTML = files.length ? files.map(artifactRowHtml).join('') : '<div class="panel-empty">No workspace files match.</div>';
    if (count) count.textContent = `${files.length} file${files.length === 1 ? '' : 's'} · ${state.artifactFiles.length} indexed`;
  }

  function renderArtifactsPanel() {
    const host = $('#u-right-body');
    if (!host) return;
    if (state.artifact) {
      const artifact = state.artifact;
      const canToggle = artifact.kind === 'markdown' || artifact.kind === 'html';
      const rendered = artifact.view === 'rendered';
      const size = artifact.bytes >= 1024 ? `${Math.round(artifact.bytes / 1024)} KB` : `${artifact.bytes || 0} B`;
      const meta = [artifact.path, artifactKindLabel(artifact), size];
      if (artifact.kind !== 'image') {
        const shown = artifact.truncated ? `${artifact.content.split('\n').length} of ${artifact.totalLines}` : String(artifact.totalLines || 0);
        meta.push(`${shown} lines`);
      }
      if (artifact.pages) meta.push(`${artifact.pages} page${artifact.pages === 1 ? '' : 's'}`);
      let body;
      if (artifact.kind === 'image') {
        body = `<div class="artifact-media"><img src="${attr(artifact.dataUrl)}" alt="${attr(artifact.title)}" /></div>`;
      } else if (rendered && artifact.kind === 'markdown') {
        body = `<div class="artifact-content artifact-doc md">${artifact.html}</div>`;
      } else if (rendered && artifact.kind === 'html') {
        // Scripts in a viewed page stay inside this frame; no same-origin access.
        body = `<div class="artifact-frame-wrap"><iframe class="artifact-frame" sandbox="allow-scripts allow-forms" srcdoc="${attr(artifact.content)}" title="${attr(artifact.title)}"></iframe></div>`;
      } else {
        body = `<div class="artifact-content"><pre class="artifact-code">${esc(artifact.content)}</pre></div>`;
      }
      host.innerHTML = `
        <div class="artifact-head">
          <span class="artifact-title">${esc(artifact.title)}<span class="artifact-kind">${esc(artifactKindLabel(artifact))}</span></span>
          <span class="artifact-actions">
            ${canToggle ? `<button type="button" data-action="artifact-view">${rendered ? 'Source' : 'Preview'}</button>` : ''}
            ${artifact.kind === 'html' ? '<button type="button" data-action="artifact-preview">Open full preview</button>' : ''}
            <button type="button" data-action="artifact-copy">Copy</button>
            <button type="button" data-action="artifact-reload">Reload</button>
            <button type="button" data-action="artifact-close">Close</button>
          </span>
        </div>
        <div class="artifact-name">${esc(meta.join(' · '))}</div>
        ${body}`;
      host.onclick = async (event) => {
        const button = event.target.closest('[data-action]');
        if (!button) return;
        const name = button.dataset.action;
        if (name === 'artifact-view') {
          artifact.view = rendered ? 'source' : 'rendered';
          renderArtifactsPanel();
        } else if (name === 'artifact-preview') {
          const res = await safe('F077', 'openPreview', { path: artifact.path });
          if (!res || res.status !== 'ok') return toast((res && res.detail) || 'Could not open preview', 'error');
          state.preview = res;
          openPanel('preview');
        } else if (name === 'artifact-copy') {
          const value = artifact.content || artifact.path;
          await navigator.clipboard.writeText(value).catch(() => {});
          toast(artifact.content ? 'Artifact copied' : 'Path copied');
        } else if (name === 'artifact-reload') {
          await openArtifact(artifact.path, { silent: true });
        } else if (name === 'artifact-close') {
          state.artifact = null;
          renderArtifactsPanel();
        }
      };
      return;
    }
    host.innerHTML = `
      <div class="artifact-toolbar">
        <input id="u-artifact-filter" placeholder="Filter workspace files…" value="${attr(state.artifactFilter)}" />
        <button type="button" data-action="artifact-refresh">Refresh</button>
      </div>
      <div class="artifact-count" id="u-artifact-count">Indexing workspace…</div>
      <div class="artifact-list" id="u-artifact-list"></div>`;
    const input = $('#u-artifact-filter');
    if (input) {
      input.addEventListener('input', () => {
        state.artifactFilter = input.value;
        renderArtifactRows();
      });
    }
    const refresh = $('[data-action="artifact-refresh"]', host);
    if (refresh) {
      refresh.addEventListener('click', async () => {
        state.artifactFiles = [];
        await loadArtifactFiles();
        toast('Workspace re-indexed');
      });
    }
    if (state.artifactFiles.length) renderArtifactRows();
    else loadArtifactFiles();
  }

  async function openArtifact(filePath, options = {}) {
    if (!filePath) return;
    const res = await safe('F091', 'openFile', { path: filePath, lines: 4000 });
    if (!res || res.status !== 'ok') {
      toast((res && res.detail) || 'Could not open that file', 'error');
      return;
    }
    state.artifact = {
      title: res.name || String(filePath).split(/[\\/]/).pop(),
      path: res.relativePath || filePath,
      kind: res.kind || 'text',
      ext: res.ext || '',
      mime: res.mime || 'text/plain',
      bytes: res.bytes || 0,
      content: res.content || '',
      html: res.html || '',
      dataUrl: res.dataUrl || '',
      truncated: Boolean(res.truncated),
      totalLines: res.totalLines || 0,
      pages: res.pages || 0,
      // Markdown, HTML and images open rendered; code and text open as source.
      view: res.kind === 'markdown' || res.kind === 'html' || res.kind === 'image' ? 'rendered' : 'source',
    };
    if (!options.silent) toast(`Opened ${state.artifact.title}`);
    openPanel('artifacts');
  }

  function artifactKindLabel(artifact) {
    const kind = artifact && artifact.kind;
    if (kind === 'markdown') return 'Markdown';
    if (kind === 'html') return 'HTML';
    if (kind === 'image') return 'Image';
    if (kind === 'pdf') return 'PDF';
    return (artifact && artifact.ext ? artifact.ext.replace('.', '').toUpperCase() : 'Text');
  }

  function artifactCardHtml(path) {
    const name = String(path).split(/[\\/]/).pop();
    const ext = (name.split('.').pop() || 'file').toUpperCase().slice(0, 4);
    return `<button type="button" class="artifact-card" data-artifact="${attr(path)}">
      <span class="artifact-card-left">
        <span class="artifact-icon">${esc(ext)}</span>
        <span><span class="artifact-card-name">${esc(name)}</span><span class="artifact-card-hint">${esc(path)} · click to inspect</span></span>
      </span>
      <span class="artifact-card-arrow" aria-hidden="true">↗</span>
    </button>`;
  }

  /* ------------------------------------------------------- artifact library */

  /* Files produced by agent turns, indexed per chat by F093. The overlay is a
   * sibling of Customize: it covers the workspace without replacing the chat,
   * and deleting a chat removes its rows from this list. */
  function artifactLibraryVisible() {
    const panel = $('#u-artifacts-view');
    return Boolean(panel && !panel.hidden);
  }

  function syncArtifactLibraryPanel() {
    const panel = $('#u-artifacts-view');
    if (!panel) return;
    const onMainView = state.view === 'chat' || state.view === 'code';
    const open = onMainView && state.artifactLibraryOpen;
    setOverlayVisible(panel, open);
    panel.classList.toggle('active', open);
    const shell = $('#ultron-shell');
    if (shell) shell.dataset.artifacts = open ? 'open' : '';
  }

  async function openArtifactLibrary() {
    if (state.view === 'routines') switchView('code', { silent: true, push: false });
    else if (!['chat', 'code'].includes(state.view)) switchView('chat', { silent: true, push: false });
    const view = currentMainView();
    if (state.customizeOpen[view]) {
      state.customizeOpen[view] = false;
      syncCustomizePanel();
    }
    state.projectsLibraryOpen = false;
    state.designLibraryOpen = false;
    state.artifactLibraryOpen = true;
    syncProjectsLibraryPanel();
    syncDesignLibraryPanel();
    syncArtifactLibraryPanel();
    await renderArtifactLibrary();
  }

  function closeArtifactLibrary() {
    state.artifactLibraryOpen = false;
    syncArtifactLibraryPanel();
  }

  function formatBytes(value) {
    const size = Number(value) || 0;
    if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
    if (size >= 1024) return `${Math.round(size / 1024)} KB`;
    return `${size} B`;
  }

  function artifactDate(value) {
    const date = new Date(value || Date.now());
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString(appLocale(), { day: 'numeric', month: 'short', year: 'numeric' })
      + ' · ' + date.toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit' });
  }

  /* File-type icons. The extension decides the glyph and colour so a list that
   * mixes pages, stylesheets, data files and images stays readable at a glance. */
  const ARTIFACT_TYPES = {
    html: ['page', 'HTML'], htm: ['page', 'HTML'], vue: ['page', 'VUE'], svelte: ['page', 'SVELTE'], astro: ['page', 'ASTRO'],
    css: ['style', 'CSS'], scss: ['style', 'SCSS'], sass: ['style', 'SASS'], less: ['style', 'LESS'],
    js: ['script', 'JS'], mjs: ['script', 'JS'], cjs: ['script', 'JS'], jsx: ['script', 'JSX'], ts: ['script', 'TS'], tsx: ['script', 'TSX'],
    py: ['script', 'PY'], rb: ['script', 'RB'], go: ['script', 'GO'], rs: ['script', 'RS'], java: ['script', 'JAVA'], kt: ['script', 'KT'], swift: ['script', 'SWIFT'], php: ['script', 'PHP'], sh: ['script', 'SH'], bash: ['script', 'SH'], zsh: ['script', 'SH'],
    c: ['script', 'C'], h: ['script', 'H'], cpp: ['script', 'C++'], hpp: ['script', 'H++'], cs: ['script', 'C#'],
    json: ['data', 'JSON'], jsonc: ['data', 'JSON'], ndjson: ['data', 'NDJSON'], yml: ['data', 'YAML'], yaml: ['data', 'YAML'], toml: ['data', 'TOML'], xml: ['data', 'XML'], csv: ['data', 'CSV'], tsv: ['data', 'TSV'], sql: ['data', 'SQL'], env: ['data', 'ENV'], lock: ['data', 'LOCK'],
    md: ['doc', 'MD'], markdown: ['doc', 'MD'], mdx: ['doc', 'MDX'], txt: ['doc', 'TXT'], pdf: ['doc', 'PDF'], doc: ['doc', 'DOC'], docx: ['doc', 'DOC'], rtf: ['doc', 'RTF'],
    png: ['image', 'PNG'], jpg: ['image', 'JPG'], jpeg: ['image', 'JPG'], gif: ['image', 'GIF'], webp: ['image', 'WEBP'], svg: ['image', 'SVG'], ico: ['image', 'ICO'], avif: ['image', 'AVIF'], bmp: ['image', 'BMP'],
    mp4: ['media', 'MP4'], mov: ['media', 'MOV'], webm: ['media', 'WEBM'], mp3: ['media', 'MP3'], wav: ['media', 'WAV'], ogg: ['media', 'OGG'], m4a: ['media', 'M4A'],
  };
  const ARTIFACT_GROUPS = { page: 'code', style: 'code', script: 'code', data: 'data', doc: 'docs', image: 'media', media: 'media', folder: 'project', other: 'other' };

  function artifactType(name) {
    const value = String(name || '');
    const ext = value.includes('.') ? value.split('.').pop().toLowerCase() : '';
    const found = ARTIFACT_TYPES[ext] || ['other', ext ? ext.toUpperCase().slice(0, 5) : 'FILE'];
    return { kind: found[0], label: found[1], group: ARTIFACT_GROUPS[found[0]] || 'other' };
  }

  function artifactTypeIcon(kind) {
    const open = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
    if (kind === 'page') return `${open}<path d="m9 8-4 4 4 4M15 8l4 4-4 4"/></svg>`;
    if (kind === 'style') return `${open}<path d="M12 3c-3 3-6 6-6 9a6 6 0 0 0 12 0c0-3-3-6-6-9Z"/></svg>`;
    if (kind === 'script') return `${open}<path d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z"/></svg>`;
    if (kind === 'data') return `${open}<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M10 10v10"/></svg>`;
    if (kind === 'doc') return `${open}<path d="M6 3h7l5 5v13H6z"/><path d="M13 3v5h5M9 13h6M9 17h6"/></svg>`;
    if (kind === 'image') return `${open}<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m4 17 5-5 4 4 3-3 4 4"/></svg>`;
    if (kind === 'media') return `${open}<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3Z"/></svg>`;
    if (kind === 'folder') return `${open}<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>`;
    return `${open}<path d="M6 3h7l5 5v13H6z"/><path d="M13 3v5h5"/></svg>`;
  }

  function artifactLibraryItems() {
    const query = String(state.artifactLibraryQuery || '').trim().toLowerCase();
    const filter = state.artifactLibraryFilter || 'all';
    const sort = state.artifactLibrarySort || 'recent';
    const items = state.artifactLibrary.filter((entry) => {
      // Archived rows live behind their own tab; every other filter is for
      // live work only.
      if (filter === 'archived') {
        if (!entry.archived) return false;
      } else {
        if (entry.archived) return false;
        if (filter !== 'all' && artifactType(entry.name).group !== filter) return false;
      }
      if (!query) return true;
      const session = resolveSession(entry.sessionId);
      const chat = session ? sessionLabel(session) : (entry.sessionTitle || '');
      return `${entry.name} ${entry.path} ${chat}`.toLowerCase().includes(query);
    });
    const when = (entry) => { const time = new Date(entry.createdAt || 0).getTime(); return Number.isNaN(time) ? 0 : time; };
    return items.slice().sort((a, b) => {
      if (sort === 'name') return String(a.name || '').localeCompare(String(b.name || ''));
      if (sort === 'size') return (b.size || 0) - (a.size || 0);
      if (sort === 'oldest') return when(a) - when(b);
      return when(b) - when(a);
    });
  }

  function artifactLibraryRowHtml(entry) {
    const name = String(entry.name || entry.path || 'file');
    const type = artifactType(name);
    const selected = state.artifactLibrarySelection.includes(entry.id);
    const session = resolveSession(entry.sessionId);
    const chat = session ? sessionLabel(session) : (entry.sessionTitle || 'Deleted chat');
    const missing = entry.exists === false ? '<span class="cc-badge">missing on disk</span>' : '';
    return `<div class="cc-card has-check${selected ? ' selected' : ''}${entry.archived ? ' is-archived' : ''}" data-artifact-library-row="${attr(entry.id)}">
      <label class="cc-card-check" title="Select artifact"><input type="checkbox" data-artifact-library-select="${attr(entry.id)}"${selected ? ' checked' : ''} /></label>
      <span class="cc-card-actions">
        <button type="button" data-artifact-library-view="${attr(entry.id)}" title="View" aria-label="View">${artifactIcon('view')}</button>
        <button type="button" data-artifact-library-chat="${attr(entry.id)}" title="Open chat" aria-label="Open chat">${artifactIcon('chat')}</button>
        <button type="button" class="archive${entry.archived ? ' is-archived' : ''}" data-artifact-library-archive="${attr(entry.id)}" title="${entry.archived ? 'Restore artifact' : 'Archive artifact'}" aria-label="${entry.archived ? 'Restore artifact' : 'Archive artifact'}">${artifactIcon('archive')}</button>
        <button type="button" class="danger" data-artifact-library-delete="${attr(entry.id)}" title="Delete from artifacts" aria-label="Delete from artifacts">${artifactIcon('trash')}</button>
      </span>
      <button type="button" class="cc-card-main" data-artifact-library-view="${attr(entry.id)}" title="View ${attr(entry.path)}">
        <span class="cc-card-top">
          <span class="cc-tile artifact-type-${type.kind}" title="${attr(type.label)}">${artifactTypeIcon(type.kind)}</span>
          <span class="cc-card-name">${esc(name)}</span>
        </span>
        <span class="cc-card-desc">${esc(entry.path)}</span>
        <span class="cc-card-foot">
          <span class="cc-card-tags">
            <span class="cc-badge accent">${esc(type.label)}</span>
            <span class="cc-badge">${esc(formatBytes(entry.size))}</span>
            ${missing}
          </span>
          <span class="cc-badge" title="Made in ${attr(chat)}">${esc(chat)}</span>
        </span>
      </button>
    </div>`;
  }

  function artifactIcon(name) {
    if (name === 'chat') return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8Z"/></svg>';
    if (name === 'trash') return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';
    if (name === 'archive') return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4"/></svg>';
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.5 12s3.8-7 10.5-7 10.5 7 10.5 7-3.8 7-10.5 7S1.5 12 1.5 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
  }

  function updateArtifactLibraryToolbar(items = artifactLibraryItems()) {
    const selected = state.artifactLibrarySelection.filter((id) => items.some((entry) => entry.id === id));
    state.artifactLibrarySelection = selected;
    const sessions = new Set(items.map((entry) => entry.sessionId));
    const filtered = items.length !== state.artifactLibrary.length;
    const summary = $('#u-artifacts-lib-summary');
    if (summary) summary.textContent = state.artifactLibrary.length
      ? `${items.length}${filtered ? ` of ${state.artifactLibrary.length}` : ''} file${items.length === 1 ? '' : 's'} · ${sessions.size} chat${sessions.size === 1 ? '' : 's'}`
      : 'No files yet';
    const selectAll = $('#u-artifacts-select-all');
    if (selectAll) {
      selectAll.checked = items.length > 0 && selected.length === items.length;
      selectAll.indeterminate = selected.length > 0 && selected.length < items.length;
      selectAll.disabled = items.length === 0;
    }
    const remove = $('#u-artifacts-delete-selected');
    if (remove) {
      remove.disabled = selected.length === 0;
      remove.textContent = `Delete selected (${selected.length})`;
    }
    const clear = $('#u-artifacts-clear-all');
    if (clear) clear.disabled = state.artifactLibrary.length === 0;
  }

  async function renderArtifactLibrary() {
    const list = $('#u-artifacts-lib-list');
    if (!list) return;
    const res = await safe('F093', 'listArtifacts', {});
    state.artifactLibrary = (res && res.artifacts) || [];
    const items = artifactLibraryItems();
    list.innerHTML = items.length
      ? items.map(artifactLibraryRowHtml).join('')
      : state.artifactLibrary.length
        ? `<div class="cc-empty">
            <span class="cc-empty-icon">${artifactTypeIcon('other')}</span>
            <strong>No artifacts match</strong>
            <span>Try another search or a different type filter.</span>
          </div>`
        : `<div class="cc-empty">
            <span class="cc-empty-icon">${artifactIcon('view')}</span>
            <strong>No artifacts yet</strong>
            <span>Files an agent writes or edits appear here, grouped by chat. Deleting a chat removes its files from this list.</span>
          </div>`;
    updateArtifactLibraryToolbar(items);
  }

  async function viewLibraryArtifact(id) {
    const entry = state.artifactLibrary.find((item) => item.id === id);
    if (!entry) return;
    if (entry.exists === false) return toast('That file is no longer on disk', 'error');
    await openArtifact(entry.path);
  }

  async function openLibraryArtifactChat(id) {
    const entry = state.artifactLibrary.find((item) => item.id === id);
    if (!entry) return;
    closeArtifactLibrary();
    await loadSession(entry.sessionId);
  }

  async function toggleLibraryArtifactArchive(id) {
    const entry = state.artifactLibrary.find((item) => item.id === id);
    if (!entry) return;
    const archived = !entry.archived;
    const res = await safe('F093', 'setArtifactArchived', { ids: [id], archived });
    if (!res || res.status !== 'ok') return toast('Could not update that artifact', 'error');
    state.artifactLibrarySelection = state.artifactLibrarySelection.filter((item) => item !== id);
    await renderArtifactLibrary();
    toast(archived ? 'Artifact archived' : 'Artifact restored');
  }

  async function deleteLibraryArtifacts(ids) {
    if (!ids.length) return;
    await safe('F093', 'removeArtifacts', { ids });
    state.artifactLibrarySelection = state.artifactLibrarySelection.filter((id) => !ids.includes(id));
    await renderArtifactLibrary();
    toast(`Removed ${ids.length} artifact${ids.length === 1 ? '' : 's'}`);
  }

  function confirmClearArtifacts() {
    if (!state.artifactLibrary.length) return;
    showDialog(
      `<h2>Clear artifacts</h2>
       <p>Remove all <strong>${state.artifactLibrary.length}</strong> artifacts from this list? Files on disk are not deleted, and chats stay intact.</p>
       <div class="dialog-actions"><button type="button" class="danger" data-dialog="clear">Clear list</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'clear') return hideDialog(false);
        await safe('F093', 'clearArtifacts', {});
        state.artifactLibrarySelection = [];
        hideDialog(false);
        await renderArtifactLibrary();
        toast('Artifact list cleared');
      }
    );
  }

  function newArtifactDialog() {
    showDialog(
      `<h2>New artifact</h2>
       <p class="muted">Create a file in the current workspace. It is added to this list and to the active chat.</p>
       <label class="field"><span>File name</span><input id="u-artifact-new-name" placeholder="notes/ideas.md" autocomplete="off" /></label>
       <label class="field"><span>Content</span><textarea id="u-artifact-new-content" rows="9" placeholder="Write something..."></textarea></label>
       <div class="dialog-actions"><button type="button" class="primary" data-dialog="create">Create artifact</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'create') return hideDialog(false);
        const name = (($('#u-artifact-new-name') || {}).value || '').trim();
        const content = (($('#u-artifact-new-content') || {}).value || '');
        if (!name) return toast('A file name is required', 'error');
        const res = await safe('F093', 'createArtifact', {
          path: name,
          content,
          sessionId: state.sessionId || 'ui',
          sessionTitle: state.sessionTitle || 'Untitled chat',
        });
        if (!res || res.status !== 'ok') return toast((res && res.detail) || 'Could not create that file', 'error');
        hideDialog(false);
        state.artifactLibraryFilter = 'all';
        state.artifactLibraryQuery = '';
        const search = $('#u-artifacts-search');
        if (search) search.value = '';
        await renderArtifactLibrary();
        toast(`Created ${res.path}`);
      }
    );
    const field = $('#u-artifact-new-name');
    if (field) field.focus();
  }

  function bindArtifactLibrary() {
    const list = $('#u-artifacts-lib-list');
    if (!list) return;
    list.onclick = async (event) => {
      const view = event.target.closest('[data-artifact-library-view]');
      if (view) return viewLibraryArtifact(view.dataset.artifactLibraryView);
      const chat = event.target.closest('[data-artifact-library-chat]');
      if (chat) return openLibraryArtifactChat(chat.dataset.artifactLibraryChat);
      const archive = event.target.closest('[data-artifact-library-archive]');
      if (archive) return toggleLibraryArtifactArchive(archive.dataset.artifactLibraryArchive);
      const remove = event.target.closest('[data-artifact-library-delete]');
      if (remove) {
        const id = remove.dataset.artifactLibraryDelete;
        return deleteLibraryArtifacts([id]);
      }
    };
    list.onchange = (event) => {
      const box = event.target.closest('[data-artifact-library-select]');
      if (!box) return;
      const id = box.dataset.artifactLibrarySelect;
      if (box.checked) {
        if (!state.artifactLibrarySelection.includes(id)) state.artifactLibrarySelection.push(id);
      } else {
        state.artifactLibrarySelection = state.artifactLibrarySelection.filter((entry) => entry !== id);
      }
      const row = box.closest('[data-artifact-library-row]');
      if (row) row.classList.toggle('selected', box.checked);
      updateArtifactLibraryToolbar();
    };
    const selectAll = $('#u-artifacts-select-all');
    if (selectAll) selectAll.onchange = () => {
      const visible = artifactLibraryItems();
      state.artifactLibrarySelection = selectAll.checked ? visible.map((entry) => entry.id) : [];
      renderArtifactLibrary();
    };
    const removeSelected = $('#u-artifacts-delete-selected');
    if (removeSelected) removeSelected.onclick = () => deleteLibraryArtifacts([...state.artifactLibrarySelection]);
    const clear = $('#u-artifacts-clear-all');
    if (clear) clear.onclick = confirmClearArtifacts;
    const create = $('#u-artifacts-new');
    if (create) create.onclick = newArtifactDialog;
    const search = $('#u-artifacts-search');
    if (search) search.oninput = () => {
      state.artifactLibraryQuery = search.value;
      renderArtifactLibrary();
    };
    const sort = $('#u-artifacts-sort');
    if (sort) {
      sort.value = state.artifactLibrarySort;
      sort.onchange = () => {
        state.artifactLibrarySort = sort.value;
        renderArtifactLibrary();
      };
    }
    $$('#u-artifacts-chips .library-chip').forEach((chip) => chip.addEventListener('click', () => {
      state.artifactLibraryFilter = chip.dataset.artifactFilter;
      $$('#u-artifacts-chips .library-chip').forEach((entry) => entry.classList.toggle('active', entry === chip));
      renderArtifactLibrary();
    }));
    const close = $('#u-artifacts-view-close');
    if (close) close.onclick = closeArtifactLibrary;
  }

  /* --------------------------------------------------------- project library */

  function syncProjectsLibraryPanel() {
    const panel = $('#u-projects-view');
    if (!panel) return;
    const onMainView = state.view === 'chat' || state.view === 'code';
    const open = onMainView && state.projectsLibraryOpen;
    setOverlayVisible(panel, open);
    panel.classList.toggle('active', open);
  }

  async function openProjectsLibrary() {
    if (state.view === 'routines') switchView('code', { silent: true, push: false });
    else if (!['chat', 'code'].includes(state.view)) switchView('chat', { silent: true, push: false });
    const view = currentMainView();
    if (state.customizeOpen[view]) {
      state.customizeOpen[view] = false;
      syncCustomizePanel();
    }
    state.artifactLibraryOpen = false;
    state.designLibraryOpen = false;
    state.projectsLibraryOpen = true;
    syncArtifactLibraryPanel();
    syncDesignLibraryPanel();
    syncProjectsLibraryPanel();
    renderProjectsLibrary();
  }

  function closeProjectsLibrary() {
    state.projectsLibraryOpen = false;
    syncProjectsLibraryPanel();
  }

  function projectCreatedMs(project) {
    const match = String((project && project.id) || '').match(/(\d{10,})/);
    return match ? Number(match[1]) : 0;
  }

  function projectCreatedIso(project) {
    const ms = projectCreatedMs(project);
    return ms ? new Date(ms).toISOString() : '';
  }

  function projectLibraryItems() {
    const query = String(state.projectsQuery || '').trim().toLowerCase();
    const filter = state.projectsFilter || 'all';
    const sort = state.projectsSort || 'recent';
    const items = state.projects.filter((project) => {
      if (filter === 'archived') {
        if (!project.archived) return false;
      } else {
        if (project.archived) return false;
        if (filter === 'pinned' && !project.pinned) return false;
      }
      if (!query) return true;
      const chats = (project.sessions || []).map((id) => resolveSession(id)).filter(Boolean).map((session) => sessionLabel(session)).join(' ');
      return `${project.name} ${project.folder || ''} ${chats}`.toLowerCase().includes(query);
    });
    return items.slice().sort((a, b) => {
      if (sort === 'name') return String(a.name || '').localeCompare(String(b.name || ''));
      if (sort === 'chats') return (b.sessions || []).length - (a.sessions || []).length;
      if (sort === 'oldest') return projectCreatedMs(a) - projectCreatedMs(b);
      return projectCreatedMs(b) - projectCreatedMs(a);
    });
  }

  function projectLibraryRowHtml(project) {
    const chats = (project.sessions || []).length;
    const section = (state.groups.find((group) => group.id === project.section) || {}).name || '';
    const badges = [
      project.pinned ? '<span class="cc-badge accent">Pinned</span>' : '',
      project.archived ? '<span class="cc-badge">Archived</span>' : '',
      section ? `<span class="cc-badge">${esc(section)}</span>` : '',
      `<span class="cc-badge">${chats} chat${chats === 1 ? '' : 's'}</span>`,
    ].filter(Boolean).join('');
    const selected = state.projectsLibrarySelection.includes(project.id);
    return `<div class="cc-card has-check${selected ? ' selected' : ''}${project.archived ? ' is-archived' : ''}" data-project-library-row="${attr(project.id)}">
      <label class="cc-card-check" title="Select project"><input type="checkbox" data-project-library-select="${attr(project.id)}"${selected ? ' checked' : ''} /></label>
      <span class="cc-card-actions">
        <button type="button" data-project-library-open="${attr(project.id)}" title="Open project" aria-label="Open project">${artifactIcon('chat')}</button>
        <button type="button" data-project-library-edit="${attr(project.id)}" title="Edit project" aria-label="Edit project">${PENCIL_SVG}</button>
        <button type="button" data-project-library-archive="${attr(project.id)}" title="${project.archived ? 'Restore project' : 'Archive project'}" aria-label="${project.archived ? 'Restore project' : 'Archive project'}">${artifactIcon('archive')}</button>
        <button type="button" class="danger" data-project-library-delete="${attr(project.id)}" title="Delete project" aria-label="Delete project">${artifactIcon('trash')}</button>
      </span>
      <button type="button" class="cc-card-main" data-project-library-open="${attr(project.id)}" title="Open ${attr(project.name)}">
        <span class="cc-card-top">
          <span class="cc-tile artifact-type-folder" title="Project">${artifactTypeIcon('folder')}</span>
          <span class="cc-card-name">${esc(project.name)}</span>
        </span>
        <span class="cc-card-desc">${esc(project.folder || 'No folder')}</span>
        <span class="cc-card-foot">
          <span class="cc-card-tags">${badges}</span>
          <span class="cc-badge">${esc(artifactDate(projectCreatedIso(project)))}</span>
        </span>
      </button>
    </div>`;
  }

  function updateProjectsLibraryToolbar(items = projectLibraryItems()) {
    const selected = state.projectsLibrarySelection.filter((id) => items.some((project) => project.id === id));
    state.projectsLibrarySelection = selected;
    const selectAll = $('#u-projects-select-all');
    if (selectAll) {
      selectAll.checked = items.length > 0 && selected.length === items.length;
      selectAll.indeterminate = selected.length > 0 && selected.length < items.length;
      selectAll.disabled = items.length === 0;
    }
    const remove = $('#u-projects-delete-selected');
    if (remove) {
      remove.disabled = selected.length === 0;
      remove.textContent = `Delete selected (${selected.length})`;
    }
    const summary = $('#u-projects-lib-summary');
    if (summary) summary.textContent = items.length ? `${selected.length} of ${items.length} selected` : '';
  }

  async function deleteSelectedProjects() {
    const ids = [...state.projectsLibrarySelection];
    if (!ids.length) return;
    showDialog(
      `<h2>Delete projects</h2>
       <p>Remove <strong>${ids.length}</strong> selected project${ids.length === 1 ? '' : 's'}? Their chats stay in Recents.</p>
       <div class="dialog-actions"><button type="button" class="danger" data-dialog="delete">Delete</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'delete') return hideDialog(false);
        state.projects = state.projects.filter((project) => !ids.includes(project.id));
        state.projectsLibrarySelection = [];
        await persistSetting('projects', state.projects);
        hideDialog(false);
        renderSidebarSections();
        renderProjectsLibrary();
        toast(`Deleted ${ids.length} project${ids.length === 1 ? '' : 's'}`);
      }
    );
  }

  function renderProjectsLibrary() {
    const list = $('#u-projects-lib-list');
    if (!list) return;
    const items = projectLibraryItems();
    list.innerHTML = items.length
      ? items.map(projectLibraryRowHtml).join('')
      : state.projects.length
        ? `<div class="cc-empty">
            <span class="cc-empty-icon">${artifactTypeIcon('folder')}</span>
            <strong>No projects match</strong>
            <span>Try another search or filter.</span>
          </div>`
        : `<button type="button" class="cc-new" data-project-library-new>
            <span class="cc-new-plus">+</span>
            <span>New project</span>
          </button>
          <button type="button" class="cc-card" data-project-library-open-folder>
            <span class="cc-card-top">
              <span class="cc-tile artifact-type-folder">${artifactTypeIcon('folder')}</span>
              <span class="cc-card-name">Open a folder</span>
            </span>
            <span class="cc-card-desc">Point a project at a folder on disk to give its chats a working directory.</span>
          </button>`;
    updateProjectsLibraryToolbar(items);
  }

  function bindProjectsLibrary() {
    const list = $('#u-projects-lib-list');
    if (!list) return;
    const projectFor = (node) => state.projects.find((project) => project.id === (node.dataset.projectLibraryOpen || node.dataset.projectLibraryEdit || node.dataset.projectLibraryArchive || node.dataset.projectLibraryDelete));
    list.onclick = async (event) => {
      const open = event.target.closest('[data-project-library-open]');
      if (open) {
        const project = projectFor(open);
        if (!project) return;
        closeProjectsLibrary();
        return newSessionInProject(project);
      }
      if (event.target.closest('[data-project-library-new]') || event.target.closest('[data-project-library-open-folder]')) {
        return createProject();
      }
      const edit = event.target.closest('[data-project-library-edit]');
      if (edit) {
        const project = projectFor(edit);
        if (project) editProject(project);
        return;
      }
      const archive = event.target.closest('[data-project-library-archive]');
      if (archive) {
        const project = projectFor(archive);
        if (!project) return;
        project.archived = !project.archived;
        await persistSetting('projects', state.projects);
        renderSidebarSections();
        renderProjectsLibrary();
        toast(project.archived ? `Archived ${project.name}` : `Restored ${project.name}`);
        return;
      }
      const remove = event.target.closest('[data-project-library-delete]');
      if (remove) {
        const project = projectFor(remove);
        if (project) deleteProject(project);
      }
    };
    const search = $('#u-projects-search');
    if (search) search.oninput = () => {
      state.projectsQuery = search.value;
      renderProjectsLibrary();
    };
    list.onchange = (event) => {
      const box = event.target.closest('[data-project-library-select]');
      if (!box) return;
      const id = box.dataset.projectLibrarySelect;
      if (box.checked) {
        if (!state.projectsLibrarySelection.includes(id)) state.projectsLibrarySelection.push(id);
      } else {
        state.projectsLibrarySelection = state.projectsLibrarySelection.filter((entry) => entry !== id);
      }
      const row = box.closest('[data-project-library-row]');
      if (row) row.classList.toggle('selected', box.checked);
      updateProjectsLibraryToolbar();
    };
    const selectAll = $('#u-projects-select-all');
    if (selectAll) selectAll.onchange = () => {
      const visible = projectLibraryItems();
      state.projectsLibrarySelection = selectAll.checked ? visible.map((project) => project.id) : [];
      renderProjectsLibrary();
    };
    const removeSelected = $('#u-projects-delete-selected');
    if (removeSelected) removeSelected.onclick = deleteSelectedProjects;
    const sort = $('#u-projects-sort');
    if (sort) {
      sort.value = state.projectsSort;
      sort.onchange = () => {
        state.projectsSort = sort.value;
        renderProjectsLibrary();
      };
    }
    $$('#u-projects-chips .library-chip').forEach((chip) => chip.addEventListener('click', () => {
      state.projectsFilter = chip.dataset.projectFilter;
      $$('#u-projects-chips .library-chip').forEach((entry) => entry.classList.toggle('active', entry === chip));
      renderProjectsLibrary();
    }));
    const create = $('#u-projects-new');
    if (create) create.onclick = () => createProject();
    const close = $('#u-projects-view-close');
    if (close) close.onclick = closeProjectsLibrary;
  }

  /* ----------------------------------------------------------------- inbox */

  /* Inbox is the work queue: session todos and quick jumps. Notifications are
   * deliberately not mirrored here; the bell owns that history in its drawer. */
  async function renderInboxPanel() {
    const host = $('#u-right-body');
    if (!host) return;
    host.innerHTML = '<div class="panel-empty">Gathering inbox...</div>';
    const todos = await safe('F075', 'renderTodos', { sessionId: state.sessionId });
    host.innerHTML = `
      <div class="artifact-head"><span class="artifact-title">Inbox</span><span class="badge-soft">Work queue</span></div>
      <div class="inbox-section">
        <h4>Session todos</h4>
        ${(todos && todos.html) || '<div class="panel-empty">No todos for this session.</div>'}
      </div>
      <div class="inbox-section">
        <h4>Quick actions</h4>
        <div class="subpage-actions">
          <button type="button" data-action="inbox-changes">Changes</button>
          <button type="button" data-action="inbox-browser">Browser</button>
          <button type="button" class="primary" data-action="inbox-new">New session</button>
        </div>
      </div>`;
    host.onclick = async (event) => {
      const button = event.target.closest('[data-action]');
      if (!button) return;
      const name = button.dataset.action;
      if (name === 'inbox-changes') openPanel('changes');
      else if (name === 'inbox-browser') openPanel('browser');
      else if (name === 'inbox-new') await newSession();
    };
  }

  /* A compact git summary for the Changes tab: branch plus how much of the
   * working tree is dirty. The file list below comes from F059's baseline;
   * this card always reflects the real repository on disk. */
  function gitStatusCard(status) {
    if (!status || status.status !== 'ok') {
      return `<div class="git-status-card is-empty">
        <span class="git-status-glyph" aria-hidden="true">⑂</span>
        <span class="git-status-copy"><strong>No git repository</strong><span class="git-status-meta">Initialise git in this folder to track changes.</span></span>
      </div>`;
    }
    const changes = Array.isArray(status.changes) ? status.changes : [];
    const staged = changes.filter((change) => {
      const code = String(change.code || '');
      return code && code[0] !== ' ' && code[0] !== '?';
    }).length;
    const untracked = changes.filter((change) => String(change.code || '').includes('?')).length;
    const parts = [];
    if (changes.length) parts.push(`${changes.length} changed file${changes.length === 1 ? '' : 's'}`);
    if (staged) parts.push(`${staged} staged`);
    if (untracked) parts.push(`${untracked} untracked`);
    return `<div class="git-status-card${status.clean ? ' is-clean' : ''}">
      <span class="git-status-glyph" aria-hidden="true">⑂</span>
      <span class="git-status-copy">
        <strong>${esc(status.branch || 'detached HEAD')}</strong>
        <span class="git-status-meta">${esc(parts.length ? parts.join(' · ') : 'Working tree clean')}</span>
      </span>
      <span class="git-status-dot" title="${status.clean ? 'Clean' : 'Uncommitted changes'}" aria-hidden="true"></span>
    </div>`;
  }

  async function refreshChanges(ensureBaseline) {
    if (!state.panelOpen) return;
    const host = $('#u-right-body');
    if (!host) return;
    // Paint a placeholder synchronously so the dock opens instantly instead of
    // showing stale content (or nothing) while the baseline scan and git
    // status run.
    host.innerHTML = '<div class="panel-empty">Reading changes…</div>';
    let [res, git] = await Promise.all([
      safe('F059', 'renderChanges', { diff: false }),
      safe('F058', 'gitStatus', {}),
    ]);
    if (ensureBaseline && res && !res.baselineAt) {
      await safe('F059', 'markBaseline', { maxFiles: 5000 });
      [res, git] = await Promise.all([
        safe('F059', 'renderChanges', { diff: false }),
        safe('F058', 'gitStatus', {}),
      ]);
    }
    if (!res) {
      host.innerHTML = '<div class="panel-empty">Changes unavailable.</div>';
      return;
    }
    const gitCard = gitStatusCard(git);
    const shown = (res.changes || []).slice(0, 300);
    const rows = shown
      .map((change) => `<div class="change-row"><span class="change-status ${attr(change.status)}">${change.status[0].toUpperCase()}</span><span class="change-path">${esc(change.path)}</span><span class="change-counts"><b>+${change.added || 0}</b> <i>-${change.removed || 0}</i></span></div>`)
      .join('');
    const countNote = Number(res.count || 0) > shown.length ? ` · showing ${shown.length} of ${res.count}` : '';
    host.innerHTML = `
      ${gitCard}
      <div class="panel-toolbar">
        <button type="button" data-action="set-baseline">${res.baselineAt ? 'Reset baseline' : 'Set baseline'}</button>
        <button type="button" data-action="refresh-changes">Refresh</button>
        <button type="button" data-action="diagnose">Diagnose</button>
        <button type="button" data-action="accept-changes">Accept</button>
        <button type="button" data-action="revert-changes">Revert</button>
      </div>
      <div class="panel-note">${res.baselineAt ? `Baseline ${esc(res.baselineAt)}` : 'Mark a baseline to track edits.'}${countNote}</div>
      <div class="changes-list">${rows || '<div class="panel-empty">No changes since baseline.</div>'}</div>`;
    host.onclick = async (event) => {
      const action = event.target.closest('[data-action]');
      if (!action) return;
      const name = action.dataset.action;
      if (name === 'set-baseline') {
        await safe('F059', 'markBaseline', { maxFiles: 5000 });
        await refreshChanges(false);
        toast('Baseline marked');
      } else if (name === 'refresh-changes') await refreshChanges(false);
      else if (name === 'diagnose') await runDiagnostics();
      else if (name === 'accept-changes') {
        await safe('F059', 'acceptChanges', {});
        await refreshChanges(false);
        toast('Changes accepted');
      } else if (name === 'revert-changes') {
        const out = await safe('F059', 'revertChanges', {});
        await refreshChanges(false);
        toast(out && out.restored ? `Reverted ${out.restored.length} files` : 'Nothing to revert');
      }
    };
  }

  function renderPreviewPanel() {
    const host = $('#u-right-body');
    if (!host) return;
    if (state.preview) {
      host.innerHTML = state.preview.html;
      bindPreviewActions(host);
      return;
    }
    host.innerHTML = `
      <div class="preview-mode-bar">
        <button type="button" class="preview-mode-back" data-preview-back>‹ Browser</button>
        <span class="preview-mode-label">Preview</span>
      </div>
      <div class="preview-empty">
        <span class="preview-empty-icon" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="15" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><circle cx="6.5" cy="6.5" r=".6"/><circle cx="9" cy="6.5" r=".6"/></svg>
        </span>
        <strong>Preview a page</strong>
        <p class="muted">Open a local file or a running web app inside the panel. Scripts run in a sandbox and cannot reach Ultron.</p>
        <label class="field preview-url-field"><span>URL or local path</span><input id="u-preview-url" placeholder="http://localhost:3000 or index.html" /></label>
        <div class="preview-quick">
          <button type="button" data-preview-example="index.html">index.html</button>
          <button type="button" data-preview-example="http://localhost:3000">localhost:3000</button>
          <button type="button" data-preview-example="http://localhost:5173">localhost:5173</button>
        </div>
        <button type="button" class="btn-send" id="u-preview-open">Open preview</button>
      </div>`;
    $('#u-preview-open').addEventListener('click', openPreview);
    const back = host.querySelector('[data-preview-back]');
    if (back) back.addEventListener('click', () => {
      state.browserMode = '';
      renderBrowserPanel();
    });
    host.querySelectorAll('[data-preview-example]').forEach((button) => {
      button.addEventListener('click', () => {
        const input = $('#u-preview-url');
        if (!input) return;
        input.value = button.dataset.previewExample;
        input.focus();
      });
    });
    $('#u-preview-url').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') openPreview();
    });
  }

  async function openPreview() {
    const input = $('#u-preview-url');
    const value = input ? input.value.trim() : '';
    if (!value) return;
    const args = /^https?:\/\//i.test(value) ? { url: value } : { path: value };
    const res = await safe('F077', 'openPreview', args);
    if (!res || res.status !== 'ok') {
      toast((res && res.detail) || 'Could not open preview', 'error');
      return;
    }
    state.preview = res;
    state.browserMode = 'preview';
    state.panel = 'browser';
    renderPreviewPanel();
  }

  /* The merged Browser tab asks for the preview form through this hook. */
  window.UltronPreview = {
    openForm() {
      state.preview = null;
      openPanel('browser');
      state.browserMode = 'preview-form';
      renderBrowserPanel();
    },
    open(path) {
      state.preview = null;
      state.browserMode = 'preview';
      openPanel('preview');
      const input = $('#u-preview-url');
      if (input) input.value = String(path || '');
      return openPreview();
    },
  };

  function bindPreviewActions(host) {
    host.onclick = async (event) => {
      const action = event.target.closest('[data-action]');
      if (!action) return;
      const name = action.dataset.action;
      if (name === 'preview-close') {
        await safe('F077', 'closePreview', {});
        state.preview = null;
        state.browserMode = '';
        renderBrowserPanel();
      } else if (name === 'preview-reload') {
        const frame = $('#preview-frame');
        if (frame) {
          await safe('F077', 'reloadPreview', {});
          frame.src = frame.src;
        }
      } else if (name === 'preview-open-external') {
        const url = state.preview && state.preview.state && state.preview.state.url;
        if (url && /^https?:/i.test(url)) await api.openExternal(url);
        else toast('Local preview stays in the panel');
      }
    };
  }

  /* ------------------------------------------------------------- terminal */

  /* The terminal is part of the Code surface: Chat stays conversational and
   * never exposes a shell, matching its restricted tool profile (F094). */
  function terminalAllowed() {
    return state.view !== 'chat';
  }

  async function toggleTerminal() {
    if (!terminalAllowed()) {
      toast('The terminal is available in Code', 'error');
      return;
    }
    if (state.terminal.open) return closeTerminal();
    const panel = $('#u-terminal-panel');
    if (panel) panel.hidden = false;
    $('#ultron-shell').classList.add('terminal-open');
    state.terminal.open = true;
    const opened = await safe('F060', 'openTerminal', { id: 'ui-terminal', cwd: state.root || undefined });
    if (!opened || opened.status !== 'ok') {
      toast('Terminal could not start', 'error');
      return closeTerminal();
    }
    state.terminal.id = opened.id;
    state.terminal.since = 0;
    state.terminal.timer = setInterval(pollTerminal, 450);
    const input = $('#u-terminal-input');
    if (input) input.focus();
  }

  async function pollTerminal() {
    if (!state.terminal.open || !state.terminal.id) return;
    const res = await safe('F060', 'readTerminal', { id: state.terminal.id, since: state.terminal.since });
    if (!res || res.status !== 'ok') return;
    if (res.chunks) {
      state.terminal.since = res.next;
      const out = $('#u-terminal-output');
      if (out) {
        out.textContent += res.output;
        out.scrollTop = out.scrollHeight;
      }
    }
    if (res.closed) closeTerminal();
  }

  async function closeTerminal() {
    clearInterval(state.terminal.timer);
    if (state.terminal.id) await safe('F060', 'closeTerminal', { id: state.terminal.id }).catch(() => {});
    state.terminal = { id: null, since: 0, timer: null, open: false };
    const panel = $('#u-terminal-panel');
    if (panel) panel.hidden = true;
    $('#ultron-shell').classList.remove('terminal-open');
  }

  async function submitTerminal(event) {
    event.preventDefault();
    const input = $('#u-terminal-input');
    const command = input ? input.value : '';
    if (!command.trim() || !state.terminal.id) return;
    input.value = '';
    const out = $('#u-terminal-output');
    if (out) out.textContent += `$ ${command}\n`;
    await safe('F060', 'writeTerminal', { id: state.terminal.id, input: command });
    setTimeout(pollTerminal, 60);
  }

  /* -------------------------------------------------------------- dialogs */

  let dialog = null;
  let dialogDismiss = null;
  /* Which approval request the open dialog belongs to, so a request resolved
   * elsewhere (timeout, another window, a self-check) can dismiss it. */
  let approvalRequest = null;
  function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('div');
    dialog.className = 'modal-backdrop';
    dialog.id = 'u-action-dialog';
    dialog.hidden = true;
    dialog.innerHTML = '<div class="modal action-modal" role="dialog" aria-modal="true"><div class="modal-body" id="u-action-body"></div></div>';
    document.body.appendChild(dialog);
    return dialog;
  }

  function showDialog(html, onClick, onDismiss, options = {}) {
    const host = ensureDialog();
    // The dialog host is reused by every action dialog, so the width modifier is
    // reapplied on each open instead of accumulating on the panel.
    const panel = host.querySelector('.modal');
    if (panel) panel.className = `modal action-modal${options.wide ? ' action-modal-wide' : ''}`;
    host.hidden = false;
    dialogDismiss = onDismiss || null;
    $('#u-action-body').innerHTML = html;
    host.onclick = (event) => {
      if (event.target === host) return hideDialog();
      const button = event.target.closest('[data-dialog]');
      if (button && onClick) onClick(button.dataset.dialog, button);
    };
  }

  function hideDialog(runDismiss) {
    const dismiss = dialogDismiss;
    dialogDismiss = null;
    if (dialog) {
      dialog.hidden = true;
      $('#u-action-body').innerHTML = '';
    }
    if (runDismiss !== false && typeof dismiss === 'function') dismiss();
  }

  function showApproval(payload) {
    approvalRequest = payload.requestId;
    showDialog(
      `<h2>Approve tool call</h2>
       <p class="muted">${esc(payload.reason || 'Ultron wants to run a tool.')}</p>
       <div class="approval-tool"><strong>${esc(payload.tool)}</strong><pre>${esc(JSON.stringify(payload.args || {}, null, 2))}</pre></div>
       <div class="dialog-actions">
         <button type="button" data-dialog="allow-once" class="primary">Allow once</button>
         <button type="button" data-dialog="always">Always allow</button>
         <button type="button" data-dialog="deny">Deny</button>
       </div>`,
      async (decision) => {
        approvalRequest = null;
        hideDialog(false);
        await safe('F041', 'resolveApproval', { requestId: payload.requestId, decision });
        toast(decision === 'deny' ? 'Tool denied' : 'Tool approved');
      },
      async () => {
        approvalRequest = null;
        await safe('F041', 'resolveApproval', { requestId: payload.requestId, decision: 'deny' });
      }
    );
  }

  /* The tool ran to a decision without this dialog — a timeout, another window,
   * or a self-check resolving its own request — so the prompt must go away. */
  function dismissApproval(payload) {
    if (!approvalRequest || approvalRequest !== payload.requestId) return;
    approvalRequest = null;
    hideDialog(false);
  }

  function showAsk(payload) {
    const choices = payload.choices || [];
    showDialog(
      `<h2>Ultron has a question</h2>
       <p>${esc(payload.question)}</p>
       <div class="dialog-actions column">
         ${choices.map((choice, index) => `<button type="button" data-dialog="choice:${index}">${esc(choice)}</button>`).join('')}
       </div>
       <label class="field"><span>Answer</span><input id="u-ask-answer" placeholder="Type an answer" /></label>
       <div class="dialog-actions"><button type="button" class="primary" data-dialog="answer">Send answer</button></div>`,
      async (decision) => {
        let answer = null;
        if (decision.startsWith('choice:')) answer = choices[Number(decision.split(':')[1])];
        else if (decision === 'answer') answer = ($('#u-ask-answer') || {}).value || '';
        if (answer === null) return;
        hideDialog(false);
        await safe('F026', 'answerQuestion', { requestId: payload.requestId, answer });
      },
      async () => {
        await safe('F026', 'answerQuestion', { requestId: payload.requestId, answer: '' });
      }
    );
  }

  function showPlan(payload) {
    showDialog(
      `<h2>Plan ready</h2>
       <pre class="plan-text">${esc(payload.plan)}</pre>
       <div class="dialog-actions">
         <button type="button" class="primary" data-dialog="approve">Approve plan</button>
         <button type="button" data-dialog="reject">Reject</button>
       </div>`,
      async (decision) => {
        hideDialog(false);
        const res = await safe('F027', 'approvePlan', { planId: payload.planId, approved: decision === 'approve' });
        if (res && res.mode) {
          state.mode = res.mode;
          await refreshSettingsChips();
          await refreshStatus();
        }
        toast(decision === 'approve' ? 'Plan approved' : 'Plan rejected');
      },
      async () => {
        await safe('F027', 'approvePlan', { planId: payload.planId, approved: false });
      }
    );
  }

  /* -------------------------------------------------------------- settings */

  async function openSettings(target) {
    if (CUSTOMIZE_PANES.includes(target)) return openCustomizeSection(target);
    const modal = $('#u-modal');
    const body = $('#u-modal-body');
    if (!modal || !body) return;
    const dialog = $('#u-modal .modal');
    if (dialog) dialog.classList.add('settings-modal');

    // Tabs bundle related panes: large surfaces keep their own tab, while
    // short panes share one (General + Notifications, Voice + Usage, Rules +
    // Hooks, Providers + API keys) so the nav stays short without hiding them.
    const wanted = SETTINGS_PANE_ALIASES[target] || target;
    const tab = SETTINGS_TABS.find((entry) => entry.key === wanted)
      || SETTINGS_TABS.find((entry) => entry.panes.includes(wanted))
      || SETTINGS_TABS[0];
    const focusPane = tab.panes.includes(target) && target !== tab.key ? target : '';

    const navBefore = $('.settings-nav', body);
    const navScroll = navBefore ? navBefore.scrollTop : 0;
    const settings = (await safe('F078', 'currentSettings', {})) || {};
    const rendered = [];
    for (const pane of tab.panes) {
      const html = await renderSettingPane(pane, settings);
      if (html != null) rendered.push({ pane, html });
    }
    if (!rendered.length) return toast('Settings unavailable', 'error');

    modal.hidden = false;
    body.innerHTML = `
      <div class="settings-screen">
        <header class="settings-head">
          <h2 class="settings-title" id="u-settings-title">${esc(t('settings.title', 'Settings'))}</h2>
        </header>
        <nav class="settings-tabs"></nav>
        <section class="settings-body" data-tab="${attr(tab.key)}" data-entry="${attr(tab.key)}">
          ${rendered.map((item) => {
            const ownHeading = /<h2[\s>]/i.test(item.html);
            const showTitle = rendered.length > 1 ? !ownHeading : !ownHeading;
            return `
            <div class="settings-pane" data-pane="${attr(item.pane)}">
              ${showTitle ? `<h3 class="settings-pane-title">${esc(paneLabel(item.pane))}</h3>` : ''}
              ${item.html}
            </div>`;
          }).join('')}
        </section>
      </div>`;
    if (dialog) dialog.setAttribute('aria-labelledby', 'u-settings-title');

    $$('.settings-pane', body).forEach((root) => bindSettingPane(root, root.dataset.pane));
    applySettingsChrome(body, tab.key);
    // The nav is rebuilt for each tab; keep the user's place in it instead of
    // snapping back to the top on every click.
    const navAfter = $('.settings-nav', body);
    if (navAfter) {
      const activeTab = $('.settings-tab.active', navAfter);
      if (activeTab) {
        const navRect = navAfter.getBoundingClientRect();
        const tabRect = activeTab.getBoundingClientRect();
        if (tabRect.top < navRect.top || tabRect.bottom > navRect.bottom) {
          activeTab.scrollIntoView({ block: 'center' });
        }
      }
    }
    // Deep links to a bundled pane (e.g. openSettings('keys')) still land on
    // that section rather than only the tab's first pane.
    if (focusPane) {
      const paneEl = $(`.settings-pane[data-pane="${focusPane}"]`, body);
      if (paneEl) {
        paneEl.classList.add('settings-pane-focus');
        paneEl.scrollIntoView({ block: 'start' });
      }
    }
    applyLanguage();
  }

  /* Render one settings pane's inner markup. Panes are provided by the
   * appearance module, the extras module, or F078's tabbed screen. */
  async function renderSettingPane(pane, settings) {
    if (pane === 'appearance') return settingsBodyOf(renderAppearance());
    if (pane === 'shortcuts') return `<div class="settings-shortcuts">${shortcutsHtml({ editable: true })}</div>`;
    if (pane === 'memory') { await loadUserMemory(); await loadAgentsMemory(); return memoryPaneHtml(); }
    // Enterprise production panes: render a container, the augmentation
    // function fills it in bindSettingPane.
    if (pane === 'updates' || pane === 'crash-reports' || pane === 'health' || pane === 'admin') {
      return `<div id="u-${pane}"></div>`;
    }
    const extra = window.UltronSettingsExtra;
    if (extra && extra.extraTabs().some((tab) => tab.key === pane)) {
      try {
        return await extra.renderTab({ settings }, pane);
      } catch (error) {
        return `<div class="muted">Could not load ${esc(pane)} settings.</div>`;
      }
    }
    const res = await safe('F078', 'renderSettings', { tab: pane });
    return res ? settingsBodyOf(res.html) : `<div class="muted">Settings unavailable.</div>`;
  }

  /* Pull the inner content out of a rendered settings screen so panes can be
   * stacked inside a single grouped entry. */
  function settingsBodyOf(html) {
    const template = document.createElement('template');
    template.innerHTML = String(html || '');
    const section = template.content.querySelector('.settings-body');
    return section ? section.innerHTML : String(html || '');
  }

  /* Wire one pane's controls to the module that rendered it. */
  function bindSettingPane(root, pane) {
    if (!root) return;
    if (pane === 'appearance') { bindAppearance(root); return; }
    if (pane === 'shortcuts') { bindShortcutsPane(root); return; }
    if (pane === 'memory') { bindMemoryPane(root); return; }
    const extra = window.UltronSettingsExtra;
    if (extra && extra.extraTabs().some((tab) => tab.key === pane)) {
      extra.bindTab(root, pane);
      return;
    }
    bindSettings(root);
    if (pane === 'general') augmentGeneralTab(root);
    if (pane === 'keys') augmentKeysTab(root);
    if (pane === 'rules') augmentRulesTab(root);
    if (pane === 'hooks') augmentHooksTab(root);
    if (pane === 'about') augmentAboutTab(root);
    if (pane === 'updates') augmentUpdatesTab(root);
    if (pane === 'crash-reports') augmentCrashReportsTab(root);
    if (pane === 'health') augmentHealthTab(root);
    if (pane === 'admin') augmentAdminTab(root);
  }

  /* ----------------------------------------------------------------- settings nav
   * The settings modal mirrors the Claude reference: a title, a search field and
   * an icon+label nav split into groups, beside the scrolling content pane.
   * Related surfaces are grouped into a single entry (e.g. everything developer
   * facing lives under "Advanced") so the nav stays short and never overflows. */

  const SETTINGS_ICON_PATHS = {
    appearance: '<circle cx="12" cy="12" r="9"/><circle cx="9" cy="9.5" r="1.1"/><circle cx="15" cy="10" r="1.1"/><circle cx="10.5" cy="15" r="1.1"/>',
    youraultron: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z"/>',
    notifications: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2H4.5Z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    desktopapp: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8"/>',
    keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8"/>',
    general: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4"/>',
    models: '<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4"/>',
    voice: '<rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21M8.5 21h7"/>',
    providers: '<path d="M9 3v6M15 3v6M7 9h10v3a5 5 0 0 1-10 0Z"/><path d="M12 17v4"/>',
    agents: '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="10" r="2.4"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M15.5 15.2A4.6 4.6 0 0 1 21 19.6"/>',
    usage: '<path d="M4 20V10M10 20V4M16 20v-7M2 20h20"/>',
    rules: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
    mcp: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/>',
    hooks: '<path d="M13 2L4 14h7l-1 8 9-12h-7Z"/>',
    keys: '<circle cx="8" cy="12" r="4"/><path d="M12 12h9l-2 2 2 2"/>',
    connectors: '<path d="M9 15l6-6"/><path d="M8 8H7a4 4 0 0 0 0 8h1M16 8h1a4 4 0 0 1 0 8h-1"/>',
    skills: '<path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6L3.3 9.3l6.1-.7Z"/>',
    plugins: '<path d="M10 4a2 2 0 1 1 4 0v1h3v3h1a2 2 0 1 1 0 4h-1v3h-3v1a2 2 0 1 1-4 0v-1H7v-3H6a2 2 0 1 1 0-4h1V5h3Z"/>',
    memory: '<path d="M9 4a3 3 0 0 0-3 3v1a3 3 0 0 0 0 5v1a3 3 0 1 0 6 1V6a2 2 0 0 0-3-2Z"/><path d="M15 4a3 3 0 0 1 3 3v1a3 3 0 0 1 0 5v1a3 3 0 1 1-6 1V6a2 2 0 0 1 3-2Z"/>',
    mobile: '<rect x="7" y="2" width="10" height="20" rx="2.5"/><path d="M11 18.5h2"/>',
    web: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/>',
    about: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
    updates: '<path d="M12 2v4m0 16v-4m-6-4h12"/><path d="M5 19h14"/><path d="M12 3v1m0 16v-1M6.346 12.063a8.263 8.263 0 0 0 3.977 5.99M12 17a8 8 0 1 0 0-16 8 8 0 0 0 0 16z"/><path d="M16.5 8.5a.5.5 0 0 1 .5.5v1a.5.5 0 0 1-1 0V9a.5.5 0 0 0 .5-.5M16.5 18a.5.5 0 0 1 .5.5v1a.5.5 0 0 1-1 0v-1a.5.5 0 0 0 .5-.5M9 12a.5.5 0 0 1 .5-.5h3a.5.5 0 0 1 0 1h-3a.5.5 0 0 1-.5-.5M9 16a.5.5 0 0 1 .5-.5h3a.5.5 0 0 1 0 1h-3a.5.5 0 0 1-.5-.5"/><path d="M12 15v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M7 17a.5.5 0 0 1 .5-.5h2a.5.5 0 0 1 0 1h-2a.5.5 0 0 1-.5-.5M17 17a.5.5 0 0 1 .5-.5h2a.5.5 0 0 1 0 1h-2a.5.5 0 0 1-.5-.5"/><path d="M12 10a.5.5 0 0 1 .5-.5h2a.5.5 0 0 1 0 1h-2a.5.5 0 0 1-.5-.5M14 10a.5.5 0 0 1 .5-.5h2a.5.5 0 0 1 0 1h-2a.5.5 0 0 1-.5-.5"/><path d="M12 6v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 2v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 13v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 7v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 9v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 11v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 12v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 14v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 17v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 19v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 3v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 4v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 5v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 8v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 10v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 12v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 15v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 16v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 18v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/><path d="M12 20v1m0 0a.5.5 0 0 1 .5.5h2a.5.5 0 0 1 .5-.5v-1a.5.5 0 0 0-.5-.5h-2a.5.5 0 0 0-.5.5z"/>',
    'crash-reports': '<circle cx="12" cy="8" r="7"/><polyline points="8 21 12 17 12 17 12 21 16 21"/><line x1="12" y1="17" x2="12.01" y2="17"/><line x1="12" y1="21" x2="12.01" y2="21"/>',
    health: '<circle cx="12" cy="12" r="10"/><path d="M12 4v8m0 8l4-4"/><path d="M9 12l2 2 4-4"/>',
    admin: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4"/><path d="M9 13l1 1 2-2M17 17l-1-1-2 2"/><path d="M15 13l1-1-2-2M9 7l1 1-2 2"/>',
  };

  /* Each settings group gets a quiet accent so icons are scannable without
   * turning the nav into a rainbow. */
  const SETTINGS_ICON_COLORS = {
    appearance: '#b58cff',
    general: '#6ea8fe',
    models: '#ffab70',
    permissions: '#f2c14e',
    apps: '#5fd4c4',
    about: '#9aa4b2',
  };

  function settingsIcon(key) {
    const path = SETTINGS_ICON_PATHS[key];
    if (!path) return '';
    return `<svg class="settings-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  }

  const SETTINGS_PANE_LABELS = {
    general: 'General',
    providers: 'Models & providers',
    agentmodels: 'Agent models',
    compaction: 'Context & compaction',
    usage: 'Usage',
    connectors: 'Connectors',
    skills: 'Skills',
    plugins: 'Plugins',
    rules: 'Permissions',
    hooks: 'Hooks',
    keys: 'API keys',
    memory: 'Memory',
    appearance: 'Appearance',
    youraultron: 'Profile',
    notifications: 'Notifications',
    desktopapp: 'Desktop app',
    mobile: 'Mobile',
    web: 'Web app',
    shortcuts: 'Keyboard shortcuts',
    voice: 'Voice input',
    about: 'About',
    updates: 'Updates',
    'crash-reports': 'Crash reports',
    health: 'Health check',
    admin: 'Admin',
  };

  /* One nav entry per tab. A tab can hold several short panes so the menu does
   * not grow into a wall of one-field screens; the section property supplies
   * the heading above a run of related tabs. */
  const SETTINGS_TABS = [
    { key: 'general', labelKey: 'group.general', label: 'General', icon: 'general', section: 'general', sectionLabel: 'General', panes: ['general', 'notifications'] },
    { key: 'youraultron', labelKey: 'pane.profile', label: 'Profile', icon: 'youraultron', section: 'general', sectionLabel: 'General', panes: ['youraultron'] },
    { key: 'memory', labelKey: 'pane.memory', label: 'Memory', icon: 'memory', section: 'general', sectionLabel: 'General', panes: ['memory'] },
    { key: 'shortcuts', labelKey: 'pane.shortcuts', label: 'Keyboard shortcuts', icon: 'keyboard', section: 'general', sectionLabel: 'General', panes: ['shortcuts'] },
    { key: 'appearance', labelKey: 'pane.appearance', label: 'Appearance', icon: 'appearance', section: 'appearance', sectionLabel: 'Appearance', panes: ['appearance'] },
    { key: 'providers', labelKey: 'group.models', label: 'Models & keys', icon: 'providers', section: 'models', sectionLabel: 'Models & keys', panes: ['providers', 'keys'] },
    { key: 'agentmodels', labelKey: 'pane.agentmodels', label: 'Agent models', icon: 'agents', section: 'models', sectionLabel: 'Models & keys', panes: ['agentmodels', 'compaction'] },
    { key: 'voice', labelKey: 'tab.voiceUsage', label: 'Voice & usage', icon: 'voice', section: 'models', sectionLabel: 'Models & keys', panes: ['voice', 'usage'] },
    { key: 'rules', labelKey: 'group.permissions', label: 'Permissions', icon: 'rules', section: 'permissions', sectionLabel: 'Permissions', panes: ['rules', 'hooks'] },
    { key: 'mobile', labelKey: 'pane.mobile', label: 'Mobile', icon: 'mobile', section: 'apps', sectionLabel: 'Apps & devices', panes: ['mobile'] },
    { key: 'web', labelKey: 'pane.web', label: 'Web app', icon: 'web', section: 'apps', sectionLabel: 'Apps & devices', panes: ['web'] },
    { key: 'desktopapp', labelKey: 'pane.desktopapp', label: 'Desktop app', icon: 'desktopapp', section: 'apps', sectionLabel: 'Apps & devices', panes: ['desktopapp'] },
    { key: 'updates', labelKey: 'pane.updates', label: 'Updates', icon: 'updates', section: 'apps', sectionLabel: 'Apps & devices', panes: ['updates'] },
    { key: 'crash-reports', labelKey: 'pane.crashReports', label: 'Crash reports', icon: 'crash-reports', section: 'about', sectionLabel: 'About', panes: ['crash-reports'] },
    { key: 'health', labelKey: 'pane.health', label: 'Health check', icon: 'health', section: 'about', sectionLabel: 'About', panes: ['health'] },
    { key: 'admin', labelKey: 'pane.admin', label: 'Admin', icon: 'admin', section: 'about', sectionLabel: 'About', panes: ['admin'] },
    { key: 'about', labelKey: 'pane.about', label: 'About', icon: 'about', section: 'about', sectionLabel: 'About', panes: ['about'] },
  ];

  const SETTINGS_GROUPS = SETTINGS_TABS.map((tab) => tab.key);

  /* Deep links keep their old pane names even when the pane now lives inside a
   * bundled tab. */
  const SETTINGS_PANE_ALIASES = {
    models: 'providers',
    keys: 'providers',
    usage: 'voice',
    hooks: 'rules',
    notifications: 'general',
  };

  const SETTINGS_SECTION_KEYS = {
    general: 'group.general',
    appearance: 'group.appearance',
    models: 'group.models',
    permissions: 'group.permissions',
    apps: 'group.apps',
    about: 'group.about',
  };

  function settingsTabLabel(tab) {
    return t(tab.labelKey || '', tab.label || tab.key);
  }

  function settingsSectionLabel(section) {
    return t(SETTINGS_SECTION_KEYS[section] || '', section);
  }

  /* These surfaces live in the Customize view, not in Settings. */
  const CUSTOMIZE_PANES = ['mcp', 'skills', 'plugins'];

  function renderSettingsTabNav(activeKey) {
    const order = [];
    const buckets = new Map();
    for (const tab of SETTINGS_TABS) {
      if (!buckets.has(tab.section)) {
        buckets.set(tab.section, []);
        order.push(tab.section);
      }
      buckets.get(tab.section).push(tab);
    }
    return order.map((section) => {
      const tabs = buckets.get(section);
      const items = tabs.map((tab) => {
        const active = tab.key === activeKey ? ' active' : '';
        const label = settingsTabLabel(tab);
        const haystack = [section, tab.key, tab.label, ...tab.panes, ...tab.panes.map((pane) => SETTINGS_PANE_LABELS[pane] || pane)].join(' ').toLowerCase();
        const color = SETTINGS_ICON_COLORS[section] || 'currentColor';
        return `<button type="button" class="settings-tab${active}" data-tab="${attr(tab.key)}" data-settings-search="${attr(haystack)}" style="--settings-icon:${color}">${settingsIcon(tab.icon)}<span>${esc(label)}</span></button>`;
      }).join('');
      const heading = tabs.length > 1 ? `<div class="settings-group-label">${esc(settingsSectionLabel(section))}</div>` : '';
      return `<div class="settings-group">${heading}${items}</div>`;
    }).filter(Boolean).join('');
  }

  function applySettingsChrome(body, activeEntry) {
    if (!body) return;
    const screen = $('.settings-screen', body);
    if (screen && !$('.settings-title', body)) {
      const title = document.createElement('h2');
      title.className = 'settings-title';
      title.id = 'u-settings-title';
      title.textContent = t('settings.title', 'Settings');
      const head = $('.settings-head', screen);
      if (head) head.prepend(title);
      else screen.parentNode.insertBefore(title, screen);
    }
    const nav = $('.settings-tabs', body);
    if (!nav) return;
    const wrap = document.createElement('div');
    wrap.className = 'settings-nav';
    // On narrow windows the nav becomes a drawer behind this hamburger; on wide
    // ones the button is hidden and the nav sits beside the content as usual.
    wrap.innerHTML = `
      <div class="settings-nav-head">
        <button type="button" class="settings-nav-close" id="u-settings-nav-close" aria-label="Close settings sections">×</button>
      </div>
      <label class="settings-search">${settingsIcon('search')}<input type="search" id="u-settings-filter" placeholder="${attr(t('settings.search', 'Search'))}" aria-label="Search settings" /></label>
      <nav class="settings-tabs">${renderSettingsTabNav(activeEntry)}</nav>`;
    nav.replaceWith(wrap);

    if (screen && !$('#u-settings-nav-toggle', body)) {
      const head = $('.settings-head', screen);
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'settings-nav-toggle';
      toggle.id = 'u-settings-nav-toggle';
      toggle.setAttribute('aria-label', 'Settings sections');
      toggle.setAttribute('aria-haspopup', 'true');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="15" y2="12"/><line x1="3" y1="18" x2="18" y2="18"/></svg><span>Settings</span>';
      if (head) head.prepend(toggle); else screen.prepend(toggle);

      const backdrop = document.createElement('div');
      backdrop.className = 'settings-nav-backdrop';
      backdrop.hidden = true;
      screen.appendChild(backdrop);

      const setOpen = (open) => {
        screen.classList.toggle('nav-open', open);
        toggle.setAttribute('aria-expanded', String(open));
        backdrop.hidden = !open;
      };
      toggle.addEventListener('click', () => setOpen(!screen.classList.contains('nav-open')));
      backdrop.addEventListener('click', () => setOpen(false));
      const close = $('#u-settings-nav-close', wrap);
      if (close) close.addEventListener('click', () => setOpen(false));
    }

    $$('.settings-tab', wrap).forEach((button) => {
      button.addEventListener('click', () => {
        if (screen) screen.classList.remove('nav-open');
        if (button.dataset.view) {
          $('#u-modal').hidden = true;
          switchView(button.dataset.view);
          return;
        }
        openSettings(button.dataset.tab);
      });
    });
    const filter = $('#u-settings-filter', wrap);
    if (filter) {
      filter.addEventListener('input', () => {
        const query = filter.value.trim().toLowerCase();
        $$('.settings-group', wrap).forEach((group) => {
          let visible = false;
          $$('.settings-tab', group).forEach((button) => {
            const haystack = (button.dataset.settingsSearch || button.textContent || '').toLowerCase();
            const match = !query || haystack.includes(query);
            button.hidden = !match;
            if (match) visible = true;
          });
          group.hidden = !visible;
        });
      });
    }
  }

  function bindSettings(body) {
    $$('[data-setting]', body).forEach((control) => {
      control.addEventListener('change', async () => {
        const key = control.dataset.setting;
        const value = control.type === 'checkbox' ? control.checked : control.type === 'number' ? Number(control.value) : control.value;
        const res = await safe('F078', 'saveSetting', { key, value });
        if (res && res.persisted) {
          if (key === 'theme') await applyThemeFromStore();
          if (key === 'model') await selectModel(value);
          await refreshSettingsChips();
          await refreshStatus();
          toast(`${key} saved`);
        }
      });
    });
    body.onclick = async (event) => {
      const action = event.target.closest('[data-action]');
      if (!action) return;
      if (action.dataset.action === 'remove-rule') {
        await safe('F040', 'removeRule', { id: action.dataset.id });
        await openSettings('rules');
      } else if (action.dataset.action === 'remove-hook') {
        await safe('F047', 'removeHook', { id: action.dataset.id });
        toast('Hook removed');
        await openSettings('hooks');
      } else if (action.dataset.action === 'delete-key') {
        await safe('F037', 'removeKey', { name: action.dataset.name });
        await openSettings('keys');
      }
    };
  }

  /* After a provider key is stored, ask that adapter what it can serve. This
   * is what turns "I pasted a key" into "34 models are now selectable", and it
   * surfaces a rejected key instead of silently leaving the picker empty. */
  async function providerKeyStatus(name) {
    if (name === 'nvidia') {
      const res = await safe('F005', 'nvModels', { refresh: true });
      if (!res) return null;
      return { count: (res.models || []).length, live: res.source === 'live', detail: res.detail || null };
    }
    if (name === 'gemini' || name === 'openrouter') {
      const res = name === 'gemini'
        ? await safe('F003', 'geminiModels', {})
        : await safe('F004', 'orModels', {});
      return { count: ((res && res.models) || []).length, live: true, detail: null };
    }
    return null;
  }

  /* About: the module supplies name/version/root, and this block adds the
   * runtime, storage and privacy details people expect in a desktop app. */
  function currentLanguageLabel() {
    const info = state.i18n || {};
    const name = info.native || info.label || info.lang || state.language || 'English';
    const dir = (info.dir || 'ltr').toUpperCase();
    return dir === 'RTL' ? `${name} (RTL)` : name;
  }

  async function augmentAboutTab(root) {
    if (!root || $('#u-about-system', root)) return;
    const info = (await safe('F078', 'info', {})) || {};
    const rows = [
      [t('ui.aboutVersion', 'Version'), info.version || '—'],
      [t('ui.aboutFeatures', 'Features loaded'), String(info.features || 0)],
      [t('ui.aboutSessions', 'Saved sessions'), String(info.sessions || 0)],
      [t('ui.aboutPlatform', 'Platform'), [info.platform, info.arch].filter(Boolean).join(' · ') || '—'],
      ['Electron', info.electron || '—'],
      ['Chromium', info.chrome || '—'],
      ['Node', info.node || '—'],
      [t('ui.aboutLanguage', 'Interface language'), currentLanguageLabel()],
      [t('ui.aboutLocale', 'System locale'), info.locale || '—'],
      [t('ui.aboutDataFolder', 'Data folder'), info.dataDir || '—'],
      [t('ui.aboutWorkspaceRoot', 'Workspace root'), info.root || '—'],
    ];
    const block = document.createElement('section');
    block.className = 'settings-about';
    block.id = 'u-about-system';
    block.innerHTML = `
      <h3>${esc(t('ui.systemInformation', 'System information'))}</h3>
      <div class="about-grid">
        ${rows.map(([label, value]) => `<div class="about-row"><span>${esc(label)}</span><code>${esc(value)}</code></div>`).join('')}
      </div>
      <p class="muted">${esc(t('ui.runtimePrivacy', 'Ultron runs entirely on this computer. No account is created, and chats, keys and models stay in the data folder above unless you delete them.'))}</p>
      <div class="form-actions">
        <button type="button" class="quiet" id="u-about-copy">${esc(t('ui.copyDiagnostics', 'Copy diagnostics'))}</button>
      </div>`;
    root.appendChild(block);
    const copy = $('#u-about-copy', block);
    if (copy) {
      copy.addEventListener('click', async () => {
        const text = rows.map(([label, value]) => `${label}: ${value}`).join('\n');
        try {
          await navigator.clipboard.writeText(text);
          toast('Diagnostics copied');
        } catch {
          toast('Could not copy diagnostics', 'error');
        }
      });
    }
  }

  /* ------------------------------------------------------- production panes
   * Updates, crash reports, health checks and admin maintenance. Every pane
   * talks to the desktop bridge (window.ultron.<area>), which preload exposes
   * and the web build stubs out, so the same markup works in both shells. */

  function statRow(label, value) {
    return `<div class="settings-stat-row"><span>${esc(label)}</span><span>${value}</span></div>`;
  }

  async function augmentUpdatesTab(root) {
    if (!root || $('#u-updates-panel', root)) return;
    const block = document.createElement('section');
    block.className = 'settings-block';
    block.id = 'u-updates-panel';
    block.innerHTML = `
      <div class="settings-stat" id="u-updates-state"><span class="muted">Loading update status…</span></div>
      <label class="field"><span>${esc(t('settings.updatesFeed', 'Update feed URL'))}</span>
        <input id="u-updates-feed" type="url" spellcheck="false" placeholder="https://updates.example.com/ultron/latest.json" /></label>
      <p class="muted">${esc(t('settings.updatesHelp', 'The feed is a small JSON document (version, notes, url, checksum). Ultron verifies the SHA-256 checksum and always asks before installing. Leave the field empty to turn update checks off.'))}</p>
      <div class="form-actions">
        <button type="button" class="primary" id="u-updates-check">${esc(t('settings.checkUpdates', 'Check for updates'))}</button>
        <button type="button" class="quiet" id="u-updates-save">${esc(t('settings.saveFeed', 'Save feed URL'))}</button>
      </div>
      <div id="u-updates-result" class="settings-result" hidden></div>
    `;
    root.appendChild(block);

    const stateEl = $('#u-updates-state', block);
    const input = $('#u-updates-feed', block);
    const result = $('#u-updates-result', block);
    const checkBtn = $('#u-updates-check', block);

    async function refresh() {
      try {
        const res = await window.ultron.updater.info();
        const v = (res && res.value) || {};
        if (v.available === false) {
          stateEl.innerHTML = '<span class="muted">Updates are managed by the desktop app.</span>';
          checkBtn.disabled = true;
          return;
        }
        input.value = v.feedUrl || '';
        stateEl.innerHTML = [
          statRow(t('settings.currentVersion', 'Current version'), esc(v.version || '—')),
          statRow(t('settings.feedStatus', 'Feed'), v.configured
            ? '<span class="badge-soft on">configured</span>'
            : '<span class="badge-soft off">not configured</span>'),
          statRow(t('settings.lastCheck', 'Last check'), v.lastCheck ? esc(new Date(v.lastCheck).toLocaleString()) : 'never'),
          v.update ? statRow(t('settings.updateAvailable', 'Available'), `<strong>${esc(v.update.version)}</strong>${v.update.mandatory ? ' · mandatory' : ''}`) : '',
        ].join('');
        checkBtn.disabled = !v.configured;
      } catch (error) {
        stateEl.innerHTML = `<span class="muted">Could not read update status: ${esc(error.message)}</span>`;
        checkBtn.disabled = true;
      }
    }

    async function runCheck() {
      result.hidden = false;
      result.className = 'settings-result';
      result.textContent = 'Checking…';
      try {
        const res = await window.ultron.updater.check({ force: true });
        if (!res || res.ok !== true) throw new Error((res && res.error) || 'check failed');
        const v = res.value || {};
        if (v.configured === false) {
          result.innerHTML = '<span class="muted">No update feed is configured yet.</span>';
        } else if (!v.update) {
          result.className = 'settings-result ok';
          result.textContent = 'You are running the latest version.';
        } else {
          result.className = 'settings-result ok';
          result.innerHTML = `<strong>Version ${esc(v.update.version)} is available.</strong>${v.update.mandatory ? ' This update is mandatory.' : ''}${v.update.notes ? `<p class="muted">${esc(v.update.notes)}</p>` : ''}`;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'primary';
          btn.textContent = 'Download update';
          btn.addEventListener('click', async () => {
            btn.disabled = true;
            btn.textContent = 'Downloading…';
            try {
              const d = await window.ultron.updater.download();
              const dv = (d && d.value) || {};
              if (!d || d.ok !== true || dv.ok === false) throw new Error((d && d.error) || dv.detail || 'download failed');
              result.className = 'settings-result ok';
              result.innerHTML = `Downloaded and checksum-verified.<p class="muted">Saved to <code>${esc(dv.path || '')}</code>. Install it when you are ready — nothing is replaced automatically.</p>`;
            } catch (error) {
              result.className = 'settings-result error';
              result.textContent = `Download failed: ${error.message}`;
            }
          });
          result.appendChild(btn);
        }
        await refresh();
      } catch (error) {
        result.className = 'settings-result error';
        result.textContent = `Check failed: ${error.message}`;
      }
    }

    $('#u-updates-save', block).addEventListener('click', async () => {
      const url = input.value.trim();
      try {
        const res = await window.ultron.updater.setFeed(url);
        if (!res || res.ok !== true) throw new Error((res && res.error) || 'save failed');
        result.hidden = false;
        result.className = 'settings-result ok';
        result.textContent = url ? 'Feed URL saved.' : 'Update checks disabled.';
      } catch (error) {
        result.hidden = false;
        result.className = 'settings-result error';
        result.textContent = `Could not save: ${error.message}`;
      }
      await refresh();
    });

    checkBtn.addEventListener('click', runCheck);
    await refresh();
  }

  async function augmentCrashReportsTab(root) {
    if (!root || $('#u-crash-panel', root)) return;
    const block = document.createElement('section');
    block.className = 'settings-block';
    block.id = 'u-crash-panel';
    block.innerHTML = `
      <p class="muted">${esc(t('settings.crashReportsHelp', 'Unhandled errors are written as dated JSON files under ~/.ultron/crashes (the last 50 are kept). Nothing is transmitted anywhere unless you export it.'))}</p>
      <div id="u-crash-list" class="settings-list"></div>
      <div class="form-actions">
        <button type="button" class="quiet" id="u-crash-refresh">${esc(t('settings.refreshReports', 'Refresh'))}</button>
      </div>
    `;
    root.appendChild(block);

    const list = $('#u-crash-list', block);

    async function refresh() {
      list.innerHTML = '<span class="muted">Loading…</span>';
      try {
        const res = await window.ultron.crashes.list();
        const reports = (res && res.value) || [];
        if (!Array.isArray(reports) || !reports.length) {
          list.innerHTML = `<div class="settings-empty">${esc(t('settings.noCrashes', 'No crash reports. That is the good outcome.'))}</div>`;
          return;
        }
        list.innerHTML = reports.map((r) => `
          <div class="crash-row">
            <div class="crash-row-head">
              <span class="badge-soft off">${esc(r.type || 'error')}</span>
              <span class="crash-row-time">${esc(new Date(r.at || r.mtime).toLocaleString())}</span>
              <span class="crash-row-msg">${esc(r.message || 'no message')}</span>
            </div>
            <div class="crash-row-actions">
              <button type="button" class="quiet" data-action="crash-view" data-id="${attr(r.id)}">View</button>
              <button type="button" class="quiet danger" data-action="crash-delete" data-id="${attr(r.id)}">Delete</button>
            </div>
          </div>
        `).join('');
      } catch (error) {
        list.innerHTML = `<div class="settings-empty">Could not read crash reports: ${esc(error.message)}</div>`;
      }
    }

    list.addEventListener('click', async (event) => {
      const btn = event.target.closest('[data-action]');
      if (!btn) return;
      const id = btn.dataset.id;
      if (btn.dataset.action === 'crash-delete') {
        await window.ultron.crashes.remove(id);
        await refresh();
        return;
      }
      const res = await window.ultron.crashes.get(id);
      const report = res && res.value;
      if (!report) return;
      const overlay = document.createElement('div');
      overlay.className = 'modal-backdrop settings-report-backdrop';
      overlay.innerHTML = `
        <div class="modal settings-report-modal" role="dialog" aria-modal="true">
          <div class="modal-body">
            <h3>${esc(report.type || 'Crash report')}</h3>
            <p class="muted">${esc(report.message || '')}</p>
            <pre class="settings-report-pre">${esc(report.stack || 'No stack recorded.')}</pre>
            <div class="dialog-actions">
              <button type="button" class="quiet" data-close>Close</button>
              <button type="button" class="quiet danger" data-delete>Delete report</button>
            </div>
          </div>
        </div>`;
      document.body.appendChild(overlay);
      const close = () => overlay.remove();
      overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
      $('[data-close]', overlay).addEventListener('click', close);
      $('[data-delete]', overlay).addEventListener('click', async () => {
        await window.ultron.crashes.remove(id);
        close();
        await refresh();
      });
    });

    $('#u-crash-refresh', block).addEventListener('click', refresh);
    await refresh();
  }

  async function augmentHealthTab(root) {
    if (!root || $('#u-health-panel', root)) return;
    const block = document.createElement('section');
    block.className = 'settings-block';
    block.id = 'u-health-panel';
    block.innerHTML = `
      <p class="muted">${esc(t('settings.healthHelp', 'Optional local HTTP endpoint for fleet monitoring. It reports feature load status, provider key state and workspace health over /health and /ready, and listens on this machine only.'))}</p>
      <div class="settings-stat" id="u-health-state"><span class="muted">Loading health status…</span></div>
      <div class="form-actions">
        <button type="button" class="primary" id="u-health-start">${esc(t('settings.startHealth', 'Start server'))}</button>
        <button type="button" class="quiet" id="u-health-stop">${esc(t('settings.stopHealth', 'Stop server'))}</button>
        <button type="button" class="quiet" id="u-health-copy">${esc(t('settings.copyHealth', 'Copy endpoint'))}</button>
        <button type="button" class="quiet" id="u-health-refresh">${esc(t('settings.checkHealth', 'Refresh'))}</button>
      </div>
      <div id="u-health-result" class="settings-result" hidden></div>
    `;
    root.appendChild(block);

    const stateEl = $('#u-health-state', block);
    const result = $('#u-health-result', block);
    const startBtn = $('#u-health-start', block);
    const stopBtn = $('#u-health-stop', block);
    const copyBtn = $('#u-health-copy', block);
    let endpoint = '';

    function say(text, kind) {
      result.hidden = false;
      result.className = `settings-result${kind ? ' ' + kind : ''}`;
      result.textContent = text;
    }

    async function refresh() {
      try {
        const res = await window.ultron.health.info();
        const v = (res && res.value) || {};
        if (v.available === false) {
          stateEl.innerHTML = '<span class="muted">Health checks are available in the desktop app.</span>';
          [startBtn, stopBtn, copyBtn].forEach((b) => { b.disabled = true; });
          return;
        }
        endpoint = v.url || '';
        const providers = Array.isArray(v.providers) && v.providers.length
          ? v.providers.map((p) => `${esc(p.provider)} ${p.hasKey ? '<span class="badge-soft on">key</span>' : '<span class="badge-soft off">no key</span>'}`).join(' ')
          : '<span class="muted">none configured</span>';
        stateEl.innerHTML = [
          statRow(t('settings.healthStatus', 'Status'), v.enabled
            ? '<span class="badge-soft on">running</span>'
            : '<span class="badge-soft off">stopped</span>'),
          statRow(t('settings.endpoint', 'Endpoint'), endpoint ? `<code>${esc(endpoint)}/health</code>` : '—'),
          statRow(t('settings.featuresLoaded', 'Features loaded'), String(v.featuresLoaded || 0)),
          statRow(t('settings.uptime', 'Uptime'), v.enabled ? `${Math.floor(v.uptime || 0)}s` : '—'),
          statRow(t('settings.providers', 'Providers'), providers),
          statRow(t('settings.workspace', 'Workspace'), v.sandbox && v.sandbox.ok
            ? `<span class="badge-soft on">writable</span>`
            : `<span class="badge-soft off">${esc((v.sandbox && v.sandbox.error) || 'unknown')}</span>`),
        ].join('');
        startBtn.disabled = Boolean(v.enabled);
        stopBtn.disabled = !v.enabled;
        copyBtn.disabled = !endpoint;
      } catch (error) {
        stateEl.innerHTML = `<span class="muted">Could not read health status: ${esc(error.message)}</span>`;
      }
    }

    startBtn.addEventListener('click', async () => {
      const res = await window.ultron.health.start();
      const v = (res && res.value) || {};
      if (!res || res.ok !== true || v.ok === false) say(`Could not start: ${(res && res.error) || v.error || 'unknown error'}`, 'error');
      else say(`Listening on http://${v.host}:${v.port}/health`, 'ok');
      await refresh();
    });

    stopBtn.addEventListener('click', async () => {
      const res = await window.ultron.health.stop();
      if (!res || res.ok !== true) say(`Could not stop: ${(res && res.error) || 'unknown error'}`, 'error');
      else say('Health endpoint stopped.', 'ok');
      await refresh();
    });

    copyBtn.addEventListener('click', async () => {
      if (!endpoint) return;
      try {
        await navigator.clipboard.writeText(`${endpoint}/health`);
        say('Endpoint copied to the clipboard.', 'ok');
      } catch {
        say(`${endpoint}/health`, 'ok');
      }
    });

    $('#u-health-refresh', block).addEventListener('click', refresh);
    await refresh();
  }

  async function augmentAdminTab(root) {
    if (!root || $('#u-admin-panel', root)) return;
    const block = document.createElement('section');
    block.className = 'settings-block';
    block.id = 'u-admin-panel';
    block.innerHTML = `
      <div class="settings-stat" id="u-admin-state"><span class="muted">Loading…</span></div>
      <p class="muted">${esc(t('settings.adminHelp', 'Maintenance for a shared or long-running install. These actions change local data only; nothing leaves this computer.'))}</p>
      <div class="settings-maintenance">
        <div class="settings-maintenance-row">
          <div><strong>${esc(t('admin.resetUsage', 'Usage counters'))}</strong><p class="muted">Clear token and cost totals for every provider and model.</p></div>
          <button type="button" class="quiet" id="u-admin-reset-usage">Reset</button>
        </div>
        <div class="settings-maintenance-row">
          <div><strong>${esc(t('admin.clearSessions', 'Saved sessions'))}</strong><p class="muted">Delete every saved chat and code session. Projects and files are kept.</p></div>
          <button type="button" class="quiet danger" id="u-admin-clear-sessions">Delete all</button>
        </div>
        <div class="settings-maintenance-row">
          <div><strong>${esc(t('admin.exportDiagnostics', 'Diagnostics bundle'))}</strong><p class="muted">Download one JSON file with app info, usage, health and crash summaries for support.</p></div>
          <button type="button" class="quiet" id="u-admin-export">Export</button>
        </div>
      </div>
      <div id="u-admin-status" class="settings-result" hidden></div>
    `;
    root.appendChild(block);

    const stateEl = $('#u-admin-state', block);
    const statusEl = $('#u-admin-status', block);
    const sessionBtn = $('#u-admin-clear-sessions', block);

    async function sessions() {
      const res = await safe('F055', 'listSessions', {});
      return Array.isArray(res) ? res : ((res && res.sessions) || []);
    }

    function say(text, kind) {
      statusEl.hidden = false;
      statusEl.className = `settings-result${kind ? ' ' + kind : ''}`;
      statusEl.textContent = text;
    }

    async function refresh() {
      try {
        const res = await safe('F069', 'sessionIndex', {});
        const rawSessions = Array.isArray(res) ? res : (res && res.sessions) || [];
        const list = Array.isArray(state.sessions) && state.sessions.length
          ? state.sessions
          : rawSessions;
        const crashRes = await window.ultron.crashes.list().catch(() => ({ value: [] }));
        const crashes = (crashRes && crashRes.value) || [];
        stateEl.innerHTML = [
          statRow(t('settings.savedSessions', 'Saved sessions'), String(list.length)),
          statRow(t('settings.crashReports', 'Crash reports'), String(crashes.length)),
          statRow(t('settings.dataFolder', 'Data folder'), '<code>~/.ultron</code>'),
        ].join('');
        sessionBtn.disabled = !list.length;
      } catch (error) {
        stateEl.innerHTML = `<span class="muted">Could not read local data: ${esc(error.message)}</span>`;
      }
    }

    $('#u-admin-reset-usage', block).addEventListener('click', async () => {
      if (!confirm('Reset all usage and cost counters? This cannot be undone.')) return;
      try {
        await safe('F010', 'resetUsage', {});
        say('Usage counters reset.', 'ok');
      } catch (error) {
        say(`Reset failed: ${error.message}`, 'error');
      }
      await refresh();
    });

    sessionBtn.addEventListener('click', async () => {
      if (!confirm('Delete every saved session? This cannot be undone.')) return;
      try {
        const list = await sessions();
        for (const item of list) {
          await safe('F055', 'deleteSession', { id: item.id });
        }
        say(`Deleted ${list.length} session${list.length === 1 ? '' : 's'}.`, 'ok');
      } catch (error) {
        say(`Delete failed: ${error.message}`, 'error');
      }
      await refresh();
    });

    $('#u-admin-export', block).addEventListener('click', async () => {
      try {
        const [info, updaterRes, healthRes, crashRes, usageRes, list] = await Promise.all([
          safe('F078', 'info', {}).catch(() => null),
          window.ultron.updater.info().catch(() => null),
          window.ultron.health.info().catch(() => null),
          window.ultron.crashes.list().catch(() => null),
          safe('F010', 'getUsage', {}).catch(() => null),
          sessions().catch(() => []),
        ]);
        const bundle = {
          generatedAt: new Date().toISOString(),
          app: info,
          updater: updaterRes && updaterRes.value,
          health: healthRes && healthRes.value,
          crashes: (crashRes && crashRes.value) || [],
          usage: usageRes,
          sessions: { count: list.length },
        };
        const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `ultron-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        say('Diagnostics bundle downloaded.', 'ok');
      } catch (error) {
        say(`Export failed: ${error.message}`, 'error');
      }
    });

    await refresh();
  }

  /* Language lives at the top of General: it is the first preference a new
   * user looks for, and F097 supplies the list so the select never drifts from
   * the available dictionaries. */
  function augmentGeneralTab(root) {
    if (!root || $('#u-language-select', root)) return;
    const languages = (state.i18n && Array.isArray(state.i18n.languages)) ? state.i18n.languages : [];
    const options = languages.length
      ? languages.map((lang) => `<option value="${attr(lang.code)}"${lang.code === state.language ? ' selected' : ''}>${esc(lang.native || lang.label)}</option>`).join('')
      : `<option value="en">English</option>`;
    const block = document.createElement('section');
    block.className = 'settings-language';
    block.innerHTML = `
      <h3>${esc(t('settings.language', 'Language'))}</h3>
      <label class="field"><span>${esc(t('settings.language', 'Language'))}</span>
        <select id="u-language-select">${options}</select>
      </label>
      <p class="muted">${esc(t('settings.languageHelp', 'Interface language for the shell. Arabic switches the whole app to right-to-left layout. Your chats, files and models are unchanged.'))}</p>`;
    root.insertBefore(block, root.firstChild);
    $('#u-language-select', block).addEventListener('change', async (event) => {
      // setLanguage restarts the interface in the new language.
      await setLanguage(event.target.value);
    });

    if ($('#u-reset-data', root)) return;
    const danger = document.createElement('section');
    danger.className = 'settings-danger';
    danger.innerHTML = `
      <h3>${esc(t('settings.resetData', 'Delete all data'))}</h3>
      <p class="muted">${esc(t('settings.resetCopy', 'Erase chats, projects, artifacts, checkpoints, caches and settings stored on this computer. The workspace folder itself is never touched.'))}</p>
      <label class="settings-check"><input type="checkbox" id="u-reset-keep-keys" checked /> <span>${esc(t('settings.keepKeys', 'Keep API keys'))}</span></label>
      <label class="settings-check"><input type="checkbox" id="u-reset-keep-models" checked /> <span>${esc(t('settings.keepModels', 'Keep downloaded models'))}</span></label>
      <button type="button" class="danger" id="u-reset-data">${esc(t('settings.resetAction', 'Delete all app data'))}</button>`;
    root.appendChild(danger);
    $('#u-reset-data', danger).addEventListener('click', () => beginDataReset(danger));
  }

  function formatBytes(value) {
    const bytes = Number(value) || 0;
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  /* Two-step reset: preview exactly what is on disk, then confirm. Keeping keys
   * and models is the default because those are credentials and downloads, not
   * user content; users can still opt into a full wipe. */
  async function beginDataReset(root) {
    const keepKeys = $('#u-reset-keep-keys', root)?.checked !== false;
    const keepModels = $('#u-reset-keep-models', root)?.checked !== false;
    const preview = await safe('F099', 'inventory', { keepKeys, keepModels });
    if (!preview || preview.status !== 'ok') return toast('Could not read stored data', 'error');
    const names = preview.removed.length
      ? preview.removed.slice(0, 10).map((entry) => `<li><code>${esc(entry.name)}</code>${entry.dir ? ' (folder)' : ''}</li>`).join('')
        + (preview.removed.length > 10 ? `<li class="muted">and ${preview.removed.length - 10} more</li>` : '')
      : '<li class="muted">No stored data</li>';
    const kept = preview.kept.length ? ` Kept: ${preview.kept.map((entry) => esc(entry.name)).join(', ')}.` : '';
    showDialog(
      `<h2>Delete all app data?</h2>
       <p class="muted">This removes <strong>${preview.removed.length}</strong> items (${formatBytes(preview.bytes)}) from <code>${esc(preview.dir)}</code>. This cannot be undone.${kept}</p>
       <ul class="reset-list">${names}</ul>
       <div class="dialog-actions"><button type="button" class="danger" data-dialog="reset">Delete everything</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'reset') return hideDialog(false);
        const res = await safe('F099', 'reset', { keepKeys, keepModels });
        hideDialog(false);
        if (!res || res.status !== 'ok') return toast((res && res.errors && res.errors[0] && res.errors[0].detail) || 'Reset failed', 'error');
        toast(`Deleted ${res.removed.length} items (${formatBytes(res.freedBytes)})`);
        // The shell holds sessions, projects and settings in memory; a reload is
        // the only honest way to show the fresh state.
        setTimeout(() => window.location.reload(), 700);
      }
    );
  }

  function augmentKeysTab(root) {
    if (!root) return;
    const section = root;
    const form = document.createElement('div');
    form.className = 'settings-add';
    form.innerHTML = `
      <h3>Add provider key</h3>
      <p class="muted" data-i18n-html="ui.keysStoreHelp">This is the low-level key store: it holds the raw key for the built-in providers (Gemini, OpenRouter, NVIDIA). Custom endpoints belong in <strong>Models &amp; providers</strong>, which also checks the key and discovers its model list.</p>
      <label class="field"><span>Provider</span>
        <input id="u-key-name" list="u-key-names" placeholder="nvidia / gemini / openrouter" />
        <datalist id="u-key-names"><option value="nvidia">NVIDIA NIM</option><option value="gemini">Google Gemini</option><option value="openrouter">OpenRouter</option></datalist>
      </label>
      <label class="field"><span>Key</span><input id="u-key-value" type="password" placeholder="Paste the API key" /></label>
      <button type="button" class="primary" id="u-key-save">Save key &amp; fetch models</button>
      <p class="muted">Keys are encrypted by the OS key store and only the first/last four characters are shown. The key is checked immediately and the provider's model list is loaded into the model menu.</p>`;
    section.appendChild(form);
    $('#u-key-save', form).addEventListener('click', async () => {
      const typed = $('#u-key-name', form).value.trim();
      const value = $('#u-key-value', form).value.trim();
      if (!typed || !value) return toast('Provider and key are required', 'error');
      const res = await safe('F037', 'saveKey', { name: typed, value });
      if (!res || res.status !== 'ok') return toast('Could not save key', 'error');
      const name = res.name || typed;
      const status = await providerKeyStatus(name);
      // Rebuild the composer picker from the (now live) catalogue.
      await refreshModels(true);
      if (!status) {
        toast(`Saved ${name} (${res.masked || ''})`);
      } else if (status.live) {
        toast(`Saved ${name} (${res.masked || ''}) · ${status.count} model${status.count === 1 ? '' : 's'} available`);
      } else {
        toast(`Saved ${name} (${res.masked || ''}) · ${status.detail || 'no model list returned'}; using the fallback list`, 'error');
      }
      await openSettings('keys');
    });
  }

  /* Split a pasted command line, keeping quoted arguments intact. */
  function splitCommand(line) {
    const parts = String(line).match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
    return parts.map((part) => part.replace(/^(["'])(.*)\1$/, '$2'));
  }

  /* ---------------------------------------------------- rules / hooks editors
   * The F078 pane renders a read-only list. These helpers append a form and
   * reuse it for both add and edit, so the pane never has two competing forms. */

  function augmentRulesTab(root) {
    if (!root || $('#u-rule-form', root)) return;
    const form = document.createElement('div');
    form.className = 'settings-add rule-add';
    form.id = 'u-rule-form';
    form.innerHTML = `
      <h3>Add permission rule</h3>
      <div class="form-grid">
        <label class="field"><span>Tool</span><input id="u-rule-tool" placeholder="bash, read, write, *" /></label>
        <label class="field"><span>Action</span>
          <select id="u-rule-action">
            <option value="deny">deny</option>
            <option value="ask">ask</option>
            <option value="allow">allow</option>
          </select>
        </label>
      </div>
      <label class="field"><span>Argument pattern (regex)</span><input id="u-rule-pattern" placeholder="rm\\s+-rf" /></label>
      <label class="field"><span>Note</span><input id="u-rule-note" placeholder="Why this rule exists (optional)" maxlength="200" /></label>
      <div class="form-actions">
        <button type="button" class="primary" id="u-rule-save">Save rule</button>
        <button type="button" class="quiet" id="u-rule-cancel" hidden>Cancel edit</button>
      </div>`;
    root.appendChild(form);

    const heading = $('h3', form);
    const save = $('#u-rule-save', form);
    const cancel = $('#u-rule-cancel', form);
    const tool = $('#u-rule-tool', form);
    const action = $('#u-rule-action', form);
    const pattern = $('#u-rule-pattern', form);
    const note = $('#u-rule-note', form);

    const reset = () => {
      form.dataset.editing = '';
      tool.value = '';
      action.value = 'deny';
      pattern.value = '';
      note.value = '';
      heading.textContent = 'Add permission rule';
      save.textContent = 'Save rule';
      cancel.hidden = true;
    };

    save.addEventListener('click', async () => {
      const res = await safe('F040', 'saveRule', {
        id: form.dataset.editing || undefined,
        tool: tool.value.trim() || '*',
        pattern: pattern.value.trim(),
        action: action.value,
        note: note.value.trim(),
      });
      if (!res || res.status !== 'ok') return toast((res && res.detail) || 'Could not save rule', 'error');
      toast(form.dataset.editing ? 'Rule updated' : 'Rule added');
      await openSettings('rules');
    });
    cancel.addEventListener('click', reset);

    root.addEventListener('click', async (event) => {
      const button = event.target.closest('[data-action="edit-rule"]');
      if (!button) return;
      const res = await safe('F040', 'listRules', {});
      const rule = res && Array.isArray(res.rules) ? res.rules.find((item) => item.id === button.dataset.id) : null;
      if (!rule) return toast('That rule no longer exists', 'error');
      form.dataset.editing = rule.id;
      tool.value = rule.tool || '*';
      action.value = rule.action || 'deny';
      pattern.value = rule.pattern || '';
      note.value = rule.note || '';
      heading.textContent = 'Edit permission rule';
      save.textContent = 'Save changes';
      cancel.hidden = false;
      form.scrollIntoView({ block: 'nearest' });
      tool.focus();
    });
  }

  function augmentHooksTab(root) {
    if (!root || $('#u-hook-form', root)) return;
    const events = ['sessionStart', 'promptSubmit', 'preTool', 'postTool', 'stop', 'notification'];
    const form = document.createElement('div');
    form.className = 'settings-add hook-add';
    form.id = 'u-hook-form';
    form.innerHTML = `
      <h3>Add hook</h3>
      <div class="form-grid">
        <label class="field"><span>Event</span>
          <select id="u-hook-event">${events.map((event) => `<option value="${attr(event)}">${esc(event)}</option>`).join('')}</select>
        </label>
        <label class="field"><span>Tool matcher (regex)</span><input id="u-hook-matcher" placeholder="write, bash, *" /></label>
      </div>
      <label class="field"><span>Command</span><input id="u-hook-command" placeholder="bash script or command that reads JSON on stdin" /></label>
      <label class="field narrow"><span>Timeout (seconds)</span><input id="u-hook-timeout" type="number" min="0.1" max="600" step="0.1" value="10" /></label>
      <div class="form-actions">
        <button type="button" class="primary" id="u-hook-save">Save hook</button>
        <button type="button" class="quiet" id="u-hook-cancel" hidden>Cancel edit</button>
      </div>`;
    root.appendChild(form);

    const heading = $('h3', form);
    const save = $('#u-hook-save', form);
    const cancel = $('#u-hook-cancel', form);
    const event = $('#u-hook-event', form);
    const matcher = $('#u-hook-matcher', form);
    const command = $('#u-hook-command', form);
    const timeout = $('#u-hook-timeout', form);

    const reset = () => {
      form.dataset.editing = '';
      event.value = 'preTool';
      matcher.value = '';
      command.value = '';
      timeout.value = '10';
      heading.textContent = 'Add hook';
      save.textContent = 'Save hook';
      cancel.hidden = true;
    };

    save.addEventListener('click', async () => {
      const timeoutMs = Math.round(Number(timeout.value || 10) * 1000);
      const res = await safe('F047', form.dataset.editing ? 'updateHook' : 'addHook', {
        id: form.dataset.editing || undefined,
        event: event.value,
        matcher: matcher.value.trim(),
        command: command.value.trim(),
        timeoutMs,
      });
      if (!res || res.status !== 'ok') return toast((res && res.detail) || 'Could not save hook', 'error');
      toast(form.dataset.editing ? 'Hook updated' : 'Hook added');
      await openSettings('hooks');
    });
    cancel.addEventListener('click', reset);

    root.addEventListener('click', async (event_) => {
      const button = event_.target.closest('[data-action="edit-hook"]');
      if (!button) return;
      const res = await safe('F047', 'listHooks', {});
      const hooks = res && res.hooks ? res.hooks : {};
      let found = null;
      for (const key of Object.keys(hooks)) {
        found = (hooks[key] || []).find((hook) => hook.id === button.dataset.id);
        if (found) { found = { ...found, event: key }; break; }
      }
      if (!found) return toast('That hook no longer exists', 'error');
      form.dataset.editing = found.id;
      event.value = found.event;
      matcher.value = found.matcher || '';
      command.value = found.command || '';
      timeout.value = String(Math.max(0.1, Number(found.timeoutMs || 10000) / 1000));
      heading.textContent = 'Edit hook';
      save.textContent = 'Save changes';
      cancel.hidden = false;
      form.scrollIntoView({ block: 'nearest' });
      command.focus();
    });
  }

  /* --------------------------------------------------------------- features */

  async function openFeatures() {
    const modal = $('#u-modal');
    const body = $('#u-modal-body');
    if (!modal || !body) return;
    const dialog = $('#u-modal .modal');
    // The settings layout is a fixed-height flex shell; other dialogs must not
    // inherit it after settings has been opened once.
    if (dialog) {
      dialog.classList.remove('settings-modal');
      dialog.removeAttribute('aria-labelledby');
    }
    modal.hidden = false;
    // Coverage is grouped by what the feature does, not by the build stage it
    // shipped in: "Part 2" told a reader nothing about where to look.
    const groups = groupFeatures(state.manifest);
    body.innerHTML = `
      <h2>Feature coverage</h2>
      <p class="muted">${state.loaded} of ${state.manifest.length} feature modules loaded · ${groups.length} areas · ${state.manifest.length} features</p>
      <div class="feature-groups">
        ${groups.map((group) => `<section><h3>${esc(group.label)} <span class="feature-group-count">${group.features.length}</span></h3>${group.features.map((f) => `<div class="feature-row"><span class="feature-check">✓</span><code>${esc(f.id)}</code><span class="feature-name">${esc(f.name)}</span><span class="feature-file">${esc(f.file)}</span></div>`).join('')}</section>`).join('')}
      </div>
      <div class="dialog-actions">
        <button type="button" id="u-run-selfcheck" class="primary">Run self-check</button>
        <span class="muted" id="u-selfcheck-result"></span>
      </div>`;
    $('#u-run-selfcheck').addEventListener('click', async () => {
      const out = $('#u-selfcheck-result');
      const button = $('#u-run-selfcheck');
      button.disabled = true;
      if (out) out.textContent = 'Checking every feature and exported function…';
      const res = await safe('F083', 'selfCheck', {});
      button.disabled = false;
      if (out) {
        out.textContent = res ? `${res.passed}/${res.total} features · ${res.functions ? `${res.functions.passed}/${res.functions.total}` : '?'} functions · ${res.durationMs} ms · ${res.artifacts && res.artifacts.report}` : 'Self-check failed to run';
      }
      if (res) toast(`Self-check: ${res.passed}/${res.total} features · ${res.functions ? `${res.functions.passed}/${res.functions.total} functions` : 'functions checked'}`, res.failed || (res.functions && res.functions.failed) ? 'error' : 'info');
    });
  }

  /* Relative grouping for the coverage dialog. Rules run in order and the
   * first match wins, so broad words (tool, model) are scoped before generic
   * ones (panel, settings). Anything unmatched lands in "Foundations". */
  const FEATURE_GROUP_RULES = [
    { label: 'Engine & prompting', test: /\bagent loop|streaming|system prompt|context|token|cost|retry|backoff|cancel|cli mode|piped|json output|output style|prompt|cache|fast start|parallel|thinking|reasoning/i },
    { label: 'Models & providers', test: /adapter|model picker|keys store|provider|claude code|config file/i },
    { label: 'Tools & workspace', test: /\btool\b|read tool|write tool|edit tool|multiedit|glob|grep|bash|shell|webfetch|websearch|todo|subagent|notebook|ask-question|plan-mode|image read|pdf|mcp|skill|worktree|diagnostic|patch|permission|sandbox|hooks|plugins|file viewer|artifact|git|changes panel|terminal/i },
    { label: 'Chats, projects & sessions', test: /session|chat|project|group|resume|pin|sidebar|slash command|mention|recents|history|incognito|export|checkpoint|agents\.md|memory/i },
    { label: 'Interface & design', test: /\bui\b|window|layout|theme|markdown|prompt box|image paste|tool call cards|todo display|preview|panel|design|welcome|status line|icon|visual|voice|sound|font|responsive/i },
    { label: 'Settings & personalization', test: /settings|keybinding|shortcut|appearance|notification|profile|onboarding|language|localization|theme/i },
    { label: 'Automation & quality', test: /routine|schedule|workflow|sweep|self-check|selfcheck|step log|version|test|coverage|screenshot|comparison/i },
    { label: 'Platform & packaging', test: /installer|shortcut|brand|name and icon|update|web app|mobile|desktop|tray|electron|cli/i },
  ];

  function featureGroupLabel(feature) {
    const haystack = `${feature.id || ''} ${feature.name || ''} ${feature.description || ''}`;
    const match = FEATURE_GROUP_RULES.find((rule) => rule.test.test(haystack));
    return match ? match.label : 'Foundations';
  }

  function groupFeatures(manifest) {
    const order = [...FEATURE_GROUP_RULES.map((rule) => rule.label), 'Foundations'];
    const buckets = new Map(order.map((label) => [label, []]));
    for (const feature of manifest) buckets.get(featureGroupLabel(feature)).push(feature);
    return order
      .map((label) => ({ label, features: buckets.get(label).sort((a, b) => String(a.id).localeCompare(String(b.id))) }))
      .filter((group) => group.features.length);
  }

  /* ------------------------------------------------------------ workspace */

  function currentMainView() {
    return state.view === 'code' ? 'code' : 'chat';
  }

  function customizeOpenFor(view = currentMainView()) {
    return Boolean(state.customizeOpen && state.customizeOpen[view]);
  }

  /* Accordion state is also per view, so collapsing a section in Code does not
   * rearrange the Chat customization page (and the other way round). */
  function customizeCollapsedFor(view = currentMainView()) {
    if (!state.customizeCollapsed || typeof state.customizeCollapsed !== 'object') state.customizeCollapsed = {};
    const seed = state.customizeCollapsed[view];
    if (!seed || typeof seed !== 'object') {
      // Every section starts closed; the accordion keeps the page short and
      // opens only what the person is working on.
      state.customizeCollapsed[view] = { mcp: true, skills: true, plugins: true, commands: true, agents: true };
    }
    return state.customizeCollapsed[view];
  }

  /* Customize is a two-pane screen: a category rail on the left, one detail
   * pane on the right. The active category is remembered per view. */
  const CUSTOMIZE_TABS = ['mcp', 'skills', 'plugins', 'marketplace', 'commands', 'agents'];
  function customizeTabFor(view = currentMainView()) {
    if (!state.customizeTab || typeof state.customizeTab !== 'object') state.customizeTab = {};
    const tab = state.customizeTab[view];
    return CUSTOMIZE_TABS.includes(tab) ? tab : 'mcp';
  }

  /* Customize is an overlay owned by the active chat/code view. Each view keeps
   * its own open/closed state and scroll position, so opening it never replaces
   * the underlying view and switching views does not leak one overlay into the
   * other. */
  function syncCustomizePanel() {
    const panel = $('#u-customize-view');
    if (!panel) return;
    const view = currentMainView();
    const previous = panel.dataset.customizeFor;
    if (previous && previous !== view) state.customizeScroll[previous] = panel.scrollTop || 0;
    // Customize belongs to Chat/Code only. `currentMainView()` reports Routines
    // as "chat", so without this guard leaving Code with Chat's overlay still
    // open made Routines open Customize instead — the click looked random
    // because it depended on hidden per-view state.
    const onMainView = state.view === 'chat' || state.view === 'code';
    const open = onMainView && customizeOpenFor(view);
    setOverlayVisible(panel, open);
    panel.classList.toggle('active', open);
    panel.dataset.customizeFor = view;
    const badge = $('.customize-view-badge', panel);
    if (badge) badge.textContent = view === 'code' ? 'Code' : 'Chat';
    if (open) panel.scrollTop = state.customizeScroll[view] || 0;
    const shell = $('#ultron-shell');
    if (shell) shell.dataset.customize = open ? 'open' : '';
    updateSessionHeading();
  }

  async function openCustomize(options = {}) {
    // Customize overlays the active workspace view. Routines lives in the code
    // sidebar, so opening it there must land on Code — not silently jump to Chat.
    if (state.view === 'routines') switchView('code', { silent: true, push: false });
    else if (!['chat', 'code'].includes(state.view)) switchView('chat', { silent: true, push: false });
    const view = currentMainView();
    state.customizeOpen[view] = true;
    state.artifactLibraryOpen = false;
    state.projectsLibraryOpen = false;
    state.designLibraryOpen = false;
    syncArtifactLibraryPanel();
    syncProjectsLibraryPanel();
    syncDesignLibraryPanel();
    syncCustomizePanel();
    await renderCustomize();
    if (options.section) {
      state.customizeTab = state.customizeTab || {};
      state.customizeTab[view] = options.section;
      await renderCustomize();
    }
  }

  /* True only when the overlay the user can see is Customize. In Routines the
   * per-view flag may still be set for Chat, so checking `customizeOpenFor()`
   * alone made the nav button toggle a hidden panel instead of opening one. */
  function customizeVisible() {
    const panel = $('#u-customize-view');
    return Boolean(panel && !panel.hidden && (state.view === 'chat' || state.view === 'code'));
  }

  function closeCustomize() {
    const view = currentMainView();
    const panel = $('#u-customize-view');
    if (panel) state.customizeScroll[view] = panel.scrollTop || 0;
    state.customizeOpen[view] = false;
    syncCustomizePanel();
  }

  function switchView(view, options = {}) {
    // Kept as a compatibility path for menus, tool windows and old nav entries:
    // asking for Customize opens the overlay instead of changing the view.
    if (view === 'customize') {
      openCustomize({ push: options.push, silent: options.silent });
      return;
    }
    const allowed = ['chat', 'code', 'routines'];
    if (!allowed.includes(view)) view = 'chat';
    const changing = view !== state.view;
    // A running turn owns the active transcript; swapping surfaces underneath it
    // would mix the two histories. Ask the user to stop first.
    if (changing && state.running && !options.silent && !options.force) {
      toast('Stop the current turn before switching views', 'error');
      return;
    }
    if (changing && (state.view === 'chat' || state.view === 'code') && state.sessionId && state.sessionView === state.view) {
      state.viewSessions[state.view] = state.sessionId;
      persistViewSessions();
    }
    state.view = view;
    const shell = $('#ultron-shell');
    if (shell) {
      shell.dataset.view = view;
      // The side panel has two layouts: the assistant panel for chat view and
      // the agent panel for code/routines.
      shell.dataset.sidebar = view === 'chat' ? 'chat' : 'code';
    }

    const chatActive = view === 'chat' || view === 'code';
    const chatPanel = $('#u-chat-view');
    if (chatPanel) {
      chatPanel.hidden = !chatActive;
      chatPanel.classList.toggle('active', chatActive);
    }
    const routinesPanel = $('#u-routines-view');
    if (routinesPanel) {
      routinesPanel.hidden = view !== 'routines';
      routinesPanel.classList.toggle('active', view === 'routines');
    }
    // Terminal is Code-only, so its top-bar control follows the surface and an
    // open shell is closed when Chat takes over.
    const terminalToggle = $('#u-terminal-toggle');
    if (terminalToggle) terminalToggle.hidden = view === 'chat';
    if (view === 'chat' && state.terminal.open) closeTerminal();
    applyLanguage();
    syncCustomizePanel();
    syncArtifactLibraryPanel();
    syncProjectsLibraryPanel();
    syncDesignLibraryPanel();
    // Each view's overlay is rendered from that view's own accordion state.
    if (chatActive && customizeOpenFor(view)) renderCustomize();

    for (const id of ['u-view-chat', 'u-view-chat-top']) {
      const button = document.getElementById(id);
      if (button) {
        button.classList.toggle('active', view === 'chat');
        button.setAttribute('aria-selected', String(view === 'chat'));
      }
    }
    // Routines opens from the code sidebar, so Code stays the indicated view
    // instead of leaving both segments unhighlighted.
    const codeIndicated = view === 'code' || view === 'routines';
    for (const id of ['u-view-code', 'u-view-code-top']) {
      const button = document.getElementById(id);
      if (button) {
        button.classList.toggle('active', codeIndicated);
        button.setAttribute('aria-selected', String(codeIndicated));
      }
    }

    if (view === 'routines') {
      renderRoutines();
      updateSessionHeading();
      updateRepoHeader();
      if (options.push !== false && !options.silent) pushNav({ view, sessionId: state.sessionId });
      return;
    }

    updateSessionHeading();
    updateRepoHeader();
    syncWelcomeSurface();
    if (options.skipRestore) {
      if (options.push !== false && !options.silent) pushNav({ view, sessionId: state.sessionId });
      return;
    }
    // Restore this surface's own session after the DOM is in place. The token
    // prevents a slow load from overwriting a newer tab switch.
    const token = ++state.viewRestoreToken;
    setTimeout(() => {
      if (state.view !== view || token !== state.viewRestoreToken) return;
      restoreViewSession(view, { ...options, token }).catch((error) => {
        toast(`Could not open the ${view === 'code' ? 'Code' : 'Chat'} session: ${error.message}`, 'error');
      });
    }, 0);
  }

  function applyLayout(mode, options = {}) {
    const modes = ['sidebar', 'topbar', 'inbox', 'focus'];
    if (!modes.includes(mode)) mode = 'sidebar';
    state.appearance.layout = mode;
    const shell = $('#ultron-shell');
    if (!shell) return;
    shell.dataset.layout = mode;
    const topViews = $('#u-topbar-views');
    if (topViews) topViews.hidden = !(mode === 'topbar' || mode === 'focus');
    const narrow = window.innerWidth <= 760;
    if (mode === 'topbar' || mode === 'focus') setSidebar(false);
    else setSidebar(!narrow);
    if (mode === 'focus') closePanel();
    else if (mode === 'inbox') openPanel('inbox');
    else if (options.initial) {
      if (window.innerWidth >= 1360) openPanel('artifacts');
      else closePanel();
    }
  }

  function updateRepoHeader() {
    const path = $('#u-repo-path');
    if (path) path.textContent = state.root || 'workspace';
    const branchText = ($('#u-branch') || {}).textContent || '';
    const branch = $('#u-repo-branch');
    if (branch) branch.textContent = branchText ? `git: ${branchText}` : 'no branch';
    const model = $('#u-repo-model');
    if (model) model.textContent = modelDisplay(state.model);
    syncComposerMeta();
  }

  /* Capitalise a mode/agent name for the composer controls ("build" → "Build"). */
  function cap(text) {
    const s = String(text == null ? '' : text);
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  }

  /* Human label for a model id: "provider / Model Name" unless the catalogue
   * label already names the provider. */
  function modelDisplay(id) {
    const list = state.modelOptions || [];
    const found = list.find((m) => m && m.id === id);
    if (!found) return String(id || '');
    const label = String(found.label || found.id || id);
    const providerName = found.providerName || (found.provider && found.provider !== 'local' ? String(found.provider) : '');
    if (!providerName) return label;
    // Custom providers label their models "<model> (<provider>)": show the
    // reference "provider / model" instead of repeating the provider name.
    let name = label;
    const suffix = ` (${providerName})`;
    if (name.endsWith(suffix)) name = name.slice(0, -suffix.length);
    if (name.toLowerCase().includes(providerName.toLowerCase())) return label;
    return `${providerName} / ${name}`;
  }

  /* Just the model's friendly name, without the leading provider prefix. The
   * opencode-style "Switched to …" divider reads better without it. */
  function modelShortName(id) {
    const full = modelDisplay(id);
    const sep = full.indexOf(' / ');
    return sep > 0 ? full.slice(sep + 3) : full;
  }

  /* Keep the composer's model chip label in step with state. */
  function syncComposerMeta() {
    const meta = $('#u-composer-model');
    if (meta) meta.textContent = modelDisplay(state.model);
  }

  function pushNav(entry) {
    const current = state.nav[state.navIndex];
    if (current && current.view === entry.view && current.sessionId === entry.sessionId) return;
    state.nav = state.nav.slice(0, state.navIndex + 1);
    state.nav.push({ view: entry.view, sessionId: entry.sessionId || null });
    if (state.nav.length > 40) state.nav.shift();
    state.navIndex = state.nav.length - 1;
    updateNavButtons();
  }

  function updateNavButtons() {
    const back = $('#u-nav-back');
    const forward = $('#u-nav-forward');
    if (back) {
      back.disabled = state.navIndex <= 0;
      back.classList.toggle('disabled', back.disabled);
    }
    if (forward) {
      forward.disabled = state.navIndex >= state.nav.length - 1;
      forward.classList.toggle('disabled', forward.disabled);
    }
  }

  async function navGo(delta) {
    const next = state.navIndex + delta;
    if (next < 0 || next >= state.nav.length) return;
    state.navIndex = next;
    const entry = state.nav[next];
    if (entry.sessionId && entry.sessionId !== state.sessionId) await loadSession(entry.sessionId);
    switchView(entry.view, { push: false, silent: true, skipRestore: Boolean(entry.sessionId) });
    state.navIndex = next;
    updateNavButtons();
  }

  /* --------------------------------------------------------------- routines
   * A routine is a saved prompt. It runs on demand, or on a cadence (hourly →
   * yearly): the renderer checks due routines while the app is open and runs
   * each one in a fresh session. Runs missed while Ultron was closed are
   * skipped and roll forward to the next occurrence, so launching the app never
   * spends tokens behind the user's back. */

  const ROUTINE_REPEATS = [
    ['none', 'ui.routinesOnDemand', 'On demand'],
    ['hourly', 'ui.repeatHourly', 'Hourly'],
    ['daily', 'ui.repeatDaily', 'Every day'],
    ['weekdays', 'ui.repeatWeekdays', 'Weekdays (Mon–Fri)'],
    ['weekly', 'ui.repeatWeekly', 'Every week'],
    ['monthly', 'ui.repeatMonthly', 'Every month'],
    ['yearly', 'ui.repeatYearly', 'Every year'],
  ];
  const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  /* Weekday and month pickers follow the interface language. Intl is used so
     the names stay correct without a second dictionary. */
  function localizedName(kind, index) {
    const names = kind === 'month' ? MONTH_NAMES : WEEKDAY_NAMES;
    const safe = clampInt(index, 0, names.length - 1, 0);
    try {
      const options = kind === 'month' ? { month: 'long' } : { weekday: 'long' };
      const utc = kind === 'month' ? Date.UTC(2021, safe, 1) : Date.UTC(2021, 7, 1 + safe);
      return new Intl.DateTimeFormat(document.documentElement.lang || undefined, { ...options, timeZone: 'UTC' }).format(new Date(utc));
    } catch {
      return names[safe];
    }
  }

  function routineRepeat(routine) {
    const value = String((routine && routine.repeat) || 'none');
    return ROUTINE_REPEATS.some(([key]) => key === value) ? value : 'none';
  }

  function clampInt(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.trunc(number)));
  }

  function ordinal(value) {
    const n = Number(value) || 1;
    const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
    return `${n}${suffix}`;
  }

  /* Time of day for a routine. Older routines only had a date/ISO or a label,
   * so both are used as fallbacks before the 09:00 default. */
  function routineTime(routine) {
    const direct = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String((routine && routine.time) || ''));
    if (direct) return { hours: Number(direct[1]), minutes: Number(direct[2]) };
    const label = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(String((routine && routine.schedule) || ''));
    if (label) return { hours: Number(label[1]), minutes: Number(label[2]) };
    if (routine && routine.scheduledAt) {
      const when = new Date(routine.scheduledAt);
      if (!Number.isNaN(when.getTime())) return { hours: when.getHours(), minutes: when.getMinutes() };
    }
    return { hours: 9, minutes: 0 };
  }

  /* Next occurrence strictly after `from` (never returns a past date). */
  function routineNextRun(routine, from = new Date()) {
    const repeat = routineRepeat(routine);
    const now = new Date(from.getTime());
    if (repeat === 'none') {
      const once = routine && routine.scheduledAt ? new Date(routine.scheduledAt) : null;
      return once && !Number.isNaN(once.getTime()) ? once : null;
    }
    const { hours, minutes } = routineTime(routine);
    const next = new Date(now.getTime());
    if (repeat === 'hourly') {
      next.setSeconds(0, 0);
      next.setMinutes(minutes, 0, 0);
      if (next.getTime() <= now.getTime()) next.setHours(next.getHours() + 1);
      return next;
    }
    next.setSeconds(0, 0);
    next.setHours(hours, minutes, 0, 0);
    if (repeat === 'daily') {
      if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
      return next;
    }
    if (repeat === 'weekdays') {
      if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
      while (next.getDay() === 0 || next.getDay() === 6) next.setDate(next.getDate() + 1);
      return next;
    }
    if (repeat === 'weekly') {
      const target = clampInt(routine.weekday, 0, 6, 1);
      let delta = (target - next.getDay() + 7) % 7;
      if (delta === 0 && next.getTime() <= now.getTime()) delta = 7;
      next.setDate(next.getDate() + delta);
      return next;
    }
    const day = clampInt(routine.monthday, 1, 31, 1);
    const build = (year, month) => {
      // JS rolls 31 February into March; clamp to that month's last day.
      const last = new Date(year, month + 1, 0).getDate();
      return new Date(year, month, Math.min(day, last), hours, minutes, 0, 0);
    };
    if (repeat === 'monthly') {
      let candidate = build(now.getFullYear(), now.getMonth());
      if (candidate.getTime() <= now.getTime()) candidate = build(now.getFullYear(), now.getMonth() + 1);
      return candidate;
    }
    if (repeat === 'yearly') {
      const month = clampInt(routine.month, 1, 12, 1) - 1;
      const buildYear = (year) => {
        const last = new Date(year, month + 1, 0).getDate();
        return new Date(year, month, Math.min(day, last), hours, minutes, 0, 0);
      };
      let candidate = buildYear(now.getFullYear());
      if (candidate.getTime() <= now.getTime()) candidate = buildYear(now.getFullYear() + 1);
      return candidate;
    }
    return null;
  }

  function routineCadenceLabel(routine) {
    const repeat = routineRepeat(routine);
    if (repeat === 'none') {
      // Recompute from the stored instant so a one-off chip follows the current
      // interface language. Older records only carry a frozen free-text label,
      // so fall back to it (then to "On demand") when there is no instant.
      if (routine && routine.scheduledAt) {
        const label = scheduleLabel(routine.scheduledAt);
        if (label) return label;
      }
      return routine.schedule || tr('ui.routinesOnDemand', 'On demand');
    }
    const { hours, minutes } = routineTime(routine);
    const clock = `${pad2(hours)}:${pad2(minutes)}`;
    const lang = document.documentElement.lang || 'en';
    const dayNum = lang.startsWith('en') ? ordinal(clampInt(routine.monthday, 1, 31, 1)) : String(clampInt(routine.monthday, 1, 31, 1));
    if (repeat === 'hourly') return tr('ui.cadenceHourly', 'Every hour at :{mm}', { mm: pad2(minutes) });
    if (repeat === 'daily') return tr('ui.cadenceDaily', 'Every day at {time}', { time: clock });
    if (repeat === 'weekdays') return tr('ui.cadenceWeekdays', 'Weekdays at {time}', { time: clock });
    if (repeat === 'weekly') return tr('ui.cadenceWeekly', 'Every {day} at {time}', { day: localizedName('weekday', clampInt(routine.weekday, 0, 6, 1)), time: clock });
    if (repeat === 'monthly') return tr('ui.cadenceMonthly', 'Monthly on the {n} at {time}', { n: dayNum, time: clock });
    return tr('ui.cadenceYearly', 'Every year on {n} {month} at {time}', { n: dayNum, month: localizedName('month', clampInt(routine.month, 1, 12, 1) - 1), time: clock });
  }

  /* Compact absolute time for the row meta ("14:05", "Mon 09:00"). */
  function routineWhenLabel(date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
    const today = new Date();
    const sameDay = date.toDateString() === today.toDateString();
    try {
      return sameDay
        ? date.toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit', hour12: false })
        : date.toLocaleString(appLocale(), { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
    } catch {
      return date.toISOString().slice(0, 16).replace('T', ' ');
    }
  }

  /* The status chips shown along the bottom of a routine card. Each is its own
   * pill so a long "next run" label wraps inside the card instead of pushing
   * the row wide. */
  function routineChips(routine) {
    const paused = routine.enabled === false;
    const chips = [{
      text: paused ? tr('ui.pausedLabel', 'Paused') : tr('ui.activeLabel', 'Active'),
      cls: paused ? 'off' : 'on',
    }];
    const cadence = routineCadenceLabel(routine);
    if (cadence) chips.push({ text: cadence });
    if (!paused && routineRepeat(routine) !== 'none') {
      const next = routine.nextRun ? new Date(routine.nextRun) : routineNextRun(routine);
      const when = routineWhenLabel(next);
      if (when) chips.push({ text: tr('ui.nextRunLabel', 'next {when}', { when }) });
    }
    if (routine.lastRun) {
      const last = new Date(routine.lastRun);
      if (!Number.isNaN(last.getTime())) chips.push({ text: tr('ui.lastRunLabel', 'last run {when}', { when: routineWhenLabel(last) }) });
    }
    if (routine.missed) chips.push({ text: tr('ui.missedLabel', '{n} missed', { n: routine.missed }), cls: 'off' });
    return chips;
  }

  function routineMeta(routine) {
    return routineChips(routine).map((chip) => chip.text).join(' · ');
  }

  function renderRoutines() {
    const host = $('#u-routines-body');
    const count = $('#u-routines-count');
    if (count) {
      count.hidden = state.routines.length === 0;
      count.textContent = String(state.routines.length);
    }
    if (!host) return;
    const selected = routineSelected();
    const selectedSet = new Set(selected);
    const allSelected = state.routines.length > 0 && selected.length === state.routines.length;
    const clock = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9 2h6"/></svg>';
    const rows = state.routines.map((routine) => {
      const paused = routine.enabled === false;
      const chips = routineChips(routine).map((chip) => `<span class="cc-badge${chip.cls ? ` ${chip.cls}` : ''}">${esc(chip.text)}</span>`).join('');
      const toggleLabel = paused ? tr('ui.resumeRoutine', 'Resume routine') : tr('ui.pauseRoutine', 'Pause routine');
      return `<div class="cc-card has-check routine-card${paused ? ' is-paused' : ''}${selectedSet.has(routine.id) ? ' selected' : ''}" data-routine-row="${attr(routine.id)}">
      <label class="cc-card-check" title="${attr(tr('ui.selectRoutine', 'Select {name}', { name: routine.name }))}">
        <input type="checkbox" data-routine-select="${attr(routine.id)}"${selectedSet.has(routine.id) ? ' checked' : ''} aria-label="${attr(tr('ui.selectRoutine', 'Select {name}', { name: routine.name }))}" />
      </label>
      <span class="cc-card-actions">
        <button type="button" data-routine-toggle="${attr(routine.id)}" title="${attr(toggleLabel)}" aria-label="${attr(toggleLabel)}">${paused ? PLAY_SVG : PAUSE_SVG}</button>
        <button type="button" data-routine-edit="${attr(routine.id)}" title="${attr(tr('ui.editRoutine', 'Edit routine'))}" aria-label="${attr(tr('ui.editRoutine', 'Edit routine'))}">${PENCIL_SVG}</button>
        <button type="button" class="danger" data-routine-delete="${attr(routine.id)}" title="${attr(tr('ui.deleteRoutine', 'Delete routine'))}" aria-label="${attr(tr('ui.deleteRoutine', 'Delete routine'))}">${artifactIcon('trash')}</button>
      </span>
      <div class="cc-card-top">
        <span class="cc-tile${paused ? ' is-paused' : ''}">${clock}</span>
        <span class="cc-card-name">${esc(routine.name)}</span>
      </div>
      ${routine.prompt ? `<div class="cc-card-prompt">${esc(routine.prompt)}</div>` : ''}
      <div class="cc-card-foot cc-card-foot-actions">
        <span class="cc-card-tags">${chips}</span>
        <button type="button" class="primary routine-run" data-routine-run="${attr(routine.id)}">${esc(tr('ui.runNow', 'Run now'))}</button>
      </div>
    </div>`;
    }).join('');
    host.innerHTML = `
      <header class="cc-head">
        <div class="cc-head-copy">
          <h2 class="cc-title">Routines</h2>
          <p class="cc-sub">Save recurring prompts and repository checks. A routine opens a fresh session and sends its prompt — on demand, or on a schedule while Ultron is open.</p>
        </div>
        <div class="cc-toolbar">
          <button type="button" class="primary" data-routine-new="1">+ New routine</button>
          <button type="button" data-routine-new-chat="1">Start empty session</button>
        </div>
      </header>
      ${state.routines.length ? `<div class="artifacts-lib-toolbar">
        <label class="artifact-lib-selectall"><input type="checkbox" id="u-routine-select-all"${allSelected ? ' checked' : ''} /> Select all</label>
        <span class="muted routine-selection-count">${selected.length ? esc(tr('ui.selectedCount', '{n} selected', { n: selected.length })) : esc(tr('ui.selectRoutinesHint', 'Select routines to delete several at once'))}</span>
        <div class="artifacts-lib-toolbar-actions">
          <button type="button" class="danger" data-routine-delete-selected="1"${selected.length ? '' : ' disabled'}>${esc(tr('ui.deleteSelected', 'Delete selected'))} (${selected.length})</button>
        </div>
      </div>` : ''}
      ${rows ? `<div class="cc-grid">${rows}</div>` : `<div class="cc-grid">
        <button type="button" class="cc-new" data-routine-new="1"><span class="cc-new-plus">+</span><span>New routine</span></button>
        <div class="cc-empty">
          <span class="cc-empty-icon">${clock}</span>
          <strong>No routines yet</strong>
          <span>Create one for a daily lint audit, a weekly PR summary or a release checklist.</span>
        </div>
      </div>`}`;
    host.onclick = async (event) => {
      const selectBox = event.target.closest('[data-routine-select]');
      if (selectBox) {
        toggleRoutineSelection(selectBox.dataset.routineSelect, selectBox.checked);
        renderRoutines();
        return;
      }
      if (event.target.id === 'u-routine-select-all') {
        state.routineSelection = event.target.checked ? state.routines.map((routine) => routine.id) : [];
        renderRoutines();
        return;
      }
      const button = event.target.closest('button');
      if (!button) return;
      if (button.dataset.routineNew) return routineDialog();
      if (button.dataset.routineNewChat) { await newSession(); return; }
      if (button.dataset.routineRun) return runRoutine(button.dataset.routineRun);
      if (button.dataset.routineToggle) {
        const routine = state.routines.find((entry) => entry.id === button.dataset.routineToggle);
        if (!routine) return;
        routine.enabled = routine.enabled === false;
        // Resuming rolls the schedule forward instead of firing a backlog.
        if (routine.enabled && routineRepeat(routine) !== 'none') {
          const next = routineNextRun(routine, new Date());
          routine.nextRun = next ? next.toISOString() : null;
          routine.schedule = routineCadenceLabel(routine);
        }
        await persistSetting('routines', state.routines);
        renderRoutines();
        toast(routine.enabled === false ? 'Routine paused' : 'Routine resumed');
        return;
      }
      if (button.dataset.routineEdit) return routineDialog(button.dataset.routineEdit);
      if (button.dataset.routineDelete) {
        state.routines = state.routines.filter((entry) => entry.id !== button.dataset.routineDelete);
        toggleRoutineSelection(button.dataset.routineDelete, false);
        await persistSetting('routines', state.routines);
        renderRoutines();
        toast('Routine deleted');
        return;
      }
      if (button.dataset.routineDeleteSelected) return confirmDeleteRoutines(routineSelected());
    };
  }

  /* Selection lives only for this screen; deleted ids are pruned on render so a
   * stale checkbox can never delete a routine that no longer exists. */
  function routineSelected() {
    if (!Array.isArray(state.routineSelection)) state.routineSelection = [];
    const ids = new Set(state.routines.map((routine) => routine.id));
    state.routineSelection = state.routineSelection.filter((id) => ids.has(id));
    return state.routineSelection;
  }

  function toggleRoutineSelection(id, selected) {
    if (!id) return;
    const current = new Set(routineSelected());
    if (selected) current.add(id);
    else current.delete(id);
    state.routineSelection = [...current];
  }

  function confirmDeleteRoutines(ids) {
    const targets = (ids && ids.length ? ids : routineSelected())
      .map((id) => state.routines.find((routine) => routine.id === id))
      .filter(Boolean);
    if (!targets.length) return toast('Select at least one routine', 'error');
    const names = targets.slice(0, 4).map((routine) => `“${routine.name}”`).join(', ');
    const more = targets.length > 4 ? ` and ${targets.length - 4} more` : '';
    showDialog(
      `<h2>Delete ${targets.length} routine${targets.length === 1 ? '' : 's'}?</h2>
       <p class="muted">${esc(names)}${esc(more)} will be removed. This cannot be undone.</p>
       <div class="dialog-actions"><button type="button" class="danger" data-dialog="delete">Delete ${targets.length === 1 ? 'routine' : `${targets.length} routines`}</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'delete') return hideDialog(false);
        const removing = new Set(targets.map((routine) => routine.id));
        state.routines = state.routines.filter((routine) => !removing.has(routine.id));
        state.routineSelection = routineSelected().filter((id) => !removing.has(id));
        await persistSetting('routines', state.routines);
        hideDialog(false);
        renderRoutines();
        toast(`${removing.size} routine${removing.size === 1 ? '' : 's'} deleted`);
      }
    );
  }

  /* ------------------------------------------------------------ routines: schedule */

  let routineTimer = null;

  function ensureRoutineScheduler() {
    if (routineTimer !== null) return;
    routineTimer = setInterval(() => { tickRoutines().catch(() => {}); }, 15000);
    setTimeout(() => { tickRoutines().catch(() => {}); }, 5000);
  }

  function routineDue(routine, now = Date.now()) {
    if (!routine || routine.enabled === false) return false;
    if (routineRepeat(routine) === 'none') return false;
    const at = routine.nextRun ? Date.parse(routine.nextRun) : NaN;
    return Number.isFinite(at) && at <= now;
  }

  /* Fill in missing cadence state and roll overdue runs forward. Called after
   * boot so a routine that came due while the app was closed is not fired at
   * launch (and does not pile up a backlog). */
  async function normalizeRoutines() {
    let changed = false;
    const now = Date.now();
    for (const routine of state.routines) {
      const repeat = routineRepeat(routine);
      const label = routineCadenceLabel(routine);
      if (routine.schedule !== label) { routine.schedule = label; changed = true; }
      if (repeat === 'none') {
        if (routine.nextRun) { delete routine.nextRun; changed = true; }
        continue;
      }
      const at = routine.nextRun ? Date.parse(routine.nextRun) : NaN;
      if (!Number.isFinite(at) || at <= now) {
        const next = routineNextRun(routine, new Date(now));
        routine.nextRun = next ? next.toISOString() : null;
        changed = true;
        if (Number.isFinite(at)) {
          routine.missed = (routine.missed || 0) + 1;
          changed = true;
        }
      }
    }
    if (changed) await persistSetting('routines', state.routines);
  }

  async function tickRoutines() {
    if (!state.booted || state.running) return;
    // A modal (approval, settings dialog, routine editor) owns the screen;
    // starting a session underneath it would be confusing.
    if (dialog && !dialog.hidden) return;
    const now = Date.now();
    const due = state.routines.filter((routine) => routineDue(routine, now));
    if (!due.length) return;

    // Never discard an unsent draft: wait until the composer is clear. Tell the
    // user once per day per routine so a stuck composer is not silent.
    const input = composerInput();
    const blocked = Boolean((input && input.value.trim()) || state.attachments.length);
    if (blocked) {
      const today = new Date().toDateString();
      let changed = false;
      for (const routine of due) {
        if (routine.deferredFor === today) continue;
        routine.deferredFor = today;
        changed = true;
        showAlert({
          kind: 'info',
          title: `Routine “${routine.name}” is due`,
          body: 'Clear the composer (or send the draft) and it will start on the next check. You can also run it now from Routines.',
          timeout: 12000,
        });
      }
      if (changed) await persistSetting('routines', state.routines);
      return;
    }

    for (const routine of due) {
      delete routine.deferredFor;
      await persistSetting('routines', state.routines);
      await runRoutine(routine.id, { scheduled: true });
      if (state.view === 'routines') renderRoutines();
    }
  }

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function dateInputValue(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  function timeInputValue(date) {
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }

  /* One-off routines store an ISO `scheduledAt` plus a human label in
   * `schedule`. Older routines only have a free-text label, so pull a HH:MM out
   * of it and keep the date field on tomorrow by default. */
  function routineWhen(routine) {
    const fallback = new Date();
    fallback.setDate(fallback.getDate() + 1);
    fallback.setHours(9, 0, 0, 0);
    if (routine && routine.scheduledAt) {
      const when = new Date(routine.scheduledAt);
      if (!Number.isNaN(when.getTime())) return { date: dateInputValue(when), time: timeInputValue(when) };
    }
    const time = routineTime(routine);
    fallback.setHours(time.hours, time.minutes, 0, 0);
    return { date: dateInputValue(fallback), time: timeInputValue(fallback) };
  }

  function scheduleLabel(iso) {
    const when = new Date(iso);
    if (Number.isNaN(when.getTime())) return '';
    try {
      return when.toLocaleString(appLocale(), {
        weekday: 'short', day: '2-digit', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit',
      });
    } catch {
      return when.toISOString().slice(0, 16).replace('T', ' ');
    }
  }

  function routineDialog(id) {
    const routine = state.routines.find((entry) => entry.id === id) || { name: '', prompt: '' };
    const when = routineWhen(routine);
    const repeat = routineRepeat(routine);
    const time = routineTime(routine);
    const weekday = clampInt(routine.weekday, 0, 6, 1);
    const monthday = clampInt(routine.monthday, 1, 31, 1);
    const month = clampInt(routine.month, 1, 12, 1);
    const repeatOptions = ROUTINE_REPEATS
      .map(([value, key, label]) => `<option value="${value}"${value === repeat ? ' selected' : ''}>${esc(tr(key, label))}</option>`)
      .join('');
    const weekdayOptions = WEEKDAY_NAMES
      .map((label, index) => `<option value="${index}"${index === weekday ? ' selected' : ''}>${esc(localizedName('weekday', index))}</option>`)
      .join('');
    const monthOptions = MONTH_NAMES
      .map((label, index) => `<option value="${index + 1}"${index + 1 === month ? ' selected' : ''}>${esc(localizedName('month', index))}</option>`)
      .join('');

    showDialog(
      `<h2>${esc(id ? tr('ui.editRoutineTitle', 'Edit routine') : tr('ui.newRoutineTitle', 'New routine'))}</h2>
       <label class="field"><span>Name</span><input id="u-routine-name" value="${attr(routine.name)}" placeholder="${attr(tr('ui.placeholderRoutineName', 'Daily lint audit'))}" /></label>
       <label class="field"><span>Repeat</span>
         <select id="u-routine-repeat">${repeatOptions}</select>
       </label>
       <div class="routine-when" id="u-routine-weekday-field" hidden>
         <label class="field"><span>Day of week</span><select id="u-routine-weekday">${weekdayOptions}</select></label>
       </div>
       <div class="routine-when" id="u-routine-month-field" hidden>
         <label class="field"><span>Month</span><select id="u-routine-month">${monthOptions}</select></label>
       </div>
       <div class="routine-when">
         <label class="field" id="u-routine-date-field"><span>Date (once)</span><input id="u-routine-date" type="date" value="${attr(when.date)}" aria-label="Routine date" /></label>
         <label class="field" id="u-routine-monthday-field" hidden><span>Day of month</span><input id="u-routine-monthday" type="number" min="1" max="31" value="${monthday}" aria-label="Day of month" /></label>
         <label class="field"><span>Time</span><input id="u-routine-time" type="time" value="${attr(when.time)}" aria-label="Routine time" /></label>
       </div>
       <label class="field"><span>Prompt</span><textarea id="u-routine-prompt" rows="4" placeholder="${attr(tr('ui.placeholderRoutinePrompt', 'Run the test suite and summarise failures.'))}">${esc(routine.prompt || '')}</textarea></label>
       <p class="muted" id="u-routine-hint">Scheduled routines run while Ultron is open. A run missed while the app was closed rolls forward to the next occurrence.</p>
       <div class="dialog-actions"><button type="button" class="primary" data-dialog="save">Save routine</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'save') return hideDialog(false);
        const value = (selector) => (($(selector) || {}).value || '').trim();
        const name = value('#u-routine-name');
        const prompt = value('#u-routine-prompt');
        const chosenRepeat = value('#u-routine-repeat') || 'none';
        const chosenTime = value('#u-routine-time') || '09:00';
        const date = value('#u-routine-date');
        const weekdayValue = clampInt(value('#u-routine-weekday'), 0, 6, 1);
        const monthdayValue = clampInt(value('#u-routine-monthday'), 1, 31, 1);
        const monthValue = clampInt(value('#u-routine-month'), 1, 12, 1);
        if (!name || !prompt) return toast('Name and prompt are required', 'error');
        if (!/^([01]?\d|2[0-3]):([0-5]\d)$/.test(chosenTime)) return toast('Choose a valid time', 'error');

        const draft = {
          ...routine,
          repeat: chosenRepeat,
          time: chosenTime,
          weekday: weekdayValue,
          monthday: monthdayValue,
          month: monthValue,
        };
        let scheduledAt = routine.scheduledAt || null;
        let schedule = routine.schedule || '';
        let nextRun = null;
        if (chosenRepeat === 'none') {
          if (date) {
            const picked = new Date(`${date}T${chosenTime}`);
            if (Number.isNaN(picked.getTime())) return toast('Choose a valid date and time', 'error');
            scheduledAt = picked.toISOString();
            schedule = scheduleLabel(scheduledAt);
          }
        } else {
          // A cadence replaces the one-off date entirely.
          scheduledAt = null;
          schedule = routineCadenceLabel(draft);
          const next = routineNextRun(draft, new Date());
          nextRun = next ? next.toISOString() : null;
        }
        delete draft.scheduledAt;
        delete draft.nextRun;
        delete draft.schedule;
        Object.assign(draft, {
          name: name.slice(0, 80),
          prompt,
          scheduledAt,
          schedule,
          nextRun,
          missed: 0,
          deferredFor: undefined,
          enabled: draft.enabled !== false,
          lastRun: draft.lastRun || null,
        });
        if (id) {
          const existing = state.routines.find((entry) => entry.id === id);
          Object.assign(existing, draft);
        } else {
          state.routines.push({ ...draft, id: `routine-${Date.now()}` });
        }
        await persistSetting('routines', state.routines);
        hideDialog(false);
        renderRoutines();
        toast(id ? tr('ui.routineUpdated', 'Routine updated') : tr('ui.routineSaved', 'Routine saved'));
        if (chosenRepeat !== 'none' && nextRun) toast(tr('ui.nextRunToast', 'Next run {when}', { when: routineWhenLabel(new Date(nextRun)) }));
      }
    );

    const repeatSelect = $('#u-routine-repeat');
    if (repeatSelect) repeatSelect.addEventListener('change', applyRoutineRepeatFields);
    applyRoutineRepeatFields();
  }

  function applyRoutineRepeatFields() {
    const repeat = (($('#u-routine-repeat') || {}).value) || 'none';
    const showField = (selector, visible) => {
      const field = $(selector);
      if (field) field.hidden = !visible;
    };
    showField('#u-routine-date-field', repeat === 'none');
    showField('#u-routine-weekday-field', repeat === 'weekly');
    showField('#u-routine-monthday-field', repeat === 'monthly' || repeat === 'yearly');
    showField('#u-routine-month-field', repeat === 'yearly');
    const hint = $('#u-routine-hint');
    if (hint) {
      hint.textContent = repeat === 'none'
        ? tr('ui.routineHintOnDemand', 'On-demand routines only run when you press Run now.')
        : repeat === 'hourly'
          ? tr('ui.routineHintHourly', 'Runs every hour at the minute shown above, while Ultron is open.')
          : tr('ui.routineHintScheduled', 'Scheduled routines run while Ultron is open. A run missed while the app was closed rolls forward to the next occurrence.');
    }
  }

  async function runRoutine(id, options = {}) {
    const routine = state.routines.find((entry) => entry.id === id);
    if (!routine) return;
    await newSession({ silent: true, view: 'chat' });
    switchView('chat');
    const input = composerInput();
    if (input) {
      input.value = routine.prompt;
      autosize(input);
      input.focus();
    }
    routine.lastRun = new Date().toISOString();
    routine.missed = 0;
    if (routineRepeat(routine) !== 'none') {
      const next = routineNextRun(routine, new Date());
      routine.nextRun = next ? next.toISOString() : null;
      routine.schedule = routineCadenceLabel(routine);
    }
    await persistSetting('routines', state.routines);
    if (options.scheduled) {
      toast(tr('ui.routineRunning', 'Routine running: {name}', { name: routine.name }));
      showAlert({ kind: 'info', title: `Routine started: ${routine.name}`, body: routine.prompt.slice(0, 200), timeout: 8000 });
    }
    if (input && input.value.trim()) await submitPrompt();
  }

  /* -------------------------------------------------------------- customize */

  async function renderCustomize() {
    const host = $('#u-customize-body');
    if (!host) return;
    const panel = $('#u-customize-view');
    const scrollTop = panel ? panel.scrollTop : 0;
    host.innerHTML = '<div class="panel-empty">Loading customization…</div>';
    const [mcp, skills, plugins, commands, agents, pluginPresets, skillPresets, markets, builtinSkill] = await Promise.all([
      safe('F048', 'listMcp', {}),
      safe('F045', 'loadSkills', {}),
      safe('F049', 'listPlugins', {}),
      safe('F044', 'loadCommands', {}),
      safe('F065', 'listAgents', {}),
      safe('F049', 'listPresets', {}),
      safe('F045', 'listSkillPresets', {}),
      safe('F102', 'listMarketplaces', {}),
      safe('F103', 'defaultSkill', {}),
    ]);
    const servers = (mcp && mcp.servers) || [];
    const skillList = (skills && skills.skills) || [];
    const defaultSkillCard = (builtinSkill && builtinSkill.skill) || null;
    const pluginList = (plugins && plugins.plugins) || [];
    const commandList = (commands && commands.commands) || [];
    const agentList = (agents && agents.agents) || [];
    const pluginPresetList = (pluginPresets && pluginPresets.presets) || [];
    const skillPresetList = (skillPresets && skillPresets.presets) || [];
    const marketplaceList = (markets && markets.marketplaces) || [];
    const gitReady = !(pluginPresets && pluginPresets.git === false) && !(markets && markets.git === false);

    /* Customize mirrors the Projects/Artifacts windows: a header, a search
     * toolbar, a category chip row, and a card grid for the active category. */
    const activeTab = customizeTabFor();
    const viewKey = currentMainView();
    const tabMeta = {
      mcp: { label: 'MCP servers', search: 'Search servers by name or command', action: '<button type="button" class="primary" data-customize-action="open-mcp-add">+ Add server</button>' },
      skills: { label: 'Skills', search: 'Search skills by name or description', action: '<button type="button" class="primary" data-customize-action="new-skill">+ New skill</button>' },
      plugins: { label: 'Plugins', search: 'Search plugins by name or description', action: '<button type="button" class="primary" data-customize-action="install-plugin">+ Install plugin</button>' },
      marketplace: { label: 'Marketplace', search: 'Search the marketplace catalogue', action: '' },
      commands: { label: 'Slash commands', search: 'Search commands by name or description', action: '<button type="button" class="primary" data-customize-action="new-command">+ New command</button>' },
      agents: { label: 'Agents', search: 'Search agents by name or description', action: '<button type="button" class="primary" data-customize-action="new-agent">+ New agent</button>' },
    };
    const tabCounts = { mcp: servers.length, skills: skillList.length, plugins: pluginList.length, marketplace: marketplaceList.length, commands: commandList.length, agents: agentList.length };
    const cardIcon = {
      mcp: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 2v6M15 2v6M6 8h12v3a6 6 0 0 1-12 0Z"/><path d="M12 17v4"/></svg>',
      skills: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z"/><path d="M19 16.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7Z"/></svg>',
      plugins: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="7" height="7" rx="1.6"/><rect x="13" y="4" width="7" height="7" rx="1.6"/><rect x="4" y="13" width="7" height="7" rx="1.6"/><rect x="13" y="13" width="7" height="7" rx="1.6"/></svg>',
      commands: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 19 18 5"/></svg>',
      agents: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
    };
    const STOP_GLYPH = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
    const RESTART_GLYPH = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v4h-4"/></svg>';
    if (!state.customizeQuery || typeof state.customizeQuery !== 'object') state.customizeQuery = { chat: '', code: '' };
    const currentQuery = () => String((state.customizeQuery && state.customizeQuery[viewKey]) || '').trim().toLowerCase();
    const matches = (...parts) => { const q = currentQuery(); return !q || parts.filter(Boolean).join(' ').toLowerCase().includes(q); };
    const emptyCard = (icon, title, text) => `<div class="cc-empty"><span class="cc-empty-icon">${icon}</span><strong>${esc(title)}</strong><span>${esc(text)}</span></div>`;
    const newTile = (action, label) => `<button type="button" class="cc-new" data-customize-action="${action}"><span class="cc-new-plus">+</span><span>${esc(label)}</span></button>`;

    // Bulk selection mirrors the Artifacts library: every item card carries a
    // checkbox and a toolbar offers Select all / Delete selected.
    if (!state.customizeSelection || typeof state.customizeSelection !== 'object') state.customizeSelection = { chat: [], code: [] };
    if (!Array.isArray(state.customizeSelection[viewKey])) state.customizeSelection[viewKey] = [];
    const selection = state.customizeSelection[viewKey];
    const selectedSet = new Set(selection);
    const isSelected = (key) => selectedSet.has(String(key));
    const cardClass = (key, extra = '') => `cc-card has-check${isSelected(key) ? ' selected' : ''}${extra ? ` ${extra}` : ''}`;
    const checkBox = (key) => `<label class="cc-card-check" title="Select"><input type="checkbox" data-customize-select="${attr(key)}"${isSelected(key) ? ' checked' : ''} /></label>`;
    const updateSelectionBar = () => {
      const boxes = $$('.cc-grid [data-customize-select]', host);
      const total = boxes.length;
      const picked = boxes.filter((box) => box.checked).length;
      const selectAllBox = $('#u-customize-select-all', host);
      if (selectAllBox) {
        selectAllBox.checked = total > 0 && picked === total;
        selectAllBox.indeterminate = picked > 0 && picked < total;
        selectAllBox.disabled = total === 0;
      }
      const remove = $('#u-customize-delete-selected', host);
      if (remove) {
        remove.disabled = picked === 0;
        remove.textContent = `Delete selected (${picked})`;
      }
      const summary = $('#u-customize-summary', host);
      if (summary) summary.textContent = total ? `${picked} of ${total} selected` : '';
    };

    const mcpGrid = () => {
      const cards = servers.filter((server) => {
        const command = server.command ? `${server.command} ${(server.args || []).join(' ')}`.trim() : (server.url || '');
        return matches(server.name || server.id, command);
      }).map((server) => {
        const command = server.command ? `${server.command} ${(server.args || []).join(' ')}`.trim() : (server.url || '');
        const transport = server.url && !server.command ? 'http' : 'stdio';
        const status = server.status || 'stopped';
        const running = status === 'ready' || status === 'starting';
        return `<div class="${cardClass(server.id)}" data-mcp-id="${attr(server.id)}">
          ${checkBox(server.id)}
          <span class="cc-card-actions">
            ${running
              ? `<button type="button" data-customize-action="stop-mcp" data-id="${attr(server.id)}" title="Stop" aria-label="Stop">${STOP_GLYPH}</button>
                 <button type="button" data-customize-action="restart-mcp" data-id="${attr(server.id)}" title="Restart" aria-label="Restart">${RESTART_GLYPH}</button>`
              : `<button type="button" data-customize-action="start-mcp" data-id="${attr(server.id)}" title="Start" aria-label="Start">${PLAY_SVG}</button>`}
            <button type="button" class="danger" data-customize-action="remove-mcp" data-id="${attr(server.id)}" title="Remove" aria-label="Remove">${artifactIcon('trash')}</button>
          </span>
          <div class="cc-card-top">
            <span class="cc-tile">${cardIcon.mcp}</span>
            <span class="cc-card-name">${esc(server.name || server.id)}</span>
          </div>
          <div class="cc-card-desc">${esc(command || 'no command')}</div>
          <div class="cc-card-foot"><span class="cc-card-tags">
            <span class="cc-badge">${transport}</span>
            <span class="cc-badge ${status === 'ready' ? 'on' : 'off'}">${esc(status)}</span>
            ${server.toolCount ? `<span class="cc-badge">${server.toolCount} tools</span>` : ''}
          </span></div>
        </div>`;
      }).join('');
      return cards || `${newTile('open-mcp-add', 'Add server')}${emptyCard(cardIcon.mcp, 'No MCP servers configured', 'Add one to expose external tools to the agent.')}`;
    };

    const skillGrid = () => {
      const cards = skillList.filter((skill) => matches(skill.name, skill.description)).map((skill) => {
        // Skills that ship inside a plugin are removed by uninstalling the
        // plugin, so they carry no Delete button of their own.
        const inPlugin = skill.source === 'plugin';
        return `<div class="${inPlugin ? 'cc-card' : cardClass(skill.name)}">
          ${inPlugin ? '' : checkBox(skill.name)}
          <span class="cc-card-actions">
            ${inPlugin ? '' : `<button type="button" class="danger" data-customize-action="remove-skill" data-name="${attr(skill.name)}" title="Delete" aria-label="Delete">${artifactIcon('trash')}</button>`}
          </span>
          <div class="cc-card-top">
            <span class="cc-tile">${cardIcon.skills}</span>
            <span class="cc-card-name">${esc(skill.name)}</span>
          </div>
          <div class="cc-card-desc">${esc(skill.description || 'No description')}</div>
          <div class="cc-card-foot"><span class="cc-card-tags">
            <span class="cc-badge ${inPlugin ? '' : 'accent'}">${esc(inPlugin ? `Plugin · ${skill.plugin}` : 'Local')}</span>
          </span></div>
        </div>`;
      }).join('');
      // The built-in web-search skill: always available, never deleted.
      const builtIn = defaultSkillCard ? `<div class="cc-card">
          <div class="cc-card-top">
            <span class="cc-tile">${cardIcon.skills}</span>
            <span class="cc-card-name">${esc(defaultSkillCard.name)}</span>
          </div>
          <div class="cc-card-desc">${esc(defaultSkillCard.description || '')}</div>
          <div class="cc-card-foot"><span class="cc-card-tags"><span class="cc-badge">Built-in</span></span></div>
        </div>` : '';
      const all = builtIn + cards;
      return all || emptyCard(cardIcon.skills, 'No skills loaded', 'Install a skill pack below, or drop a folder into .ultron/skills.');
    };

    const pluginGrid = () => {
      const cards = pluginList.filter((plugin) => matches(plugin.name, plugin.description, (plugin.capabilities || []).join(' '))).map((plugin) => {
        const caps = (plugin.capabilities || []).join(', ');
        return `<div class="${cardClass(plugin.name)}">
          ${checkBox(plugin.name)}
          <span class="cc-card-actions">
            <button type="button" class="danger" data-customize-action="remove-plugin" data-name="${attr(plugin.name)}" title="Uninstall" aria-label="Uninstall">${artifactIcon('trash')}</button>
          </span>
          <div class="cc-card-top">
            <span class="cc-tile">${cardIcon.plugins}</span>
            <span class="cc-card-name">${esc(plugin.name)}</span>
          </div>
          <div class="cc-card-desc">${esc(plugin.description || 'No description')}</div>
          <div class="cc-card-foot"><span class="cc-card-tags">
            ${plugin.version ? `<span class="cc-badge">v${esc(plugin.version)}</span>` : ''}
            ${plugin.invalid ? '<span class="cc-badge off">Invalid</span>' : ''}
            ${caps ? `<span class="cc-badge">${esc(caps)}</span>` : ''}
          </span></div>
        </div>`;
      }).join('');
      return cards || emptyCard(cardIcon.plugins, 'No plugins installed', 'Install a plugin from the presets or a marketplace below.');
    };

    const commandGrid = () => {
      const cards = commandList.filter((command) => matches(command.name, command.description)).map((command) => `<div class="${cardClass(command.name)}" data-command="${attr(command.name)}">
        ${checkBox(command.name)}
        <span class="cc-card-actions">
          <button type="button" data-customize-action="edit-command" data-name="${attr(command.name)}" title="Edit" aria-label="Edit">${PENCIL_SVG}</button>
          <button type="button" class="danger" data-customize-action="remove-command" data-name="${attr(command.name)}" title="Delete" aria-label="Delete">${artifactIcon('trash')}</button>
        </span>
        <div class="cc-card-top">
          <span class="cc-tile">${cardIcon.commands}</span>
          <span class="cc-card-name">/${esc(command.name)}</span>
        </div>
        <div class="cc-card-desc">${esc(command.description || 'No description')}</div>
        <div class="cc-card-foot"><span class="cc-card-tags">
          ${command.argumentHint ? `<span class="cc-badge">${esc(command.argumentHint)}</span>` : ''}
        </span></div>
      </div>`).join('');
      return cards || `${newTile('new-command', 'New command')}${emptyCard(cardIcon.commands, 'No custom commands', 'Add one to make it available as /name.')}`;
    };

    // The curated catalogue: real upstream packs the user can install in one
    // click. `gitReady` is false when git is missing, so folder import still works.
    const presetCard = (preset, action) => `<div class="cc-card">
      <div class="cc-card-top">
        <span class="cc-tile">${cardIcon[action === 'install-skill-preset' ? 'skills' : 'plugins']}</span>
        <span class="cc-card-name">${esc(preset.name)}</span>
      </div>
      <div class="cc-card-desc">${esc(preset.description || preset.url || '')}</div>
      <div class="cc-card-foot"><span class="cc-card-tags">
        <span class="cc-badge">${esc(preset.format || preset.kind || 'pack')}</span>
        ${preset.default ? '<span class="cc-badge accent">Default</span>' : ''}
      </span>
      ${preset.installed
        ? '<span class="cc-badge on">Installed</span>'
        : `<button type="button" class="primary" data-customize-action="${action}" data-preset="${attr(preset.id)}">Install</button>`}
      </div>
    </div>`;
    const presetGrid = (list, action, emptyText) => list.length
      ? `<div class="cc-grid">${list.map((preset) => presetCard(preset, action)).join('')}</div>`
      : emptyCard(cardIcon[action === 'install-skill-preset' ? 'skills' : 'plugins'], 'Nothing to install', emptyText);
    const importHint = gitReady
      ? 'Real upstream repositories (Claude Code, Cursor, Codex, opencode, Agent Skills) are cloned with git.'
      : 'git was not found on PATH, so folder imports work but cloning presets is unavailable.';

    // The Claude Code marketplace browser (F102): pick a marketplace, search it,
    // and install an entry as a plugin bundle or as loose skills. Browsing reads
    // the catalogue; only installing clones. The block is self-contained so the
    // Marketplace chip owns its own controls.
    const marketBlock = () => {
      const mv = state.marketplaceView || null;
      const as = mv && mv.as === 'skills' ? 'skills' : 'plugin';
      const icon = cardIcon[as === 'skills' ? 'skills' : 'plugins'];
      const options = marketplaceList.map((m) => `<option value="${attr(m.id)}"${mv && mv.id === m.id ? ' selected' : ''}>${esc(m.name)}${m.pluginCount != null ? ` \u00b7 ${m.pluginCount}` : ''}</option>`).join('');
      let results = '';
      if (mv && mv.loading) results = `<div class="cc-grid">${emptyCard(icon, 'Loading marketplace\u2026', 'Reading the catalogue.')}</div>`;
      else if (mv && mv.error) results = `<div class="cc-grid">${emptyCard(icon, 'Could not read the marketplace', String(mv.error))}</div>`;
      else if (mv && Array.isArray(mv.items)) {
        const rows = mv.items.map((it) => `<div class="cc-card">
          <div class="cc-card-top">
            <span class="cc-tile">${icon}</span>
            <span class="cc-card-name">${esc(it.displayName || it.name)}</span>
          </div>
          <div class="cc-card-desc">${esc(String(it.description || '').slice(0, 240))}</div>
          <div class="cc-card-foot"><span class="cc-card-tags">
            ${it.version ? `<span class="cc-badge">v${esc(String(it.version))}</span>` : ''}
            ${it.skills ? `<span class="cc-badge">${esc(String(it.skills))} skills</span>` : ''}
            ${it.category ? `<span class="cc-badge">${esc(it.category)}</span>` : ''}
          </span>
          ${it.installed ? '<span class="cc-badge on">Installed</span>'
            : `<button type="button" class="primary" data-customize-action="install-market-item" data-market="${attr(mv.id)}" data-item="${attr(it.name)}" data-as="${attr(as)}">Install</button>`}
          </div>
        </div>`).join('');
        results = `<div class="cc-grid">${rows || emptyCard(icon, 'No matching entries', 'Try an empty search to list the full catalogue.')}</div>`;
      } else {
        results = `<div class="cc-grid">${emptyCard(icon, 'Browse a marketplace', 'Pick a marketplace and browse its catalogue.')}</div>`;
      }
      return `
        <div class="customize-subhead">${esc(tr('ui.marketplace', 'Marketplace'))}${mv && mv.id ? ` \u00b7 ${esc(mv.name || mv.id)}` : ''}${mv && Array.isArray(mv.items) ? ` \u00b7 ${esc(String(mv.matched))}/${esc(String(mv.total))}${mv.fromCache ? ` ${esc(localizeValue('(cached)') || '(cached)')}` : ''}` : ''}</div>
        <div class="customize-add">
          <label class="customize-field"><span>Marketplace</span><select id="u-mkt-select" aria-label="Marketplace">${options || '<option value="">No marketplaces</option>'}</select></label>
          <label class="customize-field"><span>Search</span><input id="u-mkt-query" placeholder="search plugins" value="${attr(mv && mv.query ? mv.query : '')}" aria-label="Search marketplace" /></label>
          <label class="customize-field"><span>Install as</span><select id="u-mkt-as" aria-label="Install as"><option value="plugin"${as === 'plugin' ? ' selected' : ''}>Plugin bundle</option><option value="skills"${as === 'skills' ? ' selected' : ''}>Loose skills</option></select></label>
          <button type="button" class="primary" data-customize-action="browse-marketplace">Browse</button>
        </div>
        <div class="customize-add">
          <label class="customize-field"><span>Add a marketplace (git URL or folder)</span><input id="u-mkt-add" placeholder="https://github.com/owner/marketplace or /path/to/repo" aria-label="Marketplace source" /></label>
          <button type="button" data-customize-action="add-marketplace">Add</button>
        </div>
        ${results}
        <p class="customize-hint">Browse a Claude Code marketplace (<code>.claude-plugin/marketplace.json</code>) and install any entry as a plugin bundle or as loose skills. Browsing reads the catalogue; installing fetches only what that one entry needs.</p>`;
    };

    const agentGrid = () => {
      const cards = agentList.filter((agent) => matches(agent.label || agent.name, agent.name, agent.description, (agent.tools || []).join(' '))).map((agent) => {
        const builtin = !agent.custom;
        const tools = Array.isArray(agent.tools) ? agent.tools : [];
        // Each tool is its own pill so a long tool list wraps inside the card
        // instead of overflowing it. Beyond the first few we collapse the tail.
        const shownTools = tools.slice(0, 5);
        const extraTools = tools.length - shownTools.length;
        const toolBadges = shownTools.map((tool) => `<span class="cc-badge">${esc(tool)}</span>`).join('')
          + (extraTools > 0 ? `<span class="cc-badge" title="${attr(tools.join(', '))}">+${extraTools}</span>` : '');
        return `<div class="${builtin ? 'cc-card' : cardClass(agent.name)}" data-agent="${attr(agent.name)}">
          ${builtin ? '' : checkBox(agent.name)}
          <span class="cc-card-actions">
            ${builtin ? '' : `<button type="button" data-customize-action="edit-agent" data-name="${attr(agent.name)}" title="Edit" aria-label="Edit">${PENCIL_SVG}</button>
            <button type="button" class="danger" data-customize-action="remove-agent" data-name="${attr(agent.name)}" title="Delete" aria-label="Delete">${artifactIcon('trash')}</button>`}
          </span>
          <div class="cc-card-top">
            <span class="cc-tile">${cardIcon.agents}</span>
            <span class="cc-card-name">${esc(agent.label || agent.name)}</span>
          </div>
          <div class="cc-card-desc">${esc(agent.description || 'No description')}</div>
          <div class="cc-card-foot"><span class="cc-card-tags">
            ${builtin ? '<span class="cc-badge">Built-in</span>' : ''}
            ${agent.canWrite === false ? '<span class="cc-badge">read-only</span>' : ''}
            ${toolBadges}
          </span></div>
        </div>`;
      }).join('');
      return cards || `${newTile('new-agent', 'New agent')}${emptyCard(cardIcon.agents, 'No custom agents', 'Custom agents appear beside Build and Plan.')}`;
    };

    const grids = { mcp: mcpGrid, skills: skillGrid, plugins: pluginGrid, marketplace: () => '', commands: commandGrid, agents: agentGrid };
    const gridHtml = (key) => grids[key]();

    const viewLabel = viewKey === 'code' ? 'Code' : 'Chat';
    const isMarket = activeTab === 'marketplace';
    const skillExtra = `
      <div class="customize-subhead">Skill presets</div>
      ${presetGrid(skillPresetList, 'install-skill-preset', 'No skill presets available.')}
      <div class="customize-add">
        <label class="customize-field"><span>Import a folder or git URL</span><input id="u-skill-import" placeholder="/path/to/skills or https://github.com/owner/repo" aria-label="Skill import source" /></label>
        <button type="button" data-customize-action="import-skills">Import skills</button>
      </div>
      <p class="customize-hint">${esc(importHint)}</p>`;
    const pluginExtra = `
      <div class="customize-subhead">Plugin presets</div>
      ${presetGrid(pluginPresetList, 'install-plugin-preset', 'No plugin presets available.')}
      <div class="customize-add">
        <label class="customize-field"><span>Import a folder or git URL</span><input id="u-plugin-import" placeholder="/path/to/plugin or https://github.com/owner/repo" aria-label="Plugin import source" /></label>
        <button type="button" data-customize-action="import-plugin">Import plugin</button>
      </div>
      <p class="customize-hint">Supports Ultron, Claude Code (.claude-plugin), Cursor (.cursor-plugin), Codex (.codex), opencode (opencode.json) and Agent Skills bundles.</p>`;
    const hints = {
      mcp: '<p class="customize-hint">Paste a stdio command and its arguments, or an http(s) URL. New servers are started immediately.</p>',
      commands: '<p class="customize-hint">Commands are markdown files in .ultron/commands. Use $ARGUMENTS or $1..$9 inside the template.</p>',
      agents: `<p class="customize-hint">Custom agents appear in the composer's agent menu beside Build and Plan.</p>`,
    };

    host.innerHTML = `
      <header class="cc-head">
        <div class="cc-head-copy">
          <h2 class="cc-title">Customize <span class="cc-badge">${viewLabel}</span></h2>
          <p class="cc-sub">MCP servers, skills, plugins, slash commands and agents that shape how Ultron works.</p>
        </div>
        <button type="button" class="artifacts-view-close" data-customize-action="close-customize" title="Close customize" aria-label="Close customize">\u00d7</button>
      </header>
      ${isMarket ? '' : `<div class="cc-toolbar">
        <label class="cc-search"><span aria-hidden="true">\u2315</span><input type="search" id="u-customize-search" placeholder="${attr(tabMeta[activeTab].search)}" value="${attr((state.customizeQuery && state.customizeQuery[viewKey]) || '')}" autocomplete="off" /></label>
        ${tabMeta[activeTab].action}
      </div>`}
      <div class="cc-chips" role="tablist" aria-label="Customization categories">
        ${CUSTOMIZE_TABS.map((key) => `<button type="button" role="tab" class="cc-chip${key === activeTab ? ' active' : ''}" data-customize-tab="${key}" aria-selected="${key === activeTab}">${esc(tabMeta[key].label)} <span class="cc-chip-count">${tabCounts[key]}</span></button>`).join('')}
      </div>
      ${isMarket ? '' : `<div class="artifacts-lib-toolbar">
        <label class="artifact-lib-selectall"><input type="checkbox" id="u-customize-select-all" /> Select all</label>
        <span class="muted" id="u-customize-summary"></span>
        <div class="artifacts-lib-toolbar-actions">
          <button type="button" class="danger" id="u-customize-delete-selected" disabled>Delete selected (0)</button>
        </div>
      </div>`}
      ${isMarket ? marketBlock() : `<div class="cc-grid">${gridHtml(activeTab)}</div>`}
      ${!isMarket && activeTab === 'skills' ? skillExtra : ''}
      ${!isMarket && activeTab === 'plugins' ? pluginExtra : ''}
      ${!isMarket ? (hints[activeTab] || '') : ''}`;

    const searchInput = $('#u-customize-search', host);
    if (searchInput) {
      searchInput.oninput = () => {
        state.customizeQuery = state.customizeQuery || {};
        state.customizeQuery[viewKey] = searchInput.value;
        const grid = $('.cc-grid', host);
        if (grid) grid.innerHTML = gridHtml(activeTab);
        updateSelectionBar();
      };
    }

    /* Bulk selection: checkbox toggles keep the toolbar counts in step, and the
     * toolbar deletes whatever is ticked on the active category. */
    if (!isMarket) {
      updateSelectionBar();
      const selectAllBox = $('#u-customize-select-all', host);
      if (selectAllBox) {
        selectAllBox.onchange = () => {
          const boxes = $$('.cc-grid [data-customize-select]', host);
          const keys = boxes.map((box) => box.dataset.customizeSelect);
          state.customizeSelection[viewKey] = selectAllBox.checked ? keys : [];
          boxes.forEach((box) => {
            box.checked = selectAllBox.checked;
            const card = box.closest('.cc-card');
            if (card) card.classList.toggle('selected', selectAllBox.checked);
          });
          updateSelectionBar();
        };
      }
      const removeSelected = $('#u-customize-delete-selected', host);
      if (removeSelected) {
        removeSelected.onclick = async () => {
          const keys = [...(state.customizeSelection[viewKey] || [])];
          if (!keys.length) return;
          if (!window.confirm(`Delete ${keys.length} selected ${keys.length === 1 ? 'item' : 'items'}?`)) return;
          for (const key of keys) {
            if (activeTab === 'mcp') await safe('F048', 'removeMcp', { id: key });
            else if (activeTab === 'skills') await safe('F045', 'deleteSkill', { name: key });
            else if (activeTab === 'plugins') await safe('F049', 'uninstallPlugin', { name: key });
            else if (activeTab === 'commands') await safe('F044', 'removeCommand', { name: key });
            else if (activeTab === 'agents') await safe('F065', 'removeAgent', { name: key });
          }
          state.customizeSelection[viewKey] = [];
          toast(`Deleted ${keys.length} ${keys.length === 1 ? 'item' : 'items'}`);
          await renderCustomize();
        };
      }
      host.onchange = (event) => {
        const box = event.target.closest('[data-customize-select]');
        if (!box) return;
        const key = box.dataset.customizeSelect;
        const list = Array.isArray(state.customizeSelection[viewKey]) ? state.customizeSelection[viewKey] : [];
        if (box.checked) {
          if (!list.includes(key)) list.push(key);
        } else {
          state.customizeSelection[viewKey] = list.filter((entry) => entry !== key);
        }
        const card = box.closest('.cc-card');
        if (card) card.classList.toggle('selected', box.checked);
        updateSelectionBar();
      };
    }

    host.onclick = async (event) => {
      /* The category rail switches the detail pane; nothing here collapses. */
      const tab = event.target.closest('[data-customize-tab]');
      if (tab) {
        state.customizeTab = state.customizeTab || {};
        state.customizeTab[currentMainView()] = tab.dataset.customizeTab;
        // Selection is scoped to a category: clearing it avoids acting on a
        // stale name when the action set changes.
        if (state.customizeSelection) state.customizeSelection[viewKey] = [];
        await renderCustomize();
        return;
      }
      const button = event.target.closest('[data-customize-action]');
      if (!button) return;
      const action = button.dataset.customizeAction;
      if (action === 'close-customize') {
        closeCustomize();
        return;
      }
      if (action === 'open-mcp-add') {
        showMcpDialog();
        return;
      }
      if (action === 'add-mcp') {
        const name = (($('#u-custom-mcp-name', host) || {}).value || '').trim();
        const line = (($('#u-custom-mcp-command', host) || {}).value || '').trim();
        if (!name || !line) return toast('Name and command are required', 'error');
        const isUrl = /^https?:\/\//i.test(line);
        const [command, ...args] = isUrl ? [] : splitCommand(line);
        const res = await safe('F048', 'addMcp', { id: name, name, command: isUrl ? null : command, args, url: isUrl ? line : null });
        if (!res || res.status !== 'ok') return toast((res && res.detail) || 'Could not add MCP server', 'error');
        if (!isUrl) {
          const started = await safe('F048', 'startMcp', { id: res.server.id });
          toast(started && started.status === 'ok' ? `Added ${name} · ${started.count} tools` : `Added ${name}, but it did not start`, started && started.status === 'ok' ? 'info' : 'error');
        } else toast(`Added ${name}`);
        await renderCustomize();
      } else if (action === 'start-mcp') {
        const res = await safe('F048', 'startMcp', { id: button.dataset.id });
        toast(res && res.status === 'ok' ? `Started ${button.dataset.id} · ${res.count} tools` : (res && res.detail) || 'Could not start MCP server', res && res.status === 'ok' ? 'info' : 'error');
        await renderCustomize();
      } else if (action === 'stop-mcp') {
        await safe('F048', 'stopMcp', { id: button.dataset.id });
        toast(`Stopped ${button.dataset.id}`);
        await renderCustomize();
      } else if (action === 'restart-mcp') {
        await safe('F048', 'stopMcp', { id: button.dataset.id });
        const res = await safe('F048', 'startMcp', { id: button.dataset.id });
        toast(res && res.status === 'ok' ? `Restarted ${button.dataset.id} · ${res.count} tools` : (res && res.detail) || 'Could not restart MCP server', res && res.status === 'ok' ? 'info' : 'error');
        await renderCustomize();
      } else if (action === 'remove-mcp') {
        await safe('F048', 'removeMcp', { id: button.dataset.id });
        toast(`Removed ${button.dataset.id}`);
        await renderCustomize();
      } else if (action === 'new-skill') {
        showSkillDialog();
      } else if (action === 'install-skill-preset') {
        const preset = button.dataset.preset;
        button.disabled = true;
        toast(`Installing ${preset}…`);
        const res = await safe('F045', 'installSkillPreset', { id: preset });
        if (res && res.status === 'ok') toast(`Installed ${res.count} skill(s) from ${res.presetName || preset}`);
        else toast((res && res.detail) || 'Could not install skill preset', 'error');
        await renderCustomize();
      } else if (action === 'import-skills') {
        const value = (($('#u-skill-import', host) || {}).value || '').trim();
        if (!value) return toast('Enter a folder or git URL', 'error');
        const res = /^https?:\/\//i.test(value)
          ? await safe('F045', 'importSkills', { url: value })
          : await safe('F045', 'importSkills', { path: value });
        if (res && res.status === 'ok') toast(`Imported ${res.count} skill(s): ${(res.skills || []).join(', ')}`);
        else toast((res && res.detail) || 'Could not import skills', 'error');
        await renderCustomize();
      } else if (action === 'remove-skill') {
        const res = await safe('F045', 'deleteSkill', { name: button.dataset.name });
        if (res && res.status === 'ok') toast(`Deleted ${button.dataset.name}`);
        else toast((res && res.detail) || 'Could not delete skill', 'error');
        await renderCustomize();
      } else if (action === 'install-plugin') {
        showPluginDialog();
      } else if (action === 'install-plugin-preset') {
        const preset = button.dataset.preset;
        button.disabled = true;
        toast(`Installing ${preset}…`);
        const res = await safe('F049', 'installPreset', { id: preset });
        if (res && res.status === 'ok') toast(`Installed plugin ${res.name} [${res.format}]`);
        else toast((res && res.detail) || 'Could not install plugin preset', 'error');
        await renderCustomize();
      } else if (action === 'import-plugin') {
        const value = (($('#u-plugin-import', host) || {}).value || '').trim();
        if (!value) return toast('Enter a folder or git URL', 'error');
        const res = /^https?:\/\//i.test(value)
          ? await safe('F049', 'installPlugin', { url: value })
          : await safe('F049', 'installPlugin', { path: value });
        if (res && res.status === 'ok') toast(`Imported plugin ${res.name} [${res.format}]`);
        else toast((res && res.detail) || 'Could not import plugin', 'error');
        await renderCustomize();
      } else if (action === 'remove-plugin') {
        const name = button.dataset.name;
        if (!window.confirm(`Uninstall plugin ${name}?`)) return;
        const res = await safe('F049', 'uninstallPlugin', { name });
        toast(res && res.status === 'ok' ? `Uninstalled ${name}` : (res && res.detail) || 'Could not uninstall plugin', res && res.status === 'ok' ? 'info' : 'error');
        await renderCustomize();
      } else if (action === 'browse-marketplace') {
        const id = (($('#u-mkt-select', host) || {}).value || '').trim();
        const query = (($('#u-mkt-query', host) || {}).value || '').trim();
        const as = (($('#u-mkt-as', host) || {}).value === 'skills') ? 'skills' : 'plugin';
        if (!id) return toast('No marketplace available to browse', 'error');
        state.marketplaceView = { id, query, as, loading: true };
        await renderCustomize();
        const res = await safe('F102', 'browseMarketplace', { id, query });
        if (!res || res.status !== 'ok') {
          state.marketplaceView = { id, query, as, error: (res && res.detail) || 'Could not read the marketplace' };
        } else {
          state.marketplaceView = { id, query, as, name: res.name, items: res.items || [], total: res.total, matched: res.matched, fromCache: res.fromCache };
        }
        await renderCustomize();
      } else if (action === 'add-marketplace') {
        const value = (($('#u-mkt-add', host) || {}).value || '').trim();
        if (!value) return toast('Enter a marketplace git URL or folder', 'error');
        const res = /^https?:\/\//i.test(value)
          ? await safe('F102', 'addMarketplace', { url: value })
          : await safe('F102', 'addMarketplace', { path: value });
        if (res && res.status === 'ok') toast(`Added marketplace ${res.name} (${res.plugins} plugins)`);
        else toast((res && res.detail) || 'Could not add marketplace', 'error');
        await renderCustomize();
      } else if (action === 'install-market-item') {
        const market = button.dataset.market;
        const item = button.dataset.item;
        const as = button.dataset.as === 'skills' ? 'skills' : 'plugin';
        button.disabled = true;
        toast(`Installing ${item}…`);
        const res = await safe('F102', 'installMarketplaceItem', { id: market, name: item, as });
        if (res && res.status === 'ok') toast(as === 'skills' ? `Installed ${res.count || 0} skill(s) from ${market}` : `Installed plugin ${res.name} [${res.format}]`);
        else toast((res && res.detail) || 'Could not install from the marketplace', 'error');
        await renderCustomize();
      } else if (action === 'new-command') {
        showCommandDialog();
      } else if (action === 'edit-command') {
        const command = commandList.find((entry) => entry.name === button.dataset.name);
        if (command) showCommandDialog(command);
      } else if (action === 'remove-command') {
        const name = button.dataset.name;
        if (!window.confirm(`Delete the /${name} command?`)) return;
        const res = await safe('F044', 'removeCommand', { name });
        toast(res && res.status === 'ok' ? `Deleted /${name}` : (res && res.detail) || 'Could not delete command', res && res.status === 'ok' ? 'info' : 'error');
        await renderCustomize();
      } else if (action === 'new-agent') {
        showAgentDialog();
      } else if (action === 'edit-agent') {
        const agent = agentList.find((entry) => entry.name === button.dataset.name);
        if (agent) showAgentDialog(agent);
      } else if (action === 'remove-agent') {
        const name = button.dataset.name;
        if (!window.confirm(`Delete the ${name} agent?`)) return;
        const res = await safe('F065', 'removeAgent', { name });
        toast(res && res.status === 'ok' ? `Deleted ${name}` : (res && res.detail) || 'Could not delete agent', res && res.status === 'ok' ? 'info' : 'error');
        await renderCustomize();
      }
    };
    if (panel) panel.scrollTop = scrollTop;
    // Customize is the screen where skills change, so refresh the composer's
    // mention cache instead of waiting out its 30s window.
    state.skillsCache = { at: Date.now(), list: skillList };
  }

  /* Open the Customize view and focus one of its categories. */
  async function openCustomizeSection(section) {
    state.customizeTab = state.customizeTab || {};
    state.customizeTab[currentMainView()] = section;
    await openCustomize({ section });
  }

  function showMcpDialog() {
    showDialog(
      `<h2>Add MCP server</h2>
       <p class="muted">Paste a stdio command and its arguments, or an http(s) URL. New servers are started immediately.</p>
       <label class="field"><span>Name</span><input id="u-custom-mcp-name" placeholder="filesystem" /></label>
       <label class="field"><span>Command or URL</span><input id="u-custom-mcp-command" placeholder="npx -y @modelcontextprotocol/server-filesystem ." /></label>
       <div class="dialog-actions"><button type="button" class="primary" data-dialog="add">Add server</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'add') return hideDialog(false);
        const name = (($('#u-custom-mcp-name') || {}).value || '').trim();
        const line = (($('#u-custom-mcp-command') || {}).value || '').trim();
        if (!name || !line) return toast('Name and command are required', 'error');
        const isUrl = /^https?:\/\//i.test(line);
        const [command, ...args] = isUrl ? [] : splitCommand(line);
        const res = await safe('F048', 'addMcp', { id: name, name, command: isUrl ? null : command, args, url: isUrl ? line : null });
        if (!res || res.status !== 'ok') return toast((res && res.detail) || 'Could not add MCP server', 'error');
        hideDialog(false);
        if (!isUrl) {
          const started = await safe('F048', 'startMcp', { id: res.server.id });
          toast(started && started.status === 'ok' ? `Added ${name} · ${started.count} tools` : `Added ${name}, but it did not start`, started && started.status === 'ok' ? 'info' : 'error');
        } else toast(`Added ${name}`);
        await renderCustomize();
      }
    );
  }

  function showSkillDialog() {
    showDialog(
      `<h2>New skill</h2>
       <label class="field"><span>Name</span><input id="u-skill-name" placeholder="my-skill" /></label>
       <label class="field"><span>Description</span><input id="u-skill-desc" placeholder="One line saying when to use this skill" /></label>
       <label class="field"><span>Body (instructions)</span><textarea id="u-skill-body" rows="4"></textarea></label>
       <div class="dialog-actions"><button type="button" class="primary" data-dialog="save">Save</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'save') return hideDialog(false);
        const name = (($('#u-skill-name') || {}).value || '').trim();
        const description = (($('#u-skill-desc') || {}).value || '').trim();
        const body = (($('#u-skill-body') || {}).value || '').trim();
        if (!name) return toast('A skill name is required', 'error');
        const res = await safe('F045', 'saveSkill', { name, description, body });
        if (!res || res.status !== 'ok') return toast((res && res.detail) || 'Could not save skill', 'error');
        hideDialog(false);
        toast(`Skill ${name} saved`);
        await renderCustomize();
      }
    );
  }

  function showPluginDialog() {
    showDialog(
      `<h2>Install plugin</h2>
       <p class="muted">Point at a local folder (Ultron, Claude Code, Cursor, Codex, opencode or Agent Skills layout) or paste an https git URL.</p>
       <label class="field"><span>Plugin folder or git URL</span><input id="u-plugin-path" placeholder="https://github.com/owner/repo or /path/to/plugin" /></label>
       <div class="dialog-actions"><button type="button" class="primary" data-dialog="install">Install</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'install') return hideDialog(false);
        const value = (($('#u-plugin-path') || {}).value || '').trim();
        if (!value) return toast('A plugin folder or URL is required', 'error');
        const res = /^https?:\/\//i.test(value)
          ? await safe('F049', 'installPlugin', { url: value })
          : await safe('F049', 'installPlugin', { path: value });
        if (res && res.status === 'ok') {
          hideDialog(false);
          toast(`Plugin ${res.name} installed [${res.format}]`);
          await renderCustomize();
        } else {
          toast((res && res.detail) || 'Install failed', 'error');
        }
      }
    );
  }

  /* Add or edit a custom slash command. Commands are markdown files whose body
   * may use $ARGUMENTS and $1..$9, expanded by F044 when the command runs. */
  function showCommandDialog(existing) {
    const editing = Boolean(existing);
    showDialog(
      `<h2>${editing ? 'Edit command' : 'New command'}</h2>
       <label class="field"><span>Name</span><input id="u-command-name" placeholder="review" value="${attr(existing ? existing.name : '')}" /></label>
       <label class="field"><span>Description</span><input id="u-command-desc" placeholder="Review the current diff" value="${attr(existing ? existing.description || '' : '')}" /></label>
       <label class="field"><span>Argument hint</span><input id="u-command-hint" placeholder="[path]" value="${attr(existing ? existing.argumentHint || '' : '')}" /></label>
       <label class="field"><span>Template</span><textarea id="u-command-template" rows="6" placeholder="Review $ARGUMENTS for bugs and missing tests.">${esc(existing ? existing.template || '' : '')}</textarea></label>
       <div class="dialog-actions"><button type="button" class="primary" data-dialog="save">Save</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'save') return hideDialog(false);
        const name = (($('#u-command-name') || {}).value || '').trim();
        const description = (($('#u-command-desc') || {}).value || '').trim();
        const argumentHint = (($('#u-command-hint') || {}).value || '').trim();
        const template = ($('#u-command-template') || {}).value || '';
        if (!name) return toast('A command name is required', 'error');
        if (!template.trim()) return toast('A command template is required', 'error');
        const res = await safe('F044', editing ? 'updateCommand' : 'saveCommand', {
          name, description, argumentHint, template, previousName: editing ? existing.name : undefined,
        });
        if (!res || res.status !== 'ok') return toast((res && res.detail) || 'Could not save command', 'error');
        hideDialog(false);
        toast(`/${name} saved`);
        await renderCustomize();
      }
    );
  }

  /* Add or edit a custom agent. Custom agents join Build and Plan in the
   * composer's agent menu; the presets themselves are read-only. */
  function showAgentDialog(existing) {
    const editing = Boolean(existing);
    const tools = existing && Array.isArray(existing.tools) ? existing.tools.join(', ') : 'read, glob, grep';
    showDialog(
      `<h2>${editing ? 'Edit agent' : 'New agent'}</h2>
       <label class="field"><span>Name</span><input id="u-agent-name" placeholder="reviewer" value="${attr(existing ? existing.name : '')}" /></label>
       <label class="field"><span>Description</span><input id="u-agent-desc" placeholder="Reviews diffs and reports findings" value="${attr(existing ? existing.description || '' : '')}" /></label>
       <label class="field"><span>Tools</span><input id="u-agent-tools" placeholder="read, glob, grep" value="${attr(tools)}" /></label>
       <label class="field check-field"><input type="checkbox" id="u-agent-write"${existing && existing.canWrite ? ' checked' : ''} /><span>Can edit files and run commands</span></label>
       <label class="field"><span>Prompt</span><textarea id="u-agent-prompt" rows="5" placeholder="You are a strict code reviewer. Report blocking issues first.">${esc(existing ? existing.prompt || '' : '')}</textarea></label>
       <div class="dialog-actions"><button type="button" class="primary" data-dialog="save">Save</button><button type="button" data-dialog="cancel">Cancel</button></div>`,
      async (decision) => {
        if (decision !== 'save') return hideDialog(false);
        const name = (($('#u-agent-name') || {}).value || '').trim();
        const description = (($('#u-agent-desc') || {}).value || '').trim();
        const toolList = (($('#u-agent-tools') || {}).value || '').split(',').map((t) => t.trim()).filter(Boolean);
        const canWrite = Boolean(($('#u-agent-write') || {}).checked);
        const prompt = ($('#u-agent-prompt') || {}).value || '';
        if (!name) return toast('An agent name is required', 'error');
        if (!toolList.length) return toast('At least one tool is required', 'error');
        const res = await safe('F065', editing ? 'updateAgent' : 'addAgent', {
          name, description, tools: toolList, canWrite, prompt, previousName: editing ? existing.name : undefined,
        });
        if (!res || res.status !== 'ok') return toast((res && res.detail) || 'Could not save agent', 'error');
        hideDialog(false);
        toast(`Agent ${name} saved`);
        await renderCustomize();
      }
    );
  }

  /* ------------------------------------------------------------------ menus */

  /* Every sidebar tab can also live in its own Electron window. */
  const TOOL_WINDOW_TABS = [
    { label: 'Chat', value: 'chat' },
    { label: 'Code', value: 'code' },
    { label: 'Artifacts', value: 'artifacts' },
    { label: 'Changes', value: 'changes' },
    { label: 'Inbox', value: 'inbox' },
    { label: 'Terminal', value: 'terminal' },
    { label: 'Search', value: 'search' },
    { label: 'Projects', value: 'projects' },
    { label: 'Routines', value: 'routines' },
    { label: 'Customize', value: 'customize' },
    { label: 'Settings', value: 'settings' },
    { label: 'Usage', value: 'usage' },
  ];

  function openMainMenu() {
    const windowTab = (value) => TOOL_WINDOW_TABS.find((tab) => tab.value === value);
    const windowItem = (value) => {
      const tab = windowTab(value);
      return { label: `${tab.label} window`, value: `win-${value}` };
    };
    const items = [
      { label: 'New session', value: 'new' },
      { label: 'New window', value: 'window', submenu: [
        { header: true, label: 'Chat' },
        { label: 'New session window', value: 'win-chat' },
        { separator: true },
        { header: true, label: 'Tools & workspace' },
        ...['code', 'artifacts', 'changes', 'terminal', 'search'].map(windowItem),
        { separator: true },
        { header: true, label: 'Chats, projects & sessions' },
        ...['inbox', 'projects', 'routines', 'customize'].map(windowItem),
        { separator: true },
        { header: true, label: 'Settings & personalization' },
        ...['settings', 'usage'].map(windowItem),
      ] },
      { separator: true },
      { label: 'Appearance...', value: 'appearance' },
      { label: 'Settings...', value: 'settings' },
      { label: 'Routines', value: 'routines' },
      { label: 'Customize', value: 'customize' },
      { label: 'Feature coverage', value: 'features' },
      { label: 'Changes panel', value: 'changes' },
      { label: 'Checkpoints...', value: 'checkpoints' },
      { label: 'Worktrees...', value: 'worktrees' },
      { label: 'Export chat...', value: 'export' },
      { label: 'Terminal', value: 'terminal' },
      { label: 'Usage...', value: 'usage' },
      { label: state.incognito ? 'Exit incognito' : 'Incognito chat', value: 'incognito' },
      { label: 'Keyboard shortcuts', value: 'shortcuts' },
      { label: 'Run self-check', value: 'selfcheck' },
      { label: 'About Ultron', value: 'about' },
    ];
    showPopover($('#u-nav-menu'), items, async (value) => {
      if (value === 'new') await newSession();
      else if (value === 'win-chat') {
        await newSession({ silent: true });
        await openToolWindow('chat', state.sessionId);
      }
      else if (String(value).startsWith('win-')) await openToolWindow(String(value).slice(4));
      else if (value === 'appearance') await openSettings('appearance');
      else if (value === 'settings') await openSettings('general');
      else if (value === 'routines') switchView('routines');
      else if (value === 'customize') await openCustomize();
      else if (value === 'features') await openFeatures();
      else if (value === 'changes') openPanel('changes');
      else if (value === 'checkpoints') await openCheckpointsDialog();
      else if (value === 'worktrees') await openWorktreesDialog();
      else if (value === 'terminal') await toggleTerminal();
      else if (value === 'export') showExportDialog();
      else if (value === 'usage') { await openSettings('usage'); state.usageOpen = true; }
      else if (value === 'incognito') await toggleIncognito();
      else if (value === 'shortcuts') showShortcuts();
      else if (value === 'selfcheck') await runSelfCheck();
      else if (value === 'about') await openSettings('about');
    });
  }

  const SHORTCUTS = [
    ['Ctrl + N', 'New session'],
    ['Ctrl + Shift + N', 'New session in a new window'],
    ['Ctrl + K', 'Search palette'],
    ['Ctrl + ,', 'Open settings'],
    ['Ctrl + /', 'Show this shortcut list'],
    ['Ctrl + B', 'Collapse or expand the sidebar'],
    ['Ctrl + Shift + B', 'Toggle the side panel'],
    ['Ctrl + `', 'Toggle the terminal'],
    ['Ctrl + 1', 'Chat view'],
    ['Ctrl + 2', 'Code view'],
    ['Ctrl + 3', 'Routines'],
    ['Ctrl + 4', 'Customize'],
    ['Ctrl + Shift + L', 'Toggle light / dark'],
    ['Enter', 'Send the message'],
    ['Shift + Enter', 'New line'],
    ['@', 'Mention a workspace file'],
    ['/', 'Slash commands'],
    ['Esc', 'Close menus and dialogs'],
  ];

  function shortcutsHtml(options = {}) {
    if (!options.editable) {
      return `<div class="shortcut-list">${SHORTCUTS.map(([key, label]) => `<div class="shortcut-row"><kbd>${esc(key)}</kbd><span>${esc(label)}</span></div>`).join('')}</div>`;
    }
    const bindings = state.keybindings || {};
    const actions = state.keyActions || [];
    if (!actions.length) {
      return '<p class="customize-hint">The shortcut map is still loading. Reopen this pane in a moment.</p>';
    }
    const groups = [];
    const byGroup = new Map();
    for (const entry of actions) {
      const group = entry.group || 'Other';
      if (!byGroup.has(group)) { byGroup.set(group, []); groups.push(group); }
      byGroup.get(group).push(entry);
    }
    return `<div class="shortcut-editor">
      <p class="customize-hint">Click a shortcut field and press the keys you want. Backspace clears it, Esc cancels the capture. Changes apply when you save.</p>
      ${groups.map((group) => `<section class="shortcut-group">
        <h4>${esc(group)}</h4>
        ${byGroup.get(group).map((entry) => {
          const value = bindings[entry.action] || '';
          return `<div class="shortcut-row" data-shortcut-row="${attr(entry.action)}">
            <span class="shortcut-label">${esc(entry.label)}</span>
            <input type="text" class="shortcut-input" readonly value="${attr(value)}" placeholder="Add shortcut" data-shortcut-action="${attr(entry.action)}" data-original="${attr(value)}" aria-label="${attr(entry.label)} shortcut" />
            <button type="button" class="icon-btn sm" data-shortcut-reset="${attr(entry.action)}" title="${attr(`${localizeValue('Reset') || 'Reset'} ${localizeValue(entry.label) || entry.label}`)}" aria-label="${attr(`${localizeValue('Reset') || 'Reset'} ${localizeValue(entry.label) || entry.label}`)}">↺</button>
          </div>`;
        }).join('')}
      </section>`).join('')}
      <div class="shortcut-actions">
        <button type="button" class="primary" data-shortcut-save>Save shortcuts</button>
        <button type="button" data-shortcut-reset-all>Reset all</button>
      </div>
    </div>`;
  }

  /* Turn a live keydown into the stored "Ctrl+Shift+N" shape. Modifier-only
   * presses return an empty string so the field keeps waiting for a real key. */
  function keybindingFromEvent(event) {
    const raw = event.key;
    if (!raw || ['Control', 'Meta', 'Alt', 'Shift', 'CapsLock'].includes(raw)) return '';
    const parts = [];
    if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
    if (event.altKey) parts.push('Alt');
    if (event.shiftKey) parts.push('Shift');
    let key = raw;
    if (key === ' ') key = 'Space';
    else if (key === 'Esc') key = 'Escape';
    else if (key.length === 1) key = key.toUpperCase();
    parts.push(key);
    return parts.join('+');
  }

  function bindShortcutsPane(root) {
    if (!root) return;
    const refreshInputs = () => {
      $$('.shortcut-input', root).forEach((input) => {
        const action = input.dataset.shortcutAction;
        const value = (state.keybindings || {})[action] || '';
        input.value = value;
        input.dataset.original = value;
        input.classList.remove('capturing', 'conflict');
      });
    };
    $$('.shortcut-input', root).forEach((input) => {
      input.addEventListener('focus', () => {
        input.dataset.previous = input.value;
        input.classList.add('capturing');
        input.classList.remove('conflict');
      });
      input.addEventListener('blur', () => input.classList.remove('capturing'));
      // Capture phase on the field: the global shortcut listener must not see
      // the keystroke that is being assigned.
      input.addEventListener('keydown', (event) => {
        event.stopPropagation();
        if (event.key === 'Tab') return;
        event.preventDefault();
        if (event.key === 'Escape') {
          input.value = input.dataset.previous || '';
          input.classList.remove('conflict');
          input.blur();
          return;
        }
        if (event.key === 'Backspace' || event.key === 'Delete') {
          input.value = '';
          input.classList.remove('conflict');
          return;
        }
        const binding = keybindingFromEvent(event);
        if (!binding) return;
        input.value = binding;
        const clash = $$('.shortcut-input', root).find((other) => other !== input
          && other.value && other.value.toLowerCase() === binding.toLowerCase());
        input.classList.toggle('conflict', Boolean(clash));
      });
    });
    const save = $('[data-shortcut-save]', root);
    if (save) {
      save.addEventListener('click', async () => {
        const inputs = $$('.shortcut-input', root);
        const seen = new Map();
        for (const input of inputs) {
          const value = input.value.trim();
          if (!value) continue;
          const key = value.toLowerCase();
          if (seen.has(key)) {
            input.classList.add('conflict');
            seen.get(key).classList.add('conflict');
            toast(`${value} is assigned twice`, 'error');
            return;
          }
          seen.set(key, input);
        }
        let changed = 0;
        for (const input of inputs) {
          const action = input.dataset.shortcutAction;
          const value = input.value.trim();
          const original = String(input.dataset.original || '').trim();
          if (value === original) continue;
          const res = value
            ? await safe('F053', 'setKeybinding', { action, key: value })
            : await safe('F053', 'resetKeybinding', { action });
          if (res && res.status === 'error') {
            toast(res.detail || 'Could not save that shortcut', 'error');
            return;
          }
          changed += 1;
        }
        await loadKeybindings(true);
        refreshInputs();
        toast(changed ? `Saved ${changed} shortcut${changed === 1 ? '' : 's'}` : 'Shortcuts unchanged');
      });
    }
    $$('[data-shortcut-reset]', root).forEach((button) => {
      button.addEventListener('click', async () => {
        const action = button.dataset.shortcutReset;
        await safe('F053', 'resetKeybinding', { action });
        await loadKeybindings(true);
        refreshInputs();
      });
    });
    const resetAll = $('[data-shortcut-reset-all]', root);
    if (resetAll) {
      resetAll.addEventListener('click', async () => {
        await safe('F053', 'resetKeys', {});
        await loadKeybindings(true);
        refreshInputs();
        toast('Shortcuts reset to defaults');
      });
    }
  }

  /* ---------------------------------------------------------- user memory
   * Durable facts about the user. They are written to ~/.ultron/memory.json by
   * the main process and prepended to every turn as a system message, so all
   * providers and models answer from the same picture of the user. */

  const memoryState = { facts: [], loaded: false, file: '', agents: { files: [], rules: [], ruleCount: 0 } };

  async function loadAgentsMemory(force) {
    if (memoryState.agentsLoaded && !force) return memoryState.agents;
    const res = await safe('F064', 'loadAgentsMd', {});
    if (res && res.status === 'ok') {
      memoryState.agents = { files: res.files || [], rules: res.rules || [], ruleCount: res.ruleCount || 0 };
      memoryState.agentsLoaded = true;
    }
    return memoryState.agents;
  }

  async function loadUserMemory(force) {
    if (!window.ultron || !window.ultron.memory) return memoryState;
    if (memoryState.loaded && !force) return memoryState;
    try {
      const res = await window.ultron.memory.get();
      if (res && res.ok) {
        memoryState.facts = Array.isArray(res.facts) ? res.facts : [];
        memoryState.file = res.file || '';
        memoryState.loaded = true;
      }
    } catch {}
    return memoryState;
  }

  function memoryPreamble() {
    const facts = memoryState.facts.map((f) => String(f.text || '').trim()).filter(Boolean);
    if (!facts.length) return '';
    return [
      'The user keeps a persistent memory of important facts about themselves.',
      'Use these facts to stay consistent about who the user is, their preferences,',
      'and their projects. Do not repeat the list back unless asked.',
      ...facts.map((text) => `- ${text}`),
    ].join('\n');
  }

  async function rememberFact(text, source) {
    if (!window.ultron || !window.ultron.memory) return { ok: false, error: 'Memory is only available in the desktop app' };
    const res = await window.ultron.memory.add(text, source || 'user');
    if (res && res.ok) await loadUserMemory(true);
    return res;
  }

  function memoryPaneHtml() {
    const rows = memoryState.facts.map((fact) => `
      <li class="memory-row" data-memory-id="${attr(fact.id)}">
        <div class="memory-text">${esc(fact.text)}</div>
        <div class="memory-meta">${esc((fact.createdAt || '').slice(0, 10))} · ${esc(fact.source || 'user')}</div>
        <div class="memory-actions">
          <button type="button" class="quiet" data-memory-action="edit" data-memory-id="${attr(fact.id)}">Edit</button>
          <button type="button" class="quiet danger" data-memory-action="delete" data-memory-id="${attr(fact.id)}">Delete</button>
        </div>
      </li>`).join('');
    return `
      <div class="settings-screen memory-screen">
        <h2>User memory</h2>
        <p class="muted">${helpText('ui.memoryFactsHelp', 'Facts stored here are sent to every model as a system preamble, so each AI answers consistently about you. Memory is kept locally in {path}.', { path: `<code>${esc(memoryState.file || '~/.ultron/memory.json')}</code>` })}</p>
        <div class="settings-add">
          <h3>Add a fact</h3>
          <label class="field"><span>Fact about you</span><input id="u-memory-input" placeholder="Prefers concise answers; works in TypeScript on macOS; timezone Europe/London" /></label>
          <button type="button" class="primary" data-memory-action="add">Remember this</button>
          <p class="muted">${helpText('ui.memoryCommandHelp', 'You can also type {cmd} in the composer at any time.', { cmd: '<code>/remember &lt;fact&gt;</code>' })}</p>
        </div>
        <h3>Saved facts <span class="muted">(${memoryState.facts.length})</span></h3>
        ${memoryState.facts.length ? `<ul class="memory-list">${rows}</ul>` : '<div class="muted">Nothing saved yet. Add the first fact above.</div>'}
        ${memoryState.facts.length ? '<div class="dialog-actions"><button type="button" class="quiet danger" data-memory-action="clear">Clear all memory</button></div>' : ''}
        <h3>Project instructions (AGENTS.md)</h3>
        <p class="muted">Instruction files are read from the project, its parent folder and your user data folder, then added to every turn. They can contain build commands and conventions the assistant must follow.</p>
        ${agentsFilesHtml()}
        <div class="dialog-actions"><button type="button" class="primary" data-memory-action="agents-new">New user AGENTS.md</button></div>
      </div>`;
  }

  function agentsFilesHtml() {
    const files = memoryState.agents.files || [];
    if (!files.length) return '<div class="panel-empty">No AGENTS.md found. Create one to give every session project rules.</div>';
    return `<ul class="agents-list">${files.map((file) => `<li class="agents-row">
      <div class="agents-main"><strong>${esc(file.scope || 'project')}</strong><code>${esc(file.file)}</code></div>
      <span class="u-badge">${Number(file.bytes || 0)} B</span>
    </li>`).join('')}</ul>
    <p class="muted">${memoryState.agents.ruleCount || 0} bullet rule${memoryState.agents.ruleCount === 1 ? '' : 's'} detected.</p>`;
  }

  function bindMemoryPane(root) {
    if (!root) return;
    const input = $('#u-memory-input', root);
    const submit = async () => {
      const text = String((input && input.value) || '').trim();
      if (!text) return toast('Type a fact first', 'error');
      const res = await rememberFact(text, 'settings');
      if (!res || !res.ok) return toast((res && res.error) || 'Could not save memory', 'error');
      toast(res.duplicate ? 'Already remembered' : 'Remembered');
      await openSettings('memory');
    };
    if (input) input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); submit(); } });
    root.onclick = async (event) => {
      const button = event.target.closest('[data-memory-action]');
      if (!button) return;
      const action = button.dataset.memoryAction;
      const id = button.dataset.memoryId;
      if (action === 'add') return submit();
      if (action === 'delete') {
        await window.ultron.memory.remove(id);
        await loadUserMemory(true);
        toast('Fact deleted');
        await openSettings('memory');
        return;
      }
      if (action === 'edit') {
        const fact = memoryState.facts.find((f) => f.id === id);
        if (!fact) return;
        showDialog(
          `<h2>Edit memory</h2>
           <label class="field"><span>Fact about you</span><input id="u-memory-edit" value="${attr(fact.text)}" /></label>
           <div class="dialog-actions">
             <button type="button" data-dialog="close">Cancel</button>
             <button type="button" class="primary" data-dialog="save">Save</button>
           </div>`,
          async () => {
            const field = $('#u-memory-edit');
            const text = String((field && field.value) || '').trim();
            if (!text) return;
            await window.ultron.memory.update(id, text);
            await loadUserMemory(true);
            hideDialog(false);
            toast('Memory updated');
            await openSettings('memory');
          }
        );
        return;
      }
      if (action === 'agents-new') {
        showDialog(
          `<h2>New user AGENTS.md</h2>
           <p class="muted">Saved to your Ultron data folder and applied to every project. One rule per bullet line works best.</p>
           <label class="field"><span>Instructions</span><textarea id="u-agents-text" rows="8" placeholder="- Run node tools/verify.js after changes\n- Keep features in their own module"></textarea></label>
           <div class="dialog-actions">
             <button type="button" data-dialog="close">Cancel</button>
             <button type="button" class="primary" data-dialog="save-agents">Save</button>
           </div>`,
          async (value) => {
            if (value === 'close') return hideDialog();
            const field = $('#u-agents-text');
            const text = String((field && field.value) || '').trim();
            if (!text) return toast('Write at least one instruction', 'error');
            const res = await safe('F064', 'writeAgentsMd', { scope: 'user', text });
            if (!res || res.status !== 'ok') return toast((res && res.detail) || 'Could not save AGENTS.md', 'error');
            hideDialog(false);
            memoryState.agentsLoaded = false;
            toast(`Saved ${res.file}`);
            await openSettings('memory');
          }
        );
        return;
      }
      if (action === 'clear') {
        if (!window.confirm('Clear every saved memory fact?')) return;
        await window.ultron.memory.clear();
        await loadUserMemory(true);
        toast('Memory cleared');
        await openSettings('memory');
      }
    };
  }

  function showShortcuts() {
    showDialog(
      `<h2>Keyboard shortcuts</h2>
       ${shortcutsHtml()}
       <div class="dialog-actions"><button type="button" data-dialog="edit">Edit shortcuts</button><button type="button" data-dialog="close">Close</button></div>`,
      async (action) => {
        hideDialog(false);
        if (action === 'edit') await openSettings('shortcuts');
      },
      null,
      { wide: true }
    );
  }

  function showProfilePopover() {
    // The avatar chip opens the profile page directly; Settings and Incognito
    // now have their own icon buttons beside it.
    openSettings('youraultron');
  }

  async function runSelfCheck() {
    toast('Checking every feature and exported function…');
    const res = await safe('F083', 'selfCheck', {});
    if (!res) {
      toast('Self-check could not run', 'error');
      return showAlert({
        kind: 'error',
        title: 'Self-check could not run',
        body: 'The feature registry did not respond.',
        actions: [{ label: 'View features', action: () => openFeatures() }],
      });
    }
    const functions = res.functions || { passed: 0, total: 0, failed: 0 };
    const failed = Number(res.failed || 0) + Number(functions.failed || 0);
    toast(`Self-check: ${res.passed}/${res.total} features · ${functions.passed}/${functions.total} functions`, failed ? 'error' : 'info');
    showAlert({
      id: 'selfcheck-result',
      kind: failed ? 'error' : 'success',
      title: `Self-check ${failed ? 'failed' : 'passed'}: ${res.passed}/${res.total} features · ${functions.passed}/${functions.total} functions`,
      body: failed ? `${res.failed || 0} feature ${res.failed === 1 ? 'test' : 'tests'} and ${functions.failed || 0} function ${functions.failed === 1 ? 'contract' : 'contracts'} did not pass.` : 'Every feature test and every exported function passed its contract check.',
      actions: [{ label: 'View report', action: () => openFeatures() }],
    });
  }

  async function runDiagnostics() {
    toast('Checking the workspace for problems...');
    const res = await safe('F033', 'toolDiagnostics', { path: state.root || undefined, maxFiles: 800 });
    if (!res || res.status !== 'ok') {
      return showAlert({
        kind: 'error',
        title: 'Diagnostics could not run',
        body: (res && res.detail) || 'The diagnostics feature did not respond.',
      });
    }
    const problems = res.problems || [];
    showAlert({
      id: 'diagnostics-result',
      kind: res.clean ? 'success' : 'warning',
      title: res.clean ? `Diagnostics clean (${res.filesChecked} files)` : `${res.count} problem${res.count === 1 ? '' : 's'} in ${res.filesChecked} files`,
      body: problems.slice(0, 4).map((p) => `${p.file}${p.line ? `:${p.line}` : ''} — ${p.message}`).join('\n') || 'No syntax or JSON errors found.',
      timeout: res.clean ? 3600 : 0,
      actions: problems.length ? [{ label: 'Open changes', action: () => openPanel('changes') }] : [],
    });
  }

  /* Git worktrees (F032) let a chat work in an isolated checkout. The CLI has
   always exposed them; this surfaces the same list/create/remove flow. */
  async function openWorktreesDialog() {
    const res = await safe('F032', 'toolWorktree', { action: 'list' });
    if (!res || res.status !== 'ok') {
      showAlert({
        kind: 'error',
        title: 'Worktrees unavailable',
        body: (res && res.detail) || 'The active workspace is not a git repository.',
      });
      return;
    }
    const current = (res.worktrees || []).map((w) => String(w.path || ''));
    const rows = (res.worktrees || []).map((w) => `<li class="checkpoint-row">
      <div class="checkpoint-main">
        <strong>${esc(w.branch || 'detached')}</strong>
        <span class="checkpoint-meta">${esc(w.path || '')}</span>
      </div>
      ${w.path === current[0] ? '<span class="u-badge">current</span>' : `<button type="button" class="quiet danger" data-dialog="remove-wt:${attr(w.path)}">Remove</button>`}
    </li>`).join('');
    showDialog(
      `<h2>Git worktrees</h2>
       <p class="muted">A worktree is a second checkout of the same repository. Use one when a chat should edit files without touching your main working tree.</p>
       ${rows ? `<ul class="checkpoint-list">${rows}</ul>` : '<div class="panel-empty">No worktrees reported.</div>'}
       <div class="dialog-actions">
         <button type="button" class="quiet" data-dialog="close">Close</button>
         <button type="button" class="quiet" data-dialog="refresh-wt">Refresh</button>
         <button type="button" class="primary" data-dialog="new-wt">New worktree...</button>
       </div>`,
      async (value) => {
        if (value === 'close') return hideDialog();
        if (value === 'refresh-wt') return openWorktreesDialog();
        if (value === 'new-wt') {
          showDialog(
            `<h2>New worktree</h2>
             <label class="field"><span>Branch name</span><input id="u-worktree-name" placeholder="feature/my-change" /></label>
             <div class="dialog-actions">
               <button type="button" class="quiet" data-dialog="close">Cancel</button>
               <button type="button" class="primary" data-dialog="create-wt">Create</button>
             </div>`,
            async (choice) => {
              if (choice === 'close') return hideDialog();
              const field = $('#u-worktree-name');
              const name = String((field && field.value) || '').trim();
              if (!name) return toast('A branch name is required', 'error');
              const made = await safe('F032', 'toolWorktree', { action: 'create', name });
              if (!made || made.status !== 'ok') return toast((made && made.detail) || 'Could not create worktree', 'error');
              toast(`Worktree ${made.branch} at ${made.path}`);
              await openWorktreesDialog();
            }
          );
          return;
        }
        const [action, path] = String(value).split(':');
        if (action === 'remove-wt') {
          const removed = await safe('F032', 'toolWorktree', { action: 'remove', path, force: false });
          if (!removed || removed.status !== 'ok') return toast((removed && removed.detail) || 'Could not remove worktree', 'error');
          toast(`Removed ${path}`);
          await openWorktreesDialog();
        }
      }
    );
  }

  async function exportChat(format = 'md') {
    if (!state.messages.length) return toast('Nothing to export yet', 'error');
    const res = await safe('F057', 'exportSession', {
      messages: state.messages,
      title: state.sessionTitle || 'Ultron chat',
      format,
      name: state.sessionId,
    });
    if (res && res.path) toast(`Exported ${format.toUpperCase()} to ${res.path}`);
    else toast('Export failed', 'error');
  }

  /* Export offers every format F057 can render instead of hard-coding
   * markdown, so the JSON and HTML outputs are reachable from the UI. */
  function showExportDialog() {
    showDialog(
      `<h2>Export chat</h2>
       <p class="muted">Choose a format. The file is written to the Ultron data folder and its path is shown when it finishes.</p>
       <div class="dialog-options" role="list">
         <button type="button" class="dialog-option" data-dialog="export:md"><strong>Markdown (.md)</strong><span>Readable transcript with tool calls</span></button>
         <button type="button" class="dialog-option" data-dialog="export:json"><strong>JSON (.json)</strong><span>Full message objects for tooling</span></button>
         <button type="button" class="dialog-option" data-dialog="export:html"><strong>HTML (.html)</strong><span>Standalone page you can open or share</span></button>
       </div>
       <div class="dialog-actions"><button type="button" class="quiet" data-dialog="close">Cancel</button></div>`,
      async (value) => {
        if (value === 'close') return hideDialog();
        const format = String(value).split(':')[1] || 'md';
        hideDialog(false);
        await exportChat(format);
      }
    );
  }

  /* Checkpoints are the file snapshots F056 takes before edits. Listing and
   * rewinding used to be slash-command only; this gives them a normal dialog. */
  async function openCheckpointsDialog() {
    const res = await safe('F056', 'listCheckpoints', {});
    const list = (res && res.checkpoints) || [];
    const rows = list.map((cp) => {
      const when = cp.createdAt ? new Date(cp.createdAt).toLocaleString() : 'unknown time';
      const files = Array.isArray(cp.files) ? cp.files.length : 0;
      return `<li class="checkpoint-row" data-checkpoint="${attr(cp.id)}">
        <div class="checkpoint-main">
          <strong>${esc(cp.label || cp.id)}</strong>
          <span class="checkpoint-meta">${esc(when)} · ${files} file${files === 1 ? '' : 's'}</span>
        </div>
        <div class="checkpoint-actions">
          <button type="button" class="quiet" data-dialog="rewind:${attr(cp.id)}">Restore</button>
          <button type="button" class="quiet danger" data-dialog="drop:${attr(cp.id)}">Delete</button>
        </div>
      </li>`;
    }).join('');
    showDialog(
      `<h2>Checkpoints</h2>
       <p class="muted">Ultron copies files before edits. Restoring a checkpoint puts those files back exactly as they were.</p>
       ${list.length ? `<ul class="checkpoint-list">${rows}</ul>` : '<div class="panel-empty">No checkpoints yet. They appear after Ultron edits a file.</div>'}
       <div class="dialog-actions">
         <button type="button" class="quiet" data-dialog="close">Close</button>
         <button type="button" class="primary" data-dialog="refresh">Refresh</button>
       </div>`,
      async (value, button) => {
        if (value === 'close') return hideDialog();
        if (value === 'refresh') return openCheckpointsDialog();
        const [action, cpId] = String(value).split(':');
        if (action === 'rewind') {
          const out = await safe('F056', 'rewind', { id: cpId });
          if (out && out.status === 'ok') {
            hideDialog(false);
            toast(`Restored ${out.count} file${out.count === 1 ? '' : 's'} from ${cpId}`);
            refreshChanges(false);
          } else {
            toast((out && out.detail) || 'Restore failed', 'error');
          }
        } else if (action === 'drop') {
          await safe('F056', 'dropCheckpoint', { id: cpId });
          if (button) button.closest('.checkpoint-row')?.remove();
          toast(`Deleted checkpoint ${cpId}`);
        }
      }
    );
  }

/* --------------------------------------------------------------- helpers */

  /* Notifications default to the alert stack (top of the shell). The classic
   * toast element is kept but only used when the user opts in via
   * Settings → Notifications ("Show toast notifications"). */
  function toast(message, kind) {
    const localized = localizeMessage(message);
    if (!state.toastsEnabled) {
      return showAlert({
        kind: kind === 'error' ? 'error' : kind === 'warning' ? 'warning' : 'info',
        title: String(localized == null ? '' : localized),
        timeout: kind === 'error' ? 5200 : 3200,
      });
    }
    if (window.UltronSound) window.UltronSound.play(kind === 'error' ? 'error' : 'notify');
    const host = $('#u-toast');
    if (!host) return;
    host.textContent = localized;
    host.className = `toast ${kind || 'info'}`;
    host.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => {
      host.hidden = true;
    }, kind === 'error' ? 4200 : 2600);
  }
  // Other shell modules (browser, settings extras, …) call a global `toast`.
  window.toast = toast;
  // Keep the alert surface available to integrations and the self-check.
  window.showAlert = showAlert;

  /* ---------------------------------------------------------------- alerts */
  /* Bottom-right alert cards: an icon, a title/body, optional action buttons
   * and a dismiss control. Used for startup and self-check problems. */
  const alerts = new Map();
  // Every alert also lands here so the bell can reopen the full history after
  // a card has been dismissed or timed out.
  const notifications = [];

  /* A single filled bell glyph for every alert kind; the per-kind colour comes
   * from `.alert-{kind} .alert-icon` in the stylesheet. */
  function alertIcon() {
    return `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M12 2.6a4.6 4.6 0 0 1 4.6 4.6v3.5l1.2 2.6a1 1 0 0 1-.9 1.44H7.1a1 1 0 0 1-.9-1.44l1.2-2.6V7.2A4.6 4.6 0 0 1 12 2.6Z"/><path d="M9.7 18.1a2.4 2.4 0 0 0 4.6 0Z"/></svg>`;
  }

  function showAlert(options = {}) {
    const host = $('#u-alerts');
    if (!host) return null;
    if (window.UltronSound && options.silent !== true) window.UltronSound.play(options.kind === 'error' ? 'error' : 'notify');
    const id = options.id || `alert-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const previous = alerts.get(id);
    if (previous) {
      if (previous._alertTimer) clearTimeout(previous._alertTimer);
      previous.remove();
      alerts.delete(id);
    }
    const kind = options.kind || 'error';
    const title = localizeMessage(options.title || 'Something went wrong');
    const body = localizeMessage(options.body || '');
    const historyIndex = notifications.findIndex((note) => note.id === id);
    if (historyIndex >= 0) notifications.splice(historyIndex, 1);
    notifications.unshift({ id, kind, title, body: String(body || ''), at: new Date().toISOString(), read: false });
    if (notifications.length > 100) notifications.length = 100;
    const actions = Array.isArray(options.actions) ? options.actions : [];
    const el = document.createElement('div');
    el.className = `alert alert-${kind}`;
    el.dataset.alert = id;
    el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    el.innerHTML = `
      <span class="alert-icon" aria-hidden="true">${alertIcon(kind)}</span>
      <div class="alert-main">
        <div class="alert-title">${esc(title)}</div>
        ${body ? `<div class="alert-body">${esc(body)}</div>` : ''}
        ${actions.length ? `<div class="alert-actions">${actions.map((item, index) => `<button type="button" data-alert-action="${index}">${esc(item.label)}</button>`).join('')}</div>` : ''}
      </div>
      <button type="button" class="alert-close" data-alert-close title="Dismiss" aria-label="Dismiss">×</button>`;
    el.addEventListener('click', (event) => {
      const close = event.target.closest('[data-alert-close]');
      if (close) return dismissAlert(id);
      const action = event.target.closest('[data-alert-action]');
      if (!action) return;
      const item = actions[Number(action.dataset.alertAction)];
      dismissAlert(id);
      if (item && typeof item.action === 'function') item.action();
    });
    host.appendChild(el);
    alerts.set(id, el);
    if (state.notificationsOpen) renderAlertsPanel();
    updateAlertControls();
    if (options.timeout) el._alertTimer = setTimeout(() => dismissAlert(id), Number(options.timeout));
    return id;
  }

  function updateAlertControls() {
    const unread = notifications.filter((note) => !note.read).length;
    const badge = $('#u-alert-count');
    const button = $('#u-alerts-toggle');
    const host = $('#u-alerts');
    if (host) {
      // The bell panel replaces the floating cards while it is open; the cards
      // come back on close so urgent alerts are never silently hidden.
      host.hidden = alerts.size === 0 || (state.notificationsOpen);
    }
    if (badge) {
      badge.hidden = unread === 0;
      badge.textContent = String(unread);
    }
    if (button) {
      button.setAttribute('aria-label', unread ? `Notifications (${unread} unread)` : 'Notifications');
      button.setAttribute('aria-expanded', String(Boolean(state.notificationsOpen)));
    }
  }

  function removeNotification(id) {
    const index = notifications.findIndex((note) => note.id === id);
    if (index >= 0) notifications.splice(index, 1);
    dismissAlert(id);
    if (state.notificationsOpen) renderAlertsPanel();
    updateAlertControls();
  }

  async function clearNotificationHistory() {
    notifications.length = 0;
    for (const id of [...alerts.keys()]) dismissAlert(id);
    await safe('F061', 'clearNotifications', {});
    if (state.notificationsOpen) renderAlertsPanel();
    updateAlertControls();
  }

  function notificationTime(at) {
    const date = new Date(at || Date.now());
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit' });
  }

  function notificationRowHtml(note) {
    const kind = note.kind || 'info';
    return `<div class="notification-row notification-${attr(kind)}${note.read ? '' : ' unread'}" data-notification-row="${attr(note.id)}">
      <span class="notification-icon" aria-hidden="true">${alertIcon(kind)}</span>
      <div class="notification-main">
        <div class="notification-head"><span class="notification-title">${esc(note.title || tr('ui.notification', 'Notification'))}</span><span class="notification-time">${esc(notificationTime(note.at))}</span></div>
        ${note.body ? `<div class="notification-body">${esc(note.body)}</div>` : ''}
      </div>
      <button type="button" class="notification-remove" data-remove-notification="${attr(note.id)}" title="${attr(tr('ui.removeNotification', 'Remove notification'))}" aria-label="${attr(tr('ui.removeNotification', 'Remove notification'))}">×</button>
    </div>`;
  }

  /* The bell opens a real side panel (the shared right dock) that keeps the
   * whole notification history, not just the cards currently on screen. */
  function renderAlertsPanel() {
    const host = $('#u-notification-body');
    if (!host) return;
    const count = notifications.length;
    host.innerHTML = `
      <div class="alerts-panel">
        <div class="alerts-panel-head">
          <div class="alerts-panel-copy"><span class="muted">${count ? tr('ui.nItems', '{n} items', { n: count }) : esc(tr('ui.nothingYet', 'Nothing yet'))}</span></div>
          <button type="button" class="alerts-clear" data-alerts-clear${count ? '' : ' disabled'}>${esc(tr('ui.clearAll', 'Clear all'))}</button>
        </div>
        <div class="alerts-list">
          ${count ? notifications.map(notificationRowHtml).join('') : `<div class="panel-empty">${esc(tr('ui.noNotifications', 'No notifications. Alerts, errors and completed background work will appear here.'))}</div>`}
        </div>
      </div>`;
    const clear = host.querySelector('[data-alerts-clear]');
    if (clear) clear.addEventListener('click', clearNotificationHistory);
    host.querySelectorAll('[data-remove-notification]').forEach((button) => {
      button.addEventListener('click', () => removeNotification(button.dataset.removeNotification));
    });
  }

  function dismissAlert(id) {
    const el = alerts.get(id) || document.querySelector(`[data-alert="${id}"]`);
    if (el && el._alertTimer) clearTimeout(el._alertTimer);
    if (el) el.remove();
    alerts.delete(id);
    updateAlertControls();
  }

  function openNotifications() {
    const panel = $('#u-notification-panel');
    if (!panel) return;
    // The drawer and the Changes/Browser dock are two homes for the right
    // edge; opening one dismisses the other.
    if (state.panelOpen) closePanel();
    state.notificationsOpen = true;
    setOverlayVisible(panel, true);
    // Opening the drawer is the read receipt; the badge only counts new items.
    notifications.forEach((note) => { note.read = true; });
    renderAlertsPanel();
    updateAlertControls();
  }

  function closeNotifications() {
    const panel = $('#u-notification-panel');
    if (panel) setOverlayVisible(panel, false);
    state.notificationsOpen = false;
    updateAlertControls();
  }

  function toggleAlerts() {
    if (state.notificationsOpen) closeNotifications();
    else openNotifications();
  }

  /* --------------------------------------------------------- panel resizing */

  // The Changes/Browser dock and the notification drawer share one width: both
  // occupy the same right edge, so resizing either one resizes the other.
  const PANEL_RESIZE = {
    sidebar: { variable: '--sidebar-width', key: 'ultron.sidebarWidth', min: 220, max: 520, fallback: 288 },
    right: { variable: '--changes-width', key: 'ultron.sidePanelWidth', min: 300, max: 720, fallback: 400, linked: true },
    notifications: { variable: '--notification-width', key: 'ultron.sidePanelWidth', min: 300, max: 720, fallback: 400, linked: true },
  };

  function readPanelWidth(id) {
    const cfg = PANEL_RESIZE[id];
    if (!cfg) return 0;
    let saved = NaN;
    try { saved = Number(window.localStorage.getItem(cfg.key)); } catch {}
    const current = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(cfg.variable));
    const value = Number.isFinite(saved) && saved ? saved : (Number.isFinite(current) && current ? current : cfg.fallback);
    return Math.min(cfg.max, Math.max(cfg.min, value));
  }

  function setPanelWidth(id, width, persist) {
    const cfg = PANEL_RESIZE[id];
    if (!cfg) return;
    const maxScreen = Math.round(window.innerWidth * 0.72);
    const value = Math.round(Math.max(cfg.min, Math.min(Math.min(cfg.max, maxScreen), width)));
    document.documentElement.style.setProperty(cfg.variable, `${value}px`);
    if (cfg.linked) {
      // Keep the two right-edge panels in lockstep.
      document.documentElement.style.setProperty('--changes-width', `${value}px`);
      document.documentElement.style.setProperty('--notification-width', `${value}px`);
    }
    if (persist) {
      try { window.localStorage.setItem(cfg.key, String(value)); } catch {}
    }
    return value;
  }

  function bindPanelResizers() {
    for (const id of Object.keys(PANEL_RESIZE)) setPanelWidth(id, readPanelWidth(id), false);
    $$('[data-resize]').forEach((handle) => {
      const id = handle.dataset.resize;
      if (!PANEL_RESIZE[id]) return;
      const shell = $('#ultron-shell');
      handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const startX = event.clientX;
        const startWidth = readPanelWidth(id);
        handle.classList.add('is-active');
        if (shell) shell.classList.add('is-resizing');
        const move = (moveEvent) => {
          const rtl = (document.documentElement.dir || '').toLowerCase() === 'rtl';
          // The sidebar sits on the reading-start edge and the inspector on the
          // other, so the drag sign flips when the shell mirrors for RTL.
          let delta = id === 'sidebar' ? moveEvent.clientX - startX : startX - moveEvent.clientX;
          if (rtl) delta = -delta;
          setPanelWidth(id, startWidth + delta, false);
        };
        const finish = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', finish);
          handle.classList.remove('is-active');
          if (shell) shell.classList.remove('is-resizing');
          // Persist the width on screen, not the last stored value.
          const shown = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(PANEL_RESIZE[id].variable));
          setPanelWidth(id, Number.isFinite(shown) ? shown : startWidth, true);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', finish, { once: true });
      });
      handle.addEventListener('dblclick', () => {
        setPanelWidth(id, PANEL_RESIZE[id].fallback, true);
        toast('Panel width reset');
      });
      handle.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const step = event.shiftKey ? 48 : 16;
        const rtl = (document.documentElement.dir || '').toLowerCase() === 'rtl';
        let dir = event.key === 'ArrowRight' ? 1 : -1;
        if (rtl) dir = -dir;
        const delta = id === 'sidebar' ? dir * step : -dir * step;
        setPanelWidth(id, readPanelWidth(id) + delta, true);
      });
    });
  }

  /* Shared intro/outro for overlays and drawers. Reopening during the outro
   * cancels the pending hide by removing `is-closing`. */
  function motionReduced() {
    return Boolean(state.appearance && state.appearance.reduceMotion)
      || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function setOverlayVisible(panel, open) {
    if (!panel) return;
    clearTimeout(panel._closeTimer);
    if (open) {
      panel.hidden = false;
      panel.classList.remove('is-closing');
      return;
    }
    if (panel.hidden) return;
    if (motionReduced()) {
      panel.hidden = true;
      panel.classList.remove('is-closing');
      return;
    }
    panel.classList.add('is-closing');
    panel._closeTimer = setTimeout(() => {
      panel.hidden = true;
      panel.classList.remove('is-closing');
    }, 160);
  }

  function setSidebar(open) {
    const shell = $('#ultron-shell');
    if (!shell) return;
    const overlay = state.appearance.layout === 'topbar' || window.innerWidth <= 760;
    shell.classList.toggle('sidebar-open', Boolean(open && overlay));
    shell.classList.toggle('sidebar-collapsed', !open && !overlay);
    const opener = $('#u-open-sidebar');
    if (opener) opener.hidden = Boolean(open);
    state.mobileSidebar = Boolean(open) && window.innerWidth <= 760;
    updateTopbarViews(open);
  }

  function updateTopbarViews(open) {
    const views = $('#u-topbar-views');
    if (!views) return;
    const layoutWants = state.appearance.layout === 'topbar' || state.appearance.layout === 'focus';
    views.hidden = !(layoutWants || !open || window.innerWidth <= 760);
  }

  function sidebarOpen() {
    const shell = $('#ultron-shell');
    if (!shell) return false;
    if (state.appearance.layout === 'topbar' || window.innerWidth <= 760) return shell.classList.contains('sidebar-open');
    return !shell.classList.contains('sidebar-collapsed');
  }

  function bindGlobalEvents() {
    // New chrome keeps arriving from async pane renders. Translate inserted
    // nodes and changed labels, but never touch the transcript or code.
    const localizer = new MutationObserver((mutations) => {
      if (!(state.i18n && state.i18n.ui)) return;
      for (const mutation of mutations) {
        if (mutation.type === 'characterData') {
          localizeTextNode(mutation.target);
        } else if (mutation.type === 'attributes') {
          localizeElementAttrs(mutation.target);
        } else {
          for (const node of mutation.addedNodes) localizeTree(node);
        }
      }
    });
    localizer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['title', 'placeholder', 'aria-label'],
    });

    window.addEventListener('ultron:voice-language', (event) => {
      const language = event && event.detail && event.detail.language;
      if (language) state.voiceLanguage = String(language);
    });
    window.addEventListener('ultron:compaction-changed', (event) => {
      const detail = (event && event.detail) || {};
      if (detail.status === 'ok') {
        state.compaction = {
          enabled: detail.enabled !== false,
          maxTokens: Number(detail.maxTokens) || 6000,
          keepRecent: Number(detail.keepRecent) || 6,
          stats: detail.stats || state.compaction.stats,
        };
      }
    });
    document.addEventListener('click', (event) => {
      const actionCard = event.target.closest('[data-prompt]');
      if (actionCard && actionCard.dataset.prompt) {
        const input = composerInput();
        if (input) {
          input.value = actionCard.dataset.prompt;
          autosize(input);
        }
        if (state.view === 'routines') switchView('chat');
        submitPrompt();
        return;
      }
      const projectsCard = event.target.closest('[data-projects-open]');
      if (projectsCard) {
        openProjectsLibrary();
        return;
      }
      const settingsCard = event.target.closest('[data-settings-tab]');
      if (settingsCard) {
        openSettings(settingsCard.dataset.settingsTab);
        return;
      }
      const choice = event.target.closest('[data-choice]');
      if (choice) {
        dismissChoices(choice.dataset.choiceAt);
        sendChoice(choice.dataset.choice);
        return;
      }
      const dismiss = event.target.closest('[data-choice-dismiss]');
      if (dismiss) {
        dismissChoices(dismiss.dataset.choiceDismiss);
        return;
      }
      const other = event.target.closest('[data-choice-other]');
      if (other) {
        dismissChoices(other.dataset.choiceOther);
        const input = composerInput();
        if (input) input.focus();
        return;
      }
      const artifact = event.target.closest('[data-artifact]');
      if (artifact) {
        openArtifact(artifact.dataset.artifact);
        return;
      }

      if (!event.target.closest('.plus-wrap')) closePlusMenu();

      /* On a phone-sized window the sidebar is an overlay, so choosing anything
       * in it — or tapping the scrim beside it — dismisses it. Expanding a
       * collapsed section is the one in-sidebar action that keeps it open. */
      if (state.mobileSidebar && !event.target.closest('#u-toggle-sidebar')) {
        const sectionToggle = event.target.closest('.sidebar-section-header[data-section-toggle]');
        if (!sectionToggle) setSidebar(false);
      }

      const sectionHeader = event.target.closest('.sidebar-section-header[data-section-toggle]');
      if (sectionHeader && !event.target.closest('button')) {
        toggleSidebarSection(sectionHeader.dataset.sectionToggle);
        return;
      }

      const button = event.target.closest('button[id]');
      if (!button) return;
      const id = button.id;
      if (id === 'u-theme') toggleTheme();
      else if (id === 'u-toggle-sidebar') setSidebar(!sidebarOpen());
      else if (id === 'u-open-sidebar') setSidebar(true);
      else if (id === 'u-nav-menu') openMainMenu();
      else if (id === 'u-nav-back') navGo(-1);
      else if (id === 'u-nav-forward') navGo(1);
      else if (id === 'u-view-chat' || id === 'u-view-chat-top') switchView('chat');
      else if (id === 'u-view-code' || id === 'u-view-code-top') switchView('code');
      else if (id === 'u-new-session') newSession();
      else if (id === 'u-open-routines') switchView('routines');
      else if (id === 'u-open-customize' || id === 'u-chat-customize') {
        // The Customize button toggles an overlay inside the current view; the
        // chat/code workspace underneath is never replaced. From Routines it
        // opens Customize over Code, since Routines belongs to that sidebar.
        if (customizeVisible()) closeCustomize();
        else openCustomize();
      }
      else if (id === 'u-chat-new') newSession();
      else if (id === 'u-chat-search') {
        // The chat panel's Search opens the same palette as Ctrl+K.
        if (state.searchOpen) closeSearchPalette();
        else openSearchPalette();
      }
      else if (id === 'u-chat-projects') openProjectsLibrary();
      else if (id === 'u-chat-artifacts') openArtifactLibrary();
      else if (id === 'u-chat-filter') {
        const bar = $('#u-chat-search-bar');
        if (bar) {
          bar.classList.toggle('open');
          if (bar.classList.contains('open')) {
            const input = $('#u-chat-search-input');
            if (input) input.focus();
          }
        }
      } else if (id === 'u-chat-pinned-header') {
        state.chatCollapsed.pinned = !state.chatCollapsed.pinned;
        applyChatSection('pinned');
      } else if (id === 'u-chat-tasks-header') {
        state.chatCollapsed.tasks = !state.chatCollapsed.tasks;
        applyChatSection('tasks');
      }
      else if (id === 'u-mode-chip') showModeMenu(button);
      else if (id === 'u-agent-chip') showAgentMenu(button);
      else if (id === 'u-session-heading') openSessionMenu();
      else if (id === 'u-terminal-toggle') toggleTerminal();
      else if (id === 'u-profile') showProfilePopover();
      else if (id === 'u-profile-settings') openSettings('general');
      else if (id === 'u-profile-incognito') toggleIncognito();
      else if (id === 'u-add-project' || id === 'u-chat-add-project') createProject();
      else if (id === 'u-add-group') createGroup();
      else if (id === 'u-status-banner') openFeatures();
      else if (id === 'u-panel-toggle') {
        const button = document.getElementById('u-panel-toggle');
        if (state.panelOpen) closePanel();
        else openPanel(state.panel && state.panel !== 'alerts' ? state.panel : 'changes');
        if (button) button.setAttribute('aria-expanded', String(state.panelOpen));
      }
      else if (id === 'u-alerts-toggle') toggleAlerts();
      else if (id === 'u-recents-sort' || id === 'u-chat-sort') showRecentsMenu(button);
      else if (id === 'u-search-toggle') toggleSearch();
      else if (id === 'u-pinned-header') togglePinned();
      else if (id === 'u-right-close') closePanel();
      else if (id === 'u-notification-close') closeNotifications();
      else if (id === 'u-modal-close') $('#u-modal').hidden = true;
      else if (id === 'u-terminal-clear') {
        const out = $('#u-terminal-output');
        if (out) out.textContent = '';
      } else if (id === 'u-terminal-close') closeTerminal();
    });

    const sidebar = $('#u-sidebar');
    if (sidebar) {
      sidebar.addEventListener('click', async (event) => {
        const pin = event.target.closest('[data-pin-session]');
        if (pin) {
          event.stopPropagation();
          await togglePin(pin.dataset.pinSession);
          return;
        }
        const menu = event.target.closest('[data-session-menu]');
        if (menu) {
          event.stopPropagation();
          openSessionMenu(menu, menu.dataset.sessionMenu);
          return;
        }
        const projectMenu = event.target.closest('[data-project-menu]');
        if (projectMenu) {
          event.stopPropagation();
          openProjectMenu(projectMenu, projectMenu.dataset.projectMenu);
          return;
        }
        const groupMenu = event.target.closest('[data-group-menu]');
        if (groupMenu) {
          event.stopPropagation();
          openGroupMenu(groupMenu, groupMenu.dataset.groupMenu);
          return;
        }
        const groupEdit = event.target.closest('[data-group-edit]');
        if (groupEdit) {
          event.stopPropagation();
          const target = state.groups.find((entry) => entry.id === groupEdit.dataset.groupEdit);
          if (target) await renameGroup(target);
          return;
        }
        const projectEdit = event.target.closest('[data-project-edit]');
        if (projectEdit) {
          event.stopPropagation();
          const project = state.projects.find((entry) => entry.id === projectEdit.dataset.projectEdit);
          if (project) await editProject(project);
          return;
        }
        const projectToggle = event.target.closest('[data-project-toggle]');
        if (projectToggle) {
          event.stopPropagation();
          const group = projectToggle.closest('.project-group');
          if (group) {
            group.classList.toggle('expanded');
            const project = state.projects.find((entry) => entry.id === projectToggle.dataset.projectToggle);
            if (project) {
              project.collapsed = !group.classList.contains('expanded');
              persistSetting('projects', state.projects);
            }
          }
          return;
        }
        const groupToggle = event.target.closest('[data-group-toggle]');
        if (groupToggle) {
          event.stopPropagation();
          const node = groupToggle.closest('.group-group');
          if (node) {
            node.classList.toggle('expanded');
            const target = state.groups.find((entry) => entry.id === groupToggle.dataset.groupToggle);
            if (target) {
              target.collapsed = !node.classList.contains('expanded');
              persistSetting('groups', state.groups);
            }
          }
          return;
        }
        const session = event.target.closest('[data-session]');
        if (session) await loadSession(session.dataset.session);
      });
      sidebar.addEventListener('contextmenu', (event) => {
        const session = event.target.closest('[data-session]');
        if (!session) return;
        event.preventDefault();
        openSessionMenu(session, session.dataset.session, 'right');
      });
      sidebar.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const session = event.target.closest('[data-session]');
        if (!session) return;
        event.preventDefault();
        loadSession(session.dataset.session);
      });
    }

    for (const id of ['session-search', 'u-chat-search-input']) {
      const search = document.getElementById(id);
      if (!search) continue;
      search.addEventListener('input', () => {
        clearTimeout(search.timer);
        search.timer = setTimeout(async () => {
          await refreshSessions(search.value);
          renderSidebarSections();
        }, 120);
      });
      if (id !== 'session-search') continue;
      // The Recents filter is a transient inline field: it folds away as soon
      // as it loses focus, and the filter resets unless a result was clicked
      // (clearing on that click would re-render the list mid-gesture).
      search.addEventListener('blur', (event) => {
        const bar = $('#u-search-bar');
        if (bar) bar.classList.remove('open');
        const next = event.relatedTarget;
        if (next && next.closest && (next.closest('#u-search-toggle') || next.closest('[data-session]'))) return;
        if (state.sessionQuery || search.value) {
          search.value = '';
          state.sessionQuery = '';
          refreshSessions('');
        }
      });
      search.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        search.value = '';
        state.sessionQuery = '';
        refreshSessions('');
        search.blur();
      });
    }

    $$('.right-tab').forEach((tab) => tab.addEventListener('click', () => openPanel(tab.dataset.panel)));
    $('#u-modal').addEventListener('click', (event) => {
      if (event.target === $('#u-modal')) $('#u-modal').hidden = true;
    });
    const termForm = $('#u-terminal-form');
    if (termForm) termForm.addEventListener('submit', submitTerminal);

    document.addEventListener('keydown', async (event) => {
      if (event.repeat) return;
      const target = event.target;
      const typing = target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

      /* Escape is a layered "close the top surface" gesture, not a rebindable
       * command, so it is handled before the configured map. */
      if (event.key === 'Escape') {
        if (state.notificationsOpen) closeNotifications();
        // Escape unwinds one layer at a time: a dialog first, then the library
        // overlay that sits over the chat, then the Routines subpage back to
        // the chat it belongs to.
        if (dialog && !dialog.hidden) {
          hideDialog();
          return;
        }
        if (state.artifactLibraryOpen) {
          closeArtifactLibrary();
          return;
        }
        if (state.projectsLibraryOpen) {
          closeProjectsLibrary();
          return;
        }
        if (state.designLibraryOpen) {
          closeDesignLibrary();
          return;
        }
        if (state.view === 'routines') {
          // Routines belong to the Code surface, so Escape returns to the Code
          // session the user came from instead of starting a fresh chat.
          switchView('code', { push: true });
          return;
        }
        if (customizeOpenFor()) closeCustomize();
        if (window.UltronSearch && window.UltronSearch.isOpen()) window.UltronSearch.close();
        closePlusMenu();
        closePopover();
        closeMenus();
        // The side panel (Changes / Browser / Git / Inbox) is the next layer:
        // Escape closes it before the session reset below can fire.
        if (state.panelOpen) { closePanel(); return; }
        hideDialog();
        if ($('#u-modal') && !$('#u-modal').hidden) $('#u-modal').hidden = true;
        if (window.innerWidth <= 760 && sidebarOpen()) setSidebar(false);
        // In an active conversation Escape returns to the welcome surface for
        // that view instead of leaving the transcript on screen.
        if ((state.view === 'chat' || state.view === 'code')
          && (state.messages.length || state.sessionTitle)) {
          await newSession();
          return;
        }
        return;
      }

      /* Everything else is looked up in the user's shortcut map (F053), so
       * the Settings pane can add, edit and unbind any of these actions. */
      const shortcut = resolveShortcutAction(event, typing);
      if (!shortcut) return;
      event.preventDefault();
      await runShortcutAction(shortcut);
    });

    window.addEventListener('resize', () => {
      const narrow = window.innerWidth <= 760;
      if (narrow !== bindGlobalEvents.narrow) {
        bindGlobalEvents.narrow = narrow;
        if (state.appearance.layout === 'sidebar' || state.appearance.layout === 'topbar') setSidebar(!narrow);
      }
      if (narrow && state.appearance.layout === 'sidebar' && sidebarOpen()) setSidebar(false);
      if (window.innerWidth < 1000 && state.panelOpen) closePanel();
      updateTopbarViews(sidebarOpen());
      const opener = $('#u-open-sidebar');
      if (opener) opener.hidden = sidebarOpen();
    });
    bindGlobalEvents.narrow = window.innerWidth <= 760;
  }

  /* ---------------------------------------------------------- shortcuts
   * A stored binding looks like "Ctrl+Shift+N". Matching is order-insensitive
   * for modifiers and case-insensitive for letters, so hand-edited values in
   * the Settings pane behave the same as captured ones. */
  function keybindingMatches(event, binding) {
    const value = String(binding || '').trim();
    if (!value) return false;
    const parts = value.split('+').map((part) => part.trim()).filter(Boolean);
    if (!parts.length) return false;
    const keyName = parts.pop();
    const mods = parts.map((part) => part.toLowerCase());
    const wantCtrl = mods.includes('ctrl') || mods.includes('cmd') || mods.includes('meta');
    const wantShift = mods.includes('shift');
    const wantAlt = mods.includes('alt');
    if ((event.ctrlKey || event.metaKey) !== wantCtrl) return false;
    if (event.shiftKey !== wantShift) return false;
    if (event.altKey !== wantAlt) return false;
    let key = event.key;
    if (key === 'Esc') key = 'Escape';
    else if (key === ' ') key = 'Space';
    else if (key.length === 1) key = key.toUpperCase();
    return key.toLowerCase() === keyName.toLowerCase();
  }

  /* Shortcuts that would be hostile to fire while the caret is in a field. */
  const SHORTCUT_TYPING_BLOCKED = new Set(['newChat', 'newChatWindow', 'clearChat', 'commandMenu', 'toggleTerminal', 'toggleIncognito']);
  // These are handled by the composer itself, never by the global listener.
  const SHORTCUT_COMPOSER_ONLY = new Set(['submit', 'newline', 'stop', 'fileMention']);

  function resolveShortcutAction(event, typing) {
    const bindings = state.keybindings || {};
    const actions = state.keyActions.length ? state.keyActions.map((entry) => entry.action) : Object.keys(bindings);
    for (const action of actions) {
      if (!action || SHORTCUT_COMPOSER_ONLY.has(action)) continue;
      if (typing && SHORTCUT_TYPING_BLOCKED.has(action)) continue;
      if (keybindingMatches(event, bindings[action])) return action;
    }
    return null;
  }

  async function runShortcutAction(action) {
    switch (action) {
      case 'openSettings': await openSettings('general'); break;
      case 'commandMenu':
        state.searchOpen = !state.searchOpen;
        if (state.searchOpen) openSearchPalette(); else closeSearchPalette();
        break;
      case 'toggleSidebar': setSidebar(!sidebarOpen()); break;
      case 'togglePanel': togglePanel(); break;
      case 'toggleTheme': toggleTheme(); break;
      case 'toggleTerminal': await toggleTerminal(); break;
      case 'viewChat': await switchView('chat'); break;
      case 'viewCode': await switchView('code'); break;
      case 'viewRoutines': await switchView('routines'); break;
      case 'viewCustomize':
        if (customizeOpenFor()) closeCustomize(); else await openCustomize();
        break;
      case 'newChat': await newSession(); break;
      case 'newChatWindow':
        await newSession({ silent: true });
        await openToolWindow('chat', state.sessionId);
        break;
      case 'shortcuts': showShortcuts(); break;
      case 'clearChat': await clearCurrentChat(); break;
      case 'focusComposer': {
        const input = $('#prompt-input');
        if (input) input.focus();
        break;
      }
      case 'toggleArtifacts':
        if (state.artifactLibraryOpen) closeArtifactLibrary(); else await openArtifactLibrary();
        break;
      case 'openProjects':
        if (state.projectsLibraryOpen) closeProjectsLibrary(); else await openProjectsLibrary();
        break;
      case 'toggleIncognito': await toggleIncognito(); break;
      case 'toggleWebSearch':
      case 'toggleMemory': {
        const key = action === 'toggleWebSearch' ? 'webSearchEnabled' : 'memoryEnabled';
        state[key] = !state[key];
        await persistSetting(key, state[key]);
        toast(action === 'toggleWebSearch'
          ? (state[key] ? 'Web search on' : 'Web search off')
          : (state[key] ? 'Memory on' : 'Memory off'));
        break;
      }
      default: break;
    }
  }

  async function clearCurrentChat() {
    if (!state.sessionId) return;
    if (state.running) return toast('Stop the current turn first', 'error');
    await safe('F055', 'clearSession', { sessionId: state.sessionId });
    state.messages = [];
    state.timeline = [];
    state.attachments = [];
    state.sessionTitle = '';
    renderTimeline();
    updateWelcome();
    updateSessionHeading();
    await refreshSessions(state.sessionQuery);
    toast('Session cleared');
  }

  function toggleSearch() {
    const bar = $('#u-search-bar');
    if (!bar) return;
    bar.classList.toggle('open');
    const input = $('#session-search');
    if (bar.classList.contains('open') && input) input.focus();
  }

  function togglePinned() {
    const list = $('#u-pinned');
    const chevron = $('#u-pinned-chevron');
    if (!list) return;
    list.classList.toggle('collapsed');
    if (chevron) chevron.classList.toggle('collapsed', list.classList.contains('collapsed'));
  }

  function openSearchPalette() {
    if (!window.UltronSearch) return toast('Search module unavailable', 'error');
    state.searchOpen = true;
    window.UltronSearch.open({
      onPick: async (item) => {
        state.searchOpen = false;
        if (item.value === 'new-session') await newSession();
        else if (item.value === 'settings') await openSettings('general');
        else if (item.value === 'appearance') await openSettings('appearance');
        else if (item.value === 'usage') { await openSettings('usage'); state.usageOpen = true; }
        else if (item.value === 'incognito') await toggleIncognito();
        else if (item.value === 'export') showExportDialog();
        else if (item.value === 'checkpoints') await openCheckpointsDialog();
        else if (item.value === 'worktrees') await openWorktreesDialog();
        else if (item.value === 'diagnose') await runDiagnostics();
        else if (item.value === 'selfcheck') await runSelfCheck();
        else if (item.kind === 'session') await loadSession(item.value);
        else if (item.kind === 'project') {
          const proj = state.projects.find((p) => p.id === item.value);
          if (proj) toast('Project: ' + proj.name);
        }
      },
    });
  }

  function closeSearchPalette() {
    state.searchOpen = false;
    if (window.UltronSearch) window.UltronSearch.close();
  }

  function syncIncognitoButton() {
    const button = $('#u-profile-incognito');
    if (!button) return;
    button.classList.toggle('active', Boolean(state.incognito));
    button.setAttribute('aria-pressed', String(Boolean(state.incognito)));
    button.title = state.incognito ? 'Exit incognito chat' : 'Incognito chat';
  }

  /* Leave incognito and hand the shell back to the normal chat. The incognito
   * transcript is discarded so private turns can never bleed into a saved chat. */
  async function exitIncognito() {
    if (!window.UltronIncognito) return;
    await window.UltronIncognito.exit();
    state.incognito = false;
    syncIncognitoButton();
    state.messages = [];
    state.timeline = [];
    state.attachments = [];
    state.sessionId = `session-${stamp()}-${Math.random().toString(36).slice(2, 6)}`;
    state.sessionTitle = '';
    state.historyIndex = -1;
    renderTimeline();
    updateWelcome();
    updateSessionHeading();
    await refreshSessions(state.sessionQuery);
    toast('Incognito off — private chat discarded');
  }

  async function toggleIncognito() {
    if (!window.UltronIncognito) return toast('Incognito module unavailable', 'error');
    // Trust the module's own flag too: the welcome's exit button can be reached
    // from a state the renderer has not observed through toggleIncognito().
    if (state.incognito || window.UltronIncognito.isActive()) {
      await exitIncognito();
    } else {
      // Start from a clean transcript so a normal chat never becomes the
      // incognito chat (and vice versa).
      state.messages = [];
      state.timeline = [];
      state.attachments = [];
      state.historyIndex = -1;
      await window.UltronIncognito.enter({ model: state.model });
      state.incognito = true;
      syncIncognitoButton();
      if (typeof window.UltronIncognito.setModels === 'function') {
        window.UltronIncognito.setModels(state.modelOptions || [], state.model);
      }
      renderTimeline();
      const welcome = $('#u-welcome');
      if (welcome) welcome.hidden = true;
      updateSessionHeading();
      const input = composerInput();
      if (input) input.focus();
    }
  }

  /* Status line click opens the usage dashboard. */
  async function openUsageFromStatus() {
    await openSettings('usage');
    state.usageOpen = true;
  }

  function subscribeEvents() {
    if (!api || typeof api.on !== 'function') return;
    try {
      api.on('*', (message) => {
        if (!message || !message.type) return;
        const payload = message.payload || {};
        if (message.type === 'approval:request') showApproval(payload);
        else if (message.type === 'approval:resolved') dismissApproval(payload);
        else if (message.type === 'ask:request') showAsk(payload);
        else if (message.type === 'plan:request') showPlan(payload);
        else if (message.type === 'todo:updated') refreshTodos();
        else if (message.type === 'reasoning:delta') {
          // Live thought chain: the model's reasoning arrives fragment by
          // fragment and lands in the expandable block while it thinks.
          if (payload.tag != null && payload.tag !== state.runToken) return;
          updateLiveReasoning(payload.text);
        } else if (message.type === 'content:delta') {
          if (payload.tag != null && payload.tag !== state.runToken) return;
          updateLiveContent(payload.text);
        } else if (message.type === 'web:open') {
          // The web-search skill opened a search: show it in the live browser
          // that lives in the side panel.
          if (payload.url) openSearchBrowser(payload.url);
        } else if (message.type === 'session:saved') {
          clearTimeout(subscribeEvents.timer);
          subscribeEvents.timer = setTimeout(() => refreshSessions(state.sessionQuery), 350);
        } else if (message.type === 'providers:changed') {
          // A provider was added/removed: rebuild the model picker so the new
          // `provider:model` ids become selectable without a restart.
          clearTimeout(subscribeEvents.providersTimer);
          subscribeEvents.providersTimer = setTimeout(() => refreshModels(true), 400);
        } else if (message.type === 'model:changed') {
          state.model = payload.model || state.model;
          syncModelSelect();
          refreshSettingsChips();
        } else if (message.type === 'mode:changed') {
          state.mode = payload.mode || state.mode;
          refreshSettingsChips();
        } else if (message.type === 'agent:changed') {
          state.agent = payload.agent || state.agent;
          refreshSettingsChips();
        } else if (message.type === 'theme:changed') {
          applyThemeFromStore();
        } else if (message.type === 'notification') {
          toast(`${payload.title || 'Ultron'}: ${payload.body || ''}`);
        } else if (message.type === 'selfcheck:done') {
          toast(`Self-check: ${payload.passed}/${payload.total} features · ${payload.functionsPassed}/${payload.functionsTotal} functions`, payload.failed || payload.functionsFailed ? 'error' : 'info');
        } else if (message.type === 'preview:closed') {
          state.preview = null;
        } else if (message.type === 'tray:new-chat') {
          newSession();
        } else if (message.type === 'tray:open-chat') {
          if (message.id) loadSession(message.id);
        } else if (message.type === 'tray:self-check') {
          runSelfCheck();
        }
      });
    } catch (error) {
      console.warn(`[ultron] event bridge failed: ${error.message}`);
    }
  }

  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', boot);
  else boot();
})();