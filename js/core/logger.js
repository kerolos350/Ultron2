'use strict';
/* Ultron — structured logger.
 *
 * Replaces ad-hoc console.log/error calls with levelled, structured logging.
 * Logs are written to a rotating file under ~/.ultron/logs/ultron.log (and to
 * stdout/stderr in development). Each entry is JSON with timestamp, level,
 * message and optional context. Companies can tail, ship to ELK/Splunk, or
 * use the log endpoint for remote diagnostics.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };
const MAX_SIZE = 10 * 1024 * 1024; // 10 MB
const MAX_FILES = 5;

function createLogger(options = {}) {
  const dataDir = options.dataDir || path.join(os.homedir(), '.ultron');
  const logDir = options.logDir || path.join(dataDir, 'logs');
  const minLevel = LEVELS[String(options.level || 'info').toLowerCase()] || 1;
  const quiet = options.quiet === true;
  const writeToFile = options.writeToFile !== false;

  let currentSize = 0;
  let currentDate = '';

  function ensureDir() {
    fs.mkdirSync(logDir, { recursive: true });
  }

  function logFile() {
    const d = new Date().toISOString().slice(0, 10);
    if (d !== currentDate) {
      currentDate = d;
      currentSize = 0;
      try { currentSize = fs.statSync(path.join(logDir, `ultron-${d}.log`)).size; } catch {}
    }
    return path.join(logDir, `ultron-${currentDate}.log`);
  }

  function rotateIfNeeded() {
    if (!writeToFile) return;
    try {
      const file = logFile();
      if (currentSize >= MAX_SIZE) {
        // Rename current to .1, shifting older back
        for (let i = MAX_FILES - 1; i >= 1; i--) {
          const src = path.join(logDir, `ultron-${currentDate}.${i}.log`);
          const dst = path.join(logDir, `ultron-${currentDate}.${i + 1}.log`);
          try { fs.renameSync(src, dst); } catch {}
        }
        try { fs.renameSync(file, path.join(logDir, `ultron-${currentDate}.1.log`)); } catch {}
        currentSize = 0;
      }
    } catch {}
  }

  function format(entry) {
    return JSON.stringify(entry);
  }

  function write(level, message, context = {}) {
    if (LEVELS[level] < minLevel) return;
    const entry = {
      at: new Date().toISOString(),
      level,
      message: String(message),
      pid: process.pid,
      ...context,
    };
    const line = format(entry);

    if (!quiet) {
      const stream = level === 'error' ? process.stderr : process.stdout;
      try { stream.write(line + '\n'); } catch {}
    }

    if (writeToFile) {
      try {
        ensureDir();
        rotateIfNeeded();
        fs.appendFileSync(logFile(), line + '\n', { mode: 0o600 });
        currentSize += Buffer.byteLength(line) + 1;
      } catch {}
    }
  }

  return {
    debug: (message, context) => write('debug', message, context),
    info: (message, context) => write('info', message, context),
    warn: (message, context) => write('warn', message, context),
    error: (message, context) => write('error', message, context),
    level: () => minLevel,
    setLevel: (name) => { minLevel = LEVELS[String(name).toLowerCase()] || 1; },
    file: () => writeToFile ? logFile() : null,
  };
}

module.exports = { createLogger, LEVELS };
