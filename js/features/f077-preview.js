'use strict';
// F077 Preview panel: sandboxed webview/iframe markup for a local page or URL.
const fs = require('fs');
const path = require('path');
const { pathToFileURL, fileURLToPath } = require('url');

function previewState(ctx) {
  return ctx.store('preview').get('state', { open: false, url: null, kind: null, updatedAt: null });
}

function openPreview(ctx, args = {}) {
  let url = String(args.url || '').trim();
  let kind = 'url';
  let file = null;

  if (!url && args.path) {
    file = ctx.sandbox.resolve(args.path);
    if (!fs.existsSync(file)) return { status: 'error', code: 'ENOENT', detail: `Preview file not found: ${args.path}` };
    // pathToFileURL encodes spaces and, on Windows, keeps the drive letter.
    url = pathToFileURL(file).href;
    kind = 'file';
  }
  if (!url) return { status: 'error', code: 'EEMPTY', detail: 'url or path is required' };
  if (!/^(https?|file):\/\//i.test(url)) return { status: 'error', code: 'EBADURL', detail: 'Only http(s) and file URLs are supported' };
  // A raw `file://` URL is a path too: it must stay inside the sandbox.
  if (/^file:\/\//i.test(url)) {
    let local;
    try { local = fileURLToPath(url); } catch { return { status: 'error', code: 'EBADURL', detail: 'Malformed file URL' }; }
    if (!ctx.sandbox.isInside(local)) return { status: 'error', code: 'EPATH', detail: `Preview path is outside the workspace: ${local}` };
    file = local;
  }

  const width = Math.min(2000, Math.max(200, Number(args.width) || 520));
  const state = { open: true, url, kind, file, width, title: args.title || previewTitle(url), updatedAt: new Date().toISOString() };
  ctx.store('preview').set('state', state);
  ctx.emit('preview:opened', state);

  // `allow-same-origin` together with `allow-scripts` lets a framed page script
  // its parent, so it is opt-in only. The default preview cannot reach the app.
  const sandboxAttr = args.allowSameOrigin ? 'allow-scripts allow-same-origin allow-forms' : 'allow-scripts allow-forms';
  const html = [
    `<aside class="preview-panel" id="preview-panel" style="width:${width}px">`,
    '<div class="preview-head">',
    `<span class="preview-title">${escapeHtml(state.title)}</span>`,
    `<span class="preview-url">${escapeHtml(url)}</span>`,
    '<span class="preview-actions">',
    '<button type="button" data-action="preview-reload" title="Reload">⟳</button>',
    '<button type="button" data-action="preview-open-external" title="Open in browser">↗</button>',
    '<button type="button" data-action="preview-close" title="Close">×</button>',
    '</span></div>',
    `<iframe class="preview-frame" id="preview-frame" src="${escapeAttr(url)}" sandbox="${sandboxAttr}" referrerpolicy="no-referrer"></iframe>`,
    '</aside>',
  ].join('');
  return { status: 'ok', state, html, width };
}

function previewTitle(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'file:') {
      try {
        return path.basename(fileURLToPath(parsed)) || 'Local preview';
      } catch {
        return path.basename(decodeURIComponent(parsed.pathname)) || 'Local preview';
      }
    }
    return parsed.hostname || url;
  } catch {
    return url;
  }
}

function closePreview(ctx) {
  const state = { open: false, url: null, kind: null, updatedAt: new Date().toISOString() };
  ctx.store('preview').set('state', state);
  ctx.emit('preview:closed', {});
  return { status: 'ok', state };
}

function reloadPreview(ctx) {
  const state = previewState(ctx);
  if (!state.open) return { status: 'error', code: 'ENOENT', detail: 'Preview is closed' };
  const next = { ...state, updatedAt: new Date().toISOString(), nonce: Date.now() };
  ctx.store('preview').set('state', next);
  ctx.emit('preview:reloaded', next);
  return { status: 'ok', state: next };
}

function escapeHtml(text) {
  return String(text == null ? '' : text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function escapeAttr(text) {
  return escapeHtml(text);
}

module.exports = {
  id: 'F077',
  name: 'Preview panel',
  part: 3,
  description: 'Sandboxed iframe preview for local pages and URLs with reload, external open and close.',
  functions: ['openPreview'],
  actions: { openPreview, closePreview, reloadPreview, previewState },
  async selftest(ctx) {
    const rel = path.join('.ultron-test', 'preview.html');
    const abs = ctx.sandbox.resolve(rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, '<!doctype html><title>Preview test</title><h1>hello preview</h1>');
    const opened = openPreview(ctx, { path: rel });
    const external = openPreview(ctx, { url: 'https://example.com/docs' });
    const reloaded = reloadPreview(ctx);
    const closed = closePreview(ctx);
    fs.rmSync(ctx.sandbox.resolve('.ultron-test'), { recursive: true, force: true });
    return {
      ok: opened.status === 'ok' && opened.state && opened.state.kind === 'file' && opened.html.includes('<iframe') && opened.html.includes('preview-frame') && opened.html.includes('sandbox=') && opened.state.url.startsWith('file://') && external.state && external.state.kind === 'url' && reloaded.status === 'ok' && closed.state && closed.state.open === false,
      detail: `kind=${opened.state && opened.state.kind} title="${opened.state && opened.state.title}" iframe=${opened.html.includes('<iframe')} reload=${reloaded.status}`,
    };
  },
};