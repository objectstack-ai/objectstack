// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The console's primary colour is one blue per theme (objectstack#46788), and
 * the places that repeat it outside the style sheet hold the same value:
 *
 *  - the boot frame's progress bar in `index.html`, painted before the style
 *    sheet arrives, so a drift would show as a colour jump at start-up;
 *  - `theme_color` in `public/manifest.json`, the installed app's title bar;
 *  - the runtime config's default for it, for a deployment that
 *    declares none.
 *
 * Text on the primary, and the primary as text, reach 4.5:1 in both themes.
 * That a deployment's or an app's own colour wins over it is pinned beside the
 * code that applies those (`authBrandPrimary-40330`, `appBrandingLogo-10827`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { contrastRatio, hexToHSL } from '@object-ui/core';
import { getPwaThemeColor } from '@object-ui/app-shell';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (file: string) => fs.readFileSync(path.resolve(HERE, file), 'utf8');
const CSS = read('index.css');
const HTML = read('../index.html');
const MANIFEST = JSON.parse(read('../public/manifest.json')) as { theme_color: string };

/** A theme's declaration of `--name`: the first block of `selector` that has it. */
function token(selector: ':root' | '.dark', name: string): string {
  const at = CSS.search(new RegExp(`^ {2}${selector.replace('.', '\\.')} \\{[^}]*--background:`, 'm'));
  const value = CSS.slice(at).match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1].trim();
  if (at < 0 || !value) throw new Error(`index.css declares no --${name} in ${selector}`);
  return value;
}

function hslToHex(triple: string): string {
  const [h, s, l] = triple.split(/\s+/).map(parseFloat);
  const k = (n: number) => (n + h / 30) % 12;
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const f = (n: number) => l / 100 - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return `#${[f(0), f(8), f(4)].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** `top` at `alpha` over `ground`. */
function tint(top: string, ground: string, alpha: number): string {
  const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2]
    .map((i) => Math.round(channel(top, i) * alpha + channel(ground, i) * (1 - alpha)).toString(16).padStart(2, '0'))
    .join('')}`;
}

const bootBar = (prefix: string) =>
  HTML.match(new RegExp(`^ {6}${prefix}#boot-splash \\.bs-fill \\{[^}]*background: hsl\\(([^)]+)\\)`, 'm'))?.[1];

const THEMES = [
  { selector: ':root', primary: '221 83% 53%', boot: '' },
  { selector: '.dark', primary: '213 94% 68%', boot: ":root\\[data-boot-theme='dark'\\] " },
] as const;

describe('the console primary is one blue per theme (objectstack#46788)', () => {
  it.each(THEMES)('$selector: accent, focus rings, sidebar and boot bar draw $primary', ({ selector, primary, boot }) => {
    for (const name of ['primary', 'ring', 'sidebar-primary', 'sidebar-ring']) {
      expect(token(selector, name), name).toBe(primary);
    }
    expect(bootBar(boot)).toBe(primary);
  });

  it.each(THEMES)('$selector: text on the primary, and the primary as text, reach 4.5:1', ({ selector }) => {
    const hex = (name: string) => hslToHex(token(selector, name));
    expect(contrastRatio(hex('primary-foreground'), hex('primary'))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(hex('sidebar-primary-foreground'), hex('sidebar-primary'))).toBeGreaterThanOrEqual(4.5);
    for (const surface of ['background', 'card', 'popover', 'sidebar']) {
      expect(contrastRatio(hex('primary'), hex(surface)), surface).toBeGreaterThanOrEqual(4.5);
    }
    // The current row of the documentation menu stands on its own tint, always shown.
    const row = Number(read('pages/DocsNav.tsx').match(/'bg-primary\/(\d+) text-primary'/)?.[1]) / 100;
    expect(contrastRatio(hex('primary'), tint(hex('primary'), hex('sidebar'), row))).toBeGreaterThanOrEqual(4.5);
  });

  it('the installed app draws the light theme\'s primary', () => {
    for (const hex of [MANIFEST.theme_color, getPwaThemeColor()]) {
      expect(hexToHSL(hex)).toBe(THEMES[0].primary);
    }
  });
});
