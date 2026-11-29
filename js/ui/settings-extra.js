'use strict';
// Ultron — settings extras (shell code).
//
// Extra settings surfaces beyond F078's tabs:
//   Providers (add / test / delete custom OpenAI-compatible keys),
//   Profile, Notifications, Mobile bridge, Web app, Desktop app.
//   MCP servers, skills and plugins live in the Customize view.
//
// Renderer calls window.ultron.invoke('UltronSettingsExtra', action, args).
// Persistence reuses F037 (keys), F066 (providers), F078.saveSetting.

(function () {
  function $ (sel, root = document) { return root.querySelector(sel); }
  function $$ (sel, root = document) { return [...root.querySelectorAll(sel)]; }
  function esc(t) { return String(t == null ? '' : t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function escAttr(t) { return esc(t); }

  async function call(id, action, args) {
    const res = await window.ultron.invoke(id, action, args || {});
    if (!res || res.ok !== true) throw new Error((res && res.error) || `${id}.${action} failed`);
    return res.value;
  }

  // Share the renderer's translator; it is installed when the renderer boots,
  // which is before any settings pane is rendered.
  function tr(key, fallback, vars) {
    const i = window.UltronI18n;
    return i ? i.t(key, fallback, vars) : (fallback != null ? fallback : key);
  }
  function help(key, fallback, vars) {
    const i = window.UltronI18n;
    return i ? i.help(key, fallback, vars) : (fallback != null ? fallback : key);
  }

  const EXTRA_TABS = [
    { key: 'providers', label: 'Providers' },
    { key: 'agentmodels', label: 'Agent models' },
    { key: 'usage', label: 'Usage' },
    { key: 'mobile', label: 'Mobile' },
    { key: 'web', label: 'Web app' },
    { key: 'notifications', label: 'Notifications' },
    { key: 'voice', label: 'Voice input' },
    { key: 'youraultron', label: 'Profile' },
    { key: 'desktopapp', label: 'Desktop app' },
    { key: 'compaction', label: 'Context & compaction' },
  ];

  const UltronSettingsExtra = {
    id: 'UltronSettingsExtra',

    extraTabs() {
      return EXTRA_TABS;
    },

    async renderTab(ctx, tab) {
      const settings = (ctx && ctx.settings) || {};
      switch (tab) {
        case 'providers': return renderProviders();
        case 'agentmodels': return renderAgentModels();
        case 'usage': return renderUsage();
        case 'mobile': return renderMobile();
        case 'web': return renderWeb();
        case 'notifications': return renderNotifications(settings);
        case 'voice': return renderVoice();
        case 'youraultron': return renderYourUltron(settings);
        case 'desktopapp': return renderDesktopApp(settings);
        case 'compaction': return renderCompaction();
        default: return `<div class="muted">${esc(tr('ui.noSettings', 'No settings for this tab.'))}</div>`;
      }
    },

    async bindTab(body, tab) {
      $$('[data-setting]', body).forEach((control) => {
        control.addEventListener('change', async () => {
          const key = control.dataset.setting;
          const value = control.type === 'checkbox' ? control.checked : control.type === 'number' ? Number(control.value) : control.value;
          await window.ultron.invoke('F078', 'saveSetting', { key, value });
          window.dispatchEvent(new CustomEvent('ultron:setting-changed', { detail: { key, value } }));
        });
      });
      const proto = $('#u-xprov-protocol', body);
      if (proto) proto.addEventListener('change', () => updateProtocolHint(body));
      const preset = $('#u-xprov-preset', body);
      if (preset) preset.addEventListener('change', () => applyPreset(body));
      if (tab === 'mobile') bindMobile(body);
      if (tab === 'web') bindWeb(body);
      if (tab === 'agentmodels') bindAgentModels(body);
      if (tab === 'youraultron') bindProfileAvatar(body);
      if (tab === 'voice') bindVoice(body);
      if (tab === 'compaction') bindCompaction(body);
      body.onclick = async (e) => {
        const action = e.target.closest('[data-action]');
        if (!action) return;
        const name = action.dataset.action;
        if (name === 'prov-add') await doProvAdd(body);
        else if (name === 'catalog-browse') await doCatalogBrowse(body);
        else if (name === 'catalog-add') await doCatalogAdd(body, action.dataset.provider);
        else if (name === 'prov-test') await doProvTest(action.dataset.provider);
        else if (name === 'prov-delete') await doProvDelete(action.dataset.provider);
        else if (name === 'prov-key-delete') await doProvKeyDelete(action.dataset.name);
        else if (name === 'delete-key') await doDeleteKey(action.dataset.name);
        else if (name === 'mobile-code') await doMobileCode();
        else if (name === 'mobile-revoke') await doMobileRevoke();
        else if (name === 'voice-prepare') await doVoicePrepare(body);
        else if (name === 'mobile-remove') await doMobileRemove(action.dataset.id);
        else if (name === 'mobile-restart') await doMobileRestart();
        else if (name === 'web-start') await doWebStart();
        else if (name === 'web-stop') await doWebStop();
        else if (name === 'web-restart') await doWebRestart();
        else if (name === 'web-password') await doWebPassword(body);
        else if (name === 'web-copy') await doWebCopy(action.dataset.url);
        else if (name === 'web-open') await doWebOpen(action.dataset.url);
        else if (name === 'cache-reset') {
          try { await call('F068', 'invalidate', {}); toast('Prompt cache invalidated'); } catch (error) { toast(error.message, 'error'); }
          refreshTab('usage');
        }
        else if (name === 'workflow-delete') {
          try { await call('F090', 'removeWorkflow', { name: action.dataset.name }); toast('Workflow removed'); refreshTab('agentmodels'); }
          catch (error) { toast(error.message, 'error'); }
        }
        else if (name === 'reset-usage') {
          if (window.UltronUsage) window.UltronUsage.reset();
          toast('Usage reset');
          window.dispatchEvent(new CustomEvent('ultron:settings-refresh', { detail: { tab: 'usage' } }));
        }
      };
    },
  };

  function refreshTab(tab) {
    window.dispatchEvent(new CustomEvent('ultron:settings-refresh', { detail: { tab } }));
  }

  /* ---------------- agent models (per-task model routing) ---------------- */

  async function loadModels() {
    try {
      const res = await call('F007', 'listModels', {});
      const models = Array.isArray(res && res.models) ? res.models : [];
      // The catalogue cache can outlive a removed key, so drop models whose
      // provider no longer has one instead of letting a pick fail later.
      let keyless = new Set();
      try {
        const providers = await call('F066', 'listProviders', {});
        keyless = new Set((providers.providers || []).filter((p) => !p.hasKey).map((p) => p.id));
      } catch { keyless = new Set(); }
      const usable = models.filter((m) => !keyless.has(m.provider));
      // The offline model is always a valid choice; without it a machine with
      // no keys would show an empty picker.
      if (!usable.some((m) => m.id === 'ultron-local')) usable.push({ id: 'ultron-local', label: 'Ultron Local (offline)', provider: 'local' });
      return usable;
    } catch { return []; }
  }

  function modelLabel(models, id) {
    const found = models.find((m) => m.id === id);
    return found ? (found.label || found.id) : id;
  }

  async function renderAgentModels() {
    let data = { tasks: [], assigned: {}, defaultModel: '' };
    let workflows = [];
    try { data = await call('F090', 'listTaskModels', {}); } catch (error) { data.error = error.message; }
    try { workflows = (await call('F090', 'listWorkflows', {})).workflows || []; } catch { workflows = []; }
    const models = await loadModels();
    const fallback = tr('ui.defaultDash', 'Default — {model}', { model: modelLabel(models, data.defaultModel || '') });
    const defaultUsable = data.defaultModel === 'ultron-local' || models.some((m) => m.id === data.defaultModel);
    const preferred = models.find((m) => m.id !== 'ultron-local');
    const warning = !defaultUsable
      ? `<p class="muted agent-model-warning">${help('ui.agentModelWarning', 'The conversation model {model} has no API key, so runs fall back to {fallback}. Add a key under Models &amp; providers, or pick a model per task below.', { model: `<code>${esc(data.defaultModel)}</code>`, fallback: `<code>${esc(preferred ? preferred.id : 'ultron-local')}</code>` })}</p>`
      : '';
    const rows = (data.tasks || []).map((task) => {
      // Keep an assignment visible even when its provider lost its key, so the
      // picker never silently looks unset.
      const stale = task.source === 'task' && !models.some((m) => m.id === task.model)
        ? `<option value="${escAttr(task.model)}" selected>${esc(task.model)} (no key)</option>`
        : '';
      const options = [`<option value="">${esc(fallback)}</option>`, stale]
        .concat(models.map((m) => `<option value="${escAttr(m.id)}"${m.id === task.model && task.source === 'task' ? ' selected' : ''}>${esc(m.label || m.id)}</option>`))
        .join('');
      const custom = task.source === 'task';
      const missing = custom && !models.some((m) => m.id === task.model);
      const badge = missing ? 'no key' : custom ? 'custom model' : 'default model';
      return `<div class="provider-row">
        <div class="provider-row-main">
          <strong>${esc(task.label)}</strong>
          <span class="badge-soft">${esc(task.agent)} agent</span>
          <span class="badge-soft ${custom && !missing ? 'on' : 'off'}">${badge}</span>
          <span class="provider-row-desc">${esc(task.description)}</span>
        </div>
        <div class="provider-row-actions">
          <label class="field agent-model-field"><span>${esc(tr('ui.modelLabel', 'Model'))}</span>
            <select data-task-model="${escAttr(task.task)}" aria-label="${escAttr(tr('ui.modelForTask', '{task} model', { task: task.label }))}">${options}</select>
          </label>
        </div>
      </div>`;
    }).join('');
    const workflowRows = workflows.map((workflow) => `<div class="provider-row">
        <div class="provider-row-main">
          <strong>${esc(workflow.name)}</strong>
          <span class="provider-row-desc">${(workflow.steps || []).map((step) => `${esc(step.task)}${step.model ? ` · ${esc(modelLabel(models, step.model))}` : ''}`).join(' → ')}</span>
        </div>
        <div class="provider-row-actions">
          <button type="button" class="quiet" data-action="workflow-delete" data-name="${escAttr(workflow.name)}">Delete</button>
        </div>
      </div>`).join('');
    return `
      <h2>Agent models</h2>
      <p class="muted">Give each task its own model. Workflows and delegated sub-agents use these assignments; anything unset inherits the conversation model.</p>
      ${warning}
      <div class="provider-list">${rows || '<div class="muted">No tasks available.</div>'}</div>
      <h3>Saved workflows</h3>
      ${workflows.length ? `<div class="provider-list">${workflowRows}</div>` : `<div class="muted">${help('ui.workflowsEmptyHelp', 'No saved workflows yet. Run {plan} to preview one, or {run} to execute it.', { plan: '<code>/workflow plan &lt;goal&gt;</code>', run: '<code>/workflow run &lt;goal&gt;</code>' })}</div>`}
      <p class="muted">${help('ui.workflowsTryHelp', 'Try {list}, {set} or {run} from the composer.', { list: '<code>/workflow list</code>', set: '<code>/workflow set coding provider:model</code>', run: '<code>/workflow run Add a settings tab</code>' })}</p>`;
  }

  function bindAgentModels(body) {
    $$('[data-task-model]', body).forEach((select) => {
      select.addEventListener('change', async () => {
        try {
          await call('F090', 'setTaskModel', { task: select.dataset.taskModel, model: select.value });
          toast(select.value ? 'Task model updated' : 'Task model reset to default');
          refreshTab('agentmodels');
        } catch (error) { toast(error.message, 'error'); }
      });
    });
  }

  /* ---------------- providers (custom OpenAI-compatible keys) ---------------- */

  async function loadProviders() {
    try {
      const res = await call('F066', 'listProviders', {});
      return Array.isArray(res && res.providers) ? res.providers : [];
    } catch { return []; }
  }

  /* Known endpoints so "Add provider" is one pick instead of four fields. The
   * model list is discovered from the provider once the key is stored, so no
   * preset carries model ids that can go stale or reach end of life. */
  const PROVIDER_PRESETS = {
    openrouter: {
      name: 'OpenRouter',
      protocol: 'openai',
      baseUrl: 'https://openrouter.ai/api/v1',
      models: [],
      keyPlaceholder: 'sk-or-v1-…',
      hint: 'Models are fetched from OpenRouter after the key is checked. Add extra ids by hand only when you need them.',
    },
    nvidia: {
      name: 'NVIDIA NIM',
      protocol: 'openai',
      baseUrl: 'https://integrate.api.nvidia.com/v1',
      models: [],
      keyPlaceholder: 'nvapi-…',
      hint: 'Keys come from build.nvidia.com. The live NIM catalogue is fetched after the key is checked, so retired models never appear.',
    },
    opencode: {
      name: 'OpenCode Zen',
      protocol: 'openai',
      baseUrl: 'https://opencode.ai/inference/openai/v1',
      models: [],
      keyPlaceholder: 'opencode-…',
      hint: 'OpenCode Console key from opencode.ai/console. The available text models are fetched after the key is checked.',
    },
    ninerouter: {
      name: '9Router',
      protocol: 'openai',
      baseUrl: 'http://localhost:20128/v1',
      models: [],
      keyPlaceholder: '9Router dashboard key (optional)',
      hint: 'Run 9router; its routed models are discovered from the local endpoint. Leave the key blank for local routing.',
    },
    openai: {
      name: 'OpenAI',
      protocol: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      models: [],
      keyPlaceholder: 'sk-…',
      hint: 'Standard OpenAI Chat Completions endpoint; the account model list is discovered automatically.',
    },
    anthropic: {
      name: 'Anthropic',
      protocol: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      models: [],
      keyPlaceholder: 'sk-ant-…',
      hint: 'Uses the Anthropic Messages protocol; models are discovered from /v1/models.',
    },
    gemini: {
      name: 'Google Gemini',
      protocol: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      models: [],
      keyPlaceholder: 'AIza…',
      hint: 'Uses the Gemini generateContent protocol; available models are discovered with the key.',
    },
    groq: {
      name: 'Groq',
      protocol: 'openai',
      baseUrl: 'https://api.groq.com/openai/v1',
      models: [],
      keyPlaceholder: 'gsk_…',
      hint: 'Groq exposes an OpenAI-compatible endpoint; its model list is discovered after the key is checked.',
    },
    deepseek: {
      name: 'DeepSeek',
      protocol: 'openai',
      baseUrl: 'https://api.deepseek.com/v1',
      models: [],
      keyPlaceholder: 'sk-…',
      hint: 'DeepSeek uses an OpenAI-compatible API; models are discovered from the endpoint.',
    },
    xai: {
      name: 'xAI',
      protocol: 'openai',
      baseUrl: 'https://api.x.ai/v1',
      models: [],
      keyPlaceholder: 'xai-…',
      hint: 'xAI Grok models over the OpenAI-compatible endpoint.',
    },
    mistral: {
      name: 'Mistral',
      protocol: 'openai',
      baseUrl: 'https://api.mistral.ai/v1',
      models: [],
      keyPlaceholder: '…',
      hint: 'Mistral La Plateforme is OpenAI-compatible.',
    },
    together: {
      name: 'Together AI',
      protocol: 'openai',
      baseUrl: 'https://api.together.xyz/v1',
      models: [],
      keyPlaceholder: '…',
      hint: 'Together hosts open models behind an OpenAI-compatible API.',
    },
    ollama: {
      name: 'Ollama (local)',
      protocol: 'openai',
      baseUrl: 'http://localhost:11434/v1',
      models: [],
      keyPlaceholder: 'not required',
      hint: 'Ollama ignores the key. Installed models are discovered from the local /v1/models endpoint.',
    },
    lmstudio: {
      name: 'LM Studio (local)',
      protocol: 'openai',
      baseUrl: 'http://localhost:1234/v1',
      models: [],
      keyPlaceholder: 'not required',
      hint: 'Start LM Studio’s local server; the loaded model ids are discovered from /v1/models.',
    },
    custom: {
      name: '',
      protocol: 'openai',
      baseUrl: '',
      models: [],
      keyPlaceholder: 'sk-…',
      hint: 'OpenAI-compatible: works with OpenAI, NVIDIA NIM, Groq, Together, Mistral, DeepSeek, xAI, Ollama and vLLM. Model ids are discovered after the key is checked.',
    },
  };

  function presetOptions() {
    const custom = PROVIDER_PRESETS.custom;
    const options = Object.entries(PROVIDER_PRESETS)
      .filter(([id]) => id !== 'custom')
      .map(([id, p]) => `<option value="${escAttr(id)}">${esc(p.name)}</option>`)
      .join('');
    return `<option value="custom">${esc(custom.name || 'Custom endpoint')}</option>${options}`;
  }

  function applyPreset(body) {
    const key = ($('#u-xprov-preset', body) || {}).value || 'custom';
    const preset = PROVIDER_PRESETS[key] || PROVIDER_PRESETS.custom;
    const set = (sel, value) => { const el = $(sel, body); if (el) el.value = value; };
    set('#u-xprov-name', preset.name);
    set('#u-xprov-protocol', preset.protocol);
    set('#u-xprov-url', preset.baseUrl);
    set('#u-xprov-models', (preset.models || []).join(', '));
    const keyInput = $('#u-xprov-key', body);
    if (keyInput) keyInput.placeholder = preset.keyPlaceholder || 'sk-…';
    const hint = $('#u-xprov-hint', body);
    if (hint) hint.textContent = preset.hint || '';
  }

  async function renderProviders() {
    const providers = await loadProviders();
    const rows = providers.map((p) => {
      const hasKey = p.hasKey;
      const modelCount = (p.models || []).length;
      const modelLabel = modelCount === 1 ? '1 model' : `${modelCount} models`;
      return `<div class="provider-row">
        <div class="provider-row-main">
          <strong>${esc(p.name)}</strong>
          <span class="provider-row-kind">${esc(p.id)}</span>
          <span class="badge-soft proto">${esc(p.protocol || 'openai')}</span>
          <code>${esc(p.baseUrl || '')}</code>
          <span class="badge-soft ${hasKey ? 'on' : 'off'}">${hasKey ? 'key stored' : 'no key'}</span>
          <span class="badge-soft">${modelCount ? esc(modelLabel) : 'default model'}</span>
        </div>
        <div class="provider-row-actions">
          ${hasKey ? `<button type="button" class="quiet" data-action="prov-test" data-provider="${escAttr(p.id)}" title="Test key">Test</button>` : '<span class="muted">—</span>'}
          <button type="button" class="quiet" data-action="prov-delete" data-provider="${escAttr(p.id)}" title="Delete provider">Delete</button>
        </div>
      </div>`;
    }).join('');
    return `
        <h2>Providers</h2>
        <p class="muted">Connect a hosted provider or point at a local gateway. Choose one below to fill the endpoint, or use a custom OpenAI-compatible URL.</p>
        <div class="settings-add provider-add">
          <h3>Add provider</h3>
          <label class="field"><span>Provider</span>
            <select id="u-xprov-preset" data-searchable-native="true">
              ${presetOptions()}
            </select>
          </label>
          <div class="provider-fields">
            <label class="field"><span>Name</span><input id="u-xprov-name" placeholder="My endpoint" /></label>
            <label class="field"><span>Protocol</span>
              <select id="u-xprov-protocol" data-searchable-native="true">
                <option value="openai">OpenAI-compatible (/chat/completions)</option>
                <option value="anthropic">Anthropic Messages (/v1/messages)</option>
                <option value="gemini">Google Gemini (:generateContent)</option>
              </select>
            </label>
            <label class="field"><span>Base URL</span><input id="u-xprov-url" placeholder="https://api.example.com/v1" /></label>
            <label class="field"><span>Models (optional)</span><input id="u-xprov-models" placeholder="Discovered automatically after the key is checked" /></label>
            <label class="field"><span>API key (optional for local)</span><input id="u-xprov-key" type="password" placeholder="sk-..." /></label>
          </div>
          <button type="button" class="primary" data-action="prov-add">Add provider</button>
          <p class="muted" id="u-xprov-hint">${esc(PROVIDER_PRESETS.custom.hint)}</p>
        </div>
        <h3>Provider catalogue <span class="badge-soft">models.dev</span></h3>
        <p class="muted">Browse 300+ hosted providers from the OpenCode catalogue and add one with its endpoint, key environment variables and full model list.</p>
        <div class="provider-catalog-search">
          <input type="search" id="u-catalog-query" placeholder="Search providers by name, id or package" autocomplete="off" aria-label="Search provider catalogue" />
          <input type="password" id="u-catalog-key" placeholder="API key (optional)" autocomplete="off" aria-label="Catalogue API key" />
          <button type="button" data-action="catalog-browse">Search</button>
        </div>
        <div id="u-catalog-results" class="provider-catalog-results"><span class="muted">Search to list providers.</span></div>
        <h3>Configured providers</h3>
        ${providers.length ? `<div class="provider-list">${rows}</div>` : '<div class="muted">No providers yet.</div>'}`;
  }

  const PROTOCOL_HINTS = {
    openai: 'OpenAI-compatible: works with OpenAI, NVIDIA NIM, Groq, Together, Mistral, DeepSeek, xAI, Ollama and vLLM.',
    anthropic: 'Anthropic Messages: base URL https://api.anthropic.com/v1 — Ultron adds the /messages path, x-api-key and anthropic-version headers.',
    gemini: 'Google Gemini: base URL https://generativelanguage.googleapis.com/v1beta — Ultron calls /models/<model>:generateContent with x-goog-api-key.',
  };

  const PROTOCOL_BASE = {
    openai: 'https://api.example.com/v1',
    anthropic: 'https://api.anthropic.com/v1',
    gemini: 'https://generativelanguage.googleapis.com/v1beta',
  };

  function updateProtocolHint(body) {
    const proto = ($('#u-xprov-protocol', body) || {}).value || 'openai';
    const hint = $('#u-xprov-hint', body);
    if (hint) hint.textContent = PROTOCOL_HINTS[proto] || PROTOCOL_HINTS.openai;
    const url = $('#u-xprov-url', body);
    const placeholder = PROTOCOL_BASE[proto];
    if (url && placeholder && (!url.value || Object.values(PROTOCOL_BASE).includes(url.value))) url.placeholder = placeholder;
  }

  async function doProvAdd(body) {
    const name = ($('#u-xprov-name', body) || {}).value.trim();
    const baseUrl = ($('#u-xprov-url', body) || {}).value.trim();
    const models = String(($('#u-xprov-models', body) || {}).value || '')
      .split(/[,\n]/).map((m) => m.trim()).filter(Boolean);
    const apiKey = ($('#u-xprov-key', body) || {}).value.trim() || undefined;
    const protocol = ($('#u-xprov-protocol', body) || {}).value || 'openai';
    if (!name || !baseUrl) return toast('Name and base URL are required', 'error');
    let res;
    try {
      res = await call('F066', 'addProvider', { name, baseUrl, models, apiKey, protocol });
    } catch (e) {
      return toast('Add failed: ' + e.message, 'error');
    }
    // The provider checks the key, then fetches the catalogue. Report exactly
    // what happened so "add" never looks like it did nothing.
    const provider = (res && res.provider) || {};
    const found = Number((res && res.discovery && res.discovery.count) || 0);
    const detail = (res && res.discovery && res.discovery.detail) || '';
    if (res && res.discovered && found) {
      toast(`${name} added · ${found} model${found === 1 ? '' : 's'} available`, 'info');
    } else if (provider.defaultModel) {
      toast(`${name} added · using ${provider.defaultModel}`, 'info');
    } else {
      toast(`${name} added · no model list returned${detail ? ` (${detail})` : ''}. Add a model ID to use it.`, 'error');
    }
    refreshTab('providers');
  }

  async function doCatalogBrowse(body) {
    const results = $('#u-catalog-results', body);
    if (!results) return;
    const query = (($('#u-catalog-query', body) || {}).value || '').trim();
    results.innerHTML = '<span class="muted">Reading the catalogue…</span>';
    let res;
    try {
      res = await call('F101', 'listCatalogProviders', { query, limit: 40 });
    } catch (error) {
      results.innerHTML = `<span class="muted">${esc(error.message)}</span>`;
      return;
    }
    const rows = (res && res.providers) || [];
    if (!rows.length) {
      results.innerHTML = res && res.fromCache
        ? '<span class="muted">No providers match (read from cache).</span>'
        : '<span class="muted">No providers match.</span>';
      return;
    }
    results.innerHTML = rows.map((p) => `<div class="provider-row catalog-row">
      <div class="provider-row-main">
        <strong>${esc(p.name)}</strong>
        <span class="provider-row-kind">${esc(p.id)}</span>
        <span class="badge-soft proto">${esc(p.protocol || 'openai')}</span>
        <span class="badge-soft">${Number(p.chatModels) || 0} chat models</span>
        ${p.supported ? '' : '<span class="badge-soft off">unsupported</span>'}
      </div>
      <div class="provider-row-actions">
        ${p.supported
          ? `<button type="button" class="primary" data-action="catalog-add" data-provider="${escAttr(p.id)}">Add</button>`
          : '<span class="muted">—</span>'}
      </div>
    </div>`).join('')
      + `<p class="muted">Showing ${rows.length} of ${Number(res.matched) || rows.length}${res.fromCache ? ' (cached)' : ''}.</p>`;
  }

  async function doCatalogAdd(body, id) {
    const apiKey = (($('#u-catalog-key', body) || {}).value || '').trim() || undefined;
    let res;
    try {
      res = await call('F101', 'addCatalogProvider', { id, apiKey });
    } catch (error) {
      return toast('Add failed: ' + error.message, 'error');
    }
    toast(`${res.name} added · ${res.count} model${res.count === 1 ? '' : 's'}${res.hasKey ? '' : ' · add a key to use it'}`, res.hasKey ? 'info' : 'error');
    refreshTab('providers');
  }

  async function doProvTest(providerId) {
    try {
      const res = await window.ultron.providerTest({ id: providerId });
      if (res && res.ok) toast(`Provider ${providerId}: ${res.detail || 'reachable'}`, 'info');
      else toast(`Provider ${providerId}: ${(res && res.detail) || 'no response'}`, 'error');
    } catch (e) {
      toast(`Provider ${providerId}: ${e.message}`, 'error');
    }
  }

  async function doProvDelete(providerId) {
    if (!confirm(`Remove provider ${providerId}?`)) return;
    try {
      await call('F066', 'removeProvider', { id: providerId });
      toast('Provider removed');
    } catch (e) {
      toast('Delete failed: ' + e.message, 'error');
    }
    refreshTab('providers');
  }

  async function doProvKeyDelete(name) {
    if (!confirm(`Delete key ${name}?`)) return;
    try {
      await call('F037', 'removeKey', { name });
      toast('Key deleted');
    } catch (e) {
      toast('Delete failed: ' + e.message, 'error');
    }
  }

  async function doDeleteKey(name) {
    await doProvKeyDelete(name);
  }

  /* ---------------- usage ---------------- */

  async function renderUsage() {
    let totals;
    try {
      const res = window.UltronUsage ? window.UltronUsage.getUsage() : null;
      totals = (res && res.totals) || {};
    } catch { totals = {}; }
    let cache = null;
    try { cache = await call('F068', 'cacheStats', {}); } catch {}
    const cachedPrefix = cache && cache.cached;
    const cacheWarm = Boolean(cache && cache.valid);
    const byModel = totals.byModel || {};
    const byProvider = totals.byProvider || {};
    const modelRows = Object.entries(byModel).map(([m, d]) =>
      `<tr><td>${esc(m)}</td><td>${d.requests || 0}</td><td>${d.inputTokens || 0}</td><td>${d.cachedTokens || 0}</td><td>${d.outputTokens || 0}</td><td>$${Number(d.cost || 0).toFixed(4)}</td></tr>`).join('');
    const provRows = Object.entries(byProvider).map(([p, d]) =>
      `<tr><td>${esc(p)}</td><td>${d.requests || 0}</td><td>${d.inputTokens || 0}</td><td>${d.cachedTokens || 0}</td><td>${d.outputTokens || 0}</td><td>$${Number(d.cost || 0).toFixed(4)}</td></tr>`).join('');
    return `
      <div class="settings-screen">
        <h2>Usage</h2>
        <p class="muted">Token and cost ledger for this installation. Recorded per turn; reset clears all history.</p>
        <div class="usage-summary">
          <div class="usage-card"><div class="usage-card-big">${totals.requests || 0}</div><div class="usage-card-label">Total requests</div></div>
          <div class="usage-card"><div class="usage-card-big">${totals.inputTokens || 0}</div><div class="usage-card-label">Input tokens</div></div>
          <div class="usage-card"><div class="usage-card-big">${totals.cachedTokens || 0}</div><div class="usage-card-label">Cached tokens</div></div>
          <div class="usage-card"><div class="usage-card-big">${totals.outputTokens || 0}</div><div class="usage-card-label">Output tokens</div></div>
          <div class="usage-card"><div class="usage-card-big">$${Number(totals.cost || 0).toFixed(4)}</div><div class="usage-card-label">Est. cost</div></div>
        </div>
        <h3>Prompt cache</h3>
        <div class="info-card cache-card">
          <div class="u-row u-row--between">
            <span class="u-badge ${cacheWarm ? 'u-badge--accent' : ''}">${cacheWarm ? 'Warm' : 'Cold'}</span>
            <button type="button" class="quiet" data-action="cache-reset">Invalidate prefix</button>
          </div>
          <p class="muted">${cacheWarm ? `Stable prompt prefix is cached (${Number(cachedPrefix.bytes || 0)} bytes, hash ${esc(String(cachedPrefix.hash || '').slice(0, 12))}…). Repeat turns reuse it to hit provider prompt caches.` : 'No stable prefix cached yet. It is built on the next turn.'}</p>
        </div>
        <h3>By provider</h3>
        <table class="usage-table"><thead><tr><th>Provider</th><th>Requests</th><th>Input</th><th>Cached</th><th>Output</th><th>Cost</th></tr></thead><tbody>${provRows || '<tr><td colspan="6" class="muted">No usage yet.</td></tr>'}</tbody></table>
        <h3>By model</h3>
        <table class="usage-table"><thead><tr><th>Model</th><th>Requests</th><th>Input</th><th>Cached</th><th>Output</th><th>Cost</th></tr></thead><tbody>${modelRows || '<tr><td colspan="6" class="muted">No usage yet.</td></tr>'}</tbody></table>
        <div class="dialog-actions" style="margin-top:14px"><button type="button" class="danger" data-action="reset-usage">Reset usage</button></div>
      </div>`;
  }

  /* ---------------- mobile bridge ---------------- */

  async function bridgeInfo() {
    const res = await window.ultron.bridge.info();
    if (!res || res.ok !== true) throw new Error((res && res.error) || 'Mobile bridge is unavailable');
    return res.value;
  }

  async function bridgeUpdate(changes) {
    const res = await window.ultron.bridge.update(changes);
    if (!res || res.ok !== true) throw new Error((res && res.error) || 'Mobile bridge update failed');
    return res.value;
  }

  async function renderMobile() {
    let info;
    try {
      info = await bridgeInfo();
    } catch (error) {
      return `<div class="settings-screen"><h2>Mobile</h2><p class="muted">${esc(error.message)}</p></div>`;
    }
    const urls = (info.urls || []).map((url) => `<code class="mobile-url">${esc(url)}</code>`).join('');
    const code = info.pairingCode ? String(info.pairingCode).replace(/(\d{3})(\d{3})/, '$1 $2') : '—';
    const devices = (info.devices || []).map((device) => `
      <tr>
        <td>${esc(device.name || 'Device')}</td>
        <td><code>${esc(device.ip || '')}</code></td>
        <td>${esc(new Date(device.lastSeen || device.createdAt).toLocaleString())}</td>
        <td><button type="button" class="quiet" data-action="mobile-remove" data-id="${esc(device.id)}">Remove</button></td>
      </tr>`).join('');
    return `
      <div class="settings-screen">
        <h2>Mobile</h2>
        <p class="muted">Pair the Ultron Android or iOS app with this desktop over your local network. The phone can chat with your desktop models and, if you allow it, run workspace tools here.</p>
        <label class="field"><span>Enable the mobile bridge</span><input type="checkbox" id="u-mobile-enabled" ${info.enabled ? 'checked' : ''} /></label>
        ${info.error ? `<p class="muted" style="color:var(--danger,#d9534f)">${esc(info.error)}</p>` : ''}
        <div class="mobile-status ${info.running ? 'on' : 'off'}">
          <span class="status-dot ${info.running ? 'on' : ''}"></span>
          <strong>${info.running ? 'Listening' : 'Off'}</strong>
          <span class="muted">${info.running ? `port ${info.port}` : esc(tr('ui.bridgeStatusStart', 'start the bridge to pair a phone'))}</span>
        </div>

        <h3>Desktop address</h3>
        <p class="muted">${help('ui.mobileAddressHelp', 'Open the mobile app, choose <strong>Remote desktop</strong>, and enter one of these addresses. The phone must be on the same Wi-Fi or LAN.')}</p>
        <div class="mobile-urls">${urls || '<span class="muted">No network address yet.</span>'}</div>

        <h3>Pairing code</h3>
        <div class="mobile-pair">
          <div class="mobile-pair-code">${esc(code)}</div>
          <div class="muted">Valid for five minutes. Rotate it after you finish pairing.</div>
        </div>
        <div class="settings-add">
          <button type="button" class="quiet" data-action="mobile-code">New pairing code</button>
          <button type="button" class="quiet" data-action="mobile-revoke">Revoke all devices</button>
          <button type="button" class="quiet" data-action="mobile-restart">Restart bridge</button>
        </div>

        <h3>Tools from the phone</h3>
        <label class="field"><span>Tool policy</span>
          <select id="u-mobile-policy">
            <option value="off" ${info.toolPolicy === 'off' ? 'selected' : ''}>Off — chat only</option>
            <option value="read-only" ${info.toolPolicy === 'read-only' ? 'selected' : ''}>Read-only — read, glob, grep, web</option>
            <option value="full" ${info.toolPolicy === 'full' ? 'selected' : ''}>Full — write, edit and run commands</option>
          </select>
        </label>
        <p class="muted">${help('ui.mobilePermissionHelp', 'Full access still follows the desktop permission mode. With <strong>Ask</strong> mode, mutating tools are refused because the phone cannot show the desktop approval dialog — use Auto, Accept edits or Bypass while working from mobile.')}</p>

        <label class="field"><span>Bridge port</span><input type="number" id="u-mobile-port" min="1024" max="65535" value="${Number(info.port) || 4780}" /></label>

        <h3>Paired devices</h3>
        ${devices ? `<table class="usage-table"><thead><tr><th>Device</th><th>Address</th><th>Last seen</th><th></th></tr></thead><tbody>${devices}</tbody></table>` : '<div class="muted">No devices paired yet.</div>'}
        <p class="muted">The bridge only answers requests carrying the token issued at pairing. Revoking rotates that token, so every phone has to pair again. Desktop-only folder tools stay sandboxed to the active project.</p>
      </div>`;
  }

  function bindMobile(body) {
    const enabled = $('#u-mobile-enabled', body);
    if (enabled) {
      enabled.addEventListener('change', async () => {
        try { await bridgeUpdate({ enabled: enabled.checked }); refreshTab('mobile'); }
        catch (error) { toast(error.message, 'error'); }
      });
    }
    const policy = $('#u-mobile-policy', body);
    if (policy) {
      policy.addEventListener('change', async () => {
        try { await bridgeUpdate({ toolPolicy: policy.value }); refreshTab('mobile'); }
        catch (error) { toast(error.message, 'error'); }
      });
    }
    const port = $('#u-mobile-port', body);
    if (port) {
      port.addEventListener('change', async () => {
        try { await bridgeUpdate({ port: Number(port.value) }); refreshTab('mobile'); }
        catch (error) { toast(error.message, 'error'); }
      });
    }
  }

  async function doMobileCode() {
    try {
      await window.ultron.bridge.rotateCode();
      toast('New pairing code ready');
      refreshTab('mobile');
    } catch (error) { toast(error.message, 'error'); }
  }

  async function doMobileRevoke() {
    if (!confirm('Revoke every paired phone? Each device will have to pair again.')) return;
    try {
      await window.ultron.bridge.revoke();
      toast('All mobile devices revoked');
      refreshTab('mobile');
    } catch (error) { toast(error.message, 'error'); }
  }

  async function doMobileRemove(id) {
    try {
      await window.ultron.bridge.removeDevice(id);
      toast('Device removed');
      refreshTab('mobile');
    } catch (error) { toast(error.message, 'error'); }
  }

  async function doMobileRestart() {
    try {
      await window.ultron.bridge.restart();
      toast('Mobile bridge restarted');
      refreshTab('mobile');
    } catch (error) { toast(error.message, 'error'); }
  }

  /* ---------------- web app ---------------- */

  async function webInfo() {
    if (!window.ultron || !window.ultron.web) {
      throw new Error('The web app controls are available in the desktop app');
    }
    const res = await window.ultron.web.info();
    if (!res || res.ok !== true) throw new Error((res && res.error) || 'Web app is unavailable');
    return res.value;
  }

  async function webUpdate(changes) {
    const res = await window.ultron.web.update(changes);
    if (!res || res.ok !== true) throw new Error((res && res.error) || 'Web app update failed');
    return res.value;
  }

  async function renderWeb() {
    let info;
    try {
      info = await webInfo();
    } catch (error) {
      return `<div class="settings-screen"><h2>Web app</h2><p class="muted">${esc(error.message)}</p></div>`;
    }
    if (info.served) {
      const url = (info.urls && info.urls[0]) || window.location.origin + '/';
      return `
        <div class="settings-screen">
          <h2>Web app</h2>
          <p class="muted">This page is the Ultron web app, served by the web server on this machine. Every feature action runs against the desktop registry.</p>
          <div class="web-urls"><code class="mobile-url">${esc(url)}</code></div>
          <p class="muted">${help('ui.webKeepOpen', 'Keep this tab open while working. Stop the server from the desktop app (Settings → Web app) or with {cmd} in a terminal.', { cmd: '<code>npm run web</code>' })}</p>
        </div>`;
    }
    const urls = (info.urls || []).map((url) => `
      <div class="web-url-row">
        <code class="mobile-url">${esc(url)}</code>
        <button type="button" class="quiet" data-action="web-copy" data-url="${escAttr(url)}">Copy</button>
        <button type="button" class="quiet" data-action="web-open" data-url="${escAttr(url)}">Open</button>
      </div>`).join('');
    return `
      <div class="settings-screen">
        <h2>${esc(tr('ui.webApp', 'Web app'))}</h2>
        <p class="muted">${esc(tr('ui.webIntro', "Serve this same Ultron workspace to a browser on this computer. The web app uses the desktop's models, chats, files and tools; it is not a separate implementation."))}</p>

        <label class="field"><span>Run the web server</span><input type="checkbox" id="u-web-enabled" ${info.enabled ? 'checked' : ''} /></label>

        <div class="web-status ${info.running ? 'on' : 'off'}">
          <span class="status-dot ${info.running ? 'on' : ''}"></span>
          <strong>${info.running ? 'Listening' : 'Off'}</strong>
          <span class="muted">${info.running ? `port ${info.port} · ${info.features}/${info.expected} features` : esc(tr('ui.serverStatusStart', 'start the server to open Ultron in a browser'))}</span>
        </div>
        ${info.error ? `<p class="muted" style="color:var(--danger,#d9534f)">${esc(info.error)}</p>` : ''}

        <h3>Address</h3>
        <div class="web-urls">${urls || '<span class="muted">Start the server to get a local address.</span>'}</div>

        <div class="settings-add">
          ${info.running
            ? `<button type="button" class="quiet" data-action="web-stop">Stop server</button>
               <button type="button" class="quiet" data-action="web-restart">Restart</button>`
            : `<button type="button" class="quiet" data-action="web-start">Start server</button>`}
        </div>

        <label class="field"><span>Port</span><input type="number" id="u-web-port" min="1024" max="65535" value="${Number(info.port) || 4790}" /></label>

        <h3>Network access</h3>
        <label class="field"><span>Allow other devices on the LAN</span><input type="checkbox" id="u-web-remote" ${info.allowRemote ? 'checked' : ''} /></label>
        <label class="field"><span>Password ${info.passwordSet ? '(set — enter a new one to replace)' : '(required for LAN access)'}</span><input type="password" id="u-web-password" autocomplete="new-password" placeholder="${info.passwordSet ? '••••••••' : 'Choose a password'}" /></label>
        <div class="settings-add">
          <button type="button" class="quiet" data-action="web-password">Save password</button>
        </div>
        <p class="muted">${help('ui.webBindHelp', 'By default the server listens on <code>127.0.0.1</code> only. Anyone who can reach a LAN bind can use every tool this desktop allows, so set a password and keep the permission mode in mind. The password is stored in the encrypted key store.')}</p>

        <h3>${esc(tr('ui.notes', 'Notes'))}</h3>
        <p class="muted">${esc(tr('ui.webMobileNote', 'The web server and the mobile bridge are independent: the bridge feeds the phone app, the web server feeds a browser. Both run inside this desktop process. Start the server automatically on future launches by leaving this enabled.'))}</p>
      </div>`;
  }

  function bindWeb(body) {
    const enabled = $('#u-web-enabled', body);
    if (enabled) {
      enabled.addEventListener('change', async () => {
        try {
          await webUpdate({ enabled: enabled.checked });
          toast(enabled.checked ? 'Web server started' : 'Web server stopped');
          refreshTab('web');
        } catch (error) {
          toast(error.message, 'error');
          refreshTab('web');
        }
      });
    }
    const port = $('#u-web-port', body);
    if (port) {
      port.addEventListener('change', async () => {
        try {
          await webUpdate({ port: Number(port.value) });
          refreshTab('web');
        } catch (error) { toast(error.message, 'error'); }
      });
    }
    const remote = $('#u-web-remote', body);
    if (remote) {
      remote.addEventListener('change', async () => {
        try {
          await webUpdate({ allowRemote: remote.checked });
          toast(remote.checked ? 'Web app available on the LAN' : 'Web app limited to this computer');
          refreshTab('web');
        } catch (error) {
          toast(error.message, 'error');
          refreshTab('web');
        }
      });
    }
  }

  async function doWebStart() {
    try {
      await window.ultron.web.start();
      toast('Web server started');
      refreshTab('web');
    } catch (error) { toast(error.message, 'error'); refreshTab('web'); }
  }

  async function doWebStop() {
    try {
      await window.ultron.web.stop();
      toast('Web server stopped');
      refreshTab('web');
    } catch (error) { toast(error.message, 'error'); }
  }

  async function doWebRestart() {
    try {
      await window.ultron.web.restart();
      toast('Web server restarted');
      refreshTab('web');
    } catch (error) { toast(error.message, 'error'); refreshTab('web'); }
  }

  async function doWebPassword(body) {
    const input = $('#u-web-password', body);
    const value = input ? input.value : '';
    if (!value || value.length < 6) {
      toast('Use at least 6 characters', 'error');
      return;
    }
    try {
      await webUpdate({ password: value });
      if (input) input.value = '';
      toast('Web password saved');
      refreshTab('web');
    } catch (error) { toast(error.message, 'error'); }
  }

  async function doWebCopy(url) {
    const value = String(url || '');
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      toast('Address copied');
    } catch {
      toast(value);
    }
  }

  async function doWebOpen(url) {
    const value = String(url || '');
    if (!value) return;
    if (window.ultron && typeof window.ultron.openExternal === 'function') {
      const res = await window.ultron.openExternal(value);
      if (res && res.ok === false) toast(res.error || 'Could not open the browser', 'error');
    } else {
      window.open(value, '_blank', 'noopener');
    }
  }

  /* ---------------- notifications ---------------- */

  function renderNotifications(settings) {
    return `
      <div class="settings-screen">
        <h2>Notifications</h2>
        <label class="field"><span>Desktop notifications</span><input type="checkbox" data-setting="notifications" ${settings.notifications !== false ? 'checked' : ''} /></label>
        <label class="field"><span>Tool approval alerts</span><input type="checkbox" data-setting="notifyApprovals" ${settings.notifyApprovals !== false ? 'checked' : ''} /></label>
        <label class="field"><span>Show toast notifications</span><input type="checkbox" data-setting="toastsEnabled" ${settings.toastsEnabled === true ? 'checked' : ''} /></label>
        <label class="field setting-row"><span>Sound effects</span><input type="checkbox" data-setting="soundEffects" ${settings.soundEffects === true ? 'checked' : ''} /></label>
        <label class="field"><span>Sound volume</span><input type="range" min="0" max="1" step="0.05" data-setting="soundVolume" value="${Number(settings.soundVolume) || 0.6}" /></label>
        <p class="muted">Short synthesised tones play when you send a prompt, when a reply lands, and for toasts and errors. No audio files are used.</p>
        <p class="muted">By default, short messages appear as alerts at the top of the window. Enable toasts to use the classic toast instead. Desktop notifications require permission on this OS.</p>
      </div>`;
  }

  async function renderCompaction() {
    let info = null;
    try { info = await call('F100', 'status', {}); } catch (error) { info = null; }
    if (!info) {
      return `<div class="settings-screen"><h2>Context &amp; compaction</h2><p class="muted">Auto-compaction is unavailable in this build.</p></div>`;
    }
    const stats = info.stats || {};
    return `
      <div class="settings-screen">
        <h2>Context &amp; compaction</h2>
        <p class="muted">Long chats cost more because every turn replays the whole transcript. When the context passes the budget below, older turns are replaced with a short summary for the model call. The visible conversation and the saved session stay complete.</p>
        <label class="field setting-row"><span>Enable auto-compaction</span><input type="checkbox" id="u-compact-enabled" ${info.enabled !== false ? 'checked' : ''} /></label>
        <div class="form-grid">
          <label class="field"><span>Token budget</span><input type="number" id="u-compact-max" min="500" max="200000" step="500" value="${Number(info.maxTokens) || 6000}" /></label>
          <label class="field"><span>Keep recent turns</span><input type="number" id="u-compact-keep" min="2" max="50" value="${Number(info.keepRecent) || 6}" /></label>
        </div>
        <p class="muted small">${esc(tr('ui.compactionsLine', 'Compactions this install: {n} · last saving: ~{saved} tokens. A lower budget saves more but forgets older detail sooner.', { n: Number(stats.compactions) || 0, saved: Number(stats.lastSaved) || 0 }))}</p>
        <div class="form-actions"><button type="button" class="quiet" id="u-compact-reset">Reset counters</button></div>
      </div>`;
  }

  async function saveCompaction(body, patch) {
    const res = await call('F100', 'configure', patch);
    if (!res || res.status === 'error') throw new Error((res && res.detail) || 'Could not save compaction settings');
    window.dispatchEvent(new CustomEvent('ultron:compaction-changed', { detail: res }));
    return res;
  }

  function bindCompaction(body) {
    const enabled = $('#u-compact-enabled', body);
    const max = $('#u-compact-max', body);
    const keep = $('#u-compact-keep', body);
    const save = async () => {
      try {
        await saveCompaction(body, {
          enabled: enabled ? enabled.checked : true,
          maxTokens: max ? Number(max.value) : 6000,
          keepRecent: keep ? Number(keep.value) : 6,
        });
        window.dispatchEvent(new CustomEvent('ultron:notify', { detail: { message: 'Compaction settings saved', kind: 'info' } }));
      } catch (error) {
        window.dispatchEvent(new CustomEvent('ultron:notify', { detail: { message: error.message || 'Could not save compaction settings', kind: 'error' } }));
      }
    };
    if (enabled) enabled.addEventListener('change', save);
    if (max) max.addEventListener('change', save);
    if (keep) keep.addEventListener('change', save);
    const reset = $('#u-compact-reset', body);
    if (reset) {
      reset.addEventListener('click', async () => {
        try {
          const res = await call('F100', 'resetStats', {});
          window.dispatchEvent(new CustomEvent('ultron:compaction-changed', { detail: res }));
          window.dispatchEvent(new CustomEvent('ultron:notify', { detail: { message: 'Compaction counters reset', kind: 'info' } }));
        } catch (error) {
          window.dispatchEvent(new CustomEvent('ultron:notify', { detail: { message: error.message || 'Could not reset counters', kind: 'error' } }));
        }
      });
    }
  }

  async function renderVoice() {
    let info = null;
    try { info = await call('F095', 'status', {}); } catch (error) { info = null; }
    if (!info) {
      return `<div class="settings-screen"><h2>${esc(tr('ui.voiceInput', 'Voice input'))}</h2><p class="muted">${esc(tr('ui.voiceUnavailable', 'On-device speech is unavailable in this build.'))}</p></div>`;
    }
    const models = (info.models || []).map((entry) => {
      const badge = entry.cached
        ? ` ${esc(tr('ui.downloaded', 'downloaded'))}`
        : ` ${esc(tr('ui.notDownloaded', 'not downloaded'))}`;
      return `<option value="${escAttr(entry.id)}"${entry.id === info.model ? ' selected' : ''}>${esc(entry.label)} · ${esc(entry.size)}${badge}</option>`;
    }).join('');
    // Show the native name alone when it matches the English label (e.g. "English").
    const languages = (info.languages || [{ code: 'en', label: 'English', native: 'English' }]).map((entry) => {
      const native = entry.native || entry.label;
      const caption = native === entry.label ? native : `${native} — ${entry.label}`;
      return `<option value="${escAttr(entry.code)}"${entry.code === info.language ? ' selected' : ''}>${esc(caption)}</option>`;
    }).join('');
    const readiness = info.available
      ? (info.cached ? tr('ui.modelReadyCached', 'Ready — model downloaded') : tr('ui.modelReady', 'Ready — the model downloads on first use'))
      : (info.reason || tr('ui.unavailable', 'Unavailable'));
    return `
      <div class="settings-screen">
        <h2>${esc(tr('ui.voiceInput', 'Voice input'))}</h2>
        <p class="muted">${esc(tr('ui.voicePrivacy', 'Recordings are transcribed on this computer with Whisper. Audio is decoded with ffmpeg and never uploaded to a provider.'))}</p>
        <label class="setting-row"><span>${esc(tr('ui.status', 'Status'))}</span><span class="${info.available ? 'ok' : ''}">${esc(readiness)}</span></label>
        <label class="setting-row"><span>${esc(tr('ui.engine', 'Engine'))}</span><span>${esc(info.engine)}</span></label>
        <label class="field"><span>${esc(tr('ui.spokenLanguage', 'Spoken language'))}</span><select id="u-voice-language">${languages}</select></label>
        <p class="muted small">${esc(tr('ui.voiceLanguageHelp', 'Pick the language you speak. Choosing Arabic, Hindi, Chinese and other non-English languages switches to a multilingual Whisper model automatically; English can use the faster English-only models.'))}</p>
        <label class="field"><span>${esc(tr('ui.speechModel', 'Speech model'))}</span><select id="u-voice-model">${models}</select></label>
        <div class="subpage-actions">
          <button type="button" class="primary" data-action="voice-prepare">${esc(tr('ui.downloadWarmup', 'Download & warm up'))}</button>
        </div>
        <p class="muted small">${help('ui.modelsCachedHelp', 'Models are cached in {path}. The first download needs an internet connection; after that, dictation works offline.', { path: `<code>${esc(info.cacheDir)}</code>` })}</p>
      </div>`;
  }

  async function bindVoice(body) {
    const language = $('#u-voice-language', body);
    if (language) {
      language.addEventListener('change', async () => {
        try {
          const res = await call('F095', 'setLanguage', { language: language.value });
          if (!res || res.status === 'error') throw new Error((res && res.detail) || 'Could not save the dictation language');
          const model = $('#u-voice-model', body);
          if (model && res.model) model.value = res.model;
          window.dispatchEvent(new CustomEvent('ultron:voice-language', { detail: { language: language.value } }));
          window.dispatchEvent(new CustomEvent('ultron:notify', {
            detail: { message: res.switched ? 'Dictation language updated — switched to the multilingual model' : 'Dictation language updated', kind: 'info' },
          }));
        } catch (error) {
          window.dispatchEvent(new CustomEvent('ultron:notify', { detail: { message: error.message || 'Could not save the dictation language', kind: 'error' } }));
        }
      });
    }
    const select = $('#u-voice-model', body);
    if (select) {
      select.addEventListener('change', async () => {
        try {
          await call('F095', 'setModel', { model: select.value });
          window.dispatchEvent(new CustomEvent('ultron:voice-model', { detail: { model: select.value } }));
          window.dispatchEvent(new CustomEvent('ultron:notify', { detail: { message: 'Voice model updated', kind: 'info' } }));
        } catch (error) {
          window.dispatchEvent(new CustomEvent('ultron:notify', { detail: { message: error.message || 'Could not save the voice model', kind: 'error' } }));
        }
      });
    }
  }

  async function doVoicePrepare(body) {
    const button = $('[data-action="voice-prepare"]', body);
    if (button) { button.disabled = true; button.textContent = 'Preparing…'; }
    try {
      const res = await call('F095', 'prepare', {});
      if (res && res.status === 'error') throw new Error(res.detail || 'Could not prepare the voice model');
      window.dispatchEvent(new CustomEvent('ultron:notify', { detail: { message: `Voice model ready: ${res.model}`, kind: 'info' } }));
    } catch (error) {
      window.dispatchEvent(new CustomEvent('ultron:notify', { detail: { message: error.message || 'Could not prepare the voice model', kind: 'error' } }));
    } finally {
      if (button) { button.disabled = false; button.textContent = 'Download & warm up'; }
    }
  }

  function bindProfileAvatar(body) {
    const fileInput = $('#u-profile-avatar-file', body);
    const pick = $('#u-profile-avatar-pick', body);
    const crop = $('#u-profile-crop', body);
    const canvas = $('#u-profile-crop-canvas', body);
    const preview = $('#u-profile-avatar-preview', body);
    if (!fileInput || !pick || !crop || !canvas || !preview) return;
    const ctx = canvas.getContext('2d');
    let image = null;
    let zoom = 1;
    let offsetX = 0;
    let offsetY = 0;

    const drawTo = (target, size) => {
      if (!image) return;
      const side = Math.min(image.width, image.height) / zoom;
      const maxX = Math.max(0, (image.width - side) / 2);
      const maxY = Math.max(0, (image.height - side) / 2);
      const sx = image.width / 2 + offsetX * maxX - side / 2;
      const sy = image.height / 2 + offsetY * maxY - side / 2;
      target.clearRect(0, 0, size, size);
      target.drawImage(image, sx, sy, side, side, 0, 0, size, size);
    };
    const draw = () => drawTo(ctx, canvas.width);
    const setControls = () => {
      const zoomInput = $('#u-profile-crop-zoom', body);
      const xInput = $('#u-profile-crop-x', body);
      const yInput = $('#u-profile-crop-y', body);
      if (zoomInput) zoomInput.value = String(zoom);
      if (xInput) xInput.value = String(offsetX);
      if (yInput) yInput.value = String(offsetY);
    };
    const showPreview = (value) => {
      preview.innerHTML = value
        ? `<img src="${escAttr(value)}" alt="Profile picture" />`
        : '<span class="user-avatar-blue">U</span>';
    };
    const saveAvatar = async (value) => {
      await window.ultron.invoke('F078', 'saveSetting', { key: 'profileAvatar', value });
      window.dispatchEvent(new CustomEvent('ultron:setting-changed', { detail: { key: 'profileAvatar', value } }));
      showPreview(value);
      const remove = $('[data-action="avatar-remove"]', body);
      if (remove) remove.hidden = !value;
    };

    pick.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      if (!/^image\//.test(file.type)) return toast('Choose an image file', 'error');
      if (file.size > 8 * 1024 * 1024) return toast('Image is larger than 8 MB', 'error');
      const reader = new FileReader();
      reader.onload = () => {
        const picture = new Image();
        picture.onload = () => {
          image = picture;
          zoom = 1;
          offsetX = 0;
          offsetY = 0;
          setControls();
          crop.hidden = false;
          draw();
        };
        picture.onerror = () => toast('Could not read that image', 'error');
        picture.src = String(reader.result || '');
      };
      reader.onerror = () => toast('Could not read that file', 'error');
      reader.readAsDataURL(file);
    });

    const zoomInput = $('#u-profile-crop-zoom', body);
    const xInput = $('#u-profile-crop-x', body);
    const yInput = $('#u-profile-crop-y', body);
    if (zoomInput) zoomInput.addEventListener('input', () => { zoom = Number(zoomInput.value) || 1; draw(); });
    if (xInput) xInput.addEventListener('input', () => { offsetX = Number(xInput.value) || 0; draw(); });
    if (yInput) yInput.addEventListener('input', () => { offsetY = Number(yInput.value) || 0; draw(); });

    const center = $('[data-action="avatar-center"]', body);
    if (center) center.addEventListener('click', () => {
      zoom = 1;
      offsetX = 0;
      offsetY = 0;
      setControls();
      draw();
    });
    const cancel = $('[data-action="avatar-cancel"]', body);
    if (cancel) cancel.addEventListener('click', () => {
      image = null;
      crop.hidden = true;
      fileInput.value = '';
    });
    const save = $('[data-action="avatar-save"]', body);
    if (save) save.addEventListener('click', async () => {
      if (!image) return toast('Choose an image first', 'error');
      const output = document.createElement('canvas');
      output.width = 256;
      output.height = 256;
      drawTo(output.getContext('2d'), 256);
      try {
        await saveAvatar(output.toDataURL('image/jpeg', 0.9));
        crop.hidden = true;
        fileInput.value = '';
        image = null;
        toast('Profile picture saved');
      } catch (error) {
        toast(error.message || 'Could not save the picture', 'error');
      }
    });
    const remove = $('[data-action="avatar-remove"]', body);
    if (remove) remove.addEventListener('click', async () => {
      try {
        await saveAvatar('');
        toast('Profile picture removed');
      } catch (error) {
        toast(error.message || 'Could not remove the picture', 'error');
      }
    });
  }

  function renderYourUltron(settings) {
    const avatar = String(settings.profileAvatar || '');
    return `
      <div class="settings-screen">
        <h2>Profile</h2>
        <div class="profile-avatar-row">
          <div class="profile-avatar-preview" id="u-profile-avatar-preview">
            ${avatar ? `<img src="${escAttr(avatar)}" alt="Profile picture" />` : '<span class="user-avatar-blue">U</span>'}
          </div>
          <div class="profile-avatar-copy">
            <strong>Profile picture</strong>
            <span class="muted">PNG, JPEG, WebP or GIF · stored locally</span>
            <div class="profile-avatar-actions">
              <input type="file" id="u-profile-avatar-file" accept="image/png,image/jpeg,image/webp,image/gif" hidden />
              <button type="button" class="primary" id="u-profile-avatar-pick">Choose image</button>
              <button type="button" data-action="avatar-remove"${avatar ? '' : ' hidden'}>Remove</button>
            </div>
          </div>
        </div>
        <div class="profile-crop" id="u-profile-crop" hidden>
          <canvas id="u-profile-crop-canvas" width="160" height="160" aria-label="Profile picture crop preview"></canvas>
          <div class="profile-crop-controls">
            <label class="profile-crop-field"><span>Zoom</span><input type="range" id="u-profile-crop-zoom" min="1" max="3" step="0.01" value="1" /></label>
            <label class="profile-crop-field"><span>Horizontal</span><input type="range" id="u-profile-crop-x" min="-1" max="1" step="0.01" value="0" /></label>
            <label class="profile-crop-field"><span>Vertical</span><input type="range" id="u-profile-crop-y" min="-1" max="1" step="0.01" value="0" /></label>
            <div class="profile-crop-actions">
              <button type="button" data-action="avatar-center">Center</button>
              <button type="button" class="primary" data-action="avatar-save">Save picture</button>
              <button type="button" data-action="avatar-cancel">Cancel</button>
            </div>
          </div>
        </div>
        <label class="field"><span>Name</span><input data-setting="profileName" value="${esc(settings.profileName || 'Ultron')}" /></label>
        <label class="field"><span>What should Ultron call you?</span><input data-setting="profileYou" value="${esc(settings.profileYou || '')}" placeholder="e.g. Keros" /></label>
        <p class="muted">These are local display values; no account is created.</p>
      </div>`;
  }

  function renderDesktopApp(settings) {
    return `
      <div class="settings-screen">
        <h2>Desktop app</h2>
        <label class="field"><span>Open at login</span><input type="checkbox" data-setting="desktopOpenAtLogin" ${settings.desktopOpenAtLogin === true ? 'checked' : ''} /></label>
        <label class="field"><span>Show in menu bar / tray</span><input type="checkbox" data-setting="desktopMenuBar" ${settings.desktopMenuBar !== false ? 'checked' : ''} /></label>
        <p class="muted">The app runs from source via the installed Electron binary; packaging, auto-update and code signing are out of scope.</p>
      </div>`;
  }

  window.UltronSettingsExtra = UltronSettingsExtra;
})();
