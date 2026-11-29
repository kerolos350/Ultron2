'use strict';
// F033 Diagnostics tool: run the configured checker and normalise problems.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { walk } = require('../core/util');

function checkJavaScript(file) {
  const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (res.status === 0) return [];
  const lines = (res.stderr || '').split('\n').filter(Boolean);
  const location = lines.find((l) => /:\d+$/.test(l.trim()));
  let line = 0;
  let column = 0;
  if (location) {
    const m = /:(\d+)$/.exec(location.trim());
    if (m) line = Number(m[1]);
  }
  return [{ file: path.relative(process.cwd(), file), line, column, severity: 'error', message: lines.find((l) => l.includes('Error')) || lines[0] || 'syntax error' }];
}

function checkJson(file) {
  try {
    JSON.parse(fs.readFileSync(file, 'utf8'));
    return [];
  } catch (error) {
    return [{ file, line: 0, column: 0, severity: 'error', message: error.message }];
  }
}

function toolDiagnostics(ctx, args = {}) {
  const target = ctx.sandbox.resolve(args.path || '.');
  if (!fs.existsSync(target)) return { status: 'error', code: 'ENOENT', detail: `Not found: ${target}` };
  const stat = fs.statSync(target);
  const files = stat.isFile()
    ? [target]
    : walk(target, { maxFiles: Number(args.maxFiles || 2000) })
        .map((f) => f.path)
        .filter((f) => !args.glob || new RegExp(args.glob.replace(/\*/g, '.*')).test(f));
  const problems = [];
  for (const file of files) {
    if (file.endsWith('.js')) problems.push(...checkJavaScript(file));
    else if (file.endsWith('.json') && args.json !== false) problems.push(...checkJson(file));
  }
  if (args.checker) {
    const res = spawnSync(args.checker, args.checkerArgs || [target], { cwd: ctx.root, encoding: 'utf8' });
    if (res.status !== 0) {
      for (const line of (res.stdout + '\n' + res.stderr).split('\n').filter(Boolean)) {
        const m = /^(.+?):(\d+):(\d+)[:\s]+(.+)$/.exec(line);
        problems.push(m ? { file: m[1], line: Number(m[2]), column: Number(m[3]), severity: 'error', message: m[4] } : { file: target, line: 0, column: 0, severity: 'error', message: line });
      }
    }
  }
  ctx.emit('diagnostics:done', { files: files.length, problems: problems.length });
  return { status: 'ok', filesChecked: files.length, problems, count: problems.length, clean: problems.length === 0 };
}

module.exports = {
  id: 'F033',
  name: 'Diagnostics tool',
  part: 1,
  description: 'Syntax/JSON checking and configurable external checker with normalised problem output.',
  functions: ['toolDiagnostics'],
  actions: { toolDiagnostics },
  async selftest(ctx) {
    const good = toolDiagnostics(ctx, { path: 'js/features/f001-agent-loop.js' });
    const badFile = ctx.sandbox.resolve('.ultron-test/broken.js');
    fs.mkdirSync(path.dirname(badFile), { recursive: true });
    fs.writeFileSync(badFile, 'function broken( {\n');
    const bad = toolDiagnostics(ctx, { path: '.ultron-test/broken.js' });
    fs.rmSync(ctx.sandbox.resolve('.ultron-test'), { recursive: true, force: true });
    return { ok: good.clean === true && bad.count === 1 && bad.problems[0].severity === 'error', detail: `good=${good.count} bad=${bad.count} "${bad.problems[0].message.slice(0, 40)}"` };
  },
};