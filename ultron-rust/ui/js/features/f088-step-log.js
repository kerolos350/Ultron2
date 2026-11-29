'use strict';
// F088 Step log: append every build/verification step to LOG.md.
const fs = require('fs');
const path = require('path');

function logPath(ctx, args = {}) {
  return args.path ? ctx.sandbox.resolve(args.path) : path.join(ctx.root, 'LOG.md');
}

function logStep(ctx, args = {}) {
  const message = String(args.message || args.step || '').trim();
  if (!message) return { status: 'error', code: 'EEMPTY', detail: 'message is required' };
  const file = logPath(ctx, args);
  const at = args.at || new Date().toISOString();
  const status = args.status || 'done';
  const feature = args.feature ? String(args.feature).toUpperCase() : '';
  const line = `- ${at}${feature ? ` **${feature}**` : ''} [${status}] ${message.replace(/\s+/g, ' ').trim()}`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, '# LOG.md\n\nBuild and verification step log.\n\n');
  fs.appendFileSync(file, line + '\n');
  const stats = fs.statSync(file);
  ctx.emit('step:logged', { file, message, feature, at });
  return { status: 'ok', file, line, feature, at, bytes: stats.size, lines: fs.readFileSync(file, 'utf8').split('\n').length - 1 };
}

function readLog(ctx, args = {}) {
  const file = logPath(ctx, args);
  if (!fs.existsSync(file)) return { status: 'ok', file, exists: false, text: '', lines: 0 };
  const text = fs.readFileSync(file, 'utf8');
  return { status: 'ok', file, exists: true, text, lines: text.split('\n').length - 1, bytes: Buffer.byteLength(text) };
}

function tailLog(ctx, args = {}) {
  const read = readLog(ctx, args);
  const count = Math.max(1, Number(args.lines || 20));
  const entries = read.text.split('\n').filter((line) => /^- /.test(line));
  return { status: 'ok', file: read.file, entries: entries.slice(-count), count: Math.min(count, entries.length), total: entries.length };
}

function searchLog(ctx, args = {}) {
  const query = String(args.query || '').toLowerCase();
  const read = readLog(ctx, args);
  const matches = read.text.split('\n').filter((line) => line.toLowerCase().includes(query));
  return { status: 'ok', query, matches, count: matches.length };
}

module.exports = {
  id: 'F088',
  name: 'Step log',
  part: 3,
  description: 'Append-only LOG.md trail with feature tags, status, timestamps, tail and search.',
  functions: ['logStep'],
  actions: { logStep, readLog, tailLog, searchLog },
  async selftest(ctx) {
    const file = logPath(ctx);
    const before = fs.existsSync(file) ? fs.statSync(file).size : 0;
    const marker = `selftest-step-${Date.now()}`;
    const written = logStep(ctx, { feature: 'F088', status: 'pass', message: `step log self test ${marker}` });
    const after = fs.statSync(file).size;
    const tail = tailLog(ctx, { lines: 5 });
    const found = searchLog(ctx, { query: marker });
    return {
      ok: written.status === 'ok' && after > before && tail.entries.some((e) => e.includes(marker)) && found.count === 1 && written.line.includes('F088'),
      detail: `before=${before}b after=${after}b delta=${after - before}b tail=${tail.count} found=${found.count}`,
    };
  },
};