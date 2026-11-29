'use strict';
// F072 File mentions: fuzzy file search triggered by @ in the composer.
const path = require('path');
const { walk } = require('../core/util');

function fuzzyScore(needle, haystack) {
  const n = String(needle || '').toLowerCase();
  const h = String(haystack || '').toLowerCase();
  if (!n) return 1;
  if (h.includes(n)) {
    const base = h.endsWith(n) ? 120 : h.startsWith(n) ? 110 : 100;
    return base - Math.max(0, h.length - n.length) * 0.1;
  }
  let score = 0;
  let cursor = 0;
  let streak = 0;
  for (const char of n) {
    const found = h.indexOf(char, cursor);
    if (found === -1) return 0;
    streak = found === cursor ? streak + 1 : 0;
    score += 1 + streak + (found === 0 || h[found - 1] === '/' ? 1 : 0);
    cursor = found + 1;
  }
  return score - h.length * 0.01;
}

function mentionFiles(ctx, args = {}) {
  const query = String(args.query || '').replace(/^@/, '').trim();
  const base = args.cwd ? ctx.sandbox.resolve(args.cwd) : ctx.root;
  const limit = Math.max(1, Number(args.limit || 12));
  const files = ctx.store('file-index').get('files', null) || null;
  const index = files && files.root === base && Date.now() - files.at < 60000
    ? files.list
    : walk(base, { maxFiles: Number(args.maxFiles || 8000) }).map((f) => ({ path: f.path, rel: path.relative(base, f.path).replace(/\\/g, '/') }));

  if (!files || files.root !== base || Date.now() - files.at >= 60000) {
    ctx.store('file-index').set('files', { root: base, at: Date.now(), list: index });
  }

  const ranked = index
    .map((file) => ({ file, score: fuzzyScore(query, file.rel) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.file.rel.length - b.file.rel.length)
    .slice(0, limit)
    .map((entry) => ({
      path: entry.file.path,
      rel: entry.file.rel,
      label: entry.file.rel,
      insert: `@${entry.file.rel}`,
      score: Math.round(entry.score * 100) / 100,
    }));

  return { status: 'ok', query, base, matches: ranked, count: ranked.length, indexed: index.length };
}

function detectMention(ctx, args = {}) {
  const text = String(args.text || '');
  const match = /(^|[\s(])@([^\s@]*)$/.exec(text);
  if (!match) return { status: 'ok', active: false, query: '', start: -1 };
  return { status: 'ok', active: true, query: match[2], start: text.length - match[2].length - 1, trigger: match[1] };
}

function insertMention(ctx, args = {}) {
  const text = String(args.text || '');
  const rel = String(args.file || args.rel || '');
  const detected = detectMention(ctx, { text });
  if (!detected.active) return { status: 'ok', text: text ? `${text} @${rel} ` : `@${rel} `, inserted: false, reason: 'no active @ mention' };
  const next = `${text.slice(0, detected.start)}@${rel} `;
  return { status: 'ok', text: next, inserted: true, query: detected.query, file: rel };
}

module.exports = {
  id: 'F072',
  name: 'File mentions',
  part: 3,
  description: 'Fuzzy @-mention search over the workspace file index with insertion and trigger detection.',
  functions: ['mentionFiles'],
  actions: { mentionFiles, detectMention, insertMention, fuzzyScore },
  async selftest(ctx) {
    const all = mentionFiles(ctx, { query: '' });
    const spec = mentionFiles(ctx, { query: 'spec' });
    const jsFile = mentionFiles(ctx, { query: 'f001' });
    const detected = detectMention(ctx, { text: 'please look at @spe' });
    const inserted = insertMention(ctx, { text: 'please look at @spe', file: 'SPEC.md' });
    return {
      ok: all.count > 0 && spec.matches.some((m) => m.rel === 'SPEC.md') && jsFile.matches.some((m) => m.rel.includes('f001')) && detected.active && detected.query === 'spe' && inserted.text === 'please look at @SPEC.md ',
      detail: `indexed=${all.indexed} specHits=${spec.count} f001Hits=${jsFile.count} query="${detected.query}" inserted="${inserted.text}"`,
    };
  },
};