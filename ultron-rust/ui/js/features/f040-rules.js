'use strict';
// F040 Allow and deny rules: pattern rules by tool and arguments.
const { id } = require('../core/util');

function listRules(ctx) {
  return { status: 'ok', rules: ctx.store('rules').get('rules', []) };
}

function matchRule(ctx, args = {}) {
  const tool = String(args.tool || '');
  const target = JSON.stringify(args.args || {});
  const rules = ctx.store('rules').get('rules', []);
  let allow = null;
  let ask = null;
  for (const rule of rules) {
    if (rule.tool && rule.tool !== '*' && rule.tool !== tool) continue;
    if (rule.pattern) {
      try {
        if (!new RegExp(rule.pattern, 'i').test(target)) continue;
      } catch {
        if (!target.includes(rule.pattern)) continue;
      }
    }
    if (rule.action === 'deny') return { ...rule, matched: true };
    if (rule.action === 'ask' && !ask) ask = { ...rule, matched: true };
    if (rule.action === 'allow' && !allow) allow = { ...rule, matched: true };
  }
  // An explicit ask rule outranks a broad allow rule: narrowing always wins.
  return ask || allow;
}

function saveRule(ctx, args = {}) {
  const action = args.action || 'deny';
  if (!['allow', 'deny', 'ask'].includes(action)) return { status: 'error', code: 'EBADACTION', detail: 'action must be allow, deny or ask' };
  const tool = String(args.tool == null ? '*' : args.tool).trim() || '*';
  if (!/^[A-Za-z0-9_.*:-]{1,64}$/.test(tool)) return { status: 'error', code: 'EBADTOOL', detail: 'tool must be a tool name, "*", or a glob-like name (max 64 chars)' };
  const pattern = String(args.pattern == null ? '' : args.pattern).trim();
  if (pattern.length > 400) return { status: 'error', code: 'EBADPATTERN', detail: 'pattern must be 400 characters or fewer' };
  if (pattern) {
    try { new RegExp(pattern, 'i'); } catch (err) { return { status: 'error', code: 'EBADPATTERN', detail: `pattern is not a valid regular expression: ${err.message}` }; }
  }
  const note = String(args.note == null ? '' : args.note).trim().slice(0, 200);
  const existing = args.id ? ctx.store('rules').get('rules', []).find((rule) => rule.id === args.id) : null;
  const rule = {
    id: existing ? existing.id : (args.id || id('rule')),
    tool,
    pattern,
    action,
    note,
    createdAt: existing ? existing.createdAt : new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const rules = ctx.store('rules').get('rules', []).filter((r) => r.id !== rule.id);
  rules.push(rule);
  ctx.store('rules').set('rules', rules);
  ctx.emit('rules:changed', { rules });
  return { status: 'ok', rule, count: rules.length };
}

function removeRule(ctx, args = {}) {
  const rules = ctx.store('rules').get('rules', []).filter((r) => r.id !== args.id);
  ctx.store('rules').set('rules', rules);
  return { status: 'ok', removed: args.id, count: rules.length };
}

function clearRules(ctx) {
  ctx.store('rules').set('rules', []);
  return { status: 'ok', count: 0 };
}

module.exports = {
  id: 'F040',
  name: 'Allow and deny rules',
  part: 2,
  description: 'Tool/argument regex rules with deny-precedence and persisted settings.',
  functions: ['matchRule', 'saveRule'],
  actions: { matchRule, saveRule, listRules, removeRule, clearRules },
  async selftest(ctx) {
    clearRules(ctx);
    const deny = saveRule(ctx, { tool: 'bash', pattern: 'rm\\s', action: 'deny', note: 'no deletes' });
    const allow = saveRule(ctx, { tool: 'read', pattern: '', action: 'allow' });
    const denied = matchRule(ctx, { tool: 'bash', args: { command: 'rm -rf build' } });
    const allowed = matchRule(ctx, { tool: 'read', args: { path: 'a' } });
    const unmatched = matchRule(ctx, { tool: 'write', args: {} });
    const ask = saveRule(ctx, { tool: 'bash', pattern: 'curl', action: 'ask' });
    const asked = matchRule(ctx, { tool: 'bash', args: { command: 'curl example.com' } });
    const edited = saveRule(ctx, { id: ask.rule.id, tool: 'bash', pattern: 'wget', action: 'ask', note: 'network' });
    const badTool = saveRule(ctx, { tool: 'bad tool!', action: 'allow' });
    const badPattern = saveRule(ctx, { tool: 'bash', pattern: '(', action: 'deny' });
    clearRules(ctx);
    return {
      ok: denied && denied.action === 'deny' && allowed && allowed.action === 'allow' && unmatched === null && asked && asked.action === 'ask' && edited.status === 'ok' && edited.rule.id === ask.rule.id && badTool.code === 'EBADTOOL' && badPattern.code === 'EBADPATTERN',
      detail: `deny=${deny.rule.id} allow=${allow.rule.id} unmatched=${unmatched} ask=${asked && asked.action} edited=${edited.status} badTool=${badTool.code} badPattern=${badPattern.code}`,
    };
  },
};