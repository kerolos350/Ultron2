'use strict';
// F074 Tool call cards: collapsible per-tool cards with running/done/error states.
const CARDS = new Map();

function createCard(ctx, args = {}) {
  const toolId = args.id || `tool-${Date.now()}-${CARDS.size}`;
  const card = {
    id: toolId,
    tool: String(args.tool || args.name || 'tool'),
    args: args.args || {},
    status: args.status || 'running',
    startedAt: Date.now(),
    endedAt: null,
    durationMs: null,
    output: null,
    error: null,
    collapsed: args.collapsed !== false,
  };
  CARDS.set(toolId, card);
  ctx.emit('tool:card', { id: toolId, tool: card.tool, status: card.status });
  return { status: 'ok', card, html: renderToolCard(ctx, { card }).html };
}

function updateCard(ctx, args = {}) {
  const card = CARDS.get(args.id);
  if (!card) return { status: 'error', code: 'ENOENT', detail: `No tool card ${args.id}` };
  if (args.status) card.status = args.status;
  if (args.output !== undefined) card.output = args.output;
  if (args.error !== undefined) card.error = args.error;
  if (card.status === 'done' || card.status === 'error') {
    card.endedAt = Date.now();
    card.durationMs = card.endedAt - card.startedAt;
  }
  ctx.emit('tool:card', { id: card.id, tool: card.tool, status: card.status, durationMs: card.durationMs });
  return { status: 'ok', card, html: renderToolCard(ctx, { card }).html };
}

function summarize(value, max = 160) {
  const text = typeof value === 'string' ? value : JSON.stringify(value || {});
  const single = String(text).replace(/\s+/g, ' ').trim();
  return single.length > max ? `${single.slice(0, max)}…` : single;
}

function escapeHtml(text) {
  return String(text == null ? '' : text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderToolCard(ctx, args = {}) {
  const card = args.card || CARDS.get(args.id);
  if (!card) return { status: 'error', code: 'ENOENT', detail: 'No card to render' };
  const status = card.status || 'running';
  const icon = status === 'done' ? '✓' : status === 'error' ? '✗' : '…';
  const duration = card.durationMs != null ? `${card.durationMs}ms` : status === 'running' ? 'running' : '';
  const command = card.args && (card.args.command || card.args.cmd)
    ? String(card.args.command || card.args.cmd)
    : '';
  const pieces = [];
  if (command) pieces.push(`<pre class="tool-command">${escapeHtml(command)}</pre>`);
  if (card.error) {
    pieces.push(`<pre class="tool-error">${escapeHtml(card.error)}</pre>`);
  } else if (card.output !== null && card.output !== undefined) {
    pieces.push(`<pre class="tool-output">${escapeHtml(summarize(card.output, 2000))}</pre>`);
  }
  const copyBtn = command
    ? `<button class="tool-copy" type="button" data-copy-text="${escapeHtml(command)}" title="Copy command" aria-label="Copy command"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg></button>`
    : '';
  const body = pieces.length ? `<div class="tool-body">${copyBtn}${pieces.join('')}</div>` : '';
  const html = [
    `<details class="tool-card status-${status}" data-tool-id="${escapeHtml(card.id)}"${card.collapsed ? '' : ' open'}>`,
    `<summary><span class="tool-status">${icon}</span><span class="tool-name">${escapeHtml(card.tool)}</span>`,
    `<span class="tool-args">${escapeHtml(summarize(card.args, 90))}</span>`,
    `<span class="tool-duration">${escapeHtml(duration)}</span></summary>`,
    body,
    '</details>',
  ].join('');
  return { status: 'ok', html, card, status };
}

function listCards(ctx) {
  return { status: 'ok', cards: [...CARDS.values()], count: CARDS.size };
}

function clearCards(ctx) {
  CARDS.clear();
  return { status: 'ok', cleared: true };
}

module.exports = {
  id: 'F074',
  name: 'Tool call cards',
  part: 3,
  description: 'Collapsible tool cards with running/done/error status, args summary, duration and output.',
  functions: ['renderToolCard'],
  actions: { createCard, updateCard, renderToolCard, listCards, clearCards, summarize },
  async selftest(ctx) {
    clearCards(ctx);
    const created = createCard(ctx, { tool: 'read', args: { path: 'SPEC.md' } });
    const running = created.html.includes('status-running');
    const done = updateCard(ctx, { id: created.card.id, status: 'done', output: { status: 'ok', content: 'hello' } });
    const errored = createCard(ctx, { tool: 'bash', args: { command: 'false' } });
    const failed = updateCard(ctx, { id: errored.card.id, status: 'error', error: 'exit 1' });
    const listed = listCards(ctx);
    clearCards(ctx);
    return {
      ok: running && done.card.status === 'done' && done.card.durationMs >= 0 && done.html.includes('status-done') && failed.html.includes('status-error') && failed.html.includes('exit 1') && done.html.includes('data-tool-id') && listed.count === 2,
      detail: `running=${running} done=${done.card.status} duration=${done.card.durationMs}ms errorHtml=${failed.html.includes('exit 1')}`,
    };
  },
};