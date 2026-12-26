// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  validateResponsiveStyles,
  STYLE_NODE_MISSING_ID,
  STYLE_CLASSNAME_TAILWIND,
  STYLE_RESPONSIVE_NO_BASE,
  STYLE_UNKNOWN_CSS_PROPERTY,
  STYLE_UNKNOWN_TOKEN,
  STYLE_FONT_SIZE_OFF_SCALE,
  STYLE_RAW_STATUS_COLOR,
} from './validate-responsive-styles.js';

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

  it('knows the properties that say where a printed sheet may end (#45073)', () => {
    const findings = validateResponsiveStyles(stackWith({
      id: 'totals', type: 'flex',
      responsiveStyles: { large: { breakInside: 'avoid', breakBefore: 'page', breakAfter: 'avoid', orphans: 3, widows: 3 } },
    }));
    expect(findings).toEqual([]);
  });

  it('CONTROL: a misspelt break property is still flagged (#45073)', () => {
    const findings = validateResponsiveStyles(stackWith({
      id: 'totals', type: 'flex', responsiveStyles: { large: { breakInsde: 'avoid' } },
    }));
    expect(rules(findings)).toEqual([STYLE_UNKNOWN_CSS_PROPERTY]);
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
