'use strict';
// F057 Export chat: render a transcript to markdown, JSON or HTML.
const fs = require('fs');
const path = require('path');

function renderMarkdown(messages, meta = {}) {
  const lines = [`# ${meta.title || 'Ultron chat'}`, '', `Exported: ${new Date().toISOString()}`, ''];
  for (const message of messages) {
    const role = message.role || 'assistant';
    lines.push(`## ${role}`, '');
    if (Array.isArray(message.toolCalls) && message.toolCalls.length) {
      for (const call of message.toolCalls) lines.push(`- tool: \`${call.name}\` ${JSON.stringify(call.args || {})}`);
      lines.push('');
    }
    lines.push(String(message.content || ''), '');
  }
  return lines.join('\n');
}

function exportSession(ctx, args = {}) {
  const format = args.format || 'md';
  let messages = Array.isArray(args.messages) ? args.messages : null;
  let title = args.title || 'Ultron chat';
  if (!messages && args.sessionId && ctx.features.has('F055')) {
    const session = ctx.features.get('F055').actions.resumeSession(ctx, { id: args.sessionId });
    messages = session.messages;
    title = (session.meta && session.meta.title) || title;
  }
  messages = messages || [];
  if (!messages.length) return { status: 'error', code: 'EEMPTY', detail: 'No messages to export' };
  const outDir = path.join(ctx.dataDir, 'exports');
  fs.mkdirSync(outDir, { recursive: true });
  const base = String(args.name || `chat-${Date.now()}`).replace(/[^a-zA-Z0-9_.-]/g, '_');
  const ext = format === 'json' ? 'json' : format === 'html' ? 'html' : 'md';
  const file = args.path ? ctx.sandbox.assertWritable(ctx.sandbox.resolve(args.path)) : path.join(outDir, `${base}.${ext}`);
  let content;
  if (format === 'json') content = JSON.stringify({ title, exportedAt: new Date().toISOString(), messages }, null, 2);
  else if (format === 'html') content = `<!doctype html><meta charset="utf-8"><title>${escapeHtml(title)}</title><h1>${escapeHtml(title)}</h1>` + messages.map((m) => `<section><h2>${escapeHtml(m.role)}</h2><pre>${escapeHtml(m.content || '')}</pre></section>`).join('');
  else content = renderMarkdown(messages, { title });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  ctx.emit('session:exported', { file, format });
  return { status: 'ok', file, path: file, format, bytes: Buffer.byteLength(content), messages: messages.length };
}

function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

module.exports = {
  id: 'F057',
  name: 'Export chat',
  part: 2,
  description: 'Exports transcripts as markdown, JSON or HTML.',
  functions: ['exportSession'],
  actions: { exportSession, renderMarkdown },
  async selftest(ctx) {
    const messages = [{ role: 'user', content: 'hello' }, { role: 'assistant', content: 'world', toolCalls: [{ name: 'read', args: { path: 'a' } }] }];
    const md = exportSession(ctx, { messages, title: 'Selftest export', format: 'md' });
    const json = exportSession(ctx, { messages, format: 'json' });
    const text = fs.readFileSync(md.path, 'utf8');
    const parsed = JSON.parse(fs.readFileSync(json.path, 'utf8'));
    fs.rmSync(path.dirname(md.path), { recursive: true, force: true });
    return { ok: md.messages === 2 && text.includes('# Selftest export') && text.includes('tool: `read`') && parsed.messages.length === 2, detail: `md=${md.bytes}b json=${json.bytes}b messages=${md.messages}` };
  },
};