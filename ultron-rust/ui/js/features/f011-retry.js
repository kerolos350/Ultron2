'use strict';
// F011 Retry and backoff: retry 429/5xx and transient failures with exponential delay + jitter.
const { exec } = require('child_process');
const { sleep } = require('../core/util');

function delayFor(attempt, baseMs, factor, maxMs, jitter) {
  const raw = baseMs * Math.pow(factor, attempt);
  const withJitter = jitter ? raw * (0.5 + Math.random() * 0.5) : raw;
  return Math.min(maxMs, Math.round(withJitter));
}

async function runTask(task = {}) {
  if (task.kind === 'http') {
    const res = await fetch(task.url, { method: task.method || 'GET', headers: task.headers || {}, signal: AbortSignal.timeout(Number(task.timeoutMs || 30000)) });
    if (!res.ok) {
      const error = new Error(`HTTP ${res.status}`);
      error.status = res.status;
      throw error;
    }
    return { status: res.status, body: (await res.text()).slice(0, 500) };
  }
  if (task.kind === 'shell') {
    return await new Promise((resolve, reject) => {
      exec(task.command, { timeout: Number(task.timeoutMs || 30000) }, (error, stdout, stderr) => {
        if (error) return reject(Object.assign(new Error(stderr || error.message), { code: error.code }));
        resolve({ stdout: String(stdout), stderr: String(stderr) });
      });
    });
  }
  if (task.kind === 'flaky') {
    runTask.calls = (runTask.calls || 0) + 1;
    runTask.failures = task.failures === undefined ? runTask.failures : task.failures;
    if (runTask.failures === undefined) runTask.failures = Number(task.failures || 0);
    if (runTask.calls <= runTask.failures) {
      const error = new Error(`simulated failure ${runTask.calls}`);
      error.status = 503;
      throw error;
    }
    return { attempts: runTask.calls, ok: true };
  }
  throw new Error(`Unknown task kind: ${task.kind}`);
}

function retryable(error) {
  const status = error && error.status;
  if (status === 429) return true;
  if (status >= 500 && status <= 599) return true;
  return /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|simulated failure|socket hang up/i.test(String(error && error.message));
}

async function withRetry(ctx, args = {}) {
  const retries = Math.max(0, Number(args.retries ?? 3));
  const baseMs = Math.max(1, Number(args.baseMs || 250));
  const factor = Number(args.factor || 2);
  const maxMs = Number(args.maxMs || 10000);
  const jitter = args.jitter !== false;
  const delays = [];
  let lastError = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const value = await runTask(args.task || {});
      return { status: 'ok', attempts: attempt + 1, delays, value };
    } catch (error) {
      lastError = error;
      if (attempt === retries || !retryable(error)) break;
      const wait = delayFor(attempt, baseMs, factor, maxMs, jitter);
      delays.push(wait);
      ctx.emit('retry', { attempt: attempt + 1, wait, error: error.message });
      await sleep(wait);
    }
  }
  return { status: 'failed', attempts: delays.length + 1, delays, error: lastError ? lastError.message : 'unknown' };
}

module.exports = {
  id: 'F011',
  name: 'Retry and backoff',
  part: 1,
  description: 'Exponential backoff with jitter for HTTP 429/5xx and transient task failures.',
  functions: ['withRetry'],
  actions: { withRetry, delayFor, retryable },
  async selftest(ctx) {
    runTask.calls = 0;
    runTask.failures = 2;
    const start = Date.now();
    const result = await withRetry(ctx, { task: { kind: 'flaky', failures: 2 }, retries: 3, baseMs: 20, jitter: false });
    return { ok: result.status === 'ok' && result.attempts === 3 && Date.now() - start >= 40, detail: `attempts=${result.attempts} delays=${result.delays.join(',')}` };
  },
};