'use strict';
// F084 Name and icon: Ultron branding, own SVG mark, no Anthropic/Claude identity.
const fs = require('fs');
const path = require('path');

const FORBIDDEN = ['anthropic', 'claude.ai', 'claude code', 'claude-code'];

function brand(ctx) {
  const pkgPath = path.join(ctx.root, 'package.json');
  let pkg = {};
  try { pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')); } catch {}
  const iconPath = path.join(ctx.root, 'assets', 'Ultron.svg');
  const iconExists = fs.existsSync(iconPath);
  const iconText = iconExists ? fs.readFileSync(iconPath, 'utf8') : '';
  const iconValid = iconExists && /<svg[\s>]/i.test(iconText);

  let title = '';
  const indexPath = path.join(ctx.root, 'index.html');
  if (fs.existsSync(indexPath)) {
    const html = fs.readFileSync(indexPath, 'utf8');
    const match = /<title>([^<]*)<\/title>/i.exec(html);
    title = match ? match[1].trim() : '';
  }

  const identity = `${pkg.name || ''} ${pkg.productName || ''} ${title} ${iconText}`.toLowerCase();
  const violations = FORBIDDEN.filter((word) => identity.includes(word));

  return {
    status: 'ok',
    name: 'Ultron',
    productName: pkg.productName || 'Ultron',
    version: pkg.version || ctx.version,
    icon: iconPath,
    iconExists,
    iconValid,
    iconBytes: iconExists ? Buffer.byteLength(iconText) : 0,
    title,
    identityClean: violations.length === 0,
    violations,
    tagline: 'An agentic coding desktop for your own keys.',
    links: {
      gemini: 'https://aistudio.google.com/apikey',
      openrouter: 'https://openrouter.ai/keys',
      nvidia: 'https://build.nvidia.com',
    },
  };
}

function verifyBrand(ctx) {
  const info = brand(ctx);
  const checks = [
    { name: 'product name is Ultron', ok: info.productName === 'Ultron' },
    { name: 'window title is Ultron', ok: /ultron/i.test(info.title || '') },
    { name: 'icon exists', ok: info.iconExists },
    { name: 'icon is SVG', ok: info.iconValid },
    { name: 'no Anthropic or Claude branding', ok: info.identityClean },
  ];
  return { status: 'ok', ok: checks.every((c) => c.ok), checks, ...info };
}

function iconDataUrl(ctx) {
  const info = brand(ctx);
  if (!info.iconExists) return { status: 'error', code: 'ENOENT', detail: 'Icon missing' };
  const text = fs.readFileSync(info.icon, 'utf8');
  return { status: 'ok', dataUrl: `data:image/svg+xml;base64,${Buffer.from(text).toString('base64')}`, bytes: Buffer.byteLength(text) };
}

module.exports = {
  id: 'F084',
  name: 'Name and icon',
  part: 3,
  description: 'Ultron product identity with its own SVG icon and a guard against Anthropic/Claude marks.',
  functions: ['brand'],
  actions: { brand, verifyBrand, iconDataUrl, FORBIDDEN },
  async selftest(ctx) {
    const info = verifyBrand(ctx);
    const icon = iconDataUrl(ctx);
    return {
      ok: info.ok && info.iconExists && info.iconValid && info.productName === 'Ultron' && info.identityClean && icon.status === 'ok' && icon.dataUrl.startsWith('data:image/svg+xml'),
      detail: `name=${info.productName} icon=${info.iconBytes}b clean=${info.identityClean} title="${info.title}" checks=${info.checks.filter((c) => c.ok).length}/${info.checks.length}`,
    };
  },
};