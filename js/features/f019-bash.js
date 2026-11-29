'use strict';
// F019 Bash tool: run a shell command with timeout and captured output.
const { exec } = require('child_process');
const { commandShell } = require('../core/shell');

function toolBash(ctx, args = {}) {
  const command = String(args.command || '');
  if (!command.trim()) return Promise.resolve({ status: 'error', code: 'EEMPTY', detail: 'command is required' });
  const timeoutMs = Math.max(1, Number(args.timeoutMs || args.timeout || 30000));
  const cwd = args.cwd ? ctx.sandbox.resolve(args.cwd) : ctx.root;
  const started = Date.now();
  return new Promise((resolve) => {
    exec(command, {
      cwd,
      timeout: timeoutMs,
      maxBuffer: Number(args.maxBuffer || 4 * 1024 * 1024),
      env: { ...process.env, ...(args.env || {}) },
      shell: commandShell(args.shell, command).shell,
    }, (error, stdout, stderr) => {
      const durationMs = Date.now() - started;
      const out = String(stdout || '');
      const err = String(stderr || '');
      const timedOut = Boolean(error && (error.killed || error.signal === 'SIGTERM'));
      ctx.emit('bash:done', { command, durationMs, code: error ? error.code : 0 });
      resolve({
        status: error && !args.allowNonZero ? 'error' : 'ok',
        command,
        cwd,
        stdout: out,
        stderr: err,
        exitCode: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
        timedOut,
        durationMs,
        killed: timedOut,
      });
    });
  });
}

module.exports = {
  id: 'F019',
  name: 'Bash tool',
  part: 1,
  description: 'Shell execution with timeout, output capture and non-blocking IPC.',
  functions: ['toolBash'],
  actions: { toolBash },
  async selftest(ctx) {
    const echo = await toolBash(ctx, { command: 'echo hi' });
    const slowCommand = process.platform === 'win32'
      ? 'ping -n 5 127.0.0.1 >nul'
      : 'sleep 2';
    const slow = await toolBash(ctx, { command: slowCommand, timeoutMs: 100, allowNonZero: true });
    return { ok: echo.stdout.trim() === 'hi' && echo.exitCode === 0 && slow.timedOut === true, detail: `echo="${echo.stdout.trim()}" timedOut=${slow.timedOut}` };
  },
};