'use strict';
// F052 Status line: footer text from model, mode, sandbox, usage, git and cwd.
const { spawnSync } = require('child_process');
const { commandShell } = require('../core/shell');

function gitBranch(cwd) {
  const res = spawnSync('git', ['branch', '--show-current'], { cwd, encoding: 'utf8', timeout: 2000 });
  return res.status === 0 ? res.stdout.trim() : '';
}

function renderStatus(ctx, args = {}) {
  const settings = ctx.settings();
  const model = args.model || settings.get('model', 'ultron-local');
  const mode = args.mode || settings.get('mode', 'ask');
  const sandbox = args.sandbox || settings.get('sandbox', 'workspace');
  const agent = args.agent || settings.get('agent', 'build');
  const style = args.style || settings.get('style', 'concise');
  const branch = args.branch !== undefined ? args.branch : gitBranch(ctx.root);
  const usageStore = ctx.store('usage').get('stats', { inputTokens: 0, outputTokens: 0, cost: 0 });
  const tokens = args.tokens !== undefined ? args.tokens : usageStore.inputTokens + usageStore.outputTokens;
  const cost = args.cost !== undefined ? args.cost : usageStore.cost;
  const cwd = ctx.sandbox.relative(args.cwd || ctx.root);

  let custom = null;
  const command = settings.get('statusCommand', null);
  if (command) {
    const sh = commandShell(null, command);
    const res = spawnSync(sh.shell, sh.args, { cwd: ctx.root, encoding: 'utf8', timeout: 3000, input: JSON.stringify({ model, mode, tokens, cost, branch }) });
    custom = (res.stdout || '').trim().slice(0, 500) || null;
  }

  const text = custom || `${model} · ${mode} · ${sandbox} · ${agent}/${style} · ${tokens} tok · $${Number(cost).toFixed(4)}${branch ? ` · ${branch}` : ''} · ${cwd}`;
  return { status: 'ok', text, fields: { model, mode, sandbox, agent, style, tokens, cost, branch, cwd }, custom };
}

function setStatusCommand(ctx, args = {}) {
  ctx.settings().set('statusCommand', args.command || null);
  return { status: 'ok', command: args.command || null };
}

module.exports = {
  id: 'F052',
  name: 'Status line',
  part: 2,
  description: 'Built-in or command-driven footer with model, mode, tokens, cost and git branch.',
  functions: ['renderStatus'],
  actions: { renderStatus, setStatusCommand, gitBranch },
  async selftest(ctx) {
    const base = renderStatus(ctx, { tokens: 1234, cost: 0.0567, branch: 'main' });
    setStatusCommand(ctx, { command: 'echo "custom-status"' });
    const custom = renderStatus(ctx);
    setStatusCommand(ctx, { command: null });
    return { ok: base.text.includes('1234 tok') && base.text.includes('0.0567') && base.text.includes('main') && custom.text === 'custom-status', detail: `base="${base.text.slice(0, 80)}" custom="${custom.text}"` };
  },
};