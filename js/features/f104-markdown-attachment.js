'use strict';
// F104 Markdown attachments: show a markdown file the user attached (or the
// model quoted) as rendered markdown instead of a raw text dump.
//
// The chat already renders assistant replies as markdown (F070). This feature
// closes the gap for files: a `README.md` pasted into the composer used to
// arrive as one long fenced block in the prompt and as a plain name badge in
// the transcript. Now the message carries the file, rendered.

const MARKDOWN_EXT = ['.md', '.markdown', '.mdx', '.mdown', '.mkd', '.mkdn'];

/* HTML entities built from char codes so the source file stays ASCII-safe. */
const ENT_AMP = String.fromCharCode(38, 97, 109, 112, 59);
const ENT_LT = String.fromCharCode(38, 108, 116, 59);
const ENT_GT = String.fromCharCode(38, 103, 116, 59);

function escapeHtml(text) {
  return String(text == null ? '' : text)
    .split('&').join(ENT_AMP)
    .split('<').join(ENT_LT)
    .split('>').join(ENT_GT);
}

function isMarkdown(name) {
  const text = String(name || '').toLowerCase();
  return MARKDOWN_EXT.some((ext) => text.endsWith(ext));
}

function looksLikeMarkdown(content) {
  const text = String(content || '');
  if (!text.trim()) return false;
  // A heading, a list, a fence, a link or a table is enough to call it markdown.
  return /(^|\n)\s{0,3}#{1,6}\s+\S/.test(text)
    || /(^|\n)\s{0,3}([-*+]|\d+\.)\s+\S/.test(text)
    || /```/.test(text)
    || /\[[^\]]+\]\([^)]+\)/.test(text)
    || /(^|\n)\s{0,3}\|.*\|/.test(text);
}

/* Render one attachment for the chat. Markdown files come back as HTML ready
 * to drop into the message; anything else is reported as plain text so the
 * caller can decide what to show. */
function renderAttachment(ctx, args = {}) {
  const name = String(args.name || args.file || '');
  const content = String(args.content || args.text || '');
  if (!name && !content) return { status: 'error', code: 'EEMPTY', detail: 'name or content is required' };
  const markdown = isMarkdown(name) || (!name && looksLikeMarkdown(content));
  if (!markdown) {
    return { status: 'ok', kind: 'text', name, chars: content.length, html: '', preview: content.slice(0, 400) };
  }
  const feature = ctx.features && ctx.features.get ? ctx.features.get('F070') : null;
  let html = '';
  if (feature && feature.actions && typeof feature.actions.renderMarkdown === 'function') {
    try {
      const out = feature.actions.renderMarkdown(ctx, { text: content });
      if (out && out.status === 'ok') html = out.html;
    } catch {}
  }
  if (!html) html = `<pre>${escapeHtml(content)}</pre>`;
  return { status: 'ok', kind: 'markdown', name, chars: content.length, html };
}

/* Render every attachment of one message. Returns the blocks the chat shows
 * under the message bubble. */
function renderAttachments(ctx, args = {}) {
  const list = Array.isArray(args.attachments) ? args.attachments : [];
  const blocks = [];
  for (const item of list) {
    const entry = typeof item === 'string' ? { name: item } : (item || {});
    if (entry.html) {
      blocks.push({ name: entry.name, kind: 'markdown', html: entry.html });
      continue;
    }
    if (!entry.content) continue;
    const res = renderAttachment(ctx, { name: entry.name, content: entry.content });
    if (res.status === 'ok' && res.kind === 'markdown') blocks.push({ name: entry.name, kind: 'markdown', html: res.html });
  }
  return { status: 'ok', blocks, count: blocks.length };
}

module.exports = {
  id: 'F104',
  name: 'Markdown attachments',
  part: 3,
  description: 'Renders attached markdown files as proper markdown inside the chat message.',
  functions: ['renderAttachment', 'renderAttachments'],
  actions: { renderAttachment, renderAttachments, isMarkdown, looksLikeMarkdown },
  async selftest(ctx) {
    const md = renderAttachment(ctx, { name: 'README.md', content: '# Title\n\n- one\n- two\n' });
    const txt = renderAttachment(ctx, { name: 'notes.txt', content: 'plain text' });
    const many = renderAttachments(ctx, { attachments: [{ name: 'a.md', content: '# A' }, { name: 'b.txt', content: 'x' }] });
    return {
      ok: md.status === 'ok' && md.kind === 'markdown' && md.html.includes('<h1>Title</h1>') && md.html.includes('<li>one</li>')
        && txt.kind === 'text' && many.count === 1,
      detail: `md=${md.kind} txt=${txt.kind} blocks=${many.count}`,
    };
  },
};
