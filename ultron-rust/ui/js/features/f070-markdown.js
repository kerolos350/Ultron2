'use strict';
// F070 Chat pane markdown: dependency-free renderer with fenced code blocks and copy buttons.
function escapeHtml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function inline(text) {
  let out = escapeHtml(text);
  out = out.replace(/`([^`]+)`/g, (_, code) => `<code>${code}</code>`);
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  out = out.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (_, label, href) => `<a href="${href}" target="_blank" rel="noreferrer">${label}</a>`);
  return out;
}

function renderMarkdown(ctx, args = {}) {
  const source = String(args.text || args.markdown || '').replace(/\r\n/g, '\n');
  const lines = source.split('\n');
  const html = [];
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (/^```/.test(line)) {
      const lang = line.replace(/^```/, '').trim() || 'text';
      const body = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++]);
      i++;
      const code = body.join('\n');
      const id = `code-${blocks.length + 1}`;
      blocks.push({ id, language: lang, code });
      html.push(
        `<div class="code-block" data-lang="${escapeHtml(lang)}"><div class="code-head"><span>${escapeHtml(lang)}</span></div><button class="copy-btn" data-copy="${id}" type="button" title="Copy code" aria-label="Copy code"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg></button><pre><code id="${id}" class="language-${escapeHtml(lang)}">${escapeHtml(code)}</code></pre></div>`
      );
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      i++;
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items = [];
      while (i < lines.length && (/^\s*[-*+]\s+/.test(lines[i]) || /^\s*\d+\.\s+/.test(lines[i]))) {
        items.push(lines[i].replace(/^\s*(?:[-*+]|\d+\.)\s+/, ''));
        i++;
      }
      html.push(`<${ordered ? 'ol' : 'ul'}>${items.map((item) => `<li>${inline(item)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`);
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quote = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) quote.push(lines[i++].replace(/^>\s?/, ''));
      html.push(`<blockquote>${inline(quote.join(' '))}</blockquote>`);
      continue;
    }

    if (/^\s*([-*_])\1\1+\s*$/.test(line)) {
      html.push('<hr />');
      i++;
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    const para = [];
    while (i < lines.length && lines[i].trim() && !/^```/.test(lines[i]) && !/^(#{1,6})\s+/.test(lines[i]) && !/^\s*[-*+]\s+/.test(lines[i]) && !/^\s*\d+\.\s+/.test(lines[i]) && !/^>\s?/.test(lines[i])) {
      para.push(lines[i++]);
    }
    html.push(`<p>${inline(para.join(' '))}</p>`);
  }

  const text = source.replace(/```[\s\S]*?```/g, ' ').replace(/[#>*_`~-]/g, ' ').replace(/\s+/g, ' ').trim();
  return { status: 'ok', html: html.join('\n'), blocks, blockCount: blocks.length, copyButtons: blocks.length, text, chars: source.length };
}

function copyPayload(ctx, args = {}) {
  const code = String(args.code || '');
  return { status: 'ok', copied: true, bytes: Buffer.byteLength(code), text: code };
}

module.exports = {
  id: 'F070',
  name: 'Chat pane markdown',
  part: 3,
  description: 'Own markdown renderer: headings, lists, quotes, inline styles and fenced code blocks with copy buttons.',
  functions: ['renderMarkdown'],
  actions: { renderMarkdown, copyPayload, inline, escapeHtml },
  async selftest(ctx) {
    const md = [
      '# Answer',
      '',
      'Use **bold** and `inline` plus *italic*.',
      '',
      '```js',
      'const x = 1 < 2;',
      'console.log("hi");',
      '```',
      '',
      '- one',
      '- two',
      '',
      '> quoted line',
    ].join('\n');
    const out = renderMarkdown(ctx, { text: md });
    return {
      ok: out.html.includes('<h1>Answer</h1>') && out.html.includes('<strong>bold</strong>') && out.html.includes('<code>inline</code>') && out.blockCount === 1 && out.html.includes('copy-btn') && out.html.includes('data-copy="code-1"') && out.html.includes('&lt; 2') && !out.html.includes('<script') && out.html.includes('<blockquote>'),
      detail: `blocks=${out.blockCount} copyButtons=${out.copyButtons} escaped=${out.html.includes('&lt; 2')} html=${out.html.length}b`,
    };
  },
};