'use strict';
/* Ultron — long-term user memory store.
 * Shared by the Electron main process and the web server so both surfaces read
 * and write the same ~/.ultron/memory.json file with the same limits. */
const fs = require('fs');
const path = require('path');

const MEMORY_MAX_FACTS = 200;
const MEMORY_MAX_CHARS = 4000;

function createMemoryStore(dataDir) {
  const file = path.join(dataDir, 'memory.json');

  function read() {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      return {
        facts: Array.isArray(parsed.facts) ? parsed.facts.filter((fact) => fact && fact.text) : [],
        updatedAt: parsed.updatedAt || null,
      };
    } catch {
      return { facts: [], updatedAt: null };
    }
  }

  function write(data) {
    const payload = {
      facts: (data.facts || []).map((fact) => ({
        id: fact.id,
        text: String(fact.text || '').trim(),
        source: fact.source || 'user',
        createdAt: fact.createdAt || new Date().toISOString(),
      })),
      updatedAt: new Date().toISOString(),
    };
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(payload, null, 2));
    } catch (error) {
      return { error: error.message };
    }
    return payload;
  }

  function handle(action, args = {}) {
    const data = read();
    if (action === 'get' || !action) {
      return { ok: true, ...data, count: data.facts.length, file };
    }
    if (action === 'add') {
      const text = String(args.text || '').trim();
      if (!text) return { ok: false, error: 'Memory text is required' };
      if (data.facts.some((fact) => fact.text.toLowerCase() === text.toLowerCase())) {
        return { ok: true, duplicate: true, ...data, count: data.facts.length };
      }
      if (data.facts.length >= MEMORY_MAX_FACTS) return { ok: false, error: `Memory is full (${MEMORY_MAX_FACTS} facts)` };
      if (data.facts.reduce((n, fact) => n + fact.text.length, 0) + text.length > MEMORY_MAX_CHARS) {
        return { ok: false, error: `Memory limit is ${MEMORY_MAX_CHARS} characters` };
      }
      const fact = {
        id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        text,
        source: args.source || 'user',
        createdAt: new Date().toISOString(),
      };
      const saved = write({ facts: [...data.facts, fact] });
      if (saved.error) return { ok: false, error: saved.error };
      return { ok: true, fact, ...saved, count: saved.facts.length };
    }
    if (action === 'update') {
      const id = String(args.id || '');
      const text = String(args.text || '').trim();
      if (!id || !text) return { ok: false, error: 'id and text are required' };
      const facts = data.facts.map((fact) => (fact.id === id ? { ...fact, text, updatedAt: new Date().toISOString() } : fact));
      const saved = write({ facts });
      if (saved.error) return { ok: false, error: saved.error };
      return { ok: true, ...saved, count: saved.facts.length };
    }
    if (action === 'remove') {
      const id = String(args.id || '');
      const saved = write({ facts: data.facts.filter((fact) => fact.id !== id) });
      if (saved.error) return { ok: false, error: saved.error };
      return { ok: true, removed: id, ...saved, count: saved.facts.length };
    }
    if (action === 'clear') {
      const saved = write({ facts: [] });
      if (saved.error) return { ok: false, error: saved.error };
      return { ok: true, ...saved, cleared: true, count: 0 };
    }
    return { ok: false, error: `Unknown memory action: ${action}` };
  }

  return { file, read, write, handle };
}

module.exports = { createMemoryStore, MEMORY_MAX_FACTS, MEMORY_MAX_CHARS };
