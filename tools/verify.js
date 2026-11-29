#!/usr/bin/env node
'use strict';
/*
 * Ultron feature verification bot.
 * Loads every js/features/FNNN-*.js module, validates its manifest, then runs the module's selftest.
 * Usage: node tools/verify.js [--feature F013] [--json] [--quiet] [--timeout 15000]
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createContext } = require('../js/core/context');
const registry = require('../js/app/registry');
const { functionContracts } = require('../js/core/contracts');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const only = valueOf('--feature');
const json = args.includes('--json');
const quiet = args.includes('--quiet');
const timeoutMs = Number(valueOf('--timeout') || 20000);
const keep = args.includes('--keep');

function valueOf(flag) {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
}

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms (${label})`)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-verify-'));
  const ctx = createContext({ root: ROOT, dataDir, quiet: true, version: '1.0.0' });
  const load = registry.load(ctx);
  const results = [];

  for (const feature of [...ctx.features.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    if (only && feature.id !== only.toUpperCase()) continue;
    const filePath = path.join(__dirname, '..', 'js', 'features', feature.file);
    const contracts = functionContracts(feature);
    const record = {
      id: feature.id,
      name: feature.name,
      file: feature.file,
      part: feature.part || 1,
      functions: feature.functions,
      actions: Object.keys(feature.actions),
      functionChecks: {
        total: contracts.rows.length,
        passed: contracts.passed,
        failed: contracts.rows.length - contracts.passed,
        declared: contracts.declared,
        helpers: contracts.helpers,
      },
      functionFailures: contracts.rows.filter((row) => !row.ok),
    };
    try {
      if (!fs.existsSync(filePath)) throw new Error('feature file missing on disk');
      if (feature.functions.some((fn) => typeof feature.actions[fn] !== 'function')) throw new Error('declared function missing from actions');
      if (contracts.passed !== contracts.rows.length) throw new Error(contracts.rows.find((row) => !row.ok).detail);
      if (typeof feature.selftest !== 'function') throw new Error('no selftest provided');
      const started = Date.now();
      const out = await withTimeout(feature.selftest(ctx), timeoutMs, feature.id);
      record.ok = Boolean(out && out.ok);
      record.detail = `${(out && out.detail) || ''} · functions ${contracts.passed}/${contracts.rows.length}`;
      record.ms = Date.now() - started;
      if (!record.ok) record.error = 'selftest returned ok=false';
    } catch (error) {
      record.ok = false;
      record.error = error.message;
      record.ms = 0;
    }
    results.push(record);
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);
  const functionTotal = results.reduce((sum, r) => sum + r.functionChecks.total, 0);
  const functionPassed = results.reduce((sum, r) => sum + r.functionChecks.passed, 0);
  const functionFailed = functionTotal - functionPassed;
  const summary = {
    features: { total: results.length, passed, failed: failed.length },
    functions: { total: functionTotal, passed: functionPassed, failed: functionFailed },
  };

  if (json) {
    console.log(JSON.stringify({ generatedAt: new Date().toISOString(), root: ROOT, loaded: load.count, failedToLoad: load.failed, ...summary, results }, null, 2));
  } else {
    console.log(`\nUltron feature verification — ${passed}/${results.length} features · ${functionPassed}/${functionTotal} functions passed (registry loaded ${load.count}/${load.expected})`);
    console.log('─'.repeat(114));
    for (const r of results) {
      const status = r.ok ? 'PASS' : 'FAIL';
      const fn = `${r.functionChecks.passed}/${r.functionChecks.total}`;
      console.log(`${status}  ${r.id}  ${r.name.padEnd(30)} fn ${fn.padStart(7)} ${String(r.ms + 'ms').padStart(7)}  ${r.ok ? r.detail : r.error}`);
    }
    console.log('─'.repeat(114));
    if (load.failed.length) {
      console.log('Load failures:');
      for (const f of load.failed) console.log(`  ${f.file}: ${f.error}`);
    }
    console.log(`${passed} features passed, ${failed.length} failed · ${functionPassed}/${functionTotal} functions passed · ${load.failed.length} load errors`);
  }

  fs.mkdirSync(path.join(ROOT, 'checks'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'checks', 'features-report.json'), JSON.stringify({ generatedAt: new Date().toISOString(), loaded: load.count, expected: load.expected, ...summary, loadFailures: load.failed, results }, null, 2));
  if (!keep) fs.rmSync(dataDir, { recursive: true, force: true });
  process.exitCode = failed.length || load.failed.length ? 1 : 0;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});