'use strict';
// F029 PDF read: dependency-free text extraction (FlateDecode streams + Tj/TJ operators).
const fs = require('fs');
const zlib = require('zlib');

function decodeStream(raw, maxBytes = 16 * 1024 * 1024) {
  const latin = raw.toString('latin1');
  if (/\/FlateDecode/.test(latin)) {
    // maxOutputLength stops a decompression bomb from allocating unbounded memory.
    try { return zlib.inflateSync(raw, { maxOutputLength: maxBytes }).toString('latin1'); } catch { try { return zlib.inflateRawSync(raw, { maxOutputLength: maxBytes }).toString('latin1'); } catch { return ''; } }
  }
  return latin.slice(0, maxBytes);
}

function unescapePdf(text) {
  return text
    .replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t')
    .replace(/\\([()\\])/g, '$1')
    .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
}

function extractTextFromContent(content) {
  const parts = [];
  const re = /\((?:\\.|[^\\()])*\)\s*Tj|\[(?:[^\[\]]|\((?:\\.|[^\\()])*\))*\]\s*TJ|T\*|Td|TD|ET/g;
  let match;
  while ((match = re.exec(content))) {
    const token = match[0];
    if (token.endsWith('Tj')) {
      const inner = token.slice(1, token.lastIndexOf(')'));
      parts.push(unescapePdf(inner));
    } else if (token.endsWith('TJ')) {
      const arr = token.slice(0, token.lastIndexOf(']'));
      const pieces = [...arr.matchAll(/\((?:\\.|[^\\()])*\)/g)].map((m) => unescapePdf(m[0].slice(1, -1)));
      parts.push(pieces.join(''));
    } else if (token === 'T*' || token === 'Td' || token === 'TD' || token === 'ET') {
      parts.push('\n');
    }
  }
  return parts.join('').replace(/\n{2,}/g, '\n').trim();
}

function readPdf(ctx, args = {}) {
  const abs = ctx.sandbox.resolve(args.path || args.filePath);
  if (!fs.existsSync(abs)) return { status: 'error', code: 'ENOENT', detail: `PDF not found: ${abs}` };
  const maxBytes = Number(args.maxBytes || 32 * 1024 * 1024);
  const stat = fs.statSync(abs);
  if (!stat.isFile()) return { status: 'error', code: 'EFORMAT', detail: `Not a file: ${abs}` };
  if (stat.size > maxBytes) return { status: 'error', code: 'ETOOLARGE', detail: `PDF is ${stat.size} bytes; limit is ${maxBytes}` };
  const buffer = fs.readFileSync(abs);
  if (buffer.slice(0, 5).toString('latin1') !== '%PDF-') return { status: 'error', code: 'EFORMAT', detail: 'Not a PDF file' };
  const latin = buffer.toString('latin1');
  const pageCount = (latin.match(/\/Type\s*\/Page[^s]/g) || []).length || 1;
  const maxText = Number(args.maxText || 4 * 1024 * 1024);
  const texts = [];
  let total = 0;
  const streamRe = /stream\r?\n/g;
  let match;
  while ((match = streamRe.exec(latin))) {
    if (total >= maxText) break;
    const start = match.index + match[0].length;
    const end = latin.indexOf('endstream', start);
    if (end === -1) break;
    const raw = buffer.slice(start, end);
    const decoded = decodeStream(raw, maxText);
    if (decoded) {
      const text = extractTextFromContent(decoded);
      if (text) {
        texts.push(text);
        total += text.length;
      }
    }
    streamRe.lastIndex = end + 9;
  }
  const text = texts.join('\n').slice(0, maxText).trim();
  return {
    status: 'ok',
    path: abs,
    relativePath: ctx.sandbox.relative(abs),
    pages: pageCount,
    bytes: buffer.length,
    streams: texts.length,
    text,
    characters: text.length,
    preview: text.slice(0, 1000),
  };
}

module.exports = {
  id: 'F029',
  name: 'PDF read',
  part: 1,
  description: 'Extracts PDF text without native modules, including FlateDecode streams.',
  functions: ['readPdf'],
  actions: { readPdf, extractTextFromContent },
  async selftest(ctx) {
    const content = 'BT /F1 12 Tf 72 720 Td (Hello Ultron PDF) Tj ET';
    const pdf = `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/Contents 4 0 R>>endobj\n4 0 obj<</Length ${content.length}>>stream\n${content}\nendstream endobj\n%%EOF\n`;
    const rel = '.ultron-test/sample.pdf';
    const abs = ctx.sandbox.resolve(rel);
    fs.mkdirSync(require('path').dirname(abs), { recursive: true });
    fs.writeFileSync(abs, pdf);
    const result = readPdf(ctx, { path: rel });
    fs.rmSync(ctx.sandbox.resolve('.ultron-test'), { recursive: true, force: true });
    return { ok: result.status === 'ok' && result.text.includes('Hello Ultron PDF') && result.pages >= 1, detail: `pages=${result.pages} text="${result.text}"` };
  },
};