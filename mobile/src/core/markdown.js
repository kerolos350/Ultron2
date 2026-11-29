// Dependency-free markdown renderer for chat replies. Headings, lists, task
// lists, quotes, tables, rules, inline styles and fenced code with copy buttons.
import { escapeHtml } from './util.js';

function inline(text) {
  let out = escapeHtml(text);
  out = out.replace(/`([^`\n]+)`/g, (_, code) => `<code>${code}</code>`);
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, label, href) => {
    return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  return out;
}

function codeBlock(language, code, index) {
  const id = `code-${index + 1}`;
  return `<div class="md-code" data-lang="${escapeHtml(language)}">` +
    `<div class="md-code-head"><span>${escapeHtml(language)}</span>` +
    `<button type="button" class="md-copy" data-copy="${index}" title="Copy code" aria-label="Copy code">Copy</button></div>` +
    `<pre><code id="${id}" class="language-${escapeHtml(language)}">${escapeHtml(code)}</code></pre></div>`;
}

function isTableSeparator(line) {
  return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line);
}

function splitRow(line) {
  return line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((cell) => cell.trim());
}

export function renderMarkdown(source) {
  const text = String(source == null ? '' : source).replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const html = [];
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (/^```/.test(line)) {
      const language = line.replace(/^```/, '').trim() || 'text';
      const body = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++]);
      i++;
      const code = body.join('\n');
      blocks.push({ language, code });
      html.push(codeBlock(language, code, blocks.length - 1));
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = Math.min(6, heading[1].length);
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      i++;
      continue;
    }

    if (isTableSeparator(line) && i > 0 && lines[i - 1].includes('|')) {
      const head = splitRow(lines[i - 1]);
      const align = splitRow(line).map((cell) => {
        if (/^:-+:$/.test(cell)) return 'center';
        if (/-+:$/.test(cell)) return 'right';
        return 'left';
      });
      html.pop(); // remove the paragraph already emitted for the header row
      i++;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitRow(lines[i++]));
      }
      html.push('<div class="md-table-wrap"><table><thead><tr>' +
        head.map((cell, index) => `<th style="text-align:${align[index] || 'left'}">${inline(cell)}</th>`).join('') +
        '</tr></thead><tbody>' +
        rows.map((row) => `<tr>${row.map((cell, index) => `<td style="text-align:${align[index] || 'left'}">${inline(cell)}</td>`).join('')}</tr>`).join('') +
        '</tbody></table></div>');
      continue;
    }

    if (/^\s*[-*+]\s+\[[ xX]\]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+\[[ xX]\]\s+/.test(lines[i])) {
        const done = /^\s*[-*+]\s+\[[xX]\]\s+/.test(lines[i]);
        const label = lines[i].replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, '');
        items.push(`<li class="md-task ${done ? 'done' : ''}"><span class="md-check" aria-hidden="true">${done ? '✓' : ''}</span>${inline(label)}</li>`);
        i++;
      }
      html.push(`<ul class="md-tasks">${items.join('')}</ul>`);
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items = [];
      while (i < lines.length && (/^\s*[-*+]\s+/.test(lines[i]) || /^\s*\d+\.\s+/.test(lines[i])) && !/^\s*[-*+]\s+\[[ xX]\]\s+/.test(lines[i])) {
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

    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      html.push('<hr />');
      i++;
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    const para = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i]) &&
      !/^(#{1,6})\s+/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^>\s?/.test(lines[i]) &&
      !isTableSeparator(lines[i])
    ) {
      para.push(lines[i++]);
    }
    html.push(`<p>${inline(para.join(' '))}</p>`);
  }

  return {
    html: html.join('\n'),
    blocks,
    blockCount: blocks.length,
    text: text.replace(/```[\s\S]*?```/g, ' ').replace(/[#>*_`~|-]/g, ' ').replace(/\s+/g, ' ').trim(),
    chars: text.length,
  };
}

export { inline };
