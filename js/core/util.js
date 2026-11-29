'use strict';
/* Ultron core utilities - no Electron dependency so every feature is testable in plain Node. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function id(prefix = 'id') {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function tokenize(text) {
  if (!text) return 0;
  const s = String(text);
  // Rough mixed heuristic: ~4 chars per token, plus one per word boundary.
  return Math.max(1, Math.round(s.length / 4));
}

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseFrontMatter(raw) {
  const text = String(raw || '');
  if (!text.startsWith('---')) return { data: {}, body: text };
  const end = text.indexOf('\n---', 3);
  if (end === -1) return { data: {}, body: text };
  const head = text.slice(3, end).trim();
  const body = text.slice(text.indexOf('\n', end + 4) + 1);
  const data = {};
  for (const line of head.split('\n')) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    if (val.startsWith('[') && val.endsWith(']')) {
      data[key] = val.slice(1, -1).split(',').map((v) => v.trim()).filter(Boolean);
    } else {
      data[key] = val;
    }
  }
  return { data, body };
}

function globToRegExp(pattern) {
  let out = '^';
  const p = String(pattern).replace(/\\/g, '/');
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '*') {
      if (p[i + 1] === '*') {
        out += '.*';
        i++;
        if (p[i + 1] === '/') i++;
      } else {
        out += '[^/]*';
      }
    } else if (c === '?') {
      out += '[^/]';
    } else if ('\\^$.|+()[]{}'.includes(c)) {
      out += '\\' + c;
    } else {
      out += c;
    }
  }
  return new RegExp(out + '$');
}

function walk(dir, opts = {}) {
  const maxFiles = opts.maxFiles || 20000;
  const results = [];
  const stack = [dir];
  const rootLen = dir.length + 1;
  while (stack.length && results.length < maxFiles) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) results.push({ path: full, rel: full.slice(rootLen) });
    }
  }
  return results;
}

function htmlToText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function unidiff(before, after, label = 'file') {
  const a = String(before || '').split('\n');
  const b = String(after || '').split('\n');
  const lines = [`--- a/${label}`, `+++ b/${label}`];
  const n = Math.max(a.length, b.length);
  let added = 0;
  let removed = 0;
  for (let i = 0; i < n; i++) {
    if (a[i] === b[i]) {
      if (a[i] !== undefined) lines.push(' ' + a[i]);
    } else {
      if (a[i] !== undefined) {
        lines.push('-' + a[i]);
        removed++;
      }
      if (b[i] !== undefined) {
        lines.push('+' + b[i]);
        added++;
      }
    }
  }
  return { patch: lines.join('\n'), added, removed };
}

/* Legacy helper (F063 owns patching now). It validates context instead of
 * deleting whatever happens to sit at the cursor, and returns null when the
 * patch does not apply cleanly. */
function applyUnifiedDiff(source, patch) {
  const src = String(source).split('\n');
  const lines = String(patch).split('\n');
  const out = [];
  let si = 0;
  for (const line of lines) {
    if (line.startsWith('---') || line.startsWith('+++') || line.startsWith('@@')) continue;
    if (line.startsWith('-')) {
      if (src[si] !== line.slice(1)) return null;
      si++;
      continue;
    }
    if (line.startsWith('+')) {
      out.push(line.slice(1));
      continue;
    }
    if (line.startsWith(' ')) {
      if (src[si] !== line.slice(1)) return null;
      out.push(src[si]);
      si++;
      continue;
    }
    if (line === '') continue;
    return null;
  }
  while (si < src.length) out.push(src[si++]);
  return out.join('\n');
}

function firstLine(text, max = 120) {
  const line = String(text || '').split('\n').find((l) => l.trim()) || '';
  return line.length > max ? line.slice(0, max) + '...' : line;
}

/* One filesystem path segment, or null when the name is empty or would escape
 * its parent (`.`/`..`, separators, NUL). Use before joining an untrusted name
 * onto a directory: `path.join(dir, '../../etc')` silently leaves `dir`. */
function safeSegment(name) {
  const s = String(name == null ? '' : name).trim();
  if (!s || s === '.' || s === '..') return null;
  if (/[\/\\\0]/.test(s)) return null;
  return s;
}

/* True when `target` resolves to `base` or something below it. */
function isWithin(base, target) {
  const b = path.resolve(base);
  const t = path.resolve(target);
  return t === b || t.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
}

module.exports = {
  id,
  sha256,
  tokenize,
  clamp,
  sleep,
  parseFrontMatter,
  globToRegExp,
  walk,
  htmlToText,
  unidiff,
  applyUnifiedDiff,
  firstLine,
  safeSegment,
  isWithin,
};