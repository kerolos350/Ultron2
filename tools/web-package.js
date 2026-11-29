#!/usr/bin/env node
'use strict';
/* Packages the browser build ("website version") as deployable archives.
 *
 * The output is the desktop shell plus web/server.js — the same files the
 * Electron app uses, so the site is not a reimplementation. Node is the only
 * runtime requirement (the project has no production dependencies).
 *
 * Usage:
 *   node tools/web-package.js [output-directory]   default: release-web/
 *
 * Produces, for version <v>:
 *   release-web/ultron-web-<v>.tar.gz
 *   release-web/ultron-web-<v>.zip
 *   release-web/SHA256SUMS
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'release-web'));
const pkg = require(path.join(ROOT, 'package.json'));
const NAME = `ultron-web-${pkg.version}`;
const STAGE = path.join(OUT, NAME);

const INCLUDE = ['index.html', 'package.json', 'css', 'assets', 'js', 'web', 'lang'];

function copy(entry) {
  const from = path.join(ROOT, entry);
  const to = path.join(STAGE, entry);
  if (!fs.existsSync(from)) throw new Error(`Missing required path: ${entry}`);
  fs.cpSync(from, to, { recursive: true });
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function main() {
  fs.rmSync(STAGE, { recursive: true, force: true });
  fs.mkdirSync(STAGE, { recursive: true });
  for (const entry of INCLUDE) copy(entry);

  // web/README.md becomes the deployment guide shipped with the site.
  const tarball = path.join(OUT, `${NAME}.tar.gz`);
  const zip = path.join(OUT, `${NAME}.zip`);
  fs.rmSync(tarball, { force: true });
  fs.rmSync(zip, { force: true });
  execFileSync('tar', ['-czf', tarball, '-C', OUT, NAME], { stdio: 'inherit' });
  execFileSync('zip', ['-qry', zip, NAME], { cwd: OUT, stdio: 'inherit' });

  const sums = [tarball, zip]
    .map((file) => `${sha256(file)}  ${path.basename(file)}`)
    .join('\n');
  fs.writeFileSync(path.join(OUT, 'SHA256SUMS'), `${sums}\n`);

  const size = (file) => `${(fs.statSync(file).size / 1024 / 1024).toFixed(1)} MB`;
  console.log(`Website version ${pkg.version}`);
  console.log(`  ${path.relative(ROOT, tarball)}  ${size(tarball)}`);
  console.log(`  ${path.relative(ROOT, zip)}  ${size(zip)}`);
  console.log(`  ${path.relative(ROOT, path.join(OUT, 'SHA256SUMS'))}`);
  console.log('');
  console.log('Run it with:');
  console.log(`  tar -xzf ${path.basename(tarball)} && cd ${NAME}`);
  console.log('  ULTRON_WEB_PASSWORD=... node web/server.js --host 0.0.0.0 --allow-remote');
}

main();