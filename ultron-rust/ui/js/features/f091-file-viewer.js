'use strict';
/* F091 File viewer: read workspace files for the in-app reader.
 *
 * The viewer needs more than raw text: markdown is rendered with F070, images
 * become data URLs, HTML is handed to a sandboxed iframe, and PDFs fall back to
 * F029 text extraction. Binary files are reported instead of dumping mojibake. */
const fs = require('fs');
const path = require('path');

const IMAGE_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
};

const TEXT_KINDS = {
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.mdx': 'markdown',
  '.html': 'html',
  '.htm': 'html',
  '.xhtml': 'html',
  '.pdf': 'pdf',
};

const TEXT_MIME = {
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.mdx': 'text/markdown',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.xhtml': 'text/html',
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.json': 'application/json',
  '.jsonc': 'application/json',
  '.yaml': 'text/yaml',
  '.yml': 'text/yaml',
  '.toml': 'text/plain',
  '.xml': 'application/xml',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.cjs': 'text/javascript',
  '.ts': 'text/typescript',
  '.tsx': 'text/typescript',
  '.jsx': 'text/javascript',
  '.py': 'text/x-python',
  '.sh': 'text/x-shellscript',
  '.rs': 'text/rust',
  '.go': 'text/x-go',
  '.java': 'text/x-java',
  '.c': 'text/x-c',
  '.h': 'text/x-c',
  '.cpp': 'text/x-c++',
  '.hpp': 'text/x-c++',
  '.sql': 'text/plain',
  '.ini': 'text/plain',
  '.conf': 'text/plain',
};

const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const DEFAULT_LINES = 4000;

function classifyFile(filePath) {
  const ext = path.extname(String(filePath == null ? '' : filePath)).toLowerCase();
  if (IMAGE_MIME[ext]) return { kind: 'image', ext, mime: IMAGE_MIME[ext] };
  if (TEXT_KINDS[ext]) return { kind: TEXT_KINDS[ext], ext, mime: TEXT_MIME[ext] || 'text/plain' };
  return { kind: 'text', ext, mime: TEXT_MIME[ext] || 'text/plain' };
}

function looksBinary(buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 8192));
  return sample.includes(0);
}

function trimBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function markdownHtml(ctx, text) {
  const feature = ctx.features && ctx.features.get ? ctx.features.get('F070') : null;
  if (feature && feature.actions && typeof feature.actions.renderMarkdown === 'function') {
    try {
      const out = feature.actions.renderMarkdown(ctx, { text });
      if (out && out.status === 'ok') return out.html;
    } catch {}
  }
  // The viewer still works if the markdown feature is missing or broken.
  return `<pre>${String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</pre>`;
}

function pdfText(ctx, filePath) {
  const feature = ctx.features && ctx.features.get ? ctx.features.get('F029') : null;
  if (!feature || !feature.actions || typeof feature.actions.readPdf !== 'function') return {
    status: 'error',
    code: 'EUNAVAILABLE',
    detail: 'PDF extraction is unavailable',
  };
  try {
    const out = feature.actions.readPdf(ctx, { path: filePath });
    if (out && out.status === 'ok') {
      return { status: 'ok', text: String(out.text || out.content || ''), pages: out.pages };
    }
    return { status: 'error', code: out && out.code, detail: (out && out.detail) || 'Could not extract PDF text' };
  } catch (error) {
    return { status: 'error', code: 'EREAD', detail: error.message };
  }
}

function openFile(ctx, args = {}) {
  const requested = String(args.path || args.filePath || '').trim();
  if (!requested) return { status: 'error', code: 'EEMPTY', detail: 'A file path is required' };

  let abs;
  try {
    abs = ctx.sandbox.resolve(requested);
  } catch (error) {
    return { status: 'error', code: 'EPATH', detail: error.message || `Path is outside the workspace: ${requested}` };
  }

  let stat;
  try {
    stat = fs.statSync(abs);
  } catch {
    return { status: 'error', code: 'ENOENT', detail: `File not found: ${requested}` };
  }
  if (!stat.isFile()) return { status: 'error', code: 'ENOTFILE', detail: `Not a file: ${requested}` };

  const info = classifyFile(abs);
  const base = {
    status: 'ok',
    path: abs,
    relativePath: ctx.sandbox.relative(abs),
    name: path.basename(abs),
    ext: info.ext,
    kind: info.kind,
    mime: info.mime,
    bytes: stat.size,
    modifiedAt: stat.mtime.toISOString(),
  };

  if (info.kind === 'image') {
    if (stat.size > MAX_IMAGE_BYTES) {
      return { status: 'error', code: 'ETOOLARGE', detail: `Image is larger than ${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)} MB` };
    }
    const buffer = fs.readFileSync(abs);
    return { ...base, dataUrl: `data:${info.mime};base64,${buffer.toString('base64')}` };
  }

  if (info.kind === 'pdf') {
    const extracted = pdfText(ctx, abs);
    if (extracted.status !== 'ok') {
      return { ...base, status: 'error', code: extracted.code || 'EREAD', detail: extracted.detail || 'Could not read the PDF' };
    }
    const lines = extracted.text.split(/\r?\n/);
    return { ...base, kind: 'pdf', content: extracted.text, totalLines: lines.length, truncated: false, mode: 'text', pages: extracted.pages };
  }

  if (stat.size > MAX_TEXT_BYTES) {
    return { status: 'error', code: 'ETOOLARGE', detail: `File is larger than ${Math.round(MAX_TEXT_BYTES / 1024 / 1024)} MB` };
  }

  const buffer = fs.readFileSync(abs);
  if (looksBinary(buffer)) {
    return { ...base, status: 'error', code: 'EBINARY', detail: 'This file is binary and has no in-app preview' };
  }

  const full = trimBom(buffer.toString('utf8'));
  const allLines = full.split(/\r?\n/);
  const limit = Math.max(50, Number(args.lines || args.limit) || DEFAULT_LINES);
  const lines = allLines.slice(0, limit);
  const content = lines.join('\n');
  const truncated = allLines.length > lines.length;
  const result = {
    ...base,
    content,
    totalLines: allLines.length,
    shownLines: lines.length,
    truncated,
    mode: info.kind === 'markdown' || info.kind === 'html' ? 'rendered' : 'text',
  };
  if (info.kind === 'markdown') result.html = markdownHtml(ctx, content);
  return result;
}

module.exports = {
  id: 'F091',
  name: 'File viewer',
  part: 3,
  description: 'Reads workspace files for the in-app viewer: rendered markdown, sandboxed HTML, images, PDF text and plain text.',
  functions: ['openFile', 'classifyFile'],
  actions: { openFile, classifyFile },
  async selftest(ctx) {
    const dir = ctx.sandbox.resolve('.ultron-test/viewer');
    fs.mkdirSync(dir, { recursive: true });
    try {
      fs.writeFileSync(path.join(dir, 'note.md'), '# Viewer\n\nUse **bold** and `code`.\n');
      fs.writeFileSync(path.join(dir, 'page.html'), '<!doctype html><title>Viewer test</title><h1>Page</h1>');
      fs.writeFileSync(path.join(dir, 'plain.txt'), 'first line\nsecond line\n');
      // 1x1 transparent PNG.
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
      fs.writeFileSync(path.join(dir, 'dot.png'), png);
      fs.writeFileSync(path.join(dir, 'blob.bin'), Buffer.from([0, 1, 2, 3, 0, 255]));

      const md = openFile(ctx, { path: '.ultron-test/viewer/note.md' });
      const html = openFile(ctx, { path: '.ultron-test/viewer/page.html' });
      const txt = openFile(ctx, { path: '.ultron-test/viewer/plain.txt' });
      const image = openFile(ctx, { path: '.ultron-test/viewer/dot.png' });
      const binary = openFile(ctx, { path: '.ultron-test/viewer/blob.bin' });
      const missing = openFile(ctx, { path: '.ultron-test/viewer/nope.txt' });
      const escape = openFile(ctx, { path: '../../etc/passwd' });

      return {
        ok: md.status === 'ok' && md.kind === 'markdown' && md.html.includes('<h1>Viewer</h1>') && md.html.includes('<strong>bold</strong>')
          && html.status === 'ok' && html.kind === 'html' && html.content.includes('<h1>Page</h1>')
          && txt.status === 'ok' && txt.kind === 'text' && txt.totalLines === 3 && txt.content.startsWith('first line')
          && image.status === 'ok' && image.kind === 'image' && image.dataUrl.startsWith('data:image/png;base64,')
          && binary.status === 'error' && binary.code === 'EBINARY'
          && missing.status === 'error' && missing.code === 'ENOENT'
          && escape.status === 'error',
        detail: `md=${md.kind}/${Boolean(md.html)} html=${html.kind} txt=${txt.totalLines}l image=${image.kind} binary=${binary.code} missing=${missing.code} sandbox=${escape.code}`,
      };
    } finally {
      fs.rmSync(ctx.sandbox.resolve('.ultron-test'), { recursive: true, force: true });
    }
  },
};