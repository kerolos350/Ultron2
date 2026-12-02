'use strict';
// F047 Hooks: shell commands on agent lifecycle events, able to block tool calls.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { commandShell } = require('../core/shell');

const EVENTS = ['sessionStart', 'promptSubmit', 'preTool', 'postTool', 'stop', 'notification'];

function listHooks(ctx) {
  const hooks = ctx.store('hooks').get('hooks', {});
  return { status: 'ok', hooks, events: EVENTS, count: Object.values(hooks).reduce((n, list) => n + (list || []).length, 0) };
}

function saveHooks(ctx, args = {}) {
  const hooks = args.hooks || {};
  ctx.store('hooks').set('hooks', hooks);
  ctx.emit('hooks:changed', { hooks });
  return listHooks(ctx);
}

/* Validate the editable parts of a hook. Commands are executed with a shell, so
 * an empty command is rejected rather than silently running `bash -lc ''`. */
function normalizeHook(args = {}) {
  const event = String(args.event || 'preTool');
  if (!EVENTS.includes(event)) return { error: { status: 'error', code: 'EBADEVENT', detail: `event must be one of ${EVENTS.join(', ')}` } };
  const command = String(args.command == null ? '' : args.command).trim();
  if (!command) return { error: { status: 'error', code: 'EEMPTY', detail: 'command is required' } };
  const matcher = String(args.matcher == null ? '' : args.matcher).trim();
  if (matcher) {
    try { new RegExp(matcher); } catch (err) { return { error: { status: 'error', code: 'EBADMATCHER', detail: `matcher is not a valid regular expression: ${err.message}` } } };
  }
  let timeoutMs = Number(args.timeoutMs == null ? 10000 : args.timeoutMs);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) timeoutMs = 10000;
  timeoutMs = Math.min(Math.max(Math.round(timeoutMs), 100), 600000);
  return { hook: { event, command, matcher, timeoutMs } };
}

function uniqueHookId(current, base) {
  const used = new Set(Object.values(current).flat().map((hook) => hook.id));
  let candidate = base;
  let n = 2;
  while (used.has(candidate)) candidate = `${base}-${n++}`;
  return candidate;
}

function addHook(ctx, args = {}) {
  const normalized = normalizeHook(args);
  if (normalized.error) return normalized.error;
  const { event, command, matcher, timeoutMs } = normalized.hook;
  const current = ctx.store('hooks').get('hooks', {});
  const hook = { id: uniqueHookId(current, args.id ? String(args.id) : `${event}-${Date.now()}`), command, matcher, timeoutMs };
  current[event] = [...(current[event] || []), hook];
  ctx.store('hooks').set('hooks', current);
  ctx.emit('hooks:changed', { hooks: current });
  return { status: 'ok', hook, hooks: current };
}

function updateHook(ctx, args = {}) {
  const hookId = String(args.id || '');
  if (!hookId) return { status: 'error', code: 'EEMPTY', detail: 'id is required' };
  const normalized = normalizeHook(args);
  if (normalized.error) return normalized.error;
  const { event, command, matcher, timeoutMs } = normalized.hook;
  const current = ctx.store('hooks').get('hooks', {});
  let found = null;
  for (const key of Object.keys(current)) {
    const list = current[key] || [];
    const at = list.findIndex((hook) => hook.id === hookId);
    if (at === -1) continue;
    found = { ...list[at], command, matcher, timeoutMs };
    list.splice(at, 1);
    current[key] = list;
    break;
  }
  if (!found) return { status: 'error', code: 'ENOTFOUND', detail: `hook ${hookId} not found` };
  current[event] = [...(current[event] || []), found];
  ctx.store('hooks').set('hooks', current);
  ctx.emit('hooks:changed', { hooks: current });
  return { status: 'ok', hook: found, hooks: current };
}

function removeHook(ctx, args = {}) {
  const current = ctx.store('hooks').get('hooks', {});
  for (const event of Object.keys(current)) current[event] = (current[event] || []).filter((h) => h.id !== args.id);
  ctx.store('hooks').set('hooks', current);
  return listHooks(ctx);
}

function runHooks(ctx, args = {}) {
  const event = String(args.event || '');
  const hooks = ctx.store('hooks').get('hooks', {});
  const list = (hooks[event] || []).filter((hook) => {
    if (!hook.matcher) return true;
    // An invalid matcher must not run the hook for every tool (fail-open).
    try { return new RegExp(hook.matcher, 'i').test(String(args.tool || '')); } catch { return false; }
  });
  const results = [];
  for (const hook of list) {
    const sh = commandShell(null, hook.command);
    const res = spawnSync(sh.shell, sh.args, {
      cwd: ctx.root,
      input: JSON.stringify({ event, tool: args.tool, args: args.args, payload: args.payload || {} }),
      encoding: 'utf8',
      timeout: Number(hook.timeoutMs || 10000),
      env: { ...process.env, ULTRON_EVENT: event, ULTRON_TOOL: String(args.tool || '') },
    });
    let parsed = null;
    try { parsed = JSON.parse((res.stdout || '').trim()); } catch {}
    const blocked = res.status === 2 || Boolean(parsed && parsed.block);
    results.push({ id: hook.id, event, code: res.status, stdout: (res.stdout || '').slice(0, 2000), stderr: (res.stderr || '').slice(0, 1000), blocked });
    ctx.emit('hook:ran', results[results.length - 1]);
    if (blocked) {
      return { status: 'blocked', event, blockedBy: hook.id, reason: (parsed && parsed.reason) || res.stderr || 'hook blocked the action', results };
    }
  }
  return { status: 'ok', event, ran: results.length, results };
}

module.exports = {
  id: 'F047',
  name: 'Hooks',
  part: 2,
  description: 'Lifecycle shell hooks with matchers, JSON context and block-on-exit-2.',
  functions: ['runHooks'],
  actions: { runHooks, listHooks, saveHooks, addHook, updateHook, removeHook, EVENTS },
  async selftest(ctx) {
    saveHooks(ctx, { hooks: {} });
    // A temp script avoids nested shell quoting: `node -e "…"` breaks under
    // cmd.exe /d /s /c on Windows, while a plain `node <file>` works everywhere.
    const tmpRel = `.ultron-test-hooks-${process.pid}-${Date.now()}`;
    const tmpDir = path.join(ctx.root, tmpRel);
    fs.mkdirSync(tmpDir, { recursive: true });
    const scriptCommand = (name, value) => {
      const rel = `${tmpRel}/${name}`;
      fs.writeFileSync(path.join(ctx.root, rel), `process.stdout.write(${JSON.stringify(JSON.stringify(value))});\n`);
      return `node ${rel}`;
    };
    try {
      const echoCmd = scriptCommand('echo.js', { seen: true });
      addHook(ctx, { event: 'preTool', command: echoCmd, matcher: 'read' });
      const ok = runHooks(ctx, { event: 'preTool', tool: 'read', args: { path: 'a' } });
      const blockCmd = scriptCommand('block.js', { block: true, reason: 'policy' });
      addHook(ctx, { event: 'preTool', command: blockCmd, matcher: 'write' });
      const blocked = runHooks(ctx, { event: 'preTool', tool: 'write', args: {} });
      const skipped = runHooks(ctx, { event: 'preTool', tool: 'read', args: {} });
      const listed = listHooks(ctx);
      const empty = addHook(ctx, { event: 'preTool', command: '   ' });
      const badMatcher = addHook(ctx, { event: 'preTool', command: scriptCommand('noop.js', {}), matcher: '(' });
      const editable = listed.hooks.preTool[0];
      const updated = updateHook(ctx, { id: editable.id, event: 'postTool', command: 'echo updated', matcher: 'write', timeoutMs: 500 });
      const afterUpdate = listHooks(ctx);
      const moved = (afterUpdate.hooks.postTool || []).some((hook) => hook.id === editable.id && hook.command === 'echo updated');
      saveHooks(ctx, { hooks: {} });
      return { ok: ok.ran === 1 && blocked.status === 'blocked' && blocked.reason === 'policy' && listed.count === 2 && skipped.status === 'ok' && empty.code === 'EEMPTY' && badMatcher.code === 'EBADMATCHER' && updated.status === 'ok' && moved, detail: `ran=${ok.ran} blocked="${blocked.reason}" listed=${listed.count} empty=${empty.code} matcher=${badMatcher.code} updated=${moved}` };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  },
};