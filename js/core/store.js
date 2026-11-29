'use strict';
/* Tiny JSON store persisted under ~/.ultron (or ULTRON_DATA). */
const fs = require('fs');
const path = require('path');

function createStore(dir, name = 'store') {
  const file = path.join(dir, `${name}.json`);
  let cache = null;

  function readAll() {
    if (cache) return cache;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      // Another writer (the Rust build shares ~/.ultron) may have left a bare
      // array or scalar. Using it as the cache would make every later set() a
      // silent no-op, because JSON.stringify drops named keys on an array.
      cache = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      cache = {};
    }
    return cache;
  }

  function flush() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cache, null, 2));
    fs.renameSync(tmp, file);
    return file;
  }

  return {
    file,
    get(key, def) {
      const all = readAll();
      return Object.prototype.hasOwnProperty.call(all, key) ? all[key] : def;
    },
    set(key, value) {
      readAll();
      cache[key] = value;
      flush();
      return value;
    },
    delete(key) {
      readAll();
      delete cache[key];
      flush();
    },
    all() {
      return { ...readAll() };
    },
    merge(patch) {
      readAll();
      Object.assign(cache, patch);
      flush();
      return { ...cache };
    },
    reload() {
      cache = null;
      return readAll();
    },
  };
}

module.exports = { createStore };