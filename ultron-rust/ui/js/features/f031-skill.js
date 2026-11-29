'use strict';
// F031 Skill tool: load a named skill folder into the current context.
const fs = require('fs');
const path = require('path');
const { parseFrontMatter } = require('../core/util');

function skillDirs(ctx) {
  return [path.join(ctx.root, '.ultron', 'skills'), path.join(ctx.dataDir, 'skills'), path.join(ctx.root, '.claude', 'skills')];
}

function listSkills(ctx) {
  const seen = new Map();
  for (const dir of skillDirs(ctx)) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = ['SKILL.md', 'skill.md', 'README.md'].map((n) => path.join(dir, entry.name, n)).find((p) => fs.existsSync(p));
      if (!file) continue;
      const parsed = parseFrontMatter(fs.readFileSync(file, 'utf8'));
      seen.set(entry.name, { name: entry.name, description: parsed.data.description || '', file, source: dir });
    }
  }
  return [...seen.values()];
}

function toolSkill(ctx, args = {}) {
  const name = String(args.name || args.skill || '').trim();
  if (!name) return { status: 'ok', skills: listSkills(ctx) };
  const match = listSkills(ctx).find((s) => s.name === name || s.name === name.replace(/\s+/g, '-'));
  if (!match) return { status: 'error', code: 'ENOENT', detail: `Skill not found: ${name}`, available: listSkills(ctx).map((s) => s.name) };
  const parsed = parseFrontMatter(fs.readFileSync(match.file, 'utf8'));
  ctx.emit('skill:loaded', { name: match.name, file: match.file });
  return { status: 'ok', name: match.name, description: parsed.data.description || '', text: parsed.body.trim(), file: match.file, allowedTools: parsed.data['allowed-tools'] || parsed.data.allowedTools || null };
}

module.exports = {
  id: 'F031',
  name: 'Skill tool',
  part: 1,
  description: 'Loads skill markdown (front matter + body) from project or user skill folders.',
  functions: ['toolSkill'],
  actions: { toolSkill, listSkills },
  async selftest(ctx) {
    const dir = path.join(ctx.dataDir, 'skills', 'demo-skill');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: demo-skill\ndescription: Demo skill for tests\n---\nAlways run the tests first.\n');
    const loaded = toolSkill(ctx, { name: 'demo-skill' });
    const listed = toolSkill(ctx, {});
    fs.rmSync(path.join(ctx.dataDir, 'skills'), { recursive: true, force: true });
    return { ok: loaded.status === 'ok' && loaded.text.includes('tests first') && listed.skills.some((s) => s.name === 'demo-skill'), detail: `loaded=${loaded.name} available=${listed.skills.length}` };
  },
};