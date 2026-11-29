'use strict';
// F089 End-to-end sweep: run every feature test and write CHECKLIST.md.
const fs = require('fs');
const path = require('path');
const { functionContracts } = require('../core/contracts');

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function runAllTests(ctx, args = {}) {
  const skip = new Set(args.skip || ['F089']);
  const only = Array.isArray(args.only) && args.only.length ? new Set(args.only.map((id) => String(id).toUpperCase())) : null;
  const timeoutMs = Number(args.timeoutMs || 15000);
  const startedAt = Date.now();
  const results = [];

  for (const feature of [...ctx.features.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    if (skip.has(feature.id)) continue;
    if (only && !only.has(feature.id)) continue;
    const contracts = functionContracts(feature);
    const record = {
      id: feature.id,
      name: feature.name,
      file: feature.file,
      ok: false,
      ms: 0,
      detail: '',
      error: null,
      functions: {
        total: contracts.rows.length,
        passed: contracts.passed,
        failed: contracts.rows.length - contracts.passed,
        declared: contracts.declared,
        helpers: contracts.helpers,
      },
    };
    const start = Date.now();
    try {
      if (typeof feature.selftest !== 'function') throw new Error('no selftest');
      const out = await withTimeout(feature.selftest(ctx), timeoutMs, feature.id);
      const functionsOk = contracts.passed === contracts.rows.length;
      record.ok = Boolean(out && out.ok) && functionsOk;
      record.detail = `${(out && out.detail) || ''} · functions ${contracts.passed}/${contracts.rows.length}`;
      if (!out || !out.ok) record.error = 'selftest returned ok=false';
      else if (!functionsOk) record.error = contracts.rows.find((row) => !row.ok).detail;
    } catch (error) {
      record.error = error.message;
    }
    record.ms = Date.now() - start;
    results.push(record);
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);
  const totalFunctions = results.reduce((sum, r) => sum + r.functions.total, 0);
  const passedFunctions = results.reduce((sum, r) => sum + r.functions.passed, 0);
  return {
    status: failed.length ? 'failed' : 'ok',
    ok: failed.length === 0,
    startedAt: new Date(startedAt).toISOString(),
    durationMs: Date.now() - startedAt,
    total: results.length,
    passed,
    failed: failed.length,
    functions: {
      total: totalFunctions,
      passed: passedFunctions,
      failed: totalFunctions - passedFunctions,
    },
    failures: failed.map((r) => ({ id: r.id, name: r.name, error: r.error })),
    results,
  };
}

function writeChecklist(ctx, args = {}) {
  const results = Array.isArray(args.results) ? args.results : [];
  if (!results.length) return { status: 'error', code: 'EEMPTY', detail: 'results are required' };
  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);
  const self = ctx.features.get('F089');
  const selfContract = self ? functionContracts(self) : { rows: [], passed: 0 };
  const selfCount = selfContract.rows.length;
  const selfPassed = selfContract.passed == null ? selfCount : selfContract.passed;
  // The executed list skips F089 (it writes its own row), so the header adds
  // that row back to keep the totals equal to the full catalogue.
  const functionTotal = (Number(args.functions && args.functions.total) || results.reduce((sum, r) => sum + (r.functions ? r.functions.total : 0), 0)) + selfCount;
  const functionPassed = (Number(args.functions && args.functions.passed) || results.reduce((sum, r) => sum + (r.functions ? r.functions.passed : 0), 0)) + selfPassed;
  const generatedAt = args.generatedAt || new Date().toISOString();
  const file = path.join(ctx.root, 'CHECKLIST.md');
  const lines = [
    '# CHECKLIST.md',
    '',
    `Generated: ${generatedAt}`,
    `Sweep: ${passed + (failed.length ? 0 : 1)}/${results.length + 1} features passed · ${failed.length} failed (F089 writes its own row)`,
    `Functions: ${functionPassed}/${functionTotal} passed · ${functionTotal - functionPassed} failed`,
    '',
    '| ID | Feature | Functions | Result | Evidence |',
    '|---|---|---|---|---|',
    ...results.map((r) => `| ${r.id} | ${r.name} | ${r.functions ? `${r.functions.passed}/${r.functions.total}` : '—'} | ${r.ok ? '✓' : '✗'} | ${String(r.detail || r.error || '').replace(/\|/g, '\\|').slice(0, 160)} |`),
    `| F089 | End-to-end sweep | ${selfPassed}/${selfCount} | ${failed.length ? '✗' : '✓'} | full sweep executed in ${args.durationMs || 0}ms |`,
    '',
    '## Failures',
    '',
    failed.length ? failed.map((r) => `- ${r.id} ${r.name}: ${r.error || 'failed'}`).join('\n') : 'None. Every feature self-test passed.',
    '',
  ];
  fs.writeFileSync(file, lines.join('\n'));
  ctx.emit('checklist:written', { file, passed, failed: failed.length });
  return { status: 'ok', file, passed, failed: failed.length, total: results.length, clean: failed.length === 0, bytes: Buffer.byteLength(lines.join('\n')) };
}

async function sweep(ctx, args = {}) {
  const run = await runAllTests(ctx, args);
  if (args.write !== false) {
    run.checklist = writeChecklist(ctx, { results: run.results, functions: run.functions, durationMs: run.durationMs, generatedAt: run.startedAt });
  }
  return run;
}

function readChecklist(ctx) {
  const file = path.join(ctx.root, 'CHECKLIST.md');
  if (!fs.existsSync(file)) return { status: 'error', code: 'ENOENT', detail: 'CHECKLIST.md has not been written' };
  const text = fs.readFileSync(file, 'utf8');
  return {
    status: 'ok',
    file,
    bytes: Buffer.byteLength(text),
    ticks: (text.match(/✓/g) || []).length,
    crosses: (text.match(/✗/g) || []).length,
    text,
  };
}

module.exports = {
  id: 'F089',
  name: 'End-to-end sweep',
  part: 3,
  description: 'Runs every feature self-test, writes CHECKLIST.md with ticks/crosses and lists any failures.',
  functions: ['runAllTests', 'writeChecklist'],
  actions: { runAllTests, writeChecklist, sweep, readChecklist },
  async selftest(ctx) {
    const skip = new Set(['F089']);
    const expected = [...ctx.features.values()].filter((feature) => !skip.has(feature.id)).length;
    const run = await runAllTests(ctx, { skip: ['F089'], timeoutMs: 15000 });
    const checklist = writeChecklist(ctx, { results: run.results, functions: run.functions, durationMs: run.durationMs, generatedAt: run.startedAt });
    const read = readChecklist(ctx);
    return {
      ok: run.ok
        && run.total === expected
        && expected > 0
        && run.functions.total > 0
        && run.functions.failed === 0
        && checklist.clean
        && fs.existsSync(checklist.file)
        && read.crosses === 0
        && read.ticks >= run.total,
      detail: `ran=${run.total}/${expected} passed=${run.passed} failed=${run.failed} functions=${run.functions.passed}/${run.functions.total} duration=${run.durationMs}ms checklistTicks=${read.ticks} crosses=${read.crosses}`,
    };
  },
};