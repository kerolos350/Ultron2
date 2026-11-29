'use strict';
// F083 Self-check harness: drive every feature self-test and check every exported function.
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

async function selfCheck(ctx, args = {}) {
  const startedAt = Date.now();
  const skip = new Set(args.skip || []);
  const only = Array.isArray(args.only) && args.only.length ? new Set(args.only.map((id) => String(id).toUpperCase())) : null;
  const timeoutMs = Number(args.timeoutMs || 15000);
  const features = [...ctx.features.values()]
    .filter((f) => !skip.has(f.id))
    .filter((f) => (only ? only.has(f.id) : true))
    .sort((a, b) => a.id.localeCompare(b.id));

  /* The self-tests read the application's own tree (SPEC.md, js/, css/, the
   * desktop entry). A check started from the UI must therefore run there too,
   * not in whatever project folder the user has open — otherwise every
   * file-dependent test fails. The previous workspace comes back afterwards. */
  const previousRoot = ctx.root;
  const appRoot = ctx.appRoot;
  let moved = false;
  if (appRoot && String(previousRoot) !== String(appRoot) && typeof ctx.setWorkspace === 'function') {
    try {
      ctx.setWorkspace(appRoot);
      moved = true;
    } catch {}
  }

  const results = [];
  const checkedRoot = moved ? appRoot : previousRoot;
  try {
    for (const feature of features) {
      /* The harness cannot meaningfully run its own self-test (that call would
       * recurse), but its exported functions still have to satisfy the same
       * manifest contract as every other module. */
      const contracts = functionContracts(feature);
      const record = {
        id: feature.id,
        name: feature.name,
        ok: false,
        ms: 0,
        detail: '',
        error: null,
        skipped: feature.id === 'F083',
        functions: {
          total: contracts.rows.length,
          passed: contracts.passed,
          failed: contracts.rows.length - contracts.passed,
          declared: contracts.declared,
          helpers: contracts.helpers,
        },
      };
      const featureStarted = Date.now();
      try {
        if (feature.id === 'F083') {
          record.detail = `skipped self-test (harness) · functions ${contracts.passed}/${contracts.rows.length}`;
        } else {
          if (typeof feature.selftest !== 'function') throw new Error('no selftest');
          const out = await withTimeout(feature.selftest(ctx), timeoutMs, feature.id);
          record.ok = Boolean(out && out.ok) && contracts.passed === contracts.rows.length;
          record.detail = `${(out && out.detail) || ''} · functions ${contracts.passed}/${contracts.rows.length}`;
          if (!out || !out.ok) record.error = 'selftest returned ok=false';
          else if (contracts.passed !== contracts.rows.length) record.error = contracts.rows.find((row) => !row.ok).detail;
        }
        if (feature.id === 'F083') record.ok = contracts.passed === contracts.rows.length;
        if (!record.ok && !record.error) record.error = 'feature did not pass';
      } catch (error) {
        record.error = error.message;
      }
      record.ms = Date.now() - featureStarted;
      results.push(record);
    }
  } finally {
    if (moved) {
      try {
        ctx.setWorkspace(previousRoot);
      } catch {}
    }
  }

  const functionResults = results.flatMap((record) => functionContracts(ctx.features.get(record.id)).rows);
  const functionsPassed = functionResults.filter((row) => row.ok).length;
  const functionFailures = functionResults.filter((row) => !row.ok);
  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);
  const durationMs = Date.now() - startedAt;
  const memory = process.memoryUsage();
  const report = {
    generatedAt: new Date().toISOString(),
    startedAt: new Date(startedAt).toISOString(),
    durationMs,
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    root: checkedRoot,
    total: results.length,
    passed,
    failed: failed.length,
    zeroErrors: failed.length === 0 && functionFailures.length === 0,
    functions: {
      total: functionResults.length,
      passed: functionsPassed,
      failed: functionFailures.length,
      declared: functionResults.filter((row) => row.declared).length,
      helpers: functionResults.filter((row) => row.helper).length,
      zeroErrors: functionFailures.length === 0,
    },
    memory: { rss: memory.rss, heapUsed: memory.heapUsed, heapTotal: memory.heapTotal, external: memory.external },
    results,
    functionResults,
  };

  /* `dir` lets a nested run (F089 sweeping the harness's own self-test) keep its
   * small report in its own folder instead of overwriting the real one. */
  const dir = args.dir ? path.resolve(checkedRoot, String(args.dir)) : path.join(checkedRoot, 'checks', 'selfcheck');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(dir, 'errors.json'), JSON.stringify(failed, null, 2));
  fs.writeFileSync(path.join(dir, 'functions.json'), JSON.stringify({
    total: report.functions.total,
    passed: report.functions.passed,
    failed: report.functions.failed,
    declared: report.functions.declared,
    helpers: report.functions.helpers,
    failures: functionFailures,
    rows: functionResults,
  }, null, 2));
  fs.writeFileSync(path.join(dir, 'timing.json'), JSON.stringify({ durationMs, perFeature: results.map((r) => ({ id: r.id, ms: r.ms })) }, null, 2));
  fs.writeFileSync(path.join(dir, 'memory.json'), JSON.stringify({ ...report.memory, measuredAt: report.generatedAt }, null, 2));

  let screenshot = null;
  if (args.screenshotBase64) {
    screenshot = path.join(dir, 'screenshot.png');
    fs.writeFileSync(screenshot, Buffer.from(String(args.screenshotBase64), 'base64'));
  } else {
    screenshot = path.join(dir, 'screenshot.json');
    fs.writeFileSync(screenshot, JSON.stringify({ available: false, reason: 'Screenshot capture requires the Electron renderer; run npm run selfcheck from the desktop app.' }, null, 2));
  }

  ctx.emit('selfcheck:done', {
    passed,
    total: results.length,
    failed: failed.length,
    durationMs,
    functionsPassed,
    functionsTotal: functionResults.length,
    functionsFailed: functionFailures.length,
  });
  return {
    status: failed.length || functionFailures.length ? 'failed' : 'ok',
    ok: failed.length === 0 && functionFailures.length === 0,
    ...report,
    artifacts: {
      dir,
      report: path.join(dir, 'report.json'),
      errors: path.join(dir, 'errors.json'),
      functions: path.join(dir, 'functions.json'),
      timing: path.join(dir, 'timing.json'),
      memory: path.join(dir, 'memory.json'),
      screenshot,
    },
  };
}

module.exports = {
  id: 'F083',
  name: 'Self-check harness',
  part: 3,
  description: 'Runs every feature self-test and checks every exported function, writing report/errors/functions/timing/memory/screenshot evidence under checks/.',
  functions: ['selfCheck'],
  actions: { selfCheck },
  async selftest(ctx) {
    const result = await selfCheck(ctx, { only: ['F001', 'F014', 'F055', 'F070', 'F082'], timeoutMs: 8000, dir: 'checks/selfcheck-selftest' });
    const files = Object.values(result.artifacts);
    const exists = files.every((file) => fs.existsSync(file));
    const report = JSON.parse(fs.readFileSync(result.artifacts.report, 'utf8'));
    const errors = JSON.parse(fs.readFileSync(result.artifacts.errors, 'utf8'));
    const functionReport = JSON.parse(fs.readFileSync(result.artifacts.functions, 'utf8'));
    return {
      ok: result.ok
        && result.total === 5
        && report.passed === 5
        && Array.isArray(errors) && errors.length === 0
        && functionReport.total > 0
        && functionReport.passed === functionReport.total
        && report.functions.failed === 0
        && functionReport.rows.every((row) => row.id.startsWith(row.feature + '.'))
        && exists
        && typeof report.durationMs === 'number'
        && report.memory.rss > 0,
      detail: `ran=${result.total} passed=${result.passed} failed=${result.failed} functions=${functionReport.passed}/${functionReport.total} duration=${result.durationMs}ms artifacts=${files.length}`,
    };
  },
};
