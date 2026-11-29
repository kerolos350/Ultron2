'use strict';
/* API key storage. Uses Electron safeStorage when present, otherwise AES-256-GCM
 * with a local machine key file (chmod 600). Values are never returned unmasked. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function createKeyStore(dataDir, safeStorage = null) {
  const file = path.join(dataDir, 'keys.json');
  const keyFile = path.join(dataDir, '.keysalt');

  function machineKey() {
    let secret;
    try {
      secret = fs.readFileSync(keyFile, 'utf8').trim();
    } catch (error) {
      // Only a missing salt means "first run". Any other failure (permissions,
      // I/O) must not silently mint a new salt: every stored key would become
      // undecryptable and the old salt would be overwritten.
      if (error.code !== 'ENOENT') throw new Error(`Cannot read the key salt ${keyFile}: ${error.message}`);
      secret = crypto.randomBytes(32).toString('hex');
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(keyFile, secret, { mode: 0o600 });
    }
    if (!secret) throw new Error(`The key salt ${keyFile} is empty; restore it from a backup`);
    return crypto.createHash('sha256').update(secret + require('os').hostname()).digest();
  }

  function readAll() {
    let raw;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return {};
      return {};
    }
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      // Keep the damaged file for recovery instead of overwriting it on the
      // next save.
      try { fs.renameSync(file, `${file}.corrupt-${Date.now()}`); } catch {}
      return {};
    }
  }

  function writeAll(all) {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  function encrypt(plain) {
    if (safeStorage && safeStorage.isEncryptionAvailable && safeStorage.isEncryptionAvailable()) {
      const buf = safeStorage.encryptString(plain);
      return { scheme: 'safeStorage', value: buf.toString('base64') };
    }
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', machineKey(), iv);
    const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return { scheme: 'aes-256-gcm-local', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), value: enc.toString('base64') };
  }

  /* Older builds (and hand-edited files) can hold a plain key in `value`
   * without the IV/tag envelope. Those records must keep working, otherwise
   * `has()` reports the key while `load()` returns null — the exact cause of
   * "No key stored for this provider" for a provider the user just configured. */
  function legacyPlain(record) {
    if (typeof record === 'string') return record.trim() || null;
    if (!record || typeof record !== 'object') return null;
    if (typeof record.key === 'string' && !record.value) return record.key.trim() || null;
    if (typeof record.value === 'string' && !record.scheme && !record.iv && !record.tag) return record.value.trim() || null;
    return null;
  }

  function decrypt(record) {
    if (!record) return null;
    const plain = legacyPlain(record);
    if (plain) return plain;
    if (typeof record !== 'object' || !record.value) return null;
    const scheme = record.scheme || (record.iv && record.tag ? 'aes-256-gcm-local' : '');
    if (!scheme) return null;
    try {
      if (scheme === 'safeStorage') {
        if (!(safeStorage && safeStorage.decryptString)) return null;
        return safeStorage.decryptString(Buffer.from(record.value, 'base64'));
      }
      if (scheme !== 'aes-256-gcm-local' || !record.iv || !record.tag) return null;
      const decipher = crypto.createDecipheriv('aes-256-gcm', machineKey(), Buffer.from(record.iv, 'base64'));
      decipher.setAuthTag(Buffer.from(record.tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(record.value, 'base64')), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  }

  return {
    file,
    save(name, value) {
      if (!name || typeof value !== 'string' || !value.trim()) throw new Error('Key name and value are required');
      const all = readAll();
      all[name] = { ...encrypt(value.trim()), updated: new Date().toISOString() };
      writeAll(all);
      return { name, masked: mask(value.trim()), stored: true };
    },
    load(name) {
      return decrypt(readAll()[name]);
    },
    has(name) {
      // `has` must agree with `load`: a record that cannot be read is not a
      // usable key. Older builds could leave an undecryptable record behind,
      // which previously made the UI offer a key that every adapter rejected.
      return Boolean(decrypt(readAll()[name]));
    },
    remove(name) {
      const all = readAll();
      delete all[name];
      writeAll(all);
      return { name, removed: true };
    },
    list() {
      const all = readAll();
      return Object.keys(all).map((name) => ({ name, masked: this.maskStored(name), updated: all[name].updated }));
    },
    maskStored(name) {
      const value = decrypt(readAll()[name]);
      return value ? mask(value) : '****';
    },
  };
}

function mask(value) {
  const s = String(value || '');
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}...${s.slice(-4)}`;
}

module.exports = { createKeyStore, mask };