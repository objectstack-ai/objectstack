// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import {
  validateResponsiveStyles,
  SDUI_FONT_SIZE_SCALE,
  SDUI_STATUS_HEX,
  STYLE_NODE_MISSING_ID,
  STYLE_CLASSNAME_TAILWIND,
  STYLE_RESPONSIVE_NO_BASE,
  STYLE_UNKNOWN_CSS_PROPERTY,
  STYLE_UNKNOWN_TOKEN,
  STYLE_FONT_SIZE_OFF_SCALE,
  STYLE_RAW_STATUS_COLOR,
} from './validate-responsive-styles.js';
import { AUTHORING_RULES, runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules, runtimeAuthoringRulesFor } from './runtime-gate.js';

/** Wrap component nodes into a minimal stack with one page. */
const stackWith = (...components: any[]) => ({
  pages: [{ name: 'pricing', regions: [{ name: 'main', components }] }],
});

const rules = (findings: ReturnType<typeof validateResponsiveStyles>) => findings.map((f) => f.rule);

describe('validateResponsiveStyles (ADR-0065)', () => {
  it('passes a clean page styled with responsiveStyles + tokens', () => {
    const findings = validateResponsiveStyles(stackWith({
      id: 'card', type: 'flex',
      responsiveStyles: {
        large: { display: 'flex', flexDirection: 'column', gap: 'var(--space-4)', padding: 'var(--space-6)', backgroundColor: 'var(--surface)', border: '1px solid hsl(var(--primary))' },
        small: { padding: 'var(--space-4)' },
      },
      properties: {
        children: [
          { id: 'price', type: 'element:text', responsiveStyles: { large: { fontSize: 'var(--font-size-3xl)', color: 'var(--text-strong)' } }, properties: { content: '$29' } },
        ],
      },
    }));
    expect(findings).toEqual([]);
  });

  it('errors when a styled node has no id (CSS cannot be scoped)', () => {
    const findings = validateResponsiveStyles(stackWith({
      type: 'flex', responsiveStyles: { large: { padding: 'var(--space-4)' } },
    }));
    expect(rules(findings)).toContain(STYLE_NODE_MISSING_ID);
    expect(findings[0].severity).toBe('error');
  });

  it('warns when a smaller breakpoint has no large base', () => {
    const findings = validateResponsiveStyles(stackWith({
      id: 'x', type: 'flex', responsiveStyles: { small: { padding: 'var(--space-2)' } },
    }));
    expect(rules(findings)).toContain(STYLE_RESPONSIVE_NO_BASE);
  });

  it('warns on Tailwind-looking className (silently dead in metadata)', () => {
    const findings = validateResponsiveStyles(stackWith({
      id: 'x', type: 'flex', className: 'flex flex-col gap-4 md:grid-cols-2 bg-primary',
    }));
    expect(rules(findings)).toContain(STYLE_CLASSNAME_TAILWIND);
  });

  it('warns on an unknown CSS property (typo)', () => {
    const findings = validateResponsiveStyles(stackWith({
      id: 'x', type: 'flex', responsiveStyles: { large: { flexDirektion: 'column' } },
    }));
    expect(rules(findings)).toContain(STYLE_UNKNOWN_CSS_PROPERTY);
  });

  it('warns on an unknown design token (typo)', () => {
    const findings = validateResponsiveStyles(stackWith({
      id: 'x', type: 'flex', responsiveStyles: { large: { padding: 'var(--spcae-6)' } },
    }));
    expect(rules(findings)).toContain(STYLE_UNKNOWN_TOKEN);
  });

  it('resolves known tokens (incl. hsl(var(--primary))) without complaint', () => {
    const findings = validateResponsiveStyles(stackWith({
      id: 'x', type: 'flex',
      responsiveStyles: { large: { color: 'hsl(var(--primary))', boxShadow: '0 0 0 3px hsl(var(--primary) / 0.25), var(--shadow-lg)', borderRadius: 'var(--radius-xl)' } },
    }));
    expect(findings).toEqual([]);
  });

  it('recurses into nested properties.children', () => {
    const findings = validateResponsiveStyles(stackWith({
      id: 'root', type: 'flex', responsiveStyles: { large: { display: 'flex' } },
      properties: { children: [
        { type: 'flex', responsiveStyles: { large: { gap: 'var(--space-2)' } } }, // missing id, nested
      ] },
    }));
    expect(rules(findings)).toContain(STYLE_NODE_MISSING_ID);
  });

  it('does not flag a plain non-Tailwind className', () => {
    const findings = validateResponsiveStyles(stackWith({
      id: 'x', type: 'flex', className: 'my-custom-scope', responsiveStyles: { large: { display: 'flex' } },
    }));
    expect(rules(findings)).not.toContain(STYLE_CLASSNAME_TAILWIND);
  });
});

describe('validateResponsiveStyles — the ten-token chart palette (objectstack#34902)', () => {
  const tokenFindings = (token: string) =>
    validateResponsiveStyles(stackWith({
      id: 'slice', type: 'flex',
      responsiveStyles: { large: { backgroundColor: `hsl(var(--${token}))` } },
    })).filter((f) => f.rule === STYLE_UNKNOWN_TOKEN);

  it.each(['chart-6', 'chart-7', 'chart-8', 'chart-9', 'chart-10'])('accepts `%s` as a known token', (token) => {
    expect(tokenFindings(token)).toEqual([]);
  });

  it('CONTROL: `chart-11` is still flagged as an unknown token', () => {
    const findings = tokenFindings('chart-11');
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('pages[0].regions[0].components[0].responsiveStyles.large.backgroundColor');
  });
});

// ─── #41438: the scale (ADR-0167 D6) ─────────────────────────────────

const styled = (large: Record<string, unknown>, small?: Record<string, unknown>) =>
  stackWith({ id: 'n', type: 'element:text', responsiveStyles: { large, ...(small ? { small } : {}) } });
const scaleFindings = (stack: any, options?: { strict?: boolean }) =>
  validateResponsiveStyles(stack, options).filter((f) => f.rule === STYLE_FONT_SIZE_OFF_SCALE || f.rule === STYLE_RAW_STATUS_COLOR);

describe('validateResponsiveStyles — fontSize off the type scale (#41438)', () => {
  it.each(['40px', '13px', '18px', '2.5rem', 32, '10px'])('warns on fontSize %j', (fontSize) => {
    const findings = scaleFindings(styled({ fontSize }));
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [STYLE_FONT_SIZE_OFF_SCALE, 'warning', 'pages[0].regions[0].components[0].responsiveStyles.large.fontSize'],
    ]);
  });

  it('names the nearest step and its token in the hint', () => {
    const [f] = scaleFindings(styled({ fontSize: '40px' }));
    expect(f.hint).toContain('var(--font-size-3xl)');
    const [g] = scaleFindings(styled({ fontSize: '13px' }));
    expect(g.hint).toContain('var(--font-size-sm)');
  });

  it('judges every breakpoint, not only `large`', () => {
    const findings = scaleFindings(styled({ fontSize: '30px' }, { fontSize: '27px' }));
    expect(findings.map((f) => f.path)).toEqual(['pages[0].regions[0].components[0].responsiveStyles.small.fontSize']);
  });

  it.each(['30px', '24px', '16px', '14px', '12px', '11px', '1.875rem', '0.875rem', '.75rem', 14])(
    'accepts the on-scale fontSize %j', (fontSize) => {
      expect(scaleFindings(styled({ fontSize }))).toEqual([]);
    });

  it.each(['var(--font-size-2xl)', '1.2em', '120%', 'inherit', 'larger', 'clamp(1rem, 2vw, 2rem)', 'calc(1rem + 2px)'])(
    'does not judge %j (a token, a relative size or a function)', (fontSize) => {
      expect(scaleFindings(styled({ fontSize }))).toEqual([]);
    });

  it('strict makes it an error', () => {
    const findings = scaleFindings(styled({ fontSize: '40px' }), { strict: true });
    expect(findings.map((f) => [f.rule, f.severity])).toEqual([[STYLE_FONT_SIZE_OFF_SCALE, 'error']]);
  });

  it('strict leaves the other rules\' severities alone', () => {
    const stack = stackWith({ id: 'x', type: 'flex', responsiveStyles: { large: { padding: 'var(--spcae-6)' } } });
    expect(validateResponsiveStyles(stack, { strict: true }).map((f) => f.severity)).toEqual(['warning']);
  });
});

describe('validateResponsiveStyles — a status token written as raw hex (#41438)', () => {
  it.each([
    ['backgroundColor', '#dcfce7', 'success-subtle'],
    ['color', '#166534', 'success-subtle-foreground'],
    ['border', '1px solid #B91C1C', 'danger-subtle-foreground'],
    ['backgroundColor', '#451c1c', 'danger-subtle'],
  ])('warns on %s %j and names `--%s`', (prop, value, token) => {
    const findings = scaleFindings(styled({ [prop]: value }));
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [STYLE_RAW_STATUS_COLOR, 'warning', `pages[0].regions[0].components[0].responsiveStyles.large.${prop}`],
    ]);
    expect(findings[0].hint).toContain(`hsl(var(--${token}))`);
  });

  it.each(['#123456', '#fff', 'hsl(var(--success-subtle))', 'var(--surface)', '#dcfce7aa', 'url(#dcfce7x)'])(
    'does not flag %j', (value) => {
      expect(scaleFindings(styled({ backgroundColor: value }))).toEqual([]);
    });

  it('strict makes it an error', () => {
    const findings = scaleFindings(styled({ backgroundColor: '#fee2e2' }), { strict: true });
    expect(findings.map((f) => [f.rule, f.severity])).toEqual([[STYLE_RAW_STATUS_COLOR, 'error']]);
  });
});

// The tables are not a list of our own: they are the theme sheets' values
// (card #41432). Both sheets are read here and the tables held equal to them.
describe('the scale tables are the theme sheets\' values (#41438)', () => {
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const SHEETS = ['ui/packages/components/src/index.css', 'ui/apps/console/src/index.css'];

  /** The body of the first `selector {` block at the sheet's top level or one level in. */
  const block = (css: string, selector: RegExp): string => {
    const m = selector.exec(css);
    expect(m, `${selector} not found`).not.toBeNull();
    let depth = 0;
    const start = css.indexOf('{', m!.index);
    for (let i = start; i < css.length; i++) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}' && --depth === 0) return css.slice(start + 1, i);
    }
    throw new Error('unbalanced');
  };

  const hslHex = (h: number, s: number, l: number): string => {
    s /= 100; l /= 100;
    const k = (n: number) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return '#' + [f(0), f(8), f(4)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
  };

  it.each(SHEETS)('%s: SDUI_FONT_SIZE_SCALE is its --font-size-* steps', (sheet) => {
    const css = readFileSync(join(repoRoot, sheet), 'utf8');
    const declared: Record<number, string> = {};
    for (const m of css.matchAll(/--(font-size-[a-z0-9]+):\s*([\d.]+)rem;/g)) declared[Number(m[2]) * 16] = m[1];
    expect(Object.keys(declared).length).toBeGreaterThanOrEqual(6);
    expect(declared).toEqual(SDUI_FONT_SIZE_SCALE);
  });

  it.each(SHEETS)('%s: SDUI_STATUS_HEX is its status pairs, light and dark', (sheet) => {
    const css = readFileSync(join(repoRoot, sheet), 'utf8');
    const derived: Record<string, string> = {};
    for (const selector of [/(^|\n)\s*:root\s*\{/, /(^|\n)\s*\.dark\s*\{/]) {
      const body = block(css, selector);
      for (const m of body.matchAll(/--([a-z]+-subtle(?:-foreground)?):\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%;/g)) {
        derived[hslHex(Number(m[2]), Number(m[3]), Number(m[4]))] = m[1];
      }
    }
    expect(Object.keys(derived)).toHaveLength(20);
    expect(derived).toEqual(SDUI_STATUS_HEX);
  });
});

// The runtime door: a `page` write runs the rule, and a draft save's verdict
// (the MCP `save_metadata_draft` reply's `verdict.advisories`) is this
// function's `advisories`.
describe('validateResponsiveStyles at the runtime door (#41438)', () => {
  const page = (name: string, fontSize: string) => ({
    name, label: name, type: 'app',
    regions: [{ name: 'main', components: [{ id: `${name}_t`, type: 'element:text', responsiveStyles: { large: { fontSize } }, properties: { content: 'T' } }] }],
  });

  it('is registered for `page` writes on both surfaces', () => {
    const entry = AUTHORING_RULES.find((r) => r.name === 'validateResponsiveStyles')!;
    expect(entry.surfaces).toEqual(['cli', 'runtime-publish']);
    expect(entry.runtimeTypes).toEqual(['page']);
    expect(runtimeAuthoringRulesFor('page').map((r) => r.name)).toContain('validateResponsiveStyles');
  });

  it('a page write with an off-scale fontSize carries the advisory, and is not refused', () => {
    const result = runRuntimeAuthoringRules({ type: 'page', item: page('promo', '40px'), context: { objects: [] } });
    expect(result.rulesRun).toContain('validateResponsiveStyles');
    expect(result.errors.filter((f) => f.rule.startsWith('style-'))).toEqual([]);
    expect(result.advisories.filter((f) => f.rule === STYLE_FONT_SIZE_OFF_SCALE).map((f) => [f.severity, f.path])).toEqual([
      ['warning', 'pages[0].regions[0].components[0].responsiveStyles.large.fontSize'],
    ]);
  });

  it('the door and `os validate` give the same finding', () => {
    const item = page('promo', '13px');
    const door = runRuntimeAuthoringRules({ type: 'page', item, context: { objects: [] } }).advisories
      .filter((f) => f.rule === STYLE_FONT_SIZE_OFF_SCALE);
    const stack = { pages: [item] };
    const cli = runAuthoringRules('validate', { normalized: stack, parsed: stack })
      .filter((f) => f.rule === STYLE_FONT_SIZE_OFF_SCALE);
    expect(door.map((f) => [f.severity, f.message, f.hint])).toEqual(cli.map((f) => [f.severity, f.message, f.hint]));
    expect(door).toHaveLength(1);
  });

  it('an on-scale page write carries none', () => {
    const result = runRuntimeAuthoringRules({ type: 'page', item: page('promo', '24px'), context: { objects: [] } });
    expect(result.rulesRun).toContain('validateResponsiveStyles');
    expect([...result.errors, ...result.advisories].filter((f) => f.rule.startsWith('style-'))).toEqual([]);
  });

  it('a styled node with no id is refused at the door, as at `os validate`', () => {
    const item = { name: 'bare', label: 'Bare', type: 'app', regions: [{ name: 'main', components: [{ type: 'flex', responsiveStyles: { large: { padding: 'var(--space-4)' } } }] }] };
    const result = runRuntimeAuthoringRules({ type: 'page', item, context: { objects: [] } });
    expect(result.errors.map((f) => f.rule)).toEqual([STYLE_NODE_MISSING_ID]);
  });
});
