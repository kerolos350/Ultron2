#!/usr/bin/env node
'use strict';
/* WCAG contrast audit for the system-tray icons.

 * The tray sits on taskbars that can be light or dark, so each icon ships with a
 * solid plate: `UltronTrayOnDark.png` (light plate, for dark panels) and
 * `UltronTrayOnLight.png` (dark plate, for light panels). This checks two things:
 *   1. the plate (the icon's outer boundary) against representative panel
 *      backgrounds — 3:1, the WCAG non-text/UI-component threshold; and
 *   2. the mark itself: the contrast between the light and dark ink inside the
 *      logo box, so the symbol stays legible on the plate.
 * Pixels are read with ImageMagick (`magick ... rgba:-`), so there is no npm
 * dependency. Usage: node tools/tray-contrast.js [--strict]
 */
const path = require('path');
const { execFileSync } = require('child_process');

const ASSETS = path.join(__dirname, '..', 'assets');
const TARGET = 3;
const INSET = 12;
function channel(v) {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function luminance(r, g, b) {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a, b) {
  const l1 = luminance(...a);
  const l2 = luminance(...b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function hex(rgb) {
  return '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}

function readPng(file) {
  const full = path.join(ASSETS, file);
  const [width, height] = execFileSync('magick', ['identify', '-format', '%w %h', full], { encoding: 'utf8' }).trim().split(/\s+/).map(Number);
  const data = execFileSync('magick', [full, '-depth', '8', 'rgba:-'], { maxBuffer: 64 * 1024 * 1024 });
  return { width, height, data };
}

function pixel(png, x, y) {
  const i = (y * png.width + x) * 4;
  return [png.data[i], png.data[i + 1], png.data[i + 2], png.data[i + 3]];
}

function plateColor(png) {
  // Sample the top edge, inside the rounded rect and clear of the centred logo.
  return pixel(png, Math.floor(png.width / 2), 4).slice(0, 3);
}

function mean(list) {
  if (!list.length) return [0, 0, 0];
  const sum = list.reduce((acc, rgb) => [acc[0] + rgb[0], acc[1] + rgb[1], acc[2] + rgb[2]], [0, 0, 0]);
  return sum.map((v) => v / list.length);
}

/* Average the light and dark ink inside the logo box so we can score how well the
 * symbol reads, independent of which plate colour sits around it. */
function logoInk(png) {
  const light = [];
  const dark = [];
  let ink = 0;
  for (let y = INSET; y < png.height - INSET; y += 1) {
    for (let x = INSET; x < png.width - INSET; x += 1) {
      const [r, g, b, a] = pixel(png, x, y);
      if (a < 200) continue;
      ink += 1;
      (luminance(r, g, b) > 0.45 ? light : dark).push([r, g, b]);
    }
  }
  return { paper: mean(light), ink: mean(dark), light: light.length, dark: dark.length, total: ink };
}

function audit(file, panelBackgrounds) {
  const png = readPng(file);
  const plate = plateColor(png);
  const panelChecks = panelBackgrounds.map((bg) => ({ against: hex(bg), ratio: contrast(plate, bg) }));
  const mark = logoInk(png);
  return {
    file,
    plate: hex(plate),
    panelChecks,
    markRatio: contrast(mark.paper, mark.ink),
    mark: { paper: hex(mark.paper), ink: hex(mark.ink), pixels: mark.total },
  };
}

function main() {
  const icons = [
    audit('UltronTrayOnDark.png', [[24, 24, 26], [30, 30, 32], [40, 40, 44]]),
    audit('UltronTrayOnLight.png', [[242, 242, 244], [250, 250, 250], [230, 230, 232]]),
  ];
  let failed = 0;
  for (const icon of icons) {
    console.log(`\n${icon.file}   plate ${icon.plate}`);
    for (const check of icon.panelChecks) {
      const ok = check.ratio >= TARGET;
      if (!ok) failed += 1;
      console.log(`  plate vs panel ${check.against}   ${check.ratio.toFixed(2)}:1   ${ok ? 'ok' : 'LOW'}`);
    }
    const ok = icon.markRatio >= TARGET;
    if (!ok) failed += 1;
    console.log(`  mark ${icon.mark.ink} on ${icon.mark.paper} (${icon.mark.pixels}px)   ${icon.markRatio.toFixed(2)}:1   ${ok ? 'ok' : 'LOW'}`);
  }
  console.log(`\n${failed === 0 ? 'pass' : `${failed} below target`}: tray icons clear the ${TARGET}:1 UI threshold in both modes.`);
  if (failed) process.exitCode = 1;
  if (process.argv.includes('--strict') && failed) process.exit(1);
}

main();
