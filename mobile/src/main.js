// Ultron mobile bootstrap and controller. The core modules own transport and
// storage; this file owns screen state, actions and native integration.
import { getStorage } from './core/storage.js';
import logoUrl from './assets/Ultron.svg';
import { createKeyStore } from './core/keys.js';
import { createSettingsStore } from './core/settings.js';
import { createSessionStore, createSessionData, titleFromMessages } from './core/sessions.js';
import { availableModels, resolveModel, normalizeCustomProvider, BUILTIN_PROVIDERS } from './core/providers.js';
import { runTurn, keyPresence } from './core/agent.js';
import { pickImage, pickTextFile } from './core/attachments.js';
import { testProvider, networkMessage } from './core/direct.js';
import {
  pairBridge,
  remoteInfo,
  remoteModels,
  remoteSessions,
  remoteSession,
  cancelRemote,
} from './core/remote.js';
import { createTranscript } from './ui/transcript.js';
import { createComposer } from './ui/composer.js';
import { createChatsScreen } from './ui/chats.js';
import { createSettingsScreen, policyLabel } from './ui/settings.js';
import { applyTheme } from './ui/theme.js';
import {
  $, $$, icon, toast, haptic, openSheet, closeSheet, isSheetOpen,
  askText, askConfirm, showMenu, copyText,
} from './ui/dom.js';
import {
  escapeHtml, escapeAttr, isNative, platformName, normalizeUrl, uid, formatBytes,
} from './core/util.js';

// Replaced at build time by Vite from mobile/package.json; the fallback keeps
// the module usable when it is imported outside a Vite build.
const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.1.0';

const state = {
  storage: null,
  storageInfo: null,
  settingsStore: null,
  keyStore: null,
  sessionStore: null,
  settings: null,
  session: null,
  sessions: [],
  view: 'chat',
  settingsPage: null,
  search: '',
  models: [],
  remoteModels: [],
  bridgeInfo: null,
  keyPresence: {},
  keyMasks: {},
  remoteSessions: [],
  remoteState: { loading: false, error: '', loaded: false },
  busy: false,
  streaming: null,
  online: navigator.onLine !== false,
  deviceName: '',
};

let transcript = null;
let composer = null;
let chatsScreen = null;
let settingsScreen = null;

/* ------------------------------------------------------------------- boot -- */

function setBoot(text, progress) {
  const status = $('#boot-status');
  const bar = $('#boot-bar');
  if (status) status.textContent = text;
  if (bar) bar.style.width = `${progress}%`;
}

function hideBoot() {
  const app = $('#app');
  if (app) app.hidden = false;
  const boot = $('#boot');
  if (!boot) return;
  boot.classList.add('hidden');
  setTimeout(() => {
    boot.hidden = true;
  }, 400);
}

async function boot() {
  try {
    setBoot('Opening local storage…', 10);
    state.storage = await getStorage();
    state.storageInfo = await state.storage.info();
    state.settingsStore = await createSettingsStore(state.storage);
    state.settings = state.settingsStore.get();
    state.keyStore = await createKeyStore(state.storage);
    state.sessionStore = await createSessionStore(state.storage);
    state.deviceName = state.settings.bridge.deviceName || defaultDeviceName();

    applyTheme(state.settings, { onChange: () => applyTheme(state.settings) });

    setBoot('Restoring chats…', 32);
    await refreshSessions();
    const last = state.settings.lastSessionId
      ? await state.sessionStore.get(state.settings.lastSessionId)
      : null;
    state.session = last || createSessionData({ model: state.settings.model || '' });
    if (!state.session.model) state.session.model = state.settings.model || '';

    transcript = createTranscript({
      root: $('#transcript'),
      onAction: handleTranscriptAction,
    });
    composer = createComposer({
      root: $('#composer'),
      onSend: handleSend,
      onAttach: openAttachmentMenu,
      onPickModel: pickModel,
      onStop: stopTurn,
    });
    chatsScreen = createChatsScreen({
      root: $('#chats-view'),
      onAction: handleChatsAction,
    });
    settingsScreen = createSettingsScreen({ root: $('#settings-view') });

    transcript.setMessages(state.session.messages);
    bindGlobalEvents();

    setBoot('Checking providers…', 58);
    await refreshKeysAndModels();
    await refreshRemoteModels({ quiet: true });

    setBoot('Preparing workspace…', 82);
    renderTopbar();
    renderChats();
    renderSettings();
    updateChrome();
    setView('chat', { initial: true });

    setBoot('Ready', 100);
    setTimeout(hideBoot, 140);

    if (!state.settings.onboardingDone) setTimeout(showOnboarding, 650);
    if (state.settings.mode === 'remote' && state.settings.bridge.token) {
      refreshBridgeInfo(true).then(() => {
        updateChrome();
        if (state.view === 'settings') renderSettings();
      });
    }
    initNative();
  } catch (error) {
    console.error('[ultron] boot failed', error);
    setBoot(`Could not start: ${error.message || error}`, 100);
    toast(error.message || 'Could not start Ultron', 'error', 6000);
  }
}

async function initNative() {
  if (!isNative()) return;
  try {
    const { SplashScreen } = await import('@capacitor/splash-screen');
    await SplashScreen.hide();
  } catch {}
  try {
    const { StatusBar } = await import('@capacitor/status-bar');
    await StatusBar.setOverlaysWebView({ overlay: false });
  } catch {}
  try {
    const { Keyboard } = await import('@capacitor/keyboard');
    Keyboard.addListener('keyboardWillShow', () => {
      setTimeout(() => transcript?.scrollToBottom(true), 140);
    });
  } catch {}
  try {
    const { App } = await import('@capacitor/app');
    App.addListener('backButton', () => {
      if (isSheetOpen()) {
        closeSheet(null);
        return;
      }
      if (state.view === 'settings' && state.settingsPage) {
        openSettingsPage(null);
        return;
      }
      if (state.view !== 'chat') {
        setView('chat');
        return;
      }
      App.exitApp();
    });
  } catch {}
}

/* --------------------------------------------------------------- helpers -- */

function currentSettings() {
  return state.settings;
}

function defaultDeviceName() {
  const platform = platformName();
  if (platform === 'ios') return 'iPhone';
  if (platform === 'android') return 'Android phone';
  return 'This phone';
}

function modeModels(mode = state.settings.mode) {
  return mode === 'remote' ? state.remoteModels : state.models;
}

function modelLabel(id, mode = state.settings.mode) {
  if (!id) return mode === 'remote' ? 'Desktop model' : 'Choose a model';
  const found = modeModels(mode).find((model) => model.id === id);
  return found ? (found.label || found.id) : id;
}

function modelForSend() {
  const session = state.session;
  const list = modeModels();
  let id = session?.model || state.settings.model || '';
  if (state.settings.mode === 'direct') {
    if (!list.some((model) => model.id === id) || !resolveModel(id, state.settings.customProviders || [])) {
      id = list[0]?.id || '';
    }
  } else if (!list.some((model) => model.id === id)) {
    id = list[0]?.id || state.settings.model || '';
  }
  if (session && id && session.model !== id) session.model = id;
  return id;
}

function formatTokens(value) {
  const n = Number(value) || 0;
  if (n < 1000) return String(n);
  return `${(n / 1000).toFixed(n < 10000 ? 1 : 0)}k`;
}

function usageLabel(usage) {
  if (!usage) return '';
  const input = Number(usage.inputTokens) || 0;
  const output = Number(usage.outputTokens) || 0;
  if (!input && !output) return '';
  if (!state.settings.showUsage) return '';
  return `${formatTokens(input)} in · ${formatTokens(output)} out`;
}

async function updateSettings(patch, { silent = false, render = true } = {}) {
  state.settings = await state.settingsStore.save(patch);
  applyTheme(state.settings, { onChange: () => applyTheme(state.settings) });
  if (!silent) {
    updateChrome();
    if (render && state.view === 'settings') renderSettings();
  }
  return state.settings;
}

async function setField(path, value, options = {}) {
  const parts = String(path || '').split('.');
  if (!parts[0]) return;
  const patch = {};
  let node = patch;
  for (let index = 0; index < parts.length - 1; index++) {
    node[parts[index]] = {};
    node = node[parts[index]];
  }
  node[parts[parts.length - 1]] = value;
  await updateSettings(patch, options);
}

async function refreshSessions() {
  state.sessions = await state.sessionStore.list();
}

async function refreshKeysAndModels({ silent = true } = {}) {
  const presence = await keyPresence(state.settings, state.keyStore);
  state.keyPresence = presence;
  const masks = {};
  for (const provider of Object.values(BUILTIN_PROVIDERS)) {
    if (presence[provider.keyName]) masks[provider.id] = await state.keyStore.masked(provider.keyName);
  }
  for (const provider of state.settings.customProviders || []) {
    const key = `provider:${provider.id}`;
    if (presence[key]) masks[provider.id] = await state.keyStore.masked(key);
  }
  state.keyMasks = masks;
  state.models = availableModels({ keys: presence, customProviders: state.settings.customProviders || [] });

  if (state.settings.mode === 'direct') {
    const current = state.settings.model;
    if (!state.models.some((model) => model.id === current)) {
      const next = state.models[0]?.id || '';
      if (next && next !== current) {
        state.settings = await state.settingsStore.save({ model: next });
        if (state.session && !state.session.model) state.session.model = next;
      }
    }
  }
  if (!silent) toast(`${state.models.length} model${state.models.length === 1 ? '' : 's'} available`, 'success');
}

async function refreshRemoteModels({ quiet = true } = {}) {
  const bridge = state.settings.bridge;
  if (!bridge.token) {
    state.remoteModels = [];
    return [];
  }
  try {
    const response = await remoteModels(state.settings);
    const list = (response.models || []).map((model) => ({
      ...model,
      label: model.label || model.id,
      providerName: model.providerName || model.provider || 'Desktop',
    }));
    state.remoteModels = list;
    if (state.settings.mode === 'remote' && list.length) {
      const current = state.settings.model;
      if (!list.some((model) => model.id === current)) {
        const next = list[0].id;
        state.settings = await state.settingsStore.save({ model: next });
        if (state.session) state.session.model = next;
      }
    }
    return list;
  } catch (error) {
    if (!quiet) toast(error.message || 'Could not list desktop models', 'error', 4200);
    return [];
  }
}

async function refreshBridgeInfo(quiet = false) {
  if (!state.settings.bridge.token) return null;
  try {
    const info = await remoteInfo(state.settings);
    state.bridgeInfo = info;
    const patch = {};
    if (info.hostname) patch.desktopName = info.hostname;
    if (info.workspace) patch.workspace = info.workspace;
    if (info.toolPolicy) patch.policy = state.settings.bridge.policy || info.toolPolicy;
    if (Object.keys(patch).length) {
      state.settings = await state.settingsStore.save({ bridge: patch });
    }
    return info;
  } catch (error) {
    if (!quiet) toast(networkMessage(error), 'error', 4800);
    return null;
  }
}

function persistSession() {
  const session = state.session;
  if (!session || session.incognito) return Promise.resolve();
  if (!session.messages.length) return Promise.resolve();
  return (async () => {
    if (!session.title || session.title === 'New chat') {
      session.title = titleFromMessages(session.messages);
    }
    const saved = await state.sessionStore.save(session);
    session.title = saved.title;
    session.updatedAt = saved.updatedAt;
    if (state.settings.lastSessionId !== session.id) {
      state.settings = await state.settingsStore.save({ lastSessionId: session.id });
    }
    await refreshSessions();
    updateChrome();
    if (state.view === 'chats') renderChats();
  })();
}

function setBusy(value) {
  state.busy = Boolean(value);
  composer?.setBusy(state.busy);
}

/* ----------------------------------------------------------------- chrome -- */

function renderTopbar() {
  const bar = $('#topbar');
  if (!bar) return;
  const avatar = `<span class="avatar"><img src="${logoUrl}" alt="" /></span>`;
  if (state.view === 'chat') {
    const session = state.session;
    const remote = state.settings.mode === 'remote';
    const badge = remote
      ? '<span class="badge-mode remote">Desktop</span>'
      : '<span class="badge-mode">Phone</span>';
    const incognito = session?.incognito ? '<span class="badge-mode incognito">Incognito</span>' : '';
    const model = modelLabel(session?.model || state.settings.model);
    bar.innerHTML = `${avatar}
      <div class="topbar-title">
        <strong>${escapeHtml(session?.title || 'New chat')}</strong>
        <span>${badge}${model ? `<span class="model-badge">${escapeHtml(model)}</span>` : ''}${incognito}</span>
      </div>
      <div class="topbar-actions">
        <button type="button" class="icon-btn ghost" data-action="new-chat" aria-label="New chat">${icon('plus', 20)}</button>
        <button type="button" class="icon-btn ghost" data-action="chat-menu" aria-label="Chat actions">${icon('more', 20)}</button>
      </div>`;
    return;
  }
  if (state.view === 'chats') {
    const paired = Boolean(state.settings.bridge.token);
    bar.innerHTML = `${avatar}
      <div class="topbar-title">
        <strong>Chats</strong>
        <span>${state.sessions.length} saved on this phone</span>
      </div>
      <div class="topbar-actions">
        ${paired ? `<button type="button" class="icon-btn ghost" data-action="refresh-remote" aria-label="Refresh desktop chats">${icon('refresh', 18)}</button>` : ''}
        <button type="button" class="icon-btn ghost" data-action="new-chat" aria-label="New chat">${icon('plus', 20)}</button>
      </div>`;
    return;
  }
  bar.innerHTML = `${avatar}
    <div class="topbar-title">
      <strong>Settings</strong>
      <span>Ultron mobile ${APP_VERSION}</span>
    </div>
    <div class="topbar-actions"></div>`;
}

function setView(view, { initial = false } = {}) {
  state.view = ['chat', 'chats', 'settings'].includes(view) ? view : 'chat';
  for (const name of ['chat', 'chats', 'settings']) {
    const section = document.getElementById(`${name}-view`);
    if (section) section.hidden = name !== state.view;
  }
  for (const tab of $$('#tabbar .tab')) {
    tab.classList.toggle('active', tab.dataset.tab === state.view);
  }
  if (!initial) composer?.blur();
  if (state.view === 'chats') {
    renderChats();
    maybeLoadRemoteSessions();
  }
  if (state.view === 'settings') renderSettings();
  if (state.view === 'chat') transcript?.scrollToBottom(true);
  renderTopbar();
}

function updateChrome() {
  renderTopbar();
  if (!composer) return;
  const remote = state.settings.mode === 'remote';
  const paired = Boolean(state.settings.bridge.token);
  const session = state.session;
  composer.setModel(
    modelLabel(session?.model || state.settings.model),
    remote
      ? (paired ? (state.bridgeInfo?.hostname || state.settings.bridge.desktopName || 'Desktop') : 'Not paired')
      : 'On this phone',
  );
  composer.setPlaceholder(remote ? 'Message your desktop…' : 'Message Ultron…');

  let notice = '';
  let kind = '';
  if (!state.online) {
    notice = 'No network connection. LAN pairing may still work while on Wi-Fi.';
    kind = 'warn';
  } else if (remote && !paired) {
    notice = 'Pair with Ultron desktop in Settings → Connection to use this mode.';
    kind = 'warn';
  } else if (!remote && !state.models.length) {
    notice = 'Add a provider key in Settings → Providers to start chatting.';
    kind = 'warn';
  } else if (session?.incognito) {
    notice = 'Incognito chat — not saved on this phone.';
  }
  composer.setNotice(notice, kind);

  transcript?.setWelcome({
    mode: state.settings.mode,
    remoteName: state.bridgeInfo?.hostname || state.settings.bridge.desktopName || '',
    model: modelLabel(session?.model || state.settings.model),
    ready: remote ? paired : state.models.length > 0,
  });
}

function renderChats() {
  if (!chatsScreen) return;
  const query = state.search.trim().toLowerCase();
  const entries = query
    ? state.sessions.filter((entry) => String(entry.title || '').toLowerCase().includes(query))
    : state.sessions;
  chatsScreen.render({
    entries,
    activeId: state.session?.id || '',
    query: state.search,
    mode: state.settings.mode,
    remote: {
      connected: Boolean(state.settings.bridge.token) && state.settings.mode === 'remote',
      sessions: state.remoteSessions,
      loading: state.remoteState.loading,
      error: state.remoteState.error,
    },
  });
}

function renderSettings() {
  if (!settingsScreen) return;
  settingsScreen.render({
    page: state.settingsPage,
    settings: state.settings,
    models: state.models,
    remoteModels: state.remoteModels,
    bridgeInfo: state.bridgeInfo,
    keyPresence: state.keyPresence,
    keyMasks: state.keyMasks,
    version: APP_VERSION,
    storageBackend: state.storage?.backend || 'custom',
    storageInfo: state.storageInfo,
    storageNote: storageNote(),
    native: isNative(),
    platform: platformName(),
    deviceName: state.deviceName || defaultDeviceName(),
  });
}

function openSettingsPage(page) {
  state.settingsPage = page || null;
  if (state.view !== 'settings') {
    setView('settings');
  } else {
    renderSettings();
    renderTopbar();
  }
  if (page === 'models' && state.settings.mode === 'remote' && !state.remoteModels.length) {
    refreshRemoteModels({ quiet: true }).then(() => {
      updateChrome();
      if (state.settingsPage === 'models') renderSettings();
    });
  }
}

/* ------------------------------------------------------------------ turns -- */

async function handleSend({ text, attachments = [] }) {
  if (state.busy) {
    toast('Wait for the current reply, or tap stop.', 'error');
    return;
  }
  const session = state.session;
  if (!session) return;
  if (!text.trim() && !attachments.length) return;

  if (state.settings.mode === 'direct' && !state.models.length) {
    toast('Add a provider key in Settings → Providers first.', 'error');
    openSettingsPage('providers');
    return;
  }
  if (state.settings.mode === 'remote' && !state.settings.bridge.token) {
    toast('Pair with your Ultron desktop in Settings → Connection first.', 'error');
    openSettingsPage('connection');
    return;
  }

  const userMessage = {
    id: uid('msg'),
    role: 'user',
    content: text,
    attachments,
    createdAt: new Date().toISOString(),
  };
  session.messages.push(userMessage);
  if (!session.title || session.title === 'New chat') {
    session.title = titleFromMessages(session.messages);
  }
  transcript.append(userMessage);
  composer.clear();
  transcript.scrollToBottom(true);
  await persistSession();
  updateChrome();
  await startAssistantTurn();
}

async function startAssistantTurn() {
  const session = state.session;
  if (!session) return;
  const model = modelForSend();
  const assistant = {
    id: uid('msg'),
    role: 'assistant',
    content: '',
    reasoning: '',
    tools: [],
    model,
    provider: state.settings.mode === 'remote' ? 'Desktop' : '',
    usage: null,
    streaming: true,
    statusText: 'Thinking…',
    createdAt: new Date().toISOString(),
  };
  session.messages.push(assistant);
  transcript.append(assistant);
  transcript.scrollToBottom(true);
  setBusy(true);

  const controller = new AbortController();
  state.streaming = { controller, assistantId: assistant.id };
  const history = session.messages.filter((message) => message.id !== assistant.id);

  try {
    const result = await runTurn({
      settings: state.settings,
      keyStore: state.keyStore,
      messages: history,
      model,
      session,
      signal: controller.signal,
      onEvent: (event) => handleTurnEvent(assistant, event),
    });
    assistant.streaming = false;
    if (result.content) assistant.content = result.content;
    if (result.reasoning) assistant.reasoning = result.reasoning;
    if (result.usage) assistant.usage = result.usage;
    if (result.model) assistant.model = result.model;
    if (result.providerName) assistant.provider = result.providerName;
    assistant.usageLabel = usageLabel(assistant.usage);
    if (result.mode === 'remote' && result.saved) session.remoteSessionId = result.saved;
    if (!String(assistant.content || '').trim()) {
      throw new Error('The model returned an empty reply.');
    }
    transcript.update(assistant);
    if (state.settings.haptics) haptic('success');
  } catch (error) {
    assistant.streaming = false;
    const cancelled = controller.signal.aborted;
    if (cancelled) {
      if (!String(assistant.content || '').trim()) {
        session.messages = session.messages.filter((message) => message.id !== assistant.id);
        transcript.remove(assistant.id);
      } else {
        assistant.statusText = '';
        transcript.update(assistant);
      }
      toast('Reply stopped', 'info', 1600);
    } else {
      const message = error?.message || 'The reply failed.';
      if (!String(assistant.content || '').trim()) {
        assistant.role = 'system';
        assistant.error = true;
        assistant.content = message;
        assistant.model = '';
        assistant.usageLabel = '';
        transcript.update(assistant);
      } else {
        assistant.usageLabel = '';
        transcript.update(assistant);
        addSystemNote(`The reply stopped early: ${message}`, { error: true });
      }
      toast(message, 'error', 5600);
      if (state.settings.haptics) haptic('error');
    }
  } finally {
    state.streaming = null;
    setBusy(false);
    await persistSession();
    updateChrome();
  }
}

function handleTurnEvent(assistant, event) {
  switch (event.type) {
    case 'start': {
      if (event.model) assistant.model = event.model;
      if (event.providerName) assistant.provider = event.providerName;
      transcript.update(assistant);
      break;
    }
    case 'thinking': {
      assistant.statusText = event.turn && event.turn > 1 ? `Thinking · step ${event.turn}` : 'Thinking…';
      transcript.setStatus(assistant.id, assistant.statusText);
      break;
    }
    case 'delta': {
      assistant.content += event.text || '';
      assistant.statusText = '';
      transcript.setContent(assistant.id, assistant.content, true);
      break;
    }
    case 'reasoning': {
      assistant.reasoning = `${assistant.reasoning || ''}${event.text || ''}`;
      transcript.setReasoning(assistant.id, assistant.reasoning);
      break;
    }
    case 'tool': {
      applyToolEvent(assistant, event);
      transcript.setTools(assistant.id, assistant.tools);
      break;
    }
    case 'usage': {
      assistant.usage = event.usage || assistant.usage;
      break;
    }
    case 'notice': {
      if (event.text) toast(event.text, 'info');
      break;
    }
    default:
      break;
  }
}

function applyToolEvent(assistant, event) {
  if (!Array.isArray(assistant.tools)) assistant.tools = [];
  if (event.phase === 'start') {
    assistant.tools.push({
      id: uid('tool'),
      name: event.name || 'tool',
      args: event.args || {},
      status: 'running',
      phase: 'start',
    });
    return;
  }
  let tool = [...assistant.tools].reverse().find((item) => item.name === event.name && item.status === 'running');
  if (!tool) {
    tool = { id: uid('tool'), name: event.name || 'tool', args: {}, status: 'running', phase: 'start' };
    assistant.tools.push(tool);
  }
  tool.phase = 'done';
  tool.status = event.status === 'error' ? 'error' : 'ok';
  tool.output = event.output;
}

function stopTurn() {
  if (!state.streaming) return;
  try {
    state.streaming.controller.abort();
  } catch {}
  if (state.settings.mode === 'remote' && state.settings.bridge.token) {
    cancelRemote(state.settings).catch(() => {});
  }
  if (state.settings.haptics) haptic('medium');
}

function addSystemNote(text, { error = false } = {}) {
  if (!state.session) return;
  const note = {
    id: uid('msg'),
    role: 'system',
    content: text,
    error,
    createdAt: new Date().toISOString(),
  };
  state.session.messages.push(note);
  transcript.append(note);
  transcript.scrollToBottom();
}

/* ------------------------------------------------------------------- chat -- */

async function newChat(overrides = {}) {
  if (state.busy) {
    toast('Stop the current reply first.', 'error');
    return;
  }
  if (state.session?.messages.length) await persistSession();
  state.session = createSessionData({ model: state.settings.model || '', ...overrides });
  transcript.setMessages([]);
  composer.clear();
  setView('chat');
  updateChrome();
}

async function openChat(id) {
  if (state.busy) {
    toast('Stop the current reply first.', 'error');
    return;
  }
  if (state.session?.id === id && state.view === 'chat') return;
  const session = await state.sessionStore.get(id);
  if (!session) {
    toast('That chat was not found.', 'error');
    return;
  }
  if (!session.model) session.model = state.settings.model || '';
  state.session = session;
  transcript.setMessages(session.messages);
  setView('chat');
  updateChrome();
  requestAnimationFrame(() => transcript.scrollToBottom(true));
}

async function handleTranscriptAction(event) {
  const session = state.session;
  if (!session) return;
  if (event.type === 'suggestion') {
    composer.setText(event.text || '');
    await handleSend({ text: event.text || '', attachments: [] });
    return;
  }
  if (event.type === 'copy') {
    const message = session.messages.find((item) => item.id === event.id);
    if (!message) return;
    const ok = await copyText(message.content || '');
    toast(ok ? 'Copied' : 'Could not copy', ok ? 'success' : 'error', 1600);
    return;
  }
  if (event.type === 'regenerate') {
    if (state.busy) {
      toast('Stop the current reply first.', 'error');
      return;
    }
    const index = session.messages.findIndex((item) => item.id === event.id);
    if (index < 0) return;
    session.messages = session.messages.slice(0, index);
    transcript.setMessages(session.messages);
    if (!session.messages.some((item) => item.role === 'user')) return;
    await persistSession();
    await startAssistantTurn();
  }
}

async function chatMenu() {
  const session = state.session;
  if (!session) return;
  const remote = state.settings.mode === 'remote';
  const items = [
    { label: 'New chat', icon: 'plus', value: 'new' },
    { label: 'Rename chat', icon: 'edit', value: 'rename' },
    { label: session.pinned ? 'Unpin chat' : 'Pin chat', icon: 'pin', value: 'pin' },
    { label: 'Export transcript', icon: 'share', value: 'export' },
    ...(remote ? [] : [{ label: session.incognito ? 'Save this chat' : 'Incognito chat', icon: 'lock', value: 'incognito' }]),
    { label: 'Clear messages', icon: 'trash', value: 'clear' },
    { label: 'Delete chat', icon: 'trash', danger: true, value: 'delete' },
  ];
  const choice = await showMenu({ title: session.title || 'Chat', items });
  if (!choice) return;
  if (choice === 'new') return newChat();
  if (choice === 'rename') {
    const title = await askText({ title: 'Rename chat', label: 'Title', value: session.title === 'New chat' ? '' : session.title });
    if (title == null) return;
    session.title = title;
    if (session.id) await state.sessionStore.rename(session.id, title);
    await refreshSessions();
    updateChrome();
    toast('Chat renamed', 'success', 1800);
    return;
  }
  if (choice === 'pin') {
    session.pinned = !session.pinned;
    if (session.id) await state.sessionStore.setPinned(session.id, session.pinned);
    await refreshSessions();
    updateChrome();
    toast(session.pinned ? 'Chat pinned' : 'Chat unpinned', 'success', 1800);
    return;
  }
  if (choice === 'export') {
    await shareText({ title: session.title, text: sessionMarkdown(session) });
    return;
  }
  if (choice === 'incognito') {
    if (session.incognito) {
      session.incognito = false;
      await persistSession();
      toast('Incognito off — this chat is saved.', 'success');
    } else {
      session.incognito = true;
      if (session.id) await state.sessionStore.remove(session.id);
      await refreshSessions();
      toast('Incognito on — this chat will not be saved.', 'info');
    }
    updateChrome();
    return;
  }
  if (choice === 'clear') {
    const ok = await askConfirm({ title: 'Clear messages?', message: 'This removes every message in this chat.', confirmLabel: 'Clear', danger: true });
    if (!ok) return;
    if (session.id) await state.sessionStore.remove(session.id);
    state.session = createSessionData({ model: state.settings.model || '' });
    transcript.setMessages([]);
    await refreshSessions();
    updateChrome();
    toast('Chat cleared', 'success');
    return;
  }
  if (choice === 'delete') {
    const ok = await askConfirm({ title: 'Delete chat?', message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    if (session.id) await state.sessionStore.remove(session.id);
    state.session = createSessionData({ model: state.settings.model || '' });
    transcript.setMessages([]);
    await refreshSessions();
    updateChrome();
    toast('Chat deleted', 'success');
  }
}

async function shareText({ title, text }) {
  const value = String(text || '');
  if (isNative()) {
    try {
      const { Share } = await import('@capacitor/share');
      await Share.share({ title: title || 'Ultron', text: value });
      return true;
    } catch {}
  }
  const ok = await copyText(value);
  toast(ok ? 'Copied to clipboard' : 'Could not share', ok ? 'success' : 'error');
  return ok;
}

function sessionMarkdown(session) {
  const lines = [`# ${session.title || 'Ultron chat'}`, `_${new Date(session.updatedAt || Date.now()).toLocaleString()}_`, ''];
  for (const message of session.messages || []) {
    if (message.role === 'user') {
      lines.push('## You', '', String(message.content || ''), '');
      for (const attachment of message.attachments || []) {
        lines.push(`Attachment: ${attachment.name || attachment.kind || 'file'}`, '');
      }
    } else if (message.role === 'assistant') {
      lines.push('## Ultron', '', String(message.content || ''), '');
      if (message.reasoning) lines.push('<details><summary>Reasoning</summary>', '', message.reasoning, '', '</details>', '');
    } else if (message.role === 'system') {
      lines.push('> ' + String(message.content || '').replace(/\n/g, '\n> '), '');
    }
  }
  return lines.join('\n');
}

/* ------------------------------------------------------------------ chats -- */

function handleChatsAction(event) {
  if (event.type === 'search') {
    state.search = event.value || '';
    renderChats();
  }
}

async function chatRowMenu(id) {
  const entry = state.sessions.find((item) => item.id === id);
  if (!entry) return;
  const choice = await showMenu({
    title: entry.title || 'Chat',
    items: [
      { label: 'Open', icon: 'chat', value: 'open' },
      { label: 'Rename', icon: 'edit', value: 'rename' },
      { label: entry.pinned ? 'Unpin' : 'Pin', icon: 'pin', value: 'pin' },
      { label: 'Delete', icon: 'trash', danger: true, value: 'delete' },
    ],
  });
  if (!choice) return;
  if (choice === 'open') return openChat(id);
  if (choice === 'rename') {
    const title = await askText({ title: 'Rename chat', label: 'Title', value: entry.title || '' });
    if (title == null) return;
    await state.sessionStore.rename(id, title);
    if (state.session?.id === id) state.session.title = title;
    await refreshSessions();
    renderChats();
    updateChrome();
    return;
  }
  if (choice === 'pin') {
    await state.sessionStore.setPinned(id, !entry.pinned);
    if (state.session?.id === id) state.session.pinned = !entry.pinned;
    await refreshSessions();
    renderChats();
    return;
  }
  if (choice === 'delete') {
    const ok = await askConfirm({ title: 'Delete chat?', message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    await state.sessionStore.remove(id);
    if (state.session?.id === id) {
      state.session = createSessionData({ model: state.settings.model || '' });
      transcript.setMessages([]);
      updateChrome();
    }
    await refreshSessions();
    renderChats();
    toast('Chat deleted', 'success');
  }
}

async function maybeLoadRemoteSessions() {
  if (state.settings.mode !== 'remote' || !state.settings.bridge.token) return;
  if (state.remoteState.loading || state.remoteState.loaded) return;
  await loadRemoteSessions();
}

async function loadRemoteSessions() {
  if (!state.settings.bridge.token) return;
  state.remoteState = { ...state.remoteState, loading: true, error: '' };
  renderChats();
  try {
    const response = await remoteSessions(state.settings);
    state.remoteSessions = response.sessions || [];
    state.remoteState = { loading: false, error: '', loaded: true };
  } catch (error) {
    state.remoteState = { loading: false, error: networkMessage(error), loaded: true };
  }
  renderChats();
}

async function openRemoteChat(id) {
  if (state.busy) {
    toast('Stop the current reply first.', 'error');
    return;
  }
  try {
    const data = await remoteSession(state.settings, id);
    if (data.status === 'error') throw new Error(data.detail || data.error || 'Could not load the desktop chat.');
    const session = mapRemoteSession(data);
    await state.sessionStore.save(session);
    await refreshSessions();
    await openChat(session.id);
    toast('Desktop chat imported', 'success');
  } catch (error) {
    toast(networkMessage(error), 'error', 5000);
  }
}

function mapRemoteSession(data) {
  const meta = data.meta || {};
  const messages = [];
  let lastAssistant = null;
  let pendingReasoning = '';
  for (const entry of data.messages || []) {
    if (!entry || !entry.role) continue;
    if (entry.role === 'user') {
      messages.push({
        id: uid('msg'),
        role: 'user',
        content: String(entry.content || ''),
        createdAt: meta.createdAt || meta.updatedAt,
      });
      lastAssistant = null;
      pendingReasoning = '';
    } else if (entry.role === 'assistant') {
      const message = {
        id: uid('msg'),
        role: 'assistant',
        content: String(entry.content || ''),
        reasoning: pendingReasoning,
        tools: [],
        model: meta.model || '',
        provider: 'Desktop',
        createdAt: entry.createdAt || meta.updatedAt || meta.createdAt,
      };
      for (const call of entry.toolCalls || []) {
        message.tools.push({
          id: uid('tool'),
          name: call.name || call.tool || 'tool',
          args: call.args || call.arguments || {},
          status: 'ok',
          phase: 'done',
        });
      }
      if (!message.content && !message.tools.length) continue;
      messages.push(message);
      lastAssistant = message;
      pendingReasoning = '';
    } else if (entry.role === 'reasoning') {
      const text = String(entry.reasoning || entry.content || '');
      if (lastAssistant) {
        lastAssistant.reasoning = [lastAssistant.reasoning, text].filter(Boolean).join('\n\n');
      } else {
        pendingReasoning = [pendingReasoning, text].filter(Boolean).join('\n\n');
      }
    } else if (entry.role === 'tool' && lastAssistant) {
      lastAssistant.tools.push({
        id: uid('tool'),
        name: entry.name || entry.tool || 'tool',
        args: {},
        output: entry.content,
        status: 'ok',
        phase: 'done',
      });
    }
  }
  return createSessionData({
    title: meta.title || titleFromMessages(messages) || 'Desktop chat',
    createdAt: meta.createdAt || new Date().toISOString(),
    model: meta.model || state.settings.model || '',
    remoteSessionId: data.id || meta.id || '',
    messages,
  });
}

/* -------------------------------------------------------------- providers -- */

function providerForKey(key) {
  if (BUILTIN_PROVIDERS[key]) return BUILTIN_PROVIDERS[key];
  if (String(key).startsWith('provider:')) {
    const id = String(key).slice('provider:'.length);
    return (state.settings.customProviders || []).find((provider) => provider.id === id) || null;
  }
  return null;
}

async function setKey(key) {
  const provider = providerForKey(key);
  if (!provider) {
    toast('That provider no longer exists.', 'error');
    return;
  }
  const value = await askText({
    title: `${provider.name} API key`,
    label: 'API key',
    description: provider.custom
      ? `Stored as provider:${provider.id}. It is sent only to ${provider.baseUrl || 'this endpoint'}.`
      : `Get a key from ${provider.name}, then paste it here. It stays on this phone.`,
    placeholder: 'sk-…',
    type: 'password',
    confirmLabel: 'Save key',
  });
  if (value == null) return;
  const ok = await state.keyStore.set(key, value);
  if (!ok) {
    toast('That key looks empty.', 'error');
    return;
  }
  await refreshKeysAndModels({ silent: true });
  await refreshRemoteModels({ quiet: true });
  updateChrome();
  renderSettings();
  toast(`${provider.name} key saved`, 'success');
}

async function clearKey(key) {
  const provider = providerForKey(key);
  const ok = await askConfirm({
    title: 'Remove key?',
    message: `Remove the saved key for ${provider ? provider.name : key}? Chats and other providers are not affected.`,
    confirmLabel: 'Remove',
    danger: true,
  });
  if (!ok) return;
  await state.keyStore.remove(key);
  await refreshKeysAndModels({ silent: true });
  updateChrome();
  renderSettings();
  toast('Key removed', 'success');
}

async function testKey(key) {
  const provider = providerForKey(key);
  if (!provider) return;
  const value = await state.keyStore.get(key);
  if (!value) {
    toast('Add a key first.', 'error');
    return;
  }
  toast(`Testing ${provider.name}…`);
  try {
    const result = await testProvider({ provider: { ...provider, key: value }, key: value });
    toast(`${provider.name}: ${result.detail || 'connection works'}`, 'success', 4200);
  } catch (error) {
    toast(networkMessage(error), 'error', 6000);
  }
}

async function openProviderSheet(existing = null) {
  const provider = existing || {
    name: '',
    baseUrl: '',
    protocol: 'openai',
    models: [],
    defaultModel: '',
  };
  openSheet({
    title: existing ? 'Edit provider' : 'Add provider',
    body: `
      <label class="field"><span>Name</span>
        <input id="provider-name" value="${escapeAttr(provider.name || '')}" placeholder="My endpoint" autocapitalize="words" />
      </label>
      <label class="field"><span>Base URL</span>
        <input id="provider-url" value="${escapeAttr(provider.baseUrl || '')}" placeholder="https://api.example.com/v1" inputmode="url" autocapitalize="off" spellcheck="false" />
      </label>
      <label class="field"><span>Protocol</span>
        <select id="provider-protocol">
          <option value="openai" ${provider.protocol === 'openai' ? 'selected' : ''}>OpenAI compatible</option>
          <option value="anthropic" ${provider.protocol === 'anthropic' ? 'selected' : ''}>Anthropic</option>
          <option value="gemini" ${provider.protocol === 'gemini' ? 'selected' : ''}>Gemini</option>
        </select>
      </label>
      <label class="field"><span>Models (one per line)</span>
        <textarea id="provider-models" placeholder="my-model-v1">${escapeHtml((provider.models || []).join('\n'))}</textarea>
      </label>
      <label class="field"><span>Default model</span>
        <input id="provider-default" value="${escapeAttr(provider.defaultModel || '')}" placeholder="my-model-v1" autocapitalize="off" spellcheck="false" />
        <span class="hint">Optional. Defaults to the first model in the list.</span>
      </label>
    `,
    actions: `<button type="button" class="btn ghost" data-provider-cancel>Cancel</button><button type="button" class="btn primary" data-provider-save>${existing ? 'Save' : 'Add provider'}</button>`,
    onMount(root, sheet) {
      root.querySelector('[data-provider-cancel]')?.addEventListener('click', () => sheet.close(null));
      root.querySelector('[data-provider-save]')?.addEventListener('click', async () => {
        const name = root.querySelector('#provider-name')?.value.trim() || '';
        const baseUrl = root.querySelector('#provider-url')?.value.trim() || '';
        const protocol = root.querySelector('#provider-protocol')?.value || 'openai';
        const models = (root.querySelector('#provider-models')?.value || '')
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean);
        const defaultModel = root.querySelector('#provider-default')?.value.trim() || '';
        if (!name) {
          toast('Give the provider a name.', 'error');
          return;
        }
        if (!baseUrl) {
          toast('A base URL is required.', 'error');
          return;
        }
        if (!models.length) {
          toast('Add at least one model name.', 'error');
          return;
        }
        const next = normalizeCustomProvider({
          id: existing?.id,
          name,
          baseUrl,
          protocol,
          models,
          defaultModel,
          createdAt: existing?.createdAt,
        });
        const others = (state.settings.customProviders || []).filter((item) => item.id !== next.id);
        await updateSettings({ customProviders: [...others, next] });
        await refreshKeysAndModels({ silent: true });
        await refreshRemoteModels({ quiet: true });
        sheet.close(null);
        updateChrome();
        renderSettings();
        toast(existing ? 'Provider updated' : 'Provider added', 'success');
      });
    },
  });
}

async function removeProvider(id) {
  const provider = (state.settings.customProviders || []).find((item) => item.id === id);
  if (!provider) return;
  const ok = await askConfirm({
    title: 'Remove provider?',
    message: `Remove ${provider.name} and its saved key? Models from this provider will disappear.`,
    confirmLabel: 'Remove',
    danger: true,
  });
  if (!ok) return;
  await state.keyStore.remove(`provider:${provider.id}`);
  await updateSettings({
    customProviders: (state.settings.customProviders || []).filter((item) => item.id !== id),
  });
  await refreshKeysAndModels({ silent: true });
  await refreshRemoteModels({ quiet: true });
  updateChrome();
  renderSettings();
  toast('Provider removed', 'success');
}

/* ------------------------------------------------------------------ model -- */

async function pickModel() {
  if (state.settings.mode === 'remote' && !state.remoteModels.length) {
    await refreshRemoteModels({ quiet: true });
  }
  const models = modeModels();
  if (!models.length) {
    toast(
      state.settings.mode === 'remote'
        ? 'No desktop models yet. Pair the desktop and add a provider there.'
        : 'Add a provider key first.',
      'error',
    );
    openSettingsPage(state.settings.mode === 'remote' ? 'connection' : 'providers');
    return;
  }
  const current = state.session?.model || state.settings.model;
  const choice = await showMenu({
    title: 'Choose a model',
    items: models.map((model) => ({
      label: model.label || model.id,
      description: model.id,
      trailing: model.id === current ? 'Selected' : '',
      value: model.id,
    })),
  });
  if (choice) await selectModel(choice);
}

async function selectModel(id) {
  if (!id) return;
  await updateSettings({ model: id }, { render: false });
  if (state.session) state.session.model = id;
  await persistSession();
  updateChrome();
  toast(`Using ${modelLabel(id)}`, 'success', 2200);
}

/* ------------------------------------------------------------- connection -- */

async function setMode(mode) {
  if (mode !== 'direct' && mode !== 'remote') return;
  if (mode === state.settings.mode) return;
  if (mode === 'remote') await refreshRemoteModels({ quiet: true });
  const list = modeModels(mode);
  const current = state.settings.model;
  const patch = { mode };
  if (list.length && !list.some((model) => model.id === current)) patch.model = list[0].id;
  state.settings = await state.settingsStore.save(patch);
  if (state.session) state.session.model = state.settings.model;
  applyTheme(state.settings, { onChange: () => applyTheme(state.settings) });
  updateChrome();
  renderSettings();
  toast(mode === 'remote' ? 'Desktop mode' : 'Direct mode', 'success', 1600);
}

async function pairDesktop() {
  const urlInput = $('[data-field="bridge.url"]');
  const codeInput = $('#pair-code');
  const deviceInput = $('[data-field="bridge.deviceName"]');
  const url = normalizeUrl(urlInput?.value || state.settings.bridge.url || '');
  const code = String(codeInput?.value || '').replace(/\D/g, '');
  const device = String(deviceInput?.value || state.settings.bridge.deviceName || state.deviceName || defaultDeviceName()).trim();
  if (!url) {
    toast('Enter the address shown on the desktop.', 'error');
    return;
  }
  if (code.length !== 6) {
    toast('Enter the six-digit pairing code.', 'error');
    return;
  }
  toast('Pairing…');
  try {
    const result = await pairBridge({ url, code, deviceName: device });
    state.settings = await state.settingsStore.save({
      mode: 'remote',
      bridge: {
        url: result.url,
        token: result.token,
        deviceName: device,
        desktopName: result.desktop?.name || '',
        workspace: result.desktop?.workspace || '',
        connectedAt: new Date().toISOString(),
        policy: state.settings.bridge.policy || 'read-only',
      },
    });
    state.deviceName = device;
    applyTheme(state.settings, { onChange: () => applyTheme(state.settings) });
    await refreshBridgeInfo(true);
    await refreshRemoteModels({ quiet: true });
    await refreshKeysAndModels({ silent: true });
    updateChrome();
    renderSettings();
    toast(`Paired with ${result.desktop?.name || 'your desktop'}`, 'success', 3600);
    if (state.settings.haptics) haptic('success');
  } catch (error) {
    toast(error.message || 'Pairing failed', 'error', 5200);
    if (state.settings.haptics) haptic('error');
  }
}

async function unpairDesktop() {
  const ok = await askConfirm({
    title: 'Forget desktop?',
    message: 'This phone will need the six-digit code again. Local chats and provider keys are kept.',
    confirmLabel: 'Unpair',
    danger: true,
  });
  if (!ok) return;
  state.settings = await state.settingsStore.save({
    mode: 'direct',
    bridge: { token: '', desktopName: '', workspace: '', connectedAt: null },
  });
  state.bridgeInfo = null;
  state.remoteModels = [];
  state.remoteSessions = [];
  state.remoteState = { loading: false, error: '', loaded: false };
  updateChrome();
  renderSettings();
  toast('Desktop unpaired', 'success');
}

/* ------------------------------------------------------------------ data -- */

async function exportData() {
  const sessions = [];
  for (const entry of state.sessions) {
    const session = await state.sessionStore.get(entry.id);
    if (session) sessions.push(session);
  }
  const payload = {
    app: 'Ultron mobile',
    version: APP_VERSION,
    exportedAt: new Date().toISOString(),
    sessions,
  };
  const text = JSON.stringify(payload, null, 2);
  await shareText({ title: 'Ultron mobile chats', text });
}

async function clearAllChats() {
  const ok = await askConfirm({
    title: 'Delete all chats?',
    message: 'Every chat saved on this phone is removed. Provider keys and settings are kept.',
    confirmLabel: 'Delete all',
    danger: true,
  });
  if (!ok) return;
  await state.sessionStore.clearAll();
  state.sessions = [];
  state.remoteSessions = [];
  state.session = createSessionData({ model: state.settings.model || '' });
  transcript.setMessages([]);
  updateChrome();
  renderChats();
  renderSettings();
  toast('All chats deleted', 'success');
}

async function clearAllKeys() {
  const ok = await askConfirm({
    title: 'Delete all keys?',
    message: 'Built-in and custom provider keys will be removed from this phone. Chats are kept.',
    confirmLabel: 'Delete keys',
    danger: true,
  });
  if (!ok) return;
  const names = await state.keyStore.names();
  for (const name of names) await state.keyStore.remove(name);
  await refreshKeysAndModels({ silent: true });
  updateChrome();
  renderSettings();
  toast('Keys deleted', 'success');
}

async function resetSettings() {
  const ok = await askConfirm({
    title: 'Reset settings?',
    message: 'Preferences return to defaults and the desktop is unpaired. Chats and keys are kept.',
    confirmLabel: 'Reset',
    danger: true,
  });
  if (!ok) return;
  state.settings = await state.settingsStore.reset();
  state.settingsPage = null;
  state.bridgeInfo = null;
  state.remoteModels = [];
  state.remoteSessions = [];
  state.session = createSessionData({ model: state.settings.model || '' });
  transcript.setMessages([]);
  applyTheme(state.settings, { onChange: () => applyTheme(state.settings) });
  await refreshKeysAndModels({ silent: true });
  updateChrome();
  renderSettings();
  toast('Settings reset', 'success');
}

/* ----------------------------------------------------------------- memory -- */

async function addMemory() {
  const text = await askText({
    title: 'Add a fact',
    label: 'Fact',
    description: 'Write the whole sentence Ultron should apply, for example: “I prefer concise answers with no preamble.”',
    placeholder: 'I am in the UTC+2 timezone.',
    confirmLabel: 'Save fact',
  });
  if (text == null) return;
  const memory = [...(state.settings.memory || []), { id: uid('fact'), text, createdAt: new Date().toISOString() }];
  await updateSettings({ memory });
  if (state.settings.haptics) haptic('success');
  toast('Fact saved', 'success');
}

async function removeMemory(index) {
  const memory = [...(state.settings.memory || [])];
  if (index < 0 || index >= memory.length) return;
  memory.splice(index, 1);
  await updateSettings({ memory });
  toast('Fact removed', 'success', 1600);
}

/* ------------------------------------------------------------- attachments -- */

async function openAttachmentMenu() {
  const remote = state.settings.mode === 'remote';
  const choice = await showMenu({
    title: 'Attach',
    items: [
      ...(remote ? [] : [{ label: 'Photo', icon: 'image', value: 'image', description: 'Sent inline to the provider.' }]),
      { label: 'Text file', icon: 'file', value: 'file', description: remote ? 'Contents are included in the desktop prompt.' : 'Read as text and sent with your message.' },
      ...(remote ? [{ label: 'Images stay on the phone', icon: 'info', value: 'info', description: 'Desktop mode sends text attachments only. Copy an image elsewhere for now.' }] : []),
    ],
  });
  if (!choice || choice === 'info') return;
  try {
    if (choice === 'image') {
      const item = await pickImage();
      if (item) composer.addAttachment(item);
    } else if (choice === 'file') {
      const item = await pickTextFile();
      if (item) composer.addAttachment(item);
    }
  } catch (error) {
    toast(error.message || 'Could not attach that file', 'error');
  }
}

/* --------------------------------------------------------------- settings -- */

function settingsAction(action, element) {
  const dataset = element.dataset || {};
  switch (action) {
    case 'settings-page':
      openSettingsPage(dataset.page || null);
      return true;
    case 'set-value':
      setField(dataset.field, dataset.value).catch(showActionError);
      return true;
    case 'set-mode':
      setMode(dataset.mode).catch(showActionError);
      return true;
    case 'pair':
      pairDesktop().catch(showActionError);
      return true;
    case 'refresh-bridge':
      refreshBridgeInfo(false).then(() => {
        updateChrome();
        renderSettings();
      }).catch(showActionError);
      return true;
    case 'unpair':
      unpairDesktop().catch(showActionError);
      return true;
    case 'key-set':
      setKey(dataset.key).catch(showActionError);
      return true;
    case 'key-clear':
      clearKey(dataset.key).catch(showActionError);
      return true;
    case 'key-test':
      testKey(dataset.key).catch(showActionError);
      return true;
    case 'provider-add':
      openProviderSheet(null).catch(showActionError);
      return true;
    case 'provider-edit': {
      const provider = (state.settings.customProviders || []).find((item) => item.id === dataset.id);
      if (provider) openProviderSheet(provider).catch(showActionError);
      return true;
    }
    case 'provider-remove':
      removeProvider(dataset.id).catch(showActionError);
      return true;
    case 'select-model':
      selectModel(dataset.model).catch(showActionError);
      return true;
    case 'refresh-models':
      if (state.settings.mode === 'remote') {
        refreshRemoteModels({ quiet: false }).then(() => {
          updateChrome();
          renderSettings();
        }).catch(showActionError);
      } else {
        refreshKeysAndModels({ silent: false }).then(() => {
          updateChrome();
          renderSettings();
        }).catch(showActionError);
      }
      return true;
    case 'memory-add':
      addMemory().catch(showActionError);
      return true;
    case 'memory-remove':
      removeMemory(Number(dataset.index)).catch(showActionError);
      return true;
    case 'export-data':
      exportData().catch(showActionError);
      return true;
    case 'clear-chats':
      clearAllChats().catch(showActionError);
      return true;
    case 'clear-keys':
      clearAllKeys().catch(showActionError);
      return true;
    case 'reset-settings':
      resetSettings().catch(showActionError);
      return true;
    case 'compact-storage':
      compactStorage().catch(showActionError);
      return true;
    default:
      return false;
  }
}

function storageNote() {
  const info = state.storageInfo || {};
  if (state.storage?.backend === 'sqlite') {
    const records = Number.isFinite(info.keys) ? `${info.keys} record${info.keys === 1 ? '' : 's'}` : 'a local database';
    const size = info.bytes ? ` · ${formatBytes(info.bytes)}` : '';
    return `Chats, settings and the session index live in a SQLite database (ultron.db) on this device: ${records}${size}.`;
  }
  if (isNative()) return 'Chats are stored in device preferences. SQLite is unavailable on this build.';
  return 'This browser preview keeps chats in localStorage; installed builds use SQLite.';
}

async function refreshStorageInfo() {
  try {
    state.storageInfo = await state.storage.info();
  } catch {}
}

async function compactStorage() {
  const adapter = state.storage?.adapter;
  if (!adapter || typeof adapter.vacuum !== 'function') {
    toast('Database compaction is only available on a device', 'info');
    return;
  }
  try {
    await adapter.vacuum();
    await refreshStorageInfo();
    renderSettings();
    toast('Database compacted', 'success');
  } catch (error) {
    toast(error?.message || 'Could not compact the database', 'error');
  }
}

function showActionError(error) {
  console.error('[ultron] action failed', error);
  toast(error?.message || 'Something went wrong', 'error', 5000);
}

/* ----------------------------------------------------------- onboarding -- */

function showOnboarding() {
  openSheet({
    title: 'Welcome to Ultron',
    body: `
      <p class="sheet-note">Two ways to use Ultron on your phone. You can change this later in Settings → Connection.</p>
      <div class="menu-list">
        <button type="button" class="menu-item" data-onboard="remote">
          <span class="menu-icon">${icon('desktop', 18)}</span>
          <span class="menu-text"><strong>Use my desktop</strong><span>Pair over Wi-Fi to use its providers, workspace and tools.</span></span>
          ${icon('chevron', 16)}
        </button>
        <button type="button" class="menu-item" data-onboard="direct">
          <span class="menu-icon">${icon('key', 18)}</span>
          <span class="menu-text"><strong>Use provider keys</strong><span>Talk to Gemini, OpenRouter, NVIDIA or a custom endpoint from this phone.</span></span>
          ${icon('chevron', 16)}
        </button>
        <button type="button" class="menu-item" data-onboard="later">
          <span class="menu-icon">${icon('spark', 18)}</span>
          <span class="menu-text"><strong>Look around first</strong><span>Chats, settings and the interface are ready to explore.</span></span>
        </button>
      </div>
    `,
    resolve: () => {
      updateSettings({ onboardingDone: true }, { silent: true });
    },
    onMount(root, sheet) {
      root.querySelector('[data-onboard="remote"]')?.addEventListener('click', () => {
        sheet.close();
        setTimeout(() => openSettingsPage('connection'), 120);
      });
      root.querySelector('[data-onboard="direct"]')?.addEventListener('click', () => {
        sheet.close();
        setTimeout(() => openSettingsPage('providers'), 120);
      });
      root.querySelector('[data-onboard="later"]')?.addEventListener('click', () => {
        sheet.close();
        composer.focus();
      });
    },
  });
}

/* ----------------------------------------------------------------- events -- */

function bindGlobalEvents() {
  document.addEventListener('click', (event) => {
    const tab = event.target.closest('[data-tab]');
    if (tab) {
      setView(tab.dataset.tab);
      return;
    }
    const element = event.target.closest('[data-action]');
    if (!element) return;
    if (element.closest('#composer')) return;
    const action = element.dataset.action;
    if (settingsAction(action, element)) return;

    switch (action) {
      case 'new-chat':
        newChat().catch(showActionError);
        break;
      case 'chat-menu':
        chatMenu().catch(showActionError);
        break;
      case 'open-chat':
        openChat(element.dataset.id).catch(showActionError);
        break;
      case 'chat-row-menu':
        chatRowMenu(element.dataset.id).catch(showActionError);
        break;
      case 'refresh-remote':
        state.remoteState = { ...state.remoteState, loaded: false };
        loadRemoteSessions().catch(showActionError);
        break;
      case 'open-remote':
        openRemoteChat(element.dataset.id).catch(showActionError);
        break;
      default:
        break;
    }
  });

  document.addEventListener('change', (event) => {
    const input = event.target.closest('[data-field]');
    if (input) {
      const value = input.type === 'checkbox' ? input.checked : String(input.value || '').trim();
      setField(input.dataset.field, value, { render: false }).catch(showActionError);
      return;
    }
    const toggle = event.target.closest('[data-toggle]');
    if (toggle) {
      setField(toggle.dataset.toggle, toggle.checked).catch(showActionError);
      if (toggle.dataset.toggle !== 'haptics' && state.settings.haptics) haptic('light');
    }
  });

  $$('#tabbar .tab').forEach((tab) => {
    tab.addEventListener('click', (event) => {
      event.preventDefault();
      setView(tab.dataset.tab);
    });
  });

  window.addEventListener('online', () => {
    state.online = true;
    updateChrome();
    toast('Back online', 'success', 2000);
  });
  window.addEventListener('offline', () => {
    state.online = false;
    updateChrome();
    toast('You are offline', 'error', 2600);
  });
}

// Global tab handlers plus the delegated document handler would double-fire;
// the document handler already ignores tabs and clicks inside the composer.
window.addEventListener('DOMContentLoaded', boot);
