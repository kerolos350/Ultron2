'use strict';
/* Ultron — auto-updater.
 *
 * Checks a configurable update feed for a new version and offers to download
 * and install it. Designed for mid-range company deployment: the feed URL can
 * be pinned to an internal mirror, updates are verified by checksum, and the
 * user is always prompted before installing (never silent).
 *
 * The feed is a JSON document:
 *   {
 *     "version": "0.2.0",
 *     "notes": "Fixed X, added Y",
 *     "url": "https://updates.example.com/ultron-0.2.0-linux-x64.AppImage",
 *     "checksum": "sha256:abc123...",
 *     "mandatory": false
 *   }
 *
 * `mandatory: true` means the current version has a known security or data
 * issue and the user sees a stronger prompt.
 */
const http = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const FEED_KEY = 'updater:feedUrl';
const STATE_KEY = 'updater:state';
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;   // 10 minutes

/* No public feed ships with the app: a placeholder endpoint would fail on
 * every check and look like a broken updater. Companies set their mirror in
 * Settings → Updates (or via ULTron_UPDATE_FEED); until then the check
 * reports "not configured" instead of an error. */
const DEFAULT_FEED = '';
const PLACEHOLDER_FEED = /^https?:\/\/example\.com\/ultron\/updates\.json$/i;
const CHECKSUM_PATTERN = /^(sha256:[0-9a-f]{64}|sha512:[0-9a-f]{128})$/i;
const MAX_FEED_BYTES = 1024 * 1024;

function createAutoUpdater(ctx, options = {}) {
  const store = ctx.store('updater');
  const version = options.version || ctx.version || 'unknown';
  const saved = store.get(FEED_KEY, DEFAULT_FEED);
  // Ignore the old placeholder that earlier builds wrote into the store.
  let feedUrl = PLACEHOLDER_FEED.test(String(saved || '')) ? '' : String(saved || '');
  let lastCheck = 0;
  let checking = false;
  let downloading = false;
  let update = null; // { version, notes, url, checksum, mandatory }

  function setFeed(url) {
    const next = String(url || '').trim();
    if (next && !/^https:\/\//i.test(next)) throw new Error('Update feed URL must use HTTPS');
    feedUrl = next;
    store.set(FEED_KEY, feedUrl);
    // Disabling the feed also drops any pending update from memory.
    if (!feedUrl) update = null;
    return { configured: Boolean(feedUrl), feedUrl };
  }

  function getFeed() { return feedUrl; }

  function state() {
    return {
      available: true,
      version,
      configured: Boolean(feedUrl),
      feedUrl,
      lastCheck,
      checking,
      downloading,
      update: update ? { version: update.version, mandatory: update.mandatory, notes: update.notes } : null,
    };
  }

  async function checkNow(force = false) {
    if (!feedUrl) return { ok: true, configured: false, update: null };
    if (checking) return { ok: false, detail: 'Already checking' };
    if (!force && Date.now() - lastCheck < CHECK_INTERVAL_MS && update) {
      return { ok: true, update: { version: update.version, mandatory: update.mandatory, notes: update.notes } };
    }
    checking = true;
    try {
      const fetched = await fetchFeed();
      lastCheck = Date.now();
      if (fetched && fetched.version && isNewer(fetched.version, version)) {
        update = fetched;
        store.set(STATE_KEY, { version: fetched.version, at: lastCheck, mandatory: !!fetched.mandatory });
        return { ok: true, update: { version: fetched.version, mandatory: !!fetched.mandatory, notes: fetched.notes } };
      }
      update = null;
      store.set(STATE_KEY, null);
      return { ok: true, update: null };
    } catch (error) {
      ctx.log('warn', `update check failed: ${error.message}`);
      return { ok: false, detail: error.message };
    } finally {
      checking = false;
    }
  }

  async function fetchFeed() {
    return new Promise((resolve, reject) => {
      const req = http.get(feedUrl, { timeout: 15000 }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          reject(new Error('Update feed redirects are not allowed; configure the final HTTPS URL directly'));
          return;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          reject(new Error(`Feed returned HTTP ${res.statusCode}`));
          return;
        }
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
          if (Buffer.byteLength(data, 'utf8') > MAX_FEED_BYTES) {
            req.destroy(new Error('Update feed exceeds the 1 MB limit'));
          }
        });
        res.on('end', () => {
          let parsed;
          try { parsed = JSON.parse(data); } catch { reject(new Error('Feed is not valid JSON')); return; }
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            reject(new Error('Update feed must be a JSON object'));
            return;
          }
          if (!/^https:\/\//i.test(String(parsed.url || ''))) {
            reject(new Error('Update artifact URL must use HTTPS'));
            return;
          }
          if (!CHECKSUM_PATTERN.test(String(parsed.checksum || ''))) {
            reject(new Error('Update feed must include a valid SHA-256 or SHA-512 checksum'));
            return;
          }
          if (!/^\d+(?:\.\d+){0,3}(?:-[0-9A-Za-z.-]+)?$/.test(String(parsed.version || ''))) {
            reject(new Error('Update feed contains an invalid version'));
            return;
          }
          resolve({
            version: String(parsed.version),
            notes: String(parsed.notes || '').slice(0, 20000),
            url: String(parsed.url),
            checksum: String(parsed.checksum),
            mandatory: parsed.mandatory === true,
          });
        });
      });
      req.on('timeout', () => req.destroy(new Error('Feed request timed out')));
      req.on('error', (error) => reject(error));
    });
  }

  function isNewer(candidate, current) {
    const parse = (v) => String(v || '0').split('.').map((n) => Number(n) || 0);
    const a = parse(candidate), b = parse(current);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const x = a[i] || 0, y = b[i] || 0;
      if (x > y) return true;
      if (x < y) return false;
    }
    return false;
  }

  async function download() {
    if (!update) return { ok: false, detail: 'No update available' };
    if (downloading) return { ok: false, detail: 'Already downloading' };
    downloading = true;
    const tmp = path.join(os.tmpdir(), `ultron-update-${Date.now()}`);
    try {
      const res = await downloadFile(update.url, tmp);
      const ok = await verifyChecksum(tmp, update.checksum);
      if (!ok) {
        fs.unlinkSync(tmp);
        return { ok: false, detail: 'Checksum verification failed — update rejected' };
      }
      store.set(STATE_KEY, { ...store.get(STATE_KEY, {}), downloaded: tmp, at: Date.now() });
      return { ok: true, path: tmp };
    } catch (error) {
      try { fs.unlinkSync(tmp); } catch {}
      ctx.log('error', `update download failed: ${error.message}`);
      return { ok: false, detail: error.message };
    } finally {
      downloading = false;
    }
  }

  function downloadFile(url, dest, redirects = 0) {
    return new Promise((resolve, reject) => {
      if (!/^https:\/\//i.test(String(url || ''))) {
        reject(new Error('Update artifact URL must use HTTPS'));
        return;
      }
      if (redirects > 3) {
        reject(new Error('Too many redirects while downloading update'));
        return;
      }
      const file = fs.createWriteStream(dest, { mode: 0o600, flags: 'wx' });
      const req = http.get(url, { timeout: DOWNLOAD_TIMEOUT_MS }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          file.close(() => {
            try { fs.unlinkSync(dest); } catch {}
            const next = new URL(res.headers.location, url);
            if (next.protocol !== 'https:') {
              reject(new Error('Update download redirected to a non-HTTPS URL'));
              return;
            }
            downloadFile(next.href, dest, redirects + 1).then(resolve, reject);
          });
          return;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          file.close(() => {
            try { fs.unlinkSync(dest); } catch {}
            reject(new Error(`Download returned HTTP ${res.statusCode}`));
          });
          return;
        }
        const maxBytes = 1024 * 1024 * 1024;
        let bytes = 0;
        res.on('data', (chunk) => {
          bytes += chunk.length;
          if (bytes > maxBytes) req.destroy(new Error('Update exceeds the 1 GB download limit'));
        });
        res.pipe(file);
        file.on('finish', () => file.close(resolve));
      });
      req.on('timeout', () => req.destroy(new Error('Download timed out')));
      req.on('error', (error) => {
        file.close(() => {
          try { fs.unlinkSync(dest); } catch {}
          reject(error);
        });
      });
      file.on('error', (error) => {
        try { fs.unlinkSync(dest); } catch {}
        reject(error);
      });
    });
  }

  function verifyChecksum(filePath, expected) {
    const match = String(expected || '').match(/^(sha256|sha512):([0-9a-f]+)$/i);
    if (!match) return false;
    const [, algo, digest] = match;
    const expectedBytes = algo.toLowerCase() === 'sha256' ? 32 : 64;
    if (digest.length !== expectedBytes * 2) return false;
    return new Promise((resolve) => {
      const hash = crypto.createHash(algo);
      const stream = fs.createReadStream(filePath);
      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('end', () => {
        const actual = hash.digest();
        const expectedDigest = Buffer.from(digest, 'hex');
        resolve(actual.length === expectedDigest.length && crypto.timingSafeEqual(actual, expectedDigest));
      });
      stream.on('error', () => resolve(false));
    });
  }

  /* Install: on Linux/macOS we relaunch with the new asset; on Windows the
   * NSIS installer handles replacement. The downloaded path is stored in state
   * so the Settings UI can offer "Install now". */
  function installedPath() {
    const s = store.get(STATE_KEY);
    return s && s.downloaded ? s.downloaded : null;
  }

  function clear() {
    update = null;
    store.set(STATE_KEY, null);
  }

  return {
    id: 'AUTO-UPDATER',
    name: 'Auto updater',
    setFeed,
    getFeed,
    checkNow,
    state,
    download,
    installedPath,
    clear,
  };
}

module.exports = { createAutoUpdater };
