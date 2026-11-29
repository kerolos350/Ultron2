'use strict';
// F064 AGENTS.md reading: nested project instructions with scope and size limits.
const fs = require('fs');
const path = require('path');
const { safeSegment } = require('../core/util');

const NAMES = ['AGENTS.md', 'CLAUDE.md', 'ULTRON.md'];

function candidateDirs(ctx) {
  const dirs = [ctx.root];
  const dataDir = ctx.dataDir;
  dirs.push(path.join(dataDir, 'agents'));
  let cursor = ctx.root;
  const parent = path.dirname(cursor);
  if (parent && parent !== cursor) dirs.push(parent);
  return [...new Set(dirs)];
}

function loadAgentsMd(ctx, args = {}) {
  const cwd = args.cwd ? ctx.sandbox.resolve(args.cwd) : ctx.root;
  const dirs = args.dirs || [cwd, ctx.root, ctx.dataDir];
  const maxBytes = Number(args.maxBytes || 64 * 1024);
  const files = [];
  const seen = new Set();
  for (const dir of dirs) {
    for (const name of NAMES) {
      const full = path.join(dir, name);
      if (seen.has(full) || !fs.existsSync(full)) continue;
      seen.add(full);
      let text = '';
      try {
        text = fs.readFileSync(full, 'utf8');
      } catch {
        continue;
      }
      if (Buffer.byteLength(text) > maxBytes) text = text.slice(0, maxBytes) + '\n... (truncated)';
      files.push({
        file: full,
        name,
        scope: path.resolve(dir) === path.resolve(ctx.root) ? 'project' : path.resolve(dir) === path.resolve(ctx.dataDir) ? 'user' : 'ancestor',
        text: text.trim(),
        bytes: Buffer.byteLength(text),
        lines: text ? text.split('\n').length : 0,
      });
    }
  }
  const rules = [];
  for (const entry of files) {
    for (const line of entry.text.split('\n')) {
      const trimmed = line.trim();
      if (/^[-*]\s+/.test(trimmed)) rules.push({ rule: trimmed.replace(/^[-*]\s+/, ''), file: entry.file, scope: entry.scope });
    }
  }
  const prompt = files.length
    ? ['Project instructions (AGENTS.md):', ...files.map((f) => `## ${f.scope}: ${f.file}\n${f.text}`)].join('\n\n')
    : '';
  return { status: 'ok', files, rules, prompt, count: files.length, ruleCount: rules.length, chars: prompt.length };
}

function agentsMdPrompt(ctx, args = {}) {
  const loaded = loadAgentsMd(ctx, args);
  return { status: 'ok', prompt: loaded.prompt, files: loaded.files.map((f) => f.file), ruleCount: loaded.ruleCount };
}

function writeAgentsMd(ctx, args = {}) {
  const scope = args.scope || 'project';
  const dir = scope === 'user' ? ctx.dataDir : ctx.root;
  const name = safeSegment(args.name || 'AGENTS.md');
  if (!name) return { status: 'error', code: 'EBADNAME', detail: 'name must be a single file name' };
  const file = path.join(dir, name);
  const text = String(args.text || '');
  if (!text.trim()) return { status: 'error', code: 'EEMPTY', detail: 'text is required' };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text.endsWith('\n') ? text : text + '\n');
  return { status: 'ok', file, scope, lines: text.split('\n').length };
}

module.exports = {
  id: 'F064',
  name: 'Agents.md reading',
  part: 2,
  description: 'Reads AGENTS.md/CLAUDE.md instructions from project, ancestor and user scopes into the prompt.',
  functions: ['loadAgentsMd'],
  actions: { loadAgentsMd, agentsMdPrompt, writeAgentsMd },
  async selftest(ctx) {
    const dir = path.join(ctx.dataDir, 'agents');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(ctx.dataDir, 'AGENTS.md');
    const created = writeAgentsMd(ctx, { scope: 'user', text: '- Always run the feature verifier\n- Keep files small\n' });
    const loaded = loadAgentsMd(ctx);
    const found = loaded.files.find((f) => f.file === file);
    const prompt = agentsMdPrompt(ctx);
    fs.rmSync(file, { force: true });
    return {
      ok: created.status === 'ok' && Boolean(found) && found.scope === 'user' && loaded.ruleCount >= 2 && prompt.prompt.includes('Always run the feature verifier'),
      detail: `files=${loaded.count} rules=${loaded.ruleCount} userScope=${Boolean(found && found.scope === 'user')}`,
    };
  },
};