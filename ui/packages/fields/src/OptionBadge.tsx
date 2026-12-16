/**
 * The option badge (objectstack#40007): how one declared option of a select,
 * multi-select, tags, radio or checkboxes field is drawn, in ONE place, so the
 * read face (`SelectCellRenderer`) and the in-place editor's option list
 * (`InCellOptionList`) cannot draw the same option two ways.
 *
 * The badge colour rules live here with it: the palette families, the hex
 * snap, the explicit-hex appearance and the neutral badge. They moved out of
 * `index.tsx` so the widgets that draw a badge read them without importing the
 * package barrel (the reason `field-type-alias.ts` moved out too). The entry
 * re-exports `OptionBadge`, `getBadgeColorClasses`, `getBadgeHexAppearance`
 * and `HexColorAppearance` exactly as before; `BADGE_COLOR_MAP` and
 * `resolveColorName` stay package-internal (the dot half in `index.tsx` reads
 * them).
 */
import React from 'react';
import { Badge, badgeVariants, cn, type BadgeProps } from '@object-ui/components';
import { deriveHexBadgePalette } from './hexBadgePalette.js';

/** One of the five status tones of the badge (`BadgeProps['tone']`, ADR-0167 D5). */
type OptionBadgeTone = NonNullable<BadgeProps['tone']>;

/**
 * The five palette families that ARE the status colours: an option declared
 * in one of them draws with that status tone, borderless, exactly as a
 * `Badge` given the `tone` draws it, so a list whose status column is a tone
 * badge and whose option columns are option badges reads as one family.
 */
const FAMILY_TONE: Readonly<Record<string, OptionBadgeTone>> = {
  gray: 'neutral',
  blue: 'info',
  green: 'success',
  yellow: 'warning',
  red: 'danger',
};

/**
 * The colour classes of a badge tone, read off the Badge primitive's own
 * `tone` variant (one source: `BADGE_TONE_CLASSES` in `@object-ui/components`)
 * by subtracting the badge's base classes, so they merge into a host that
 * draws its own shape. The tone pairs are theme tokens: no `dark:` variant.
 */
const BADGE_BASE_CLASSES = new Set(badgeVariants({ variant: null }).split(' '));
function toneClasses(tone: OptionBadgeTone): string {
  return badgeVariants({ variant: null, tone })
    .split(' ')
    .filter((c) => c && !BADGE_BASE_CLASSES.has(c))
    .join(' ');
}

// Palette family → badge colour classes. The five status families above draw
// their tone pair; the categorical four (orange, indigo, purple, pink) keep the
// "soft pill": -50 background, -700 text, hairline -200 border, and in dark a
// -950/40 surface with -300 text.
export const BADGE_COLOR_MAP: Record<string, string> = {
  gray: toneClasses('neutral'),
  red: toneClasses('danger'),
  orange: 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-900/60',
  yellow: toneClasses('warning'),
  green: toneClasses('success'),
  blue: toneClasses('info'),
  indigo: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-900/60',
  purple: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-900/60',
  pink: 'bg-pink-50 text-pink-700 border-pink-200 dark:bg-pink-950/40 dark:text-pink-300 dark:border-pink-900/60',
};

/**
 * Map a hex color (e.g. '#8B5CF6') to the nearest named palette color the
 * badge/dot maps understand. Object field options almost always declare colors
 * as HEX, so without this the explicit author color would be ignored.
 * Low-saturation hexes resolve to 'gray'; otherwise bucket by hue.
 */
function hexToPaletteName(hex: string): string | undefined {
  const m = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return undefined;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const l = (max + min) / 2;
  const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (sat < 0.22) return 'gray';
  let hue: number;
  if (max === r) hue = (((g - b) / d) % 6 + 6) % 6;
  else if (max === g) hue = (b - r) / d + 2;
  else hue = (r - g) / d + 4;
  hue *= 60;
  if (hue >= 345 || hue < 15) return 'red';
  if (hue < 30) return 'orange';
  if (hue < 60) return 'yellow';
  if (hue < 170) return 'green';
  if (hue < 238) return 'blue';
  if (hue < 250) return 'indigo';
  if (hue < 295) return 'purple';
  return 'pink';
}

/** Normalize an option color to a named palette key: pass known names through,
 *  resolve hex to the nearest palette color, else undefined. */
export function resolveColorName(color?: string): string | undefined {
  if (!color) return undefined;
  if (BADGE_COLOR_MAP[color]) return color;
  if (color.charAt(0) === '#') return hexToPaletteName(color);
  return undefined;
}

/* ---------------------------------------------------------------------------
 * Explicit-hex badge rendering (objectui#5141).
 *
 * `hexToPaletteName` above answers "which of the nine palette families is this
 * hex nearest?" — a deliberately lossy question. Two same-hue tiers an author
 * declared as distinct (`#2ecc71` "in progress" vs `#1e8449` "completed") land
 * in the same bucket and render byte-identical, so the declaration is silently
 * discarded. `plugin-gantt` already settled this class of conflict the other
 * way ("explicit colorField value (hex or semantic name) — metadata wins"), and
 * Studio's own option editor paints the author's swatch straight from the raw
 * hex. Badges were the odd one out.
 *
 * So when the author declared a hex we render THAT hex, deriving the soft-pill
 * surface / label / border from it instead of snapping to a family. The
 * derivation deliberately keeps the two properties the family maps gave us for
 * free:
 *
 *   1. Theme control. The derived colors are published as CSS custom
 *      properties and consumed by *static* Tailwind utilities, so light and
 *      dark remain ordinary `dark:` variants rather than a hard-coded inline
 *      background that ignores the theme. Tailwind can never generate a class
 *      for a runtime value (`bg-[#1e8449]` built from metadata is not in the
 *      source at build time), so the custom property — not the colour — has to
 *      be the dynamic part.
 *   2. Contrast. The label is not "the hex" but the lightness along the
 *      declared hue nearest the declared one that still clears WCAG AA against
 *      the derived surface. Authors can and do declare colours that are
 *      unreadable under a label; honoring the declaration must not turn that
 *      into a legibility bug across every list view.
 *
 * Family-name declarations are untouched and keep resolving exactly as
 * before; an option with no declared colour renders neutral.
 * -------------------------------------------------------------------------*/

// The colour math (contrast floors, HSL/RGB conversion, `deriveHexBadgePalette`)
// lives in `./hexBadgePalette.ts`; this file keeps the rendering half below.
// The dot half (`getDotHexAppearance`) stays in `index.tsx`, beside the dot
// rendering of `SelectCellRenderer`.

/**
 * Static utility strings. Tailwind has to SEE these at build time — they are
 * scanned out of this file by `packages/fields/src/index.css` — which is
 * exactly why the custom properties carry the colours.
 */
const HEX_BADGE_CLASSES =
  'bg-[color:var(--os-badge-bg)] text-[color:var(--os-badge-fg)] border-[color:var(--os-badge-border)] ' +
  'dark:bg-[color:var(--os-badge-bg-dark)] dark:text-[color:var(--os-badge-fg-dark)] dark:border-[color:var(--os-badge-border-dark)]';

/** A className plus the custom properties it reads. */
export interface HexColorAppearance {
  className: string;
  style: React.CSSProperties;
}

/**
 * Soft-pill appearance for an explicitly declared hex, or `undefined` for
 * every other kind of declaration (family name, no colour at all) so the
 * caller falls back to `getBadgeColorClasses`.
 */
export function getBadgeHexAppearance(color?: string): HexColorAppearance | undefined {
  if (!color || color.charAt(0) !== '#') return undefined;
  const palette = deriveHexBadgePalette(color);
  if (!palette) return undefined;
  return {
    className: HEX_BADGE_CLASSES,
    style: {
      '--os-badge-bg': palette.bg,
      '--os-badge-fg': palette.fg,
      '--os-badge-border': palette.border,
      '--os-badge-bg-dark': palette.bgDark,
      '--os-badge-fg-dark': palette.fgDark,
      '--os-badge-border-dark': palette.borderDark,
    } as React.CSSProperties,
  };
}

/**
 * The badge an option with no declared colour renders: the theme's muted
 * surface, the same classes an empty value has always received. Its tokens
 * are theme variables, so light and dark need no `dark:` variant.
 */
const NEUTRAL_BADGE_CLASSES = 'bg-muted text-muted-foreground border-border';

/**
 * Badge classes for a select option: the colour its author declared (a
 * palette family name, or a hex snapped to the nearest family; callers that
 * honour a hex exactly ask `getBadgeHexAppearance` first), else the neutral
 * badge. `gray`, `blue`, `green`, `yellow` and `red` answer their status tone
 * pair (borderless), the other four families their soft pill.
 *
 * A colour on a badge means exactly one thing: the author declared it. No
 * colour is derived from the option's value, by a lookup table or by a hash.
 * Ruled on objectstack#36882 (option A, comment 7178358629): undeclared
 * options render neutral on every surface, and declaring `color` on the
 * option is the only way to colour one.
 *
 * @param color the option's declared `color`
 * @param _value the option's value. Not consulted: kept so existing call
 *   sites keep compiling, because no colour is derived from it.
 */
export function getBadgeColorClasses(color?: string, _value?: unknown): string {
  const named = resolveColorName(color);
  if (named && BADGE_COLOR_MAP[named]) return BADGE_COLOR_MAP[named];
  return NEUTRAL_BADGE_CLASSES;
}

/** The status tone an option's declared colour draws with, if it is one of the five status families. */
function optionBadgeTone(color?: string): OptionBadgeTone | undefined {
  const named = resolveColorName(color);
  return named ? FAMILY_TONE[named] : undefined;
}

/**
 * One option drawn as a badge: the colour its author declared (an explicit hex
 * as declared, a family name from its palette), else the neutral badge, with
 * the label truncating inside a bounded host and the full label on hover.
 *
 * The read cell and the in-place option list both render through this, so
 * one option has one look on both faces (objectstack#40007).
 */
export function OptionBadge({
  label,
  color,
  className,
}: {
  /** The text the badge shows (the option's display label). */
  label: string;
  /** The option's declared `color`: a palette family name or a hex. */
  color?: string;
  className?: string;
}): React.ReactElement {
  const hexBadge = getBadgeHexAppearance(color);
  // A status family draws through the Badge's own `tone`, as a tone badge does.
  const tone = hexBadge ? undefined : optionBadgeTone(color);
  const colorClasses = hexBadge ? hexBadge.className : tone ? undefined : getBadgeColorClasses(color);
  // max-w-full + inner truncate: in bounded containers (detail highlight
  // strip columns, grid cells, the option list) an overlong label used to clip
  // mid-glyph at the container edge; now the badge shrinks and ellipsizes,
  // with the full label on hover.
  return (
    <Badge
      variant="outline"
      tone={tone}
      className={cn('max-w-full min-w-0', colorClasses, className)}
      style={hexBadge?.style}
      title={label}
      // A print page's stylesheet prints this badge as plain text
      // (`PRINT_PLAIN_BADGE_ATTRIBUTE` in `@object-ui/components`'s
      // `page-print.ts`, objectstack#34228). Nothing reads it on screen.
      data-select-badge=""
    >
      <span className="truncate">{label}</span>
    </Badge>
  );
}
