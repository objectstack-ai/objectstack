// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Build-time diagnostics for the SDUI scoped-styling model (ADR-0065).
//
// A pure `(stack) => Finding[]` rule (ADR-0019): the same bar holds for
// hand-authored and AI-generated pages, run from `os validate`/`compile` and
// reusable by AI authoring. It catches the deterministic ways a `responsiveStyles`
// block silently fails or drifts — the class of mistake an AI author is most
// likely to make — *before* render, with actionable hints it can self-correct on.
//
// [#41438] It also holds page metadata to the design system's scale (ADR-0167
// D6): a `fontSize` off the type scale, and a status colour written as the raw
// hex of a status token instead of the token. Both are warnings by default, so
// no page that publishes today stops publishing; `{ strict: true }` makes them
// errors, for a caller judging first-party pages only.
//
// What it does NOT catch: whether the result looks good. Visual/semantic quality
// (contrast, balance, "is it ugly") is only catchable by rendering + a VLM gate,
// which is a separate, render-time concern (ADR-0065 §Decision-5).

import { recordsOf } from './object-graph.js';

export type StyleSeverity = 'error' | 'warning';

export interface StyleFinding {
  severity: StyleSeverity;
  rule: string;
  /** Human-readable location, e.g. `page "pricing" › node "plan_solo"`. */
  where: string;
  /** Config path, e.g. `pages[0].regions[0].components[1]`. */
  path: string;
  message: string;
  hint: string;
}

// Rule ids (registry entries).
export const STYLE_NODE_MISSING_ID = 'style-node-missing-id';
export const STYLE_CLASSNAME_TAILWIND = 'style-classname-tailwind';
export const STYLE_RESPONSIVE_NO_BASE = 'style-responsive-no-base';
export const STYLE_UNKNOWN_CSS_PROPERTY = 'style-unknown-css-property';
export const STYLE_UNKNOWN_TOKEN = 'style-unknown-token';
export const STYLE_FONT_SIZE_OFF_SCALE = 'style-font-size-off-scale';
export const STYLE_RAW_STATUS_COLOR = 'style-raw-status-color';

/** Options of {@link validateResponsiveStyles}. */
export interface ResponsiveStyleOptions {
  /**
   * [#41438] The first-party switch. Off (the default, and what every
   * authoring surface runs), the two scale rules
   * ({@link STYLE_FONT_SIZE_OFF_SCALE}, {@link STYLE_RAW_STATUS_COLOR}) are
   * warnings. On, they are errors. Meant for a caller that judges the
   * platform's own pages only, which can be held to the scale outright;
   * customer pages are never judged with it on.
   */
  strict?: boolean;
}

type AnyRec = Record<string, unknown>;

const BREAKPOINTS = ['large', 'medium', 'small', 'xsmall'] as const;

/**
 * The SDUI design-token table (ADR-0065): every custom property page metadata
 * may reference as `var(--name)` inside `responsiveStyles` — the SDUI tokens
 * plus the base theme tokens. Both shipped theme sheets
 * (`ui/apps/console/src/index.css` and `ui/packages/components/src/index.css`)
 * declare each one; `ui/apps/console/src/design-token-sync.test.ts` holds the
 * two sheets and this table equal, so a token added to one of the three and
 * not the others is red there.
 *
 * The type scale offered here stops at 11px (`font-size-2xs`). The sheets also
 * carry a 10px step, `text-3xs`, as a Tailwind class for dense framework UI
 * only; it is deliberately absent from this table, so page metadata that
 * reaches for it is told the token is unknown.
 */
export const SDUI_DESIGN_TOKENS: readonly string[] = Object.freeze([
  // SDUI tokens
  'space-1', 'space-2', 'space-3', 'space-4', 'space-5', 'space-6', 'space-8', 'space-10', 'space-12',
  'radius', 'radius-sm', 'radius-md', 'radius-lg', 'radius-xl',
  'shadow-sm', 'shadow-md', 'shadow-lg',
  'surface', 'surface-sunken', 'text-strong', 'text-muted', 'brand', 'brand-foreground', 'hairline',
  // Type scale: 30 / 24 / 16 / 14 / 12 / 11 px, each with its paired line height.
  'font-size-3xl', 'font-size-2xl', 'font-size-base', 'font-size-sm', 'font-size-xs', 'font-size-2xs',
  'line-height-3xl', 'line-height-2xl', 'line-height-base', 'line-height-sm', 'line-height-xs', 'line-height-2xs',
  // Prose line heights: 14px and 12px text that wraps to two or more lines (descriptions,
  // callouts) takes 22px / 18px; single-line text keeps line-height-sm / line-height-xs.
  'line-height-sm-prose', 'line-height-xs-prose',
  // Base theme tokens (shadcn) — usually wrapped as hsl(var(--x)).
  'background', 'foreground', 'card', 'card-foreground', 'popover', 'popover-foreground',
  'primary', 'primary-foreground', 'secondary', 'secondary-foreground',
  'muted', 'muted-foreground', 'accent', 'accent-foreground',
  'destructive', 'destructive-foreground', 'border', 'input', 'ring',
  'success', 'success-foreground', 'warning', 'warning-foreground', 'info', 'info-foreground',
  // Status pairs: a light background and its dark text (dark theme: the reverse).
  'neutral-subtle', 'neutral-subtle-foreground', 'info-subtle', 'info-subtle-foreground',
  'success-subtle', 'success-subtle-foreground', 'warning-subtle', 'warning-subtle-foreground',
  'danger-subtle', 'danger-subtle-foreground',
  'chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5',
  'chart-6', 'chart-7', 'chart-8', 'chart-9', 'chart-10',
]);

const KNOWN_TOKENS = new Set<string>(SDUI_DESIGN_TOKENS);

/**
 * [#41438] The type scale page metadata may write, in px, each with its token
 * (ADR-0167 D6: "the SDUI style rule offers page authors 30 / 24 / 16 / 14 /
 * 12 / 11 and not 10"). The values are the `--font-size-*` declarations of the
 * two theme sheets (`ui/packages/components/src/index.css` and
 * `ui/apps/console/src/index.css`, card #41432); the console's
 * `design-token-sync.test.ts` reads both sheets and holds this table equal to them.
 */
export const SDUI_FONT_SIZE_SCALE: Readonly<Record<number, string>> = Object.freeze({
  30: 'font-size-3xl',
  24: 'font-size-2xl',
  16: 'font-size-base',
  14: 'font-size-sm',
  12: 'font-size-xs',
  11: 'font-size-2xs',
});

/**
 * [#41438] Every status-pair token's value as a hex colour, in the light and
 * the dark theme, keyed by the hex: the colour an author copies when they
 * hand-assemble a status badge instead of naming the token. Written as the
 * hex the sheets' HSL declarations round to (`ui/packages/components/src/index.css`,
 * `:root` and `.dark`); the console's `design-token-sync.test.ts` converts
 * both sheets' HSL and holds this table equal to them. A raw hex cannot follow the theme switch, so a
 * light-theme pair copied this way is wrong on the dark default.
 */
export const SDUI_STATUS_HEX: Readonly<Record<string, string>> = Object.freeze({
  // light (`:root`)
  '#e5e5ec': 'neutral-subtle', '#475569': 'neutral-subtle-foreground',
  '#dbeafe': 'info-subtle', '#1d4ed8': 'info-subtle-foreground',
  '#dcfce7': 'success-subtle', '#166534': 'success-subtle-foreground',
  '#fef3c7': 'warning-subtle', '#92400e': 'warning-subtle-foreground',
  '#fee2e2': 'danger-subtle', '#b91c1c': 'danger-subtle-foreground',
  // dark (`.dark`)
  '#303036': 'neutral-subtle', '#cbd5e1': 'neutral-subtle-foreground',
  '#1b2c4b': 'info-subtle', '#a9d2fe': 'info-subtle-foreground',
  '#143423': 'success-subtle', '#8be9af': 'success-subtle-foreground',
  '#3f2a0d': 'warning-subtle', '#f7d06e': 'warning-subtle-foreground',
  '#451c1c': 'danger-subtle', '#ffb4b3': 'danger-subtle-foreground',
});

const SCALE_PX = Object.keys(SDUI_FONT_SIZE_SCALE).map(Number).sort((a, b) => b - a);

/**
 * A `fontSize` value as px, when it is one absolute length the scale can judge:
 * a number (React reads it as px), `Npx`, or `Nrem` (16px root). Everything
 * else is not judged and answers `undefined`: a token (`var(--font-size-sm)`,
 * which the unknown-token rule checks), a relative size (`em`, `%`, keywords),
 * and a function (`calc`, `clamp`, `min`, `max`).
 */
function fontSizePx(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const m = /^\s*(\d*\.?\d+)(px|rem)\s*$/i.exec(value);
  if (!m) return undefined;
  const n = Number(m[1]);
  return m[2].toLowerCase() === 'rem' ? n * 16 : n;
}

/** The scale step nearest `px` (the larger on a tie). */
function nearestStep(px: number): number {
  let best = SCALE_PX[0];
  for (const step of SCALE_PX) {
    if (Math.abs(step - px) < Math.abs(best - px)) best = step;
  }
  return best;
}

const HEX_RE = /#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-zA-Z])/g;

/** A hex literal as six lowercase digits (`#abc` → `#aabbcc`). */
function normalHex(hex: string): string {
  const h = hex.slice(1).toLowerCase();
  return h.length === 3 ? `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}` : `#${h}`;
}

/** Common CSS properties (camelCase) an SDUI block realistically sets. Generous
 * on purpose: an unknown property is only a *warning* (typo catcher), never a
 * blocker. Custom properties (`--x`) are always allowed. */
const KNOWN_CSS_PROPERTIES = new Set<string>([
  'display', 'position', 'top', 'right', 'bottom', 'left', 'inset', 'zIndex', 'overflow', 'overflowX', 'overflowY', 'visibility', 'boxSizing', 'float', 'clear',
  'width', 'height', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight', 'aspectRatio',
  'margin', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'marginInline', 'marginBlock',
  'padding', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'paddingInline', 'paddingBlock',
  'flex', 'flexDirection', 'flexWrap', 'flexGrow', 'flexShrink', 'flexBasis', 'alignItems', 'alignContent', 'alignSelf', 'justifyContent', 'justifyItems', 'justifySelf', 'gap', 'rowGap', 'columnGap', 'order', 'placeItems', 'placeContent',
  'grid', 'gridTemplate', 'gridTemplateColumns', 'gridTemplateRows', 'gridTemplateAreas', 'gridColumn', 'gridRow', 'gridArea', 'gridAutoFlow', 'gridAutoColumns', 'gridAutoRows',
  'color', 'backgroundColor', 'background', 'backgroundImage', 'backgroundSize', 'backgroundPosition', 'backgroundRepeat', 'backgroundClip', 'opacity', 'mixBlendMode',
  'fontSize', 'fontWeight', 'fontFamily', 'fontStyle', 'lineHeight', 'letterSpacing', 'textAlign', 'textTransform', 'textDecoration', 'textOverflow', 'whiteSpace', 'wordBreak', 'overflowWrap', 'fontVariantNumeric', 'verticalAlign', 'textShadow',
  'border', 'borderTop', 'borderRight', 'borderBottom', 'borderLeft', 'borderColor', 'borderWidth', 'borderStyle', 'borderRadius', 'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius', 'outline', 'outlineOffset',
  'boxShadow', 'transform', 'transformOrigin', 'transition', 'transitionProperty', 'transitionDuration', 'transitionTimingFunction', 'transitionDelay', 'animation', 'filter', 'backdropFilter', 'willChange',
  'cursor', 'pointerEvents', 'userSelect', 'objectFit', 'objectPosition', 'content',
  // Where a printed sheet may end (a page that declares `print`).
  'breakInside', 'breakBefore', 'breakAfter', 'orphans', 'widows',
]);

const VAR_RE = /var\(\s*--([a-zA-Z0-9-]+)\s*[,)]/g;

// High-precision Tailwind-utility detection. A `className` in page metadata is
// "Tailwind-looking" if any token is a responsive/state variant, an arbitrary
// `[…]` value, a known utility stem followed by a Tailwind *value* (number /
// fraction / size keyword), or a bare layout utility. Tuned to NOT trip on
// ordinary custom class names (e.g. `my-custom-scope`, `os-s-plan_solo`).
const TW_VARIANT = /^(sm|md|lg|xl|2xl|hover|focus|active|disabled|dark|group-hover|peer-[a-z]+|first|last|odd|even):/;
const TW_STEM_VALUE = /^-?(p|m|px|py|pt|pb|pl|pr|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y|w|h|min-w|max-w|min-h|max-h|size|text|leading|tracking|bg|border|rounded|shadow|ring|opacity|inset|top|bottom|left|right|z|order|col|row|grid-cols|grid-rows|basis)-(\d+(\.\d+)?|\d+\/\d+|px|full|auto|none|screen|min|max|fit|xs|sm|md|lg|xl|2xl|3xl|4xl|5xl|6xl)$/;
const TW_BARE = /^(flex|grid|block|inline|inline-block|inline-flex|hidden|contents|table|flow-root|grow|shrink|truncate|italic|underline|uppercase|lowercase|capitalize|antialiased|absolute|relative|fixed|sticky|static|isolate|flex-col|flex-row|flex-wrap|flex-nowrap|items-center|items-start|items-end|items-stretch|justify-center|justify-between|justify-around|justify-start|justify-end|text-center|text-left|text-right|font-bold|font-semibold|font-medium|font-normal|tabular-nums)$/;

function looksLikeTailwind(className: string): boolean {
  return className.split(/\s+/).some((tok) => {
    if (!tok) return false;
    if (TW_VARIANT.test(tok)) return true;
    if (/\[[^\]]+\]/.test(tok)) return true; // arbitrary value, e.g. p-[13px]
    if (TW_STEM_VALUE.test(tok)) return true;
    if (TW_BARE.test(tok)) return true;
    return false;
  });
}

/** Child nodes can hang off `children`, `properties.children`, `body`, or
 * `properties.body` depending on block type — collect them all. */
function childrenOf(node: AnyRec): AnyRec[] {
  const props = (node.properties as AnyRec) ?? {};
  const out: AnyRec[] = [];
  for (const c of [node.children, props.children, node.body, props.body]) {
    if (Array.isArray(c)) out.push(...(c.filter((x) => x && typeof x === 'object') as AnyRec[]));
  }
  return out;
}

function checkNode(
  node: AnyRec, pageName: string, path: string, findings: StyleFinding[], scaleSeverity: StyleSeverity,
): void {
  const id = typeof node.id === 'string' ? node.id : undefined;
  const type = typeof node.type === 'string' ? node.type : 'node';
  const where = `page "${pageName}" › ${id ? `node "${id}"` : `<${type}>`}`;
  const rs = node.responsiveStyles as AnyRec | undefined;
  const hasRs = !!rs && typeof rs === 'object' && BREAKPOINTS.some((b) => rs[b]);

  // (1) responsiveStyles needs an id to scope to — else the CSS is dropped.
  if (hasRs && !id) {
    findings.push({
      severity: 'error', rule: STYLE_NODE_MISSING_ID, where, path,
      message: `Node has responsiveStyles but no \`id\`; scoped CSS cannot be generated and the styles are silently dropped.`,
      hint: `Add a stable \`id\` to this node.`,
    });
  }

  // (2) responsive breakpoint without a `large` base → unstyled at desktop.
  if (hasRs && !rs!.large && BREAKPOINTS.slice(1).some((b) => rs![b])) {
    findings.push({
      severity: 'warning', rule: STYLE_RESPONSIVE_NO_BASE, where, path,
      message: `responsiveStyles sets a smaller breakpoint but no \`large\` base; the node is unstyled at desktop width.`,
      hint: `Put the unconditional/base styles under \`responsiveStyles.large\` (desktop-first).`,
    });
  }

  // (3) className that looks like Tailwind → won't render from metadata.
  if (typeof node.className === 'string' && node.className.trim() && looksLikeTailwind(node.className)) {
    findings.push({
      severity: 'warning', rule: STYLE_CLASSNAME_TAILWIND, where, path,
      message: `\`className\` contains Tailwind-looking utilities ("${node.className.trim().slice(0, 60)}"); these are not compiled from metadata and will silently do nothing.`,
      hint: `Style this node with \`responsiveStyles\` + design tokens instead of \`className\` (ADR-0065).`,
    });
  }

  // (4)+(5) unknown CSS property / unknown token inside each breakpoint map.
  if (rs && typeof rs === 'object') {
    for (const bp of BREAKPOINTS) {
      const map = rs[bp] as AnyRec | undefined;
      if (!map || typeof map !== 'object') continue;
      for (const [prop, value] of Object.entries(map)) {
        if (!prop.startsWith('--') && !KNOWN_CSS_PROPERTIES.has(prop)) {
          findings.push({
            severity: 'warning', rule: STYLE_UNKNOWN_CSS_PROPERTY, where, path: `${path}.responsiveStyles.${bp}`,
            message: `Unknown CSS property "${prop}" (typo?); if unintended it will not apply.`,
            hint: `Use a camelCase CSS property name (e.g. \`flexDirection\`, \`backgroundColor\`).`,
          });
        }
        if (typeof value === 'string') {
          let m: RegExpExecArray | null;
          VAR_RE.lastIndex = 0;
          while ((m = VAR_RE.exec(value))) {
            const token = m[1];
            if (!KNOWN_TOKENS.has(token) && !token.startsWith('tw-')) {
              findings.push({
                severity: 'warning', rule: STYLE_UNKNOWN_TOKEN, where, path: `${path}.responsiveStyles.${bp}.${prop}`,
                message: `References unknown design token \`var(--${token})\` (typo?); it will not resolve.`,
                hint: `Use a token from the ADR-0065 palette (e.g. \`var(--space-6)\`, \`var(--surface)\`, \`hsl(var(--primary))\`).`,
              });
            }
          }
        }
        // (6) [#41438] fontSize off the type scale.
        if (prop === 'fontSize') {
          const px = fontSizePx(value);
          if (px !== undefined && !(px in SDUI_FONT_SIZE_SCALE)) {
            const step = nearestStep(px);
            findings.push({
              severity: scaleSeverity, rule: STYLE_FONT_SIZE_OFF_SCALE, where, path: `${path}.responsiveStyles.${bp}.${prop}`,
              message: `fontSize ${JSON.stringify(value)} (${px}px) is not on the type scale (${SCALE_PX.join(' / ')} px).`,
              hint: `Use a type-scale token, e.g. \`var(--${SDUI_FONT_SIZE_SCALE[step]})\` (${step}px), the nearest step (ADR-0167 D6).`,
            });
          }
        }
        // (7) [#41438] a status token's colour written as its raw hex.
        if (typeof value === 'string') {
          const seen = new Set<string>();
          for (const raw of value.match(HEX_RE) ?? []) {
            const hex = normalHex(raw);
            const token = SDUI_STATUS_HEX[hex];
            if (!token || seen.has(hex)) continue;
            seen.add(hex);
            findings.push({
              severity: scaleSeverity, rule: STYLE_RAW_STATUS_COLOR, where, path: `${path}.responsiveStyles.${bp}.${prop}`,
              message: `${prop} writes ${raw}, the raw value of the status token \`--${token}\`; a raw hex does not follow the theme, so it is wrong on the other one.`,
              hint: `Use the token: \`hsl(var(--${token}))\` (ADR-0167 D5).`,
            });
          }
        }
      }
    }
  }

  // Recurse.
  const kids = childrenOf(node);
  for (let i = 0; i < kids.length; i++) {
    checkNode(kids[i], pageName, `${path}.children[${i}]`, findings, scaleSeverity);
  }
}

/**
 * Validate every page's component tree for SDUI styling correctness (ADR-0065).
 * Returns findings (empty = clean). `error` findings describe styles that are
 * silently dropped and should fail validate/build; `warning` findings are
 * advisory (typos, drift, footguns, and off-scale values unless
 * `options.strict` is set).
 */
export function validateResponsiveStyles(stack: AnyRec, options: ResponsiveStyleOptions = {}): StyleFinding[] {
  const scaleSeverity: StyleSeverity = options.strict ? 'error' : 'warning';
  const findings: StyleFinding[] = [];
  const pages = recordsOf(stack.pages);
  for (let p = 0; p < pages.length; p++) {
    const page = pages[p];
    const pageName = typeof page.name === 'string' ? page.name : `pages[${p}]`;
    const regions = recordsOf(page.regions);
    for (let r = 0; r < regions.length; r++) {
      const components = recordsOf(regions[r].components);
      for (let c = 0; c < components.length; c++) {
        checkNode(components[c], pageName, `pages[${p}].regions[${r}].components[${c}]`, findings, scaleSeverity);
      }
    }
  }
  return findings;
}
