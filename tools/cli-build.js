#!/usr/bin/env node
'use strict';
/* Builds standalone Ultron CLI executables with @yao-pkg/pkg.
 *
 * The build runs in a staging copy of the runtime files (not the repository
 * root), so pkg never scans devDependencies such as Electron. Each target is
 * built separately and renamed to a predictable artifact name:
 *
 *   node24-linux-x64    -> ultron-linux-x64
 *   node24-win-x64      -> ultron-win-x64.exe
 *   node24-macos-arm64  -> ultron-macos-arm64
 *
 * Usage:
 *   node tools/cli-build.js [--targets node24-linux-x64,node24-win-x64]
 *                           [--out release-cli] [--keep]
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const pkgConfig = require(path.join(ROOT, 'package.json'));

function valueOf(flag, fallback) {
  const index = process.argv.indexOf(flag);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const targets = String(valueOf('--targets', (pkgConfig.pkg && pkgConfig.pkg.targets || ['node24-linux-x64']).join(',')))
  .split(',')
  .map((target) => target.trim())
  .filter(Boolean);
const outDir = path.resolve(valueOf('--out', path.join(ROOT, 'release-cli')));
const keep = process.argv.includes('--keep');
const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'ultron-cli-'));
const tmpOut = path.join(stage, '.out');

function copy(entry) {
  const from = path.join(ROOT, entry);
  if (!fs.existsSync(from)) throw new Error(`Missing required path: ${entry}`);
  fs.cpSync(from, path.join(stage, entry), { recursive: true });
}

function artifactName(target) {
  const [, platform, arch] = target.split('-');
  return `ultron-${platform}-${arch}${platform === 'win' ? '.exe' : ''}`;
}

function pkgBinary() {
  const local = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'pkg.cmd' : 'pkg');
  return fs.existsSync(local) ? local : null;
}

function buildOne(target) {
  fs.rmSync(tmpOut, { recursive: true, force: true });
  fs.mkdirSync(tmpOut, { recursive: true });
  const binary = pkgBinary();
  const command = binary || (process.platform === 'win32' ? 'npx.cmd' : 'npx');
  const args = binary
    ? ['.', '--targets', target, '--out-path', tmpOut]
    : ['pkg', '.', '--targets', target, '--out-path', tmpOut];
  // On Windows, npm exposes pkg as a .cmd shim; it must be launched through
  // cmd.exe rather than as a native executable.
  const result = spawnSync(command, args, {
    cwd: stage,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) throw new Error(`pkg failed for ${target} (exit ${result.status})`);

  const produced = fs.readdirSync(tmpOut).filter((name) => !name.endsWith('.map'));
  if (produced.length !== 1) throw new Error(`Expected one binary for ${target}, found: ${produced.join(', ') || 'none'}`);
  const destination = path.join(outDir, artifactName(target));
  fs.copyFileSync(path.join(tmpOut, produced[0]), destination);
  if (!target.includes('-win-')) fs.chmodSync(destination, 0o755);
  const size = (fs.statSync(destination).size / 1024 / 1024).toFixed(1);
  console.log(`  ${path.relative(ROOT, destination)}  ${size} MB`);
}

function main() {
  console.log(`CLI ${pkgConfig.version} — targets: ${targets.join(', ')}`);
  fs.mkdirSync(outDir, { recursive: true });

  // Only runtime files. devDependencies, build config and Electron's main
  // process are deliberately absent from the staging package.
  for (const entry of ['bin', 'js', 'assets', 'css', 'lang', 'index.html', 'tools/fixtures']) copy(entry);
  const manifest = {
    name: pkgConfig.name,
    productName: pkgConfig.productName,
    version: pkgConfig.version,
    description: pkgConfig.description,
    license: pkgConfig.license,
    bin: pkgConfig.bin,
    engines: pkgConfig.engines,
    pkg: pkgConfig.pkg,
  };
  fs.writeFileSync(path.join(stage, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  for (const target of targets) buildOne(target);
}

try {
  main();
} finally {
  if (keep) console.log(`staging directory kept: ${stage}`);
  else fs.rmSync(stage, { recursive: true, force: true });
}