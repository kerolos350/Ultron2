'use strict';
// F071 Prompt box: multiline composer markup plus prompt history navigation.
function historyFor(ctx, sessionId) {
  const all = ctx.store('prompt-history').get('bySession', {});
  return all[sessionId || 'default'] || [];
}

function pushPrompt(ctx, args = {}) {
  const sessionId = args.sessionId || 'default';
  const text = String(args.text || '').trim();
  if (!text) return { status: 'error', code: 'EEMPTY', detail: 'text is required' };
  const all = ctx.store('prompt-history').get('bySession', {});
  const list = [...(all[sessionId] || [])];
  if (list[list.length - 1] !== text) list.push(text);
  all[sessionId] = list.slice(-100);
  ctx.store('prompt-history').set('bySession', all);
  return { status: 'ok', sessionId, text, index: all[sessionId].length - 1, count: all[sessionId].length };
}

function recallPrompt(ctx, args = {}) {
  const list = historyFor(ctx, args.sessionId);
  if (!list.length) return { status: 'empty', text: '', index: -1, count: 0 };
  const step = Number(args.step || 1);
  const from = args.index === undefined || args.index === null ? list.length : Number(args.index);
  const index = Math.max(0, Math.min(list.length - 1, from - step));
  return { status: 'ok', text: list[index], index, count: list.length };
}

function renderPrompt(ctx, args = {}) {
  const settings = ctx.settings();
  const model = args.model || settings.get('model', 'ultron-local');
  const mode = args.mode || settings.get('mode', 'ask');
  const agent = args.agent || settings.get('agent', 'build');
  const value = String(args.value || '');
  const attachments = Array.isArray(args.attachments) ? args.attachments : [];
  const html = [
    '<div class="composer" id="prompt-box">',
    '<div class="composer-attachments">',
    ...attachments.map((a) => `<span class="attachment" data-id="${escapeAttr(a.id || a.path)}"><span class="attachment-name">${escapeHtml(a.name || a.path)}</span><button type="button" data-action="remove-attachment" aria-label="Remove attachment">×</button></span>`),
    '</div>',
    `<textarea id="prompt-input" rows="3" placeholder="Ask Ultron anything, @ to mention a file, / for commands">${escapeHtml(value)}</textarea>`,
    '<div class="composer-bar">',
    '<div class="composer-left">',
    '<button type="button" class="icon-btn" data-action="attach" title="Attach file">📎</button>',
    `<button type="button" class="chip mode-chip" data-action="mode" title="Permission mode">${escapeHtml(mode)}</button>`,
    `<button type="button" class="chip agent-chip" data-action="agent" title="Agent">${escapeHtml(agent)}</button>`,
    `<button type="button" class="chip model-chip" data-action="model" title="Model">${escapeHtml(model)}</button>`,
    '</div>',
    '<div class="composer-right">',
    `<span class="hint">${escapeHtml(settings.get('keybindingHint', 'Enter to send · Shift+Enter for newline'))}</span>`,
    '<button type="button" class="btn-send" id="send-btn" data-action="send">Send</button>',
    '<button type="button" class="btn-stop" id="stop-btn" data-action="stop" hidden>Stop</button>',
    '</div>',
    '</div>',
    '</div>',
  ].join('');
  return { status: 'ok', html, model, mode, agent, value, attachments: attachments.length, hasSend: html.includes('id="send-btn"'), multiline: /<textarea/.test(html) };
}

function escapeHtml(text) {
  return String(text == null ? '' : text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function escapeAttr(text) {
  return escapeHtml(text);
}

module.exports = {
  id: 'F071',
  name: 'Prompt box',
  part: 3,
  description: 'Multiline composer with attach/mode/model/send controls and arrow-key prompt history recall.',
  functions: ['renderPrompt'],
  actions: { renderPrompt, pushPrompt, recallPrompt, historyFor },
  async selftest(ctx) {
    const sid = 'promptbox-selftest';
    pushPrompt(ctx, { sessionId: sid, text: 'first prompt' });
    pushPrompt(ctx, { sessionId: sid, text: 'second prompt' });
    const recalled = recallPrompt(ctx, { sessionId: sid });
    const older = recallPrompt(ctx, { sessionId: sid, step: 2 });
    const rendered = renderPrompt(ctx, { attachments: [{ name: 'SPEC.md' }], value: 'hello' });
    ctx.store('prompt-history').set('bySession', {});
    return {
      ok: recalled.text === 'second prompt' && older.text === 'first prompt' && rendered.multiline && rendered.hasSend && rendered.html.includes('data-action="attach"') && rendered.html.includes('data-action="mode"') && rendered.html.includes('data-action="model"') && rendered.html.includes('SPEC.md'),
      detail: `recalled="${recalled.text}" older="${older.text}" attachments=${rendered.attachments} send=${rendered.hasSend}`,
    };
  },
};