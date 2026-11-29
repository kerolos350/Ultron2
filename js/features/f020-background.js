'use strict';
// F020 Background shell: detached long-running jobs with buffered output and kill.
const { spawn } = require('child_process');
const { id } = require('../core/util');
const { commandShell } = require('../core/shell');

const jobs = new Map();
const MAX_JOBS = 64;
const CLOSED_TTL = 10 * 60 * 1000;

/* Closed jobs keep their buffered output so the UI can still show the tail, but
 * they must not accumulate forever: prune by age and by count on every call. */
function pruneJobs(now = Date.now()) {
  for (const [key, job] of jobs) {
    if (job.closed && job.endedAt && now - job.endedAt > CLOSED_TTL) jobs.delete(key);
  }
  if (jobs.size <= MAX_JOBS) return;
  const closed = [...jobs.entries()].filter(([, job]) => job.closed).sort((a, b) => (a[1].endedAt || 0) - (b[1].endedAt || 0));
  for (const [key] of closed) {
    if (jobs.size <= MAX_JOBS) break;
    jobs.delete(key);
  }
}

function finishJob(job) {
  if (!job.closed) job.closed = true;
  if (!job.endedAt) job.endedAt = Date.now();
}

function bashBg(ctx, args = {}) {
  pruneJobs();
  const command = String(args.command || '');
  if (!command.trim()) return { status: 'error', code: 'EEMPTY', detail: 'command is required' };
  const jobId = args.id || id('job');
  const existing = jobs.get(jobId);
  if (existing && !existing.closed) return { status: 'error', code: 'EEXISTS', detail: `Job ${jobId} already running` };
  if (existing) jobs.delete(jobId); // a finished job with this id may be replaced
  if (jobs.size >= MAX_JOBS) return { status: 'error', code: 'ELIMIT', detail: `At most ${MAX_JOBS} background jobs; kill one first` };
  const cwd = args.cwd ? ctx.sandbox.resolve(args.cwd) : ctx.root;
  const sh = commandShell(args.shell, command);
  const child = spawn(sh.shell, sh.args, { cwd, env: { ...process.env, ...(args.env || {}) }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const job = { id: jobId, command, child, output: [], bytes: 0, startedAt: Date.now(), exitCode: null, signal: null, closed: false, endedAt: null, dropped: 0 };
  const maxBuffer = Number(args.maxBytes || 4 * 1024 * 1024);
  const push = (stream) => (data) => {
    const text = data.toString();
    job.output.push({ stream, text, at: Date.now() });
    job.bytes += text.length;
    while (job.output.length > 2000) { job.output.shift(); job.dropped++; }
    // Stop retaining output past the cap, but keep draining the pipe so the
    // child never blocks on a full stdout buffer.
    while (job.bytes > maxBuffer && job.output.length) { job.bytes -= job.output.shift().text.length; job.dropped++; }
    ctx.emit('bash:output', { id: jobId, stream, text });
  };
  child.stdout.on('data', push('stdout'));
  child.stderr.on('data', push('stderr'));
  child.on('close', (code, signal) => {
    job.exitCode = code;
    job.signal = signal;
    finishJob(job);
    ctx.emit('bash:exit', { id: jobId, code, signal });
  });
  child.on('error', (error) => {
    job.output.push({ stream: 'stderr', text: error.message, at: Date.now() });
    job.exitCode = 1;
    finishJob(job);
    ctx.emit('bash:exit', { id: jobId, code: 1, error: error.message });
  });
  jobs.set(jobId, job);
  return { status: 'started', id: jobId, pid: child.pid, command };
}

function bashOutput(ctx, args = {}) {
  pruneJobs();
  const job = jobs.get(args.id);
  if (!job) return { status: 'error', code: 'ENOENT', detail: `Job ${args.id} not found` };
  const since = Math.max(0, Number(args.since || 0) || 0);
  const chunks = job.output.slice(since);
  return {
    status: job.closed ? 'closed' : 'running',
    id: job.id,
    output: chunks.map((c) => c.text).join(''),
    chunks: chunks.length,
    next: since + chunks.length,
    exitCode: job.exitCode,
    closed: job.closed,
    bytes: job.bytes,
    dropped: job.dropped,
  };
}

function bashKill(ctx, args = {}) {
  const job = jobs.get(args.id);
  if (!job) return { status: 'error', code: 'ENOENT', detail: `Job ${args.id} not found` };
  try {
    process.kill(-job.child.pid, 'SIGTERM');
  } catch {
    try { job.child.kill('SIGTERM'); } catch {}
  }
  finishJob(job);
  jobs.delete(job.id);
  ctx.emit('bash:killed', { id: job.id });
  return { status: 'killed', id: job.id };
}

function bashList(ctx) {
  pruneJobs();
  return { status: 'ok', jobs: [...jobs.values()].map((j) => ({ id: j.id, command: j.command, pid: j.child.pid, startedAt: j.startedAt, closed: j.closed, exitCode: j.exitCode, bytes: j.bytes })) };
}

module.exports = {
  id: 'F020',
  name: 'Background shell',
  part: 1,
  description: 'Detached shell jobs with incremental output reads and process-group kill.',
  functions: ['bashBg', 'bashOutput', 'bashKill'],
  actions: { bashBg, bashOutput, bashKill, bashList },
  async selftest(ctx) {
    const cmd = process.platform === 'win32'
      ? 'for /l %i in (1,1,3) do @(echo line%i & node -e "setTimeout(()=>{},50)") & node -e "setTimeout(()=>{},2000)"'
      : 'for i in 1 2 3; do echo line$i; sleep 0.05; done; sleep 2';
    const started = bashBg(ctx, { command: cmd });
    let out = bashOutput(ctx, { id: started.id });
    for (let i = 0; i < 40 && !out.output.includes('line3'); i++) {
      await new Promise((r) => setTimeout(r, 50));
      out = bashOutput(ctx, { id: started.id });
    }
    const killed = bashKill(ctx, { id: started.id });
    const after = bashList(ctx);
    return { ok: started.status === 'started' && out.output.includes('line3') && killed.status === 'killed' && after.jobs.length === 0, detail: `outputLines=${out.output.split('\n').filter(Boolean).length} killed=${killed.status}` };
  },
};