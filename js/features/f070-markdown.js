'use strict';
// F070 Chat pane markdown: dependency-free renderer with fenced code blocks and copy buttons.
function escapeHtml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* Dependency-free syntax colouring for fenced code blocks. Tokens are wrapped
 * in `.tok-*` spans so the chat code view is coloured (see layout.css). */
const HL_KEYWORDS = Array.from(new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'elif', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue',
  'class', 'extends', 'new', 'this', 'super', 'import', 'export', 'from', 'default', 'async', 'await', 'try', 'catch', 'finally',
  'throw', 'throws', 'typeof', 'instanceof', 'in', 'of', 'void', 'delete', 'yield', 'static', 'get', 'set', 'true', 'false', 'null',
  'undefined', 'interface', 'type', 'enum', 'implements', 'public', 'private', 'protected', 'readonly', 'as', 'satisfies',
  'def', 'lambda', 'None', 'True', 'False', 'pass', 'raise', 'except', 'global', 'nonlocal', 'assert', 'del', 'not', 'and', 'or',
  'is', 'with', 'fn', 'mut', 'pub', 'use', 'mod', 'match', 'where', 'impl', 'trait', 'struct', 'package', 'func', 'chan', 'defer',
  'go', 'range', 'map', 'select', 'nil', 'int', 'string', 'bool', 'float', 'char', 'long', 'short', 'double', 'unsigned', 'signed',
  'sizeof', 'typedef', 'extern', 'namespace', 'using', 'template', 'typename', 'constexpr', 'virtual', 'override', 'final',
  'abstract', 'synchronized', 'volatile', 'transient', 'native', 'then', 'fi', 'done', 'esac', 'echo', 'printf', 'local', 'end',
  'elsif', 'unless', 'until', 'begin', 'rescue', 'require', 'include', 'module', 'extend', 'self',
]));
const HL_KEYWORD_SRC = HL_KEYWORDS
  .slice()
  .sort((a, b) => b.length - a.length)
  .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  .join('|');
const HL_HASH_LANGS = /^(py|python|sh|bash|shell|zsh|fish|rb|ruby|yaml|yml|toml|ini|conf|r|perl|pl|make|makefile|docker|dockerfile|powershell|ps1|nix|nim|cr|coffee)$/i;
const HL_MARKUP_LANGS = /^(html|xml|svg|vue|svelte)$/i;

function highlightCode(code, lang) {
  const source = String(code == null ? '' : code);
  const l = String(lang || '').trim().toLowerCase();
  const hashComments = HL_HASH_LANGS.test(l) || !l || l === 'text' || l === 'txt' || l === 'plaintext';
  const markup = HL_MARKUP_LANGS.test(l);
  const defs = [];
  if (markup) defs.push({ src: '<!--[\\s\\S]*?-->', cls: 'tok-comment' });
  defs.push({ src: '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/', cls: 'tok-comment' });
  if (hashComments) defs.push({ src: '#[^\\n]*', cls: 'tok-comment' });
  defs.push({ src: '"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\'|`(?:\\\\.|[^`\\\\])*`', cls: 'tok-string' });
  defs.push({ src: '\\b\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b', cls: 'tok-number' });
  defs.push({ src: `\\b(?:${HL_KEYWORD_SRC})\\b`, cls: 'tok-kw' });
  defs.push({ src: '[A-Za-z_$][\\w$]*(?=\\s*\\()', cls: 'tok-fn' });
  defs.push({ src: '[+\\-*/%=<>!&|^~?:]+', cls: 'tok-op' });
  const re = new RegExp(defs.map((d) => `(${d.src})`).join('|'), 'g');
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(source))) {
    out += escapeHtml(source.slice(last, m.index));
    let cls = '';
    for (let gi = 1; gi < m.length; gi++) {
      if (m[gi] !== undefined) { cls = defs[gi - 1].cls; break; }
    }
    out += cls ? `<span class="${cls}">${escapeHtml(m[0])}</span>` : escapeHtml(m[0]);
    last = re.lastIndex;
    if (re.lastIndex === m.index) re.lastIndex++;
  }
  out += escapeHtml(source.slice(last));
  return out;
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
        `<div class="code-block" data-lang="${escapeHtml(lang)}"><div class="code-head"><span>${escapeHtml(lang)}</span></div><button class="copy-btn" data-copy="${id}" type="button" title="Copy code" aria-label="Copy code"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg></button><pre><code id="${id}" class="language-${escapeHtml(lang)}">${highlightCode(code, lang)}</code></pre></div>`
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
      ok: out.html.includes('<h1>Answer</h1>') && out.html.includes('<strong>bold</strong>') && out.html.includes('<code>inline</code>') && out.blockCount === 1 && out.html.includes('copy-btn') && out.html.includes('data-copy="code-1"') && out.html.includes('&lt;') && out.html.includes('tok-op') && out.html.includes('tok-kw') && out.html.includes('tok-string') && !out.html.includes('<script') && out.html.includes('<blockquote>'),
      detail: `blocks=${out.blockCount} copyButtons=${out.copyButtons} escaped=${out.html.includes('&lt;')} colored=${out.html.includes('tok-kw')} html=${out.html.length}b`,
    };
  },
};