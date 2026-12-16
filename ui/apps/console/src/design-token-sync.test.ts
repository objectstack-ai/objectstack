/**
 * One design-token set in three places (objectstack-ai/objectstack#41432).
 *
 * The console sheet (`index.css`), the component library's sheet
 * (`packages/components/src/index.css`) and the SDUI token table page metadata
 * is checked against (`SDUI_DESIGN_TOKENS` in `@objectstack/lint`) each spell
 * the design tokens out. Nothing derives one from another, so each is held to
 * the others here:
 *
 *  - every token the table offers is declared by both sheets, so a token page
 *    metadata is allowed to write always resolves;
 *  - every status, status-pair and type-scale token either sheet declares is in
 *    the table, and has the same value in both sheets, per theme;
 *  - the values are the ruled ones (topic #41429): the type scale
 *    30 / 24 / 16 / 14 / 12 / 11 px with its line heights, and the five light
 *    status pairs; the 10px step is a framework-only Tailwind class
 *    (`text-3xs`) and no table token reaches it; and the two prose line
 *    heights (maintainer's ruling on #41465: 14 / 22 and 12 / 18 for text that
 *    wraps, the seven sizes unchanged), as `leading-sm-prose` /
 *    `leading-xs-prose` classes and `line-height-sm-prose` /
 *    `line-height-xs-prose` table tokens;
 *  - every status pair's text clears 4.5:1 on its own background and on the
 *    page and card surfaces, in both themes;
 *  - the scale rule's two tables in `@objectstack/lint` (#41438) are the
 *    sheets' values: `SDUI_FONT_SIZE_SCALE` the `--font-size-*` steps, and
 *    `SDUI_STATUS_HEX` every status-pair colour as hex, light and dark.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compile } from 'tailwindcss';
import { SDUI_DESIGN_TOKENS, SDUI_FONT_SIZE_SCALE, SDUI_STATUS_HEX } from '@objectstack/lint';
import { stripComments as strip } from '../../../scripts/js-comment-mask.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHEETS = {
  console: path.resolve(HERE, 'index.css'),
  library: path.resolve(HERE, '../../../packages/components/src/index.css'),
} as const;
type Sheet = keyof typeof SHEETS;
const CSS: Record<Sheet, string> = {
  console: strip(fs.readFileSync(SHEETS.console, 'utf8')),
  library: strip(fs.readFileSync(SHEETS.library, 'utf8')),
};

/** Every top-level-or-nested block whose selector is exactly `selector`, concatenated. */
function blocks(css: string, selector: string): string {
  const out: string[] = [];
  const re = new RegExp(`(^|[\\s{}])${selector.replace(/[.*:@]/g, '\\$&')}\\s*\\{`, 'g');
  for (const m of css.matchAll(re)) {
    const open = m.index! + m[0].length;
    let depth = 1;
    let i = open;
    while (depth > 0 && i < css.length) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') depth--;
      i++;
    }
    out.push(css.slice(open, i - 1));
  }
  return out.join('\n');
}

/** `name -> value` (name without the leading `--`) for every custom property in `block`. */
function declarations(block: string): Map<string, string> {
  return new Map(
    [...block.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].replace(/\s+/g, ' ').trim()]),
  );
}

const vars = (sheet: Sheet, selector: string) => declarations(blocks(CSS[sheet], selector));

const TONES = ['neutral', 'info', 'success', 'warning', 'danger'] as const;

/** The families this table and both sheets must agree on, name by name. */
const SHARED_FAMILY = /^(font-size-|line-height-)|^(neutral|info|success|warning|danger)-subtle(-foreground)?$|^(info|success|warning)(-foreground)?$/;

/** Ruled type scale (topic #41429): px size and px line height per step. */
const TYPE_SCALE: Record<string, [number, number]> = {
  '3xl': [30, 36],
  '2xl': [24, 32],
  base: [16, 24],
  sm: [14, 20],
  xs: [12, 16],
  '2xs': [11, 14],
};

/**
 * Ruled prose line heights (#41465): the px line height multi-line text at a
 * step takes. Only the 14px and 12px steps carry one.
 */
const PROSE_LEADING: Record<string, [number, number]> = {
  sm: [14, 22],
  xs: [12, 18],
};

/** Ruled light status pairs (topic #41429): background, text. */
const LIGHT_PAIRS: Record<(typeof TONES)[number], [string, string]> = {
  neutral: ['#e5e5ec', '#475569'],
  success: ['#dcfce7', '#166534'],
  warning: ['#fef3c7', '#92400e'],
  danger: ['#fee2e2', '#b91c1c'],
  info: ['#dbeafe', '#1d4ed8'],
};

const px = (rem: string | undefined) => {
  const m = rem?.match(/^([\d.]+)rem$/);
  return m ? Number(m[1]) * 16 : NaN;
};

function hslToRgb(triple: string): [number, number, number] {
  const [h, s, l] = triple.split(/\s+/).map((p) => parseFloat(p));
  const sat = s / 100;
  const lig = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sat * Math.min(lig, 1 - lig);
  const f = (n: number) => lig - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

const hexToRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

function contrast(a: string, b: string): number {
  const lum = (rgb: number[]) => {
    const [r, g, bl] = rgb.map((c) => {
      const v = c / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(hslToRgb(a)), lum(hslToRgb(b))].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const TABLE = new Set(SDUI_DESIGN_TOKENS);
const SHEET_NAMES = Object.keys(SHEETS) as Sheet[];

describe('the SDUI token table and both theme sheets agree (#41432)', () => {
  it.each(SHEET_NAMES)('every token the table offers is declared in the %s sheet', (sheet) => {
    const declared = new Set([...vars(sheet, ':root').keys(), ...vars(sheet, '@theme').keys()]);
    const missing = SDUI_DESIGN_TOKENS.filter((t) => !declared.has(t));
    expect(missing, `${sheet} sheet lacks these SDUI tokens`).toEqual([]);
  });

  it.each(SHEET_NAMES)('every status and type-scale token in the %s sheet is in the table', (sheet) => {
    const declared = [...vars(sheet, ':root').keys(), ...vars(sheet, '.dark').keys()].filter((n) => SHARED_FAMILY.test(n));
    expect(declared.length).toBeGreaterThan(0);
    expect(declared.filter((n) => !TABLE.has(n)), `${sheet} tokens missing from SDUI_DESIGN_TOKENS`).toEqual([]);
  });

  it.each([':root', '.dark'])('the status and type-scale tokens are equal in both sheets in %s', (selector) => {
    const pick = (sheet: Sheet) =>
      Object.fromEntries([...vars(sheet, selector)].filter(([n]) => SHARED_FAMILY.test(n)).sort());
    expect(pick('console')).toEqual(pick('library'));
  });

  it.each(SHEET_NAMES)('the %s @theme maps every status colour and the 2xs / 3xs steps', (sheet) => {
    const theme = vars(sheet, '@theme');
    for (const tone of TONES) {
      expect(theme.get(`color-${tone}-subtle`)).toBe(`hsl(var(--${tone}-subtle))`);
      expect(theme.get(`color-${tone}-subtle-foreground`)).toBe(`hsl(var(--${tone}-subtle-foreground))`);
    }
    for (const fill of ['info', 'success', 'warning']) {
      expect(theme.get(`color-${fill}`)).toBe(`hsl(var(--${fill}))`);
      expect(theme.get(`color-${fill}-foreground`)).toBe(`hsl(var(--${fill}-foreground))`);
    }
    expect(theme.get('text-2xs')).toBe('0.6875rem');
    expect(theme.get('text-2xs--line-height')).toBe('calc(0.875 / 0.6875)');
    expect(theme.get('text-3xs')).toBe('0.625rem');
    expect(theme.get('text-3xs--line-height')).toBe('calc(0.875 / 0.625)');
    for (const [step, [, leading]] of Object.entries(PROSE_LEADING)) {
      expect(px(theme.get(`leading-${step}-prose`)), `${sheet} leading-${step}-prose`).toBe(leading);
    }
  });
});

describe('the ruled values (topic #41429)', () => {
  it('the type-scale tokens are 30 / 24 / 16 / 14 / 12 / 11 px with line heights 36 / 32 / 24 / 20 / 16 / 14', () => {
    const root = vars('console', ':root');
    for (const [step, [size, leading]] of Object.entries(TYPE_SCALE)) {
      expect(px(root.get(`font-size-${step}`)), `font-size-${step}`).toBe(size);
      expect(px(root.get(`line-height-${step}`)), `line-height-${step}`).toBe(leading);
    }
    const offered = SDUI_DESIGN_TOKENS.filter((t) => t.startsWith('font-size-'));
    expect(offered.sort()).toEqual(Object.keys(TYPE_SCALE).map((s) => `font-size-${s}`).sort());
  });

  it('the prose line heights are 22 px at 14 px and 18 px at 12 px, beside the single-line 20 / 16', () => {
    const root = vars('console', ':root');
    for (const [step, [size, leading]] of Object.entries(PROSE_LEADING)) {
      expect(px(root.get(`font-size-${step}`)), `font-size-${step}`).toBe(size);
      expect(px(root.get(`line-height-${step}-prose`)), `line-height-${step}-prose`).toBe(leading);
      expect(px(root.get(`line-height-${step}`)), `line-height-${step} stays single-line`).toBe(TYPE_SCALE[step][1]);
    }
    const prose = SDUI_DESIGN_TOKENS.filter((t) => t.endsWith('-prose'));
    expect(prose.sort()).toEqual(Object.keys(PROSE_LEADING).map((s) => `line-height-${s}-prose`).sort());
  });

  it('no table token resolves to the framework-only 10px step', () => {
    const root = vars('console', ':root');
    const tenPx = SDUI_DESIGN_TOKENS.filter((t) => px(root.get(t)) === 10);
    expect(tenPx).toEqual([]);
  });

  it('the five named sizes Tailwind already ships match the scale, so text-3xl … text-xs are its classes', () => {
    const require = createRequire(import.meta.url);
    const theme = declarations(fs.readFileSync(require.resolve('tailwindcss/theme.css'), 'utf8'));
    for (const [step, [size, leading]] of Object.entries(TYPE_SCALE)) {
      if (step === '2xs') continue;
      expect(px(theme.get(`text-${step}`)), `tailwind text-${step}`).toBe(size);
      const ratio = theme.get(`text-${step}--line-height`)!.match(/^calc\(([\d.]+) \/ ([\d.]+)\)$/)!;
      expect((Number(ratio[1]) / Number(ratio[2])) * size, `tailwind text-${step} line height`).toBeCloseTo(leading, 5);
    }
  });

  it.each(TONES)('the light %s pair is the ruled background and text', (tone) => {
    const root = vars('console', ':root');
    const [bg, fg] = LIGHT_PAIRS[tone];
    for (const [name, hex] of [[`${tone}-subtle`, bg], [`${tone}-subtle-foreground`, fg]] as const) {
      const got = hslToRgb(root.get(name)!);
      hexToRgb(hex).forEach((c, i) => expect(Math.abs(got[i] - c), `${name} vs ${hex}`).toBeLessThanOrEqual(1));
    }
  });
});

describe('status text clears 4.5:1 (#41432)', () => {
  const SURFACES: Record<string, string[]> = { ':root': ['background', 'card'], '.dark': ['background', 'card', 'popover'] };

  it.each(SHEET_NAMES.flatMap((sheet) => [':root', '.dark'].map((mode) => [sheet, mode] as const)))(
    '%s sheet, %s',
    (sheet, mode) => {
      const v = vars(sheet, mode);
      for (const tone of TONES) {
        const text = v.get(`${tone}-subtle-foreground`)!;
        expect(contrast(text, v.get(`${tone}-subtle`)!), `${tone} pair`).toBeGreaterThanOrEqual(4.5);
        for (const surface of SURFACES[mode]) {
          expect(contrast(text, v.get(surface)!), `${tone} text on ${surface}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(contrast(v.get('info-foreground')!, v.get('info')!), 'info fill').toBeGreaterThanOrEqual(4.5);
    },
  );
});

describe('the Tailwind classes compile from each @theme (#41432)', () => {
  const uiRoot = path.resolve(HERE, '../../..');
  async function build(sheet: Sheet, candidates: string[]): Promise<string> {
    const twDir = path.dirname(createRequire(import.meta.url).resolve('tailwindcss/index.css'));
    const compiler = await compile(`@import "tailwindcss";\n@theme {${blocks(CSS[sheet], '@theme')}}\n`, {
      base: uiRoot,
      loadStylesheet: async (id: string, base: string) => {
        const file =
          id === 'tailwindcss'
            ? path.join(twDir, 'index.css')
            : id.startsWith('tailwindcss/')
              ? path.join(twDir, id.slice('tailwindcss/'.length))
              : path.resolve(base, id);
        return { base: path.dirname(file), path: file, content: fs.readFileSync(file, 'utf8') };
      },
    });
    return compiler.build(candidates);
  }
  const rule = (css: string, cls: string) => css.match(new RegExp(`\\.${cls}\\s*\\{([^}]*)\\}`))?.[1] ?? '';

  it.each(SHEET_NAMES)('text-2xs, text-3xs, the prose leadings and the status-pair classes in the %s sheet', async (sheet) => {
    const out = await build(sheet, ['text-2xs', 'text-3xs', 'leading-sm-prose', 'leading-xs-prose', ...TONES.flatMap((t) => [`bg-${t}-subtle`, `text-${t}-subtle-foreground`])]);
    expect(rule(out, 'text-2xs')).toContain('font-size: var(--text-2xs)');
    expect(rule(out, 'text-2xs')).toContain('line-height: var(--tw-leading, var(--text-2xs--line-height))');
    expect(rule(out, 'text-3xs')).toContain('font-size: var(--text-3xs)');
    expect(rule(out, 'leading-sm-prose')).toContain('line-height: var(--leading-sm-prose)');
    expect(rule(out, 'leading-xs-prose')).toContain('line-height: var(--leading-xs-prose)');
    for (const tone of TONES) {
      expect(rule(out, `bg-${tone}-subtle`)).toContain(`var(--color-${tone}-subtle)`);
      expect(rule(out, `text-${tone}-subtle-foreground`)).toContain(`var(--color-${tone}-subtle-foreground)`);
    }
  });
});

// The scale rule judges page metadata against two tables (#41438). They are not
// a list of the rule's own: each sheet is read and the tables held equal to it.
describe('the scale rule\'s tables are the sheets\' values (#41438)', () => {
  const hex = (triple: string) =>
    '#' + hslToRgb(triple).map((c) => Math.round(c).toString(16).padStart(2, '0')).join('');

  it.each(SHEET_NAMES)('SDUI_FONT_SIZE_SCALE is the %s sheet\'s --font-size-* steps', (sheet) => {
    const declared: Record<number, string> = {};
    for (const [name, value] of vars(sheet, ':root')) {
      if (/^font-size-[a-z0-9]+$/.test(name)) declared[px(value)] = name;
    }
    expect(Object.keys(declared).length).toBeGreaterThanOrEqual(6);
    expect(declared).toEqual(SDUI_FONT_SIZE_SCALE);
  });

  it.each(SHEET_NAMES)('SDUI_STATUS_HEX is the %s sheet\'s status pairs, light and dark', (sheet) => {
    const derived: Record<string, string> = {};
    for (const mode of [':root', '.dark']) {
      for (const [name, value] of vars(sheet, mode)) {
        if (/^[a-z]+-subtle(-foreground)?$/.test(name)) derived[hex(value)] = name;
      }
    }
    expect(Object.keys(derived)).toHaveLength(20);
    expect(derived).toEqual(SDUI_STATUS_HEX);
  });
});
