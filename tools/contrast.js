'use strict';
/* Ultron — colour contrast audit for the Appearance palette.
 *
 * Checks each skin's text/background pairs against the WCAG 4.5:1 rule
 * (normal text) and 3:1 (large text / non-text UI), then summarises the
 * 60:30:10 surface distribution used by the shell.
 *
 * Run: node tools/contrast.js
 */
const appearance = require('../js/ui/appearance.js');

function parse(color) {
  const value = String(color || '').trim();
  let hex = value.replace('#', '');
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
  }
  const rgb = value.match(/rgba?\(([^)]+)\)/i);
  if (rgb) {
    const parts = rgb[1].split(',').map((n) => parseFloat(n));
    return [parts[0], parts[1], parts[2]];
  }
  return null;
}

function luminance([r, g, b]) {
  const channel = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function ratio(fg, bg) {
  const a = luminance(parse(fg));
  const b = luminance(parse(bg));
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

// Pair [foreground, background, minimum ratio, label].
const TEXT = 4.5;
const UI = 3;

const pairs = (v) => [
  ['--text', '--bg', TEXT, 'Primary text on app background'],
  ['--text-primary', '--bg', TEXT, 'Primary text on app background'],
  ['--text', '--bg-sidebar', TEXT, 'Text on sidebar'],
  ['--text-secondary', '--bg-sidebar', TEXT, 'Secondary text on sidebar'],
  ['--text-muted', '--bg-sidebar', TEXT, 'Muted text on sidebar'],
  ['--text', '--bg-elevated', TEXT, 'Text on elevated surface'],
  ['--text-muted', '--bg-elevated', TEXT, 'Muted text on elevated surface'],
  ['--text', '--bg-panel', TEXT, 'Text on panel'],
  ['--text-muted', '--bg-panel', TEXT, 'Muted text on panel'],
  ['--danger', '--bg', TEXT, 'Danger text'],
  ['--success', '--bg', TEXT, 'Success text'],
  ['--warning', '--bg', TEXT, 'Warning text'],
  ['--accent', '--bg', UI, 'Accent (links, active) on app background'],
];

// Every accent is shared by every skin, so each one has to hold up on the
// lightest and darkest surfaces in the set.
const ACCENT_NAMES = ['terracotta', 'blue', 'violet', 'green', 'amber'];

let failures = 0;
let checks = 0;
const lines = ['', 'Ultron colour contrast audit (WCAG AA)', '='.repeat(52)];

for (const [id, skin] of Object.entries(appearance.SKINS)) {
  // Accent variables live in ACCENTS; varsFor merges them over the skin.
  const v = appearance.varsFor({ skin: id, accent: 'terracotta' });
  lines.push(`\n${skin.label} (${id}) · ${skin.mode}`);
  for (const [fg, bg, min, label] of pairs(v)) {
    checks += 1;
    const r = ratio(v[fg], v[bg]);
    const ok = r >= min;
    if (!ok) failures += 1;
    lines.push(`  ${ok ? 'PASS' : 'FAIL'} ${r.toFixed(2).padStart(5)}:1  (min ${min})  ${label}`);
  }
}

// Shared accents must clear 3:1 against every skin background they sit on.
lines.push('\nShared accent contrast (3:1 on every skin)');
for (const accent of ACCENT_NAMES) {
  const worst = { id: null, ratio: Infinity };
  for (const [id] of Object.entries(appearance.SKINS)) {
    const v = appearance.varsFor({ skin: id, accent });
    const r = ratio(v['--accent'], v['--bg']);
    if (r < worst.ratio) {
      worst.ratio = r;
      worst.id = id;
    }
  }
  checks += 1;
  const ok = worst.ratio >= UI;
  if (!ok) failures += 1;
  lines.push(`  ${ok ? 'PASS' : 'FAIL'} ${worst.ratio.toFixed(2).padStart(5)}:1  (min ${UI})  ${accent} (worst: ${worst.id})`);
}

// 60:30:10 distribution — the neutral base dominates, then a secondary surface,
// then a single accent used sparingly.
lines.push('\nSurface distribution (60:30:10)');
lines.push('  Neutral base (--bg / --bg-main / --bg-sidebar)   ~60%  page, sidebar, chat');
lines.push('  Secondary surfaces (--bg-panel/elevated/composer) ~30%  cards, docks, menus');
lines.push('  Accent (--accent*)                                 ~10%  active/selected, links, one CTA');

lines.push(`\n${checks - failures}/${checks} pairs pass; ${failures} below target.`);
console.log(lines.join('\n'));

if (process.argv.includes('--strict') && failures) process.exitCode = 1;
