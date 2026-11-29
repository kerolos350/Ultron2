// Mobile settings: connection/pairing, models, provider keys, appearance,
// memory, data and about. Pure render functions; main.js handles actions and
// field changes through event delegation.
import { escapeAttr, escapeHtml } from '../core/util.js';
import { BUILTIN_PROVIDERS } from '../core/providers.js';
import { accentOptions, themeLabel } from './theme.js';
import { icon } from './dom.js';
import logoUrl from '../assets/Ultron.svg';

const ACCENT_HEX = {
  terracotta: '#d97757',
  blue: '#6b9fd8',
  violet: '#a78bda',
  green: '#6bbf8a',
  amber: '#e0ab5a',
};

const ACCENT_NAMES = {
  terracotta: 'Terracotta',
  blue: 'Blue',
  violet: 'Violet',
  green: 'Green',
  amber: 'Amber',
};

const POLICY_LABELS = {
  'inherit': 'Desktop default',
  'off': 'Tools off',
  'read-only': 'Read-only tools',
  'full': 'Full tools',
};

export function policyLabel(policy) {
  return POLICY_LABELS[policy] || policy || 'Desktop default';
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return String(url || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  }
}

function deviceName(vm) {
  return vm.settings.bridge.deviceName || vm.deviceName || 'This phone';
}

function factText(fact) {
  return String(fact && typeof fact === 'object' ? fact.text : fact || '').trim();
}

function pageHead(title, subtitle) {
  return `<div class="settings-head"><h1>${escapeHtml(title)}</h1>${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ''}</div>`;
}

function backButton() {
  return `<button type="button" class="settings-back" data-action="settings-page" data-page="">${icon('back', 16)} Settings</button>`;
}

function row({ page, iconName, title, subtitle = '', value = '' }) {
  return `<button type="button" class="settings-row" data-action="settings-page" data-page="${escapeAttr(page)}">
    <span class="row-icon">${icon(iconName, 16)}</span>
    <span class="row-text"><strong>${escapeHtml(title)}</strong>${subtitle ? `<span>${escapeHtml(subtitle)}</span>` : ''}</span>
    ${value ? `<span class="row-value">${escapeHtml(value)}</span>` : ''}
    ${icon('chevron', 15, 'chev')}
  </button>`;
}

function infoRow(iconName, title, value) {
  return `<div class="settings-row">
    <span class="row-icon">${icon(iconName, 16)}</span>
    <span class="row-text"><strong>${escapeHtml(title)}</strong></span>
    <span class="row-value">${escapeHtml(value || '—')}</span>
  </div>`;
}

function toggleRow(field, title, note, checked) {
  return `<div class="field-row">
    <span class="field-label">${escapeHtml(title)}${note ? `<small>${escapeHtml(note)}</small>` : ''}</span>
    <label class="switch"><input type="checkbox" data-toggle="${escapeAttr(field)}" ${checked ? 'checked' : ''} /><i></i></label>
  </div>`;
}

function segmented(field, options, current) {
  return `<div class="segmented">
    ${options.map((option) => `<button type="button" class="${option.value === current ? 'active' : ''}" data-action="set-value" data-field="${escapeAttr(field)}" data-value="${escapeAttr(option.value)}">${escapeHtml(option.label)}</button>`).join('')}
  </div>`;
}

function currentModelLabel(vm) {
  const id = vm.settings.model;
  if (!id) return 'No model selected';
  const list = vm.settings.mode === 'remote' ? vm.remoteModels : vm.models;
  const found = (list || []).find((model) => model.id === id);
  return found ? (found.label || found.id) : id;
}

export function createSettingsScreen({ root } = {}) {
  return {
    render(vm) {
      root.innerHTML = `<div class="screen-inner">${renderPage(vm)}</div>`;
    },
  };
}

function renderPage(vm) {
  switch (vm.page) {
    case 'connection': return backButton() + connectionPage(vm);
    case 'models': return backButton() + modelsPage(vm);
    case 'providers': return backButton() + providersPage(vm);
    case 'appearance': return backButton() + appearancePage(vm);
    case 'memory': return backButton() + memoryPage(vm);
    case 'data': return backButton() + dataPage(vm);
    case 'about': return backButton() + aboutPage(vm);
    default: return rootPage(vm);
  }
}

/* ------------------------------------------------------------------ root -- */

function rootPage(vm) {
  const s = vm.settings;
  const bridge = s.bridge;
  const keyCount = Object.values(vm.keyPresence || {}).filter(Boolean).length;
  const customCount = (s.customProviders || []).length;
  const facts = (s.memory || []).filter((fact) => factText(fact)).length;
  const connSub = s.mode === 'remote'
    ? (bridge.token ? `Paired with ${hostOf(bridge.url)}` : 'Not paired')
    : 'Direct to provider';
  const modelSub = currentModelLabel(vm);
  const providerSub = `${keyCount} key${keyCount === 1 ? '' : 's'}${customCount ? ` · ${customCount} custom` : ''}`;

  let status;
  if (s.mode === 'remote') {
    status = bridge.token
      ? {
        dot: 'on',
        title: vm.bridgeInfo?.hostname || bridge.desktopName || hostOf(bridge.url) || 'Desktop bridge',
        detail: `${policyLabel(vm.bridgeInfo?.toolPolicy || bridge.policy)} · ${vm.bridgeInfo?.workspace || bridge.workspace || 'Workspace unknown'}`,
        action: '',
      }
      : {
        dot: 'err',
        title: 'Desktop not paired',
        detail: 'Enter the address and six-digit code shown on the desktop.',
        action: 'connection',
      };
  } else {
    status = vm.models.length
      ? {
        dot: 'on',
        title: `Direct mode · ${vm.models.length} model${vm.models.length === 1 ? '' : 's'}`,
        detail: 'Replies use keys stored on this phone. No workspace tools.',
        action: '',
      }
      : {
        dot: 'err',
        title: 'No provider key yet',
        detail: 'Add a key, or pair a desktop to use its tools.',
        action: 'providers',
      };
  }

  return `
    ${pageHead('Settings', `Ultron mobile ${vm.version} · ${vm.native ? 'On device' : 'Web build'}`)}
    <div class="status-card">
      <span class="status-dot ${status.dot}"></span>
      <div style="flex:1;min-width:0">
        <strong>${escapeHtml(status.title)}</strong>
        <div>${escapeHtml(status.detail)}</div>
      </div>
      ${status.action ? `<button type="button" class="btn small" data-action="settings-page" data-page="${status.action}">Fix</button>` : ''}
    </div>

    <div class="settings-group">
      ${row({ page: 'connection', iconName: 'server', title: 'Connection', subtitle: connSub })}
      ${row({ page: 'models', iconName: 'spark', title: 'Models', subtitle: modelSub })}
      ${row({ page: 'providers', iconName: 'key', title: 'Providers', subtitle: providerSub })}
    </div>

    <div class="settings-group">
      ${row({ page: 'appearance', iconName: 'palette', title: 'Appearance', subtitle: `${themeLabel(s.theme)} · ${ACCENT_NAMES[s.accent] || 'Terracotta'}` })}
      ${row({ page: 'memory', iconName: 'brain', title: 'Memory', subtitle: facts ? `${facts} saved fact${facts === 1 ? '' : 's'}` : 'Nothing saved yet' })}
      ${row({ page: 'data', iconName: 'database', title: 'Data & storage', subtitle: 'Chats, keys and reset options' })}
      ${row({ page: 'about', iconName: 'info', title: 'About', subtitle: `Ultron mobile ${vm.version}` })}
    </div>

    <p class="small muted" style="margin:2px 6px 18px">${vm.native ? 'Running natively with Capacitor.' : 'Web preview. Device features appear in the native builds.'} The desktop bridge listens on your local network only.</p>
  `;
}

/* ------------------------------------------------------------ connection -- */

function connectionPage(vm) {
  const s = vm.settings;
  const bridge = s.bridge;
  const info = vm.bridgeInfo || {};
  const remote = s.mode === 'remote';
  const paired = Boolean(bridge.token);
  return `
    ${pageHead('Connection', 'Choose where replies come from.')}
    ${segmented('mode', [{ value: 'direct', label: 'On this phone' }, { value: 'remote', label: 'Desktop' }], s.mode)}
    <p class="small muted" style="margin:8px 4px 0">${remote
      ? 'Remote mode sends each turn to a paired Ultron desktop or standalone web server. Its models, workspace and tools run on that machine.'
      : 'Direct mode talks to the provider from this phone. Keys stay on this device and no workspace tools are available.'}</p>

    ${remote ? `
      <div class="settings-block">
        <h2>Pair with a backend</h2>
        <p>Open <strong>Settings → Mobile</strong> on the desktop or start <code>node web/server.js</code> and copy the address and six-digit code.</p>
        <div class="status-card" style="margin-bottom:12px">
          <span class="status-dot ${paired ? 'on' : 'err'}"></span>
          <div style="flex:1;min-width:0">
            <strong>${escapeHtml(paired ? (info.hostname || bridge.desktopName || hostOf(bridge.url) || 'Paired') : 'Not paired')}</strong>
            <div>${escapeHtml(paired ? `Connected ${bridge.connectedAt ? new Date(bridge.connectedAt).toLocaleString() : 'earlier'}` : 'Pairing uses a six-digit code that expires after five minutes.')}</div>
          </div>
        </div>
        <label class="field"><span>Desktop address</span>
          <input data-field="bridge.url" value="${escapeAttr(bridge.url || '')}" placeholder="http://192.168.1.20:4780" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" />
          <span class="hint">The LAN URL shown in Settings → Mobile on the desktop.</span>
        </label>
        <label class="field"><span>Pairing code</span>
          <input id="pair-code" class="pair-code-input" type="text" value="" placeholder="123456" inputmode="numeric" maxlength="6" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" />
        </label>
        <label class="field"><span>This device</span>
          <input data-field="bridge.deviceName" value="${escapeAttr(bridge.deviceName || vm.deviceName || '')}" placeholder="My phone" autocapitalize="words" />
        </label>
        <div class="btn-row">
          <button type="button" class="btn primary" data-action="pair">${icon('link', 15)} ${paired ? 'Pair again' : 'Pair'}</button>
          ${paired ? `<button type="button" class="btn ghost" data-action="refresh-bridge">${icon('refresh', 14)} Refresh</button>` : ''}
        </div>
      </div>

      ${paired ? `
        <div class="settings-group">
          ${infoRow('desktop', 'Desktop', info.hostname || bridge.desktopName || '—')}
          ${infoRow('folder', 'Workspace', info.workspace || bridge.workspace || '—')}
          ${infoRow('shield', 'Desktop policy', info.toolPolicy || bridge.policy || '—')}
          ${infoRow('spark', 'Desktop version', info.version || '—')}
        </div>

        <div class="settings-block">
          <h2>Tools on this phone</h2>
          <p>Read tools include read, glob, grep, web fetch, web search and todo. Full tools also allow writes and shell commands.</p>
          ${segmented('bridge.policy', [
            { value: 'inherit', label: 'Default' },
            { value: 'off', label: 'Off' },
            { value: 'read-only', label: 'Read-only' },
            { value: 'full', label: 'Full' },
          ], bridge.policy || 'inherit')}
          <p class="hint" style="margin:8px 0 0">Mutating tools still obey the desktop permission mode. When the desktop is set to <strong>Ask</strong>, the bridge refuses them because there is no approval dialog on the phone.</p>
        </div>

        <div class="settings-block">
          ${toggleRow('bridge.saveOnDesktop', 'Keep chats on the desktop', 'Also save each bridge turn in the desktop history.', bridge.saveOnDesktop)}
          <div class="btn-row" style="margin-top:10px">
            <button type="button" class="btn danger" data-action="unpair">${icon('logout', 14)} Forget desktop</button>
          </div>
        </div>
      ` : ''}
    ` : `
      <div class="settings-block">
        <h2>Direct providers</h2>
        <p>Add a key for Google Gemini, OpenRouter or NVIDIA NIM, or point Ultron at a custom OpenAI, Anthropic or Gemini endpoint.</p>
        <div class="btn-row">
          <button type="button" class="btn primary" data-action="settings-page" data-page="providers">${icon('key', 15)} Provider keys</button>
          <button type="button" class="btn ghost" data-action="settings-page" data-page="models">${icon('spark', 14)} Models</button>
        </div>
      </div>
      <div class="settings-block">
        <h2>Why pair a desktop?</h2>
        <p>The bridge lets this phone use the desktop's provider keys, workspace, saved chats and tools without copying anything to the phone. Switch to Desktop above to pair.</p>
      </div>
    `}

    <div class="settings-group">
      ${row({ page: 'models', iconName: 'spark', title: 'Model', subtitle: currentModelLabel(vm) })}
    </div>
  `;
}

/* ---------------------------------------------------------------- models -- */

function modelsPage(vm) {
  const remote = vm.settings.mode === 'remote';
  const models = remote ? (vm.remoteModels || []) : (vm.models || []);
  const current = vm.settings.model;
  const groups = new Map();
  for (const model of models) {
    const key = model.providerName || model.provider || 'Models';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(model);
  }
  const body = models.length
    ? [...groups.entries()].map(([group, items]) => `
      <div class="section-title">${escapeHtml(group)}</div>
      <div class="settings-group">
        ${items.map((model) => `<button type="button" class="model-option" data-action="select-model" data-model="${escapeAttr(model.id)}">
          <span class="row-text">
            <strong>${escapeHtml(model.label || model.id)}</strong>
            <span class="model-provider">${escapeHtml(model.id)}</span>
          </span>
          ${model.id === current ? icon('check', 17, 'check') : ''}
        </button>`).join('')}
      </div>`).join('')
    : `<div class="settings-block">
        <h2>No models yet</h2>
        <p>${remote ? 'Pair a desktop in Connection, or refresh if the desktop has no provider keys yet.' : 'Add a provider key first. Custom providers also need a model name.'}</p>
        <div class="btn-row">
          <button type="button" class="btn primary" data-action="${remote ? 'settings-page' : 'settings-page'}" data-page="${remote ? 'connection' : 'providers'}">${remote ? 'Open connection' : 'Add a provider key'}</button>
        </div>
      </div>`;

  return `
    ${pageHead('Models', remote ? 'Catalogues from the paired desktop.' : 'Available from the keys on this phone.')}
    <div class="btn-row" style="margin-bottom:4px">
      <button type="button" class="btn small ghost" data-action="refresh-models">${icon('refresh', 13)} Refresh</button>
    </div>
    ${body}
    <p class="small muted" style="margin:14px 6px">${remote
      ? 'Bridge turns use the model you pick here unless the desktop forces a different one.'
      : 'Direct mode uses curated provider catalogues, so the list is short and predictable.'}</p>
  `;
}

/* -------------------------------------------------------------- providers -- */

function providerKeyButtons(key, present) {
  return `<div class="provider-actions">
    <button type="button" class="btn small ${present ? '' : 'primary'}" data-action="key-set" data-key="${escapeAttr(key)}">${present ? 'Replace key' : 'Add key'}</button>
    ${present ? `<button type="button" class="btn small ghost" data-action="key-test" data-key="${escapeAttr(key)}">${icon('shield', 12)} Test</button>` : ''}
    ${present ? `<button type="button" class="btn small danger" data-action="key-clear" data-key="${escapeAttr(key)}">Remove</button>` : ''}
  </div>`;
}

function providersPage(vm) {
  const custom = vm.settings.customProviders || [];
  return `
    ${pageHead('Providers', 'Keys are stored in secure storage on the device.')}
    <div class="settings-block">
      <h2>Built-in providers</h2>
      <p>Keys are sent only to the provider you choose, never to the desktop bridge.</p>
      ${Object.values(BUILTIN_PROVIDERS).map((provider) => {
        const present = Boolean(vm.keyPresence[provider.id]);
        const masked = vm.keyMasks[provider.id] || '';
        return `<div class="provider-row">
          <div class="provider-top">
            <strong>${escapeHtml(provider.name)}</strong>
            <span class="badge-soft ${present ? 'on' : 'off'}">${present ? 'Key saved' : 'No key'}</span>
          </div>
          <div class="provider-meta">${present ? escapeHtml(masked) : escapeHtml(provider.baseUrl)}</div>
          ${providerKeyButtons(provider.id, present)}
        </div>`;
      }).join('')}
    </div>

    <div class="settings-block">
      <h2>Custom providers</h2>
      <p>Any OpenAI-compatible, Anthropic or Gemini endpoint. Models are entered by name.</p>
      ${custom.length ? custom.map((provider) => {
        const key = `provider:${provider.id}`;
        const present = Boolean(vm.keyPresence[key]);
        const modelCount = (provider.models || []).length;
        return `<div class="provider-row">
          <div class="provider-top">
            <strong>${escapeHtml(provider.name)}</strong>
            <span class="badge-soft ${present ? 'on' : 'off'}">${present ? 'Key saved' : 'No key'}</span>
          </div>
          <div class="provider-meta">${escapeHtml(provider.protocol)} · ${escapeHtml(provider.baseUrl || 'No base URL')}</div>
          <div class="provider-meta">${modelCount} model${modelCount === 1 ? '' : 's'}${provider.defaultModel ? ` · default ${escapeHtml(provider.defaultModel)}` : ''}</div>
          <div class="provider-actions">
            <button type="button" class="btn small" data-action="provider-edit" data-id="${escapeAttr(provider.id)}">${icon('edit', 12)} Edit</button>
            ${present ? '' : `<button type="button" class="btn small primary" data-action="key-set" data-key="${escapeAttr(key)}">Add key</button>`}
            ${present ? `<button type="button" class="btn small ghost" data-action="key-test" data-key="${escapeAttr(key)}">Test</button>` : ''}
            ${present ? `<button type="button" class="btn small" data-action="key-set" data-key="${escapeAttr(key)}">Replace key</button>` : ''}
            <button type="button" class="btn small danger" data-action="provider-remove" data-id="${escapeAttr(provider.id)}">Remove</button>
          </div>
        </div>`;
      }).join('') : '<p class="small muted">No custom providers yet.</p>'}
      <div class="btn-row" style="margin-top:12px">
        <button type="button" class="btn primary" data-action="provider-add">${icon('plus', 14)} Add provider</button>
      </div>
    </div>

    <p class="small muted" style="margin:0 6px 16px">On a device, keys live in the iOS Keychain or Android Keystore-backed secure storage. In a browser they fall back to local storage.</p>
  `;
}

/* ------------------------------------------------------------- appearance -- */

function appearancePage(vm) {
  const s = vm.settings;
  const fontSize = Number(s.fontScale || 1);
  return `
    ${pageHead('Appearance', 'Theme, accent and reading comfort.')}
    <div class="settings-block">
      <h2>Theme</h2>
      ${segmented('theme', [
        { value: 'system', label: 'System' },
        { value: 'dark', label: 'Dark' },
        { value: 'light', label: 'Light' },
      ], s.theme)}
      <h2 style="margin-top:18px">Accent</h2>
      <div class="swatches">
        ${accentOptions().map((accent) => `<button type="button" class="swatch ${s.accent === accent ? 'active' : ''}" title="${escapeAttr(ACCENT_NAMES[accent] || accent)}" aria-label="${escapeAttr(ACCENT_NAMES[accent] || accent)}" data-action="set-value" data-field="accent" data-value="${escapeAttr(accent)}" style="--swatch:${ACCENT_HEX[accent] || '#d97757'}"></button>`).join('')}
      </div>
      <h2 style="margin-top:10px">Text size</h2>
      ${segmented('fontScale', [
        { value: '0.92', label: 'Small' },
        { value: '1', label: 'Default' },
        { value: '1.12', label: 'Large' },
      ], String(fontSize))}
      ${toggleRow('serifReplies', 'Serif replies', 'Use a book face for assistant messages.', s.serifReplies)}
    </div>

    <div class="settings-block">
      <h2>Chat behaviour</h2>
      ${toggleRow('stream', 'Stream replies', 'Show words as the model produces them.', s.stream)}
      ${toggleRow('showUsage', 'Show token usage', 'Add a token count under each reply.', s.showUsage)}
      ${toggleRow('haptics', 'Haptics', 'Subtle taps when sending and finishing.', s.haptics)}
    </div>
  `;
}

/* ----------------------------------------------------------------- memory -- */

function memoryPage(vm) {
  const facts = vm.settings.memory || [];
  return `
    ${pageHead('Memory', 'Facts added to every direct-mode conversation.')}
    <div class="settings-block">
      <h2>Saved facts</h2>
      <p>Keep durable preferences here, like a name, timezone or formatting rule. Use the whole sentence you want the model to apply.</p>
      ${facts.length ? facts.map((fact, index) => `<div class="memory-item">
        <p>${escapeHtml(factText(fact))}</p>
        <button type="button" data-action="memory-remove" data-index="${index}" aria-label="Remove fact">${icon('x', 15)}</button>
      </div>`).join('') : '<p class="small muted">Nothing saved yet.</p>'}
      <div class="btn-row" style="margin-top:12px">
        <button type="button" class="btn primary" data-action="memory-add">${icon('plus', 14)} Add a fact</button>
      </div>
    </div>
    <p class="small muted" style="margin:0 6px 16px">Remote turns use the desktop's own memory. Facts here are only sent with direct requests.</p>
  `;
}

/* ------------------------------------------------------------------- data -- */

function dataPage(vm) {
  return `
    ${pageHead('Data & storage', 'Everything stays on this phone unless you share it.')}
    <div class="settings-block">
      <h2>Export</h2>
      <p>Share or copy all local chats as JSON. Keys are never included.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-action="export-data">${icon('share', 14)} Export chats</button>
      </div>
    </div>

    <div class="settings-block">
      <h2>Database</h2>
      <p>${vm.storageBackend === 'sqlite'
        ? 'Chats and settings are kept in a local SQLite database. Compacting reclaims space after deleted chats.'
        : 'This build keeps chats in device preferences or browser storage. Installed builds use SQLite.'}</p>
      <div class="btn-row">
        ${vm.storageBackend === 'sqlite'
          ? `<button type="button" class="btn" data-action="compact-storage">${icon('database', 14)} Compact database</button>`
          : ''}
      </div>
    </div>

    <div class="settings-block">
      <h2>Clear local data</h2>
      <p>Keys are stored separately from chat history.</p>
      <div class="btn-row">
        <button type="button" class="btn danger" data-action="clear-chats">${icon('trash', 14)} Delete all chats</button>
        <button type="button" class="btn danger" data-action="clear-keys">${icon('key', 14)} Delete all keys</button>
      </div>
    </div>

    <div class="settings-block">
      <h2>Reset</h2>
      <p>Restore preferences to their defaults and unpair the desktop. Chats and keys are kept.</p>
      <div class="btn-row">
        <button type="button" class="btn danger" data-action="reset-settings">${icon('refresh', 14)} Reset settings</button>
      </div>
    </div>

    <p class="small muted" style="margin:0 6px 16px">${vm.storageNote || 'Chats are stored under Ultron mobile keys in device preferences.'}</p>
  `;
}

/* ------------------------------------------------------------------ about -- */

function aboutPage(vm) {
  return `
    ${pageHead('About', `Ultron mobile ${vm.version}`)}
    <div class="settings-block">
      <div class="about-mark"><img src="${logoUrl}" alt="" /></div>
      <h2>Ultron on your phone</h2>
      <p class="about-version">Version ${escapeHtml(vm.version)} · ${vm.native ? `Capacitor on ${escapeHtml(vm.platform || 'device')}` : 'Web preview'}</p>
      <ul class="about-list">
        <li>${icon('chat', 14)} Streaming chat with Gemini, OpenRouter, NVIDIA or custom OpenAI, Anthropic and Gemini endpoints.</li>
        <li>${icon('desktop', 14)} Optional LAN bridge to the Ultron desktop for workspace files, saved chats and tools.</li>
        <li>${icon('lock', 14)} Provider keys in secure storage; local history in SQLite on device.</li>
        <li>${icon('palette', 14)} System, dark and light themes with five accents and a serif reading option.</li>
        <li>${icon('image', 14)} Image and text attachments on direct provider turns.</li>
      </ul>
      <p class="small muted" style="margin:14px 0 0">The desktop bridge listens only on the local network and requires a bearer token issued by pairing. Mobile never opens a port.</p>
    </div>
    <div class="settings-group">
      ${infoRow('phone', 'Platform', vm.native ? (vm.platform || 'native') : 'web')}
      ${infoRow('server', 'Bridge protocol', 'Version 1')}
      ${infoRow('database', 'Storage', vm.storageBackend === 'sqlite' ? 'SQLite (ultron.db)' : (vm.native ? 'Device preferences' : 'Browser storage'))}
      ${infoRow('spark', 'App build', vm.version)}
    </div>
  `;
}
