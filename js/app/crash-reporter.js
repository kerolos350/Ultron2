'use strict';
/* Ultron — crash reporter.
 *
 * Captures unhandled exceptions and unhandled rejections, writes them to a
 * dated crash report file under ~/.ultron/crashes, and exposes them through
 * actions so the UI can offer to send the report. Reports are never
 * transmitted automatically — the user chooses whether to share them.
 *
 * A mid-range company can point `crashDir` at a shared location or integrate
 * `writeReport` with their own error-tracking service.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

function createCrashReporter(options = {}) {
  const dataDir = options.dataDir || path.join(os.homedir(), '.ultron');
  const crashDir = options.crashDir || path.join(dataDir, 'crashes');
  const version = options.version || 'unknown';
  const maxReports = options.maxReports || 50;
  const onCrash = options.onCrash || null;
  const onFatal = options.onFatal || null;

  let reportCount = 0;

  function ensureDir() {
    fs.mkdirSync(crashDir, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(crashDir, 0o700); } catch {}
  }

  function sanitize(value) {
    if (value === undefined || value === null) return String(value);
    const s = String(value);
    return s.replace(/[0-9a-f]{40,}/gi, '[redacted]').slice(0, 5000);
  }

  function writeReport(error, context = {}) {
    ensureDir();
    const id = `${Date.now()}-${process.pid}`;
    const report = {
      id,
      at: new Date().toISOString(),
      platform: process.platform,
      arch: process.arch,
      version,
      pid: process.pid,
      type: error.type || 'uncaughtException',
      message: sanitize(error.message || String(error)),
      stack: sanitize(error.stack || error.stacktrace || ''),
      context,
      electron: process.versions.electron || 'n/a',
      node: process.versions.node || 'n/a',
      chrome: process.versions.chrome || 'n/a',
    };
    const file = path.join(crashDir, `${id}.json`);
    try {
      fs.writeFileSync(file, JSON.stringify(report, null, 2), { mode: 0o600 });
      reportCount++;
      prune();
    } catch (writeError) {
      try { console.error('[ultron:crash] could not write crash report:', writeError.message); } catch {}
    }
    if (onCrash) {
      try { onCrash(report); } catch {}
    }
    if (context.fatal && onFatal) {
      try { onFatal(report); } catch {}
    }
    return report;
  }

  function prune() {
    try {
      const files = fs.readdirSync(crashDir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => ({ f, mtime: fs.statSync(path.join(crashDir, f)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime);
      for (const entry of files.slice(maxReports)) {
        fs.unlinkSync(path.join(crashDir, entry.f));
      }
    } catch {}
  }

  function listReports() {
    ensureDir();
    try {
      return fs.readdirSync(crashDir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => {
          const full = path.join(crashDir, f);
          const stat = fs.statSync(full);
          let summary;
          try {
            const content = JSON.parse(fs.readFileSync(full, 'utf8'));
            summary = { message: content.message, type: content.type, at: content.at };
          } catch { summary = { message: 'unreadable', type: 'unknown', at: stat.mtime.toISOString() }; }
          return { id: f.replace(/\.json$/, ''), file: full, mtime: stat.mtime.toISOString(), ...summary };
        })
        .sort((a, b) => b.mtime.localeCompare(a.mtime));
    } catch {
      return [];
    }
  }

  function reportPath(id) {
    const safeId = String(id || '');
    if (!/^\d{10,}-\d+$/.test(safeId)) return null;
    return path.join(crashDir, `${safeId}.json`);
  }

  function getReport(id) {
    const file = reportPath(id);
    if (!file) return null;
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  }

  function deleteReport(id) {
    const file = reportPath(id);
    if (!file) return { ok: false, error: 'not found' };
    try { fs.unlinkSync(file); return { ok: true }; } catch { return { ok: false, error: 'not found' }; }
  }

  /* Attach to process events without removing handlers other code installed.
   * The caller's own uncaughtException handler still runs after ours. */
  function install() {
    process.on('uncaughtException', (error) => {
      const report = writeReport(error, { fatal: true });
      console.error(`[ultron:crash] uncaught exception: ${report.message}`);
      if (onFatal) {
        try { onFatal(report); } catch {}
      } else {
        // Do not continue running a process after an uncaught exception unless
        // the app host explicitly supplies its own crash/restart policy.
        process.exitCode = 1;
        setImmediate(() => process.exit(1));
      }
    });
    process.on('unhandledRejection', (reason) => {
      const error = reason instanceof Error ? reason : new Error(String(reason));
      writeReport(error, { fatal: false, unhandledRejection: true });
      console.warn(`[ultron:crash] unhandled rejection: ${sanitize(error.message)}`);
    });
  }

  return {
    id: 'CRASH-REPORTER',
    name: 'Crash reporter',
    writeReport,
    listReports,
    getReport,
    deleteReport,
    install,
    count: () => reportCount,
  };
}

module.exports = { createCrashReporter };
