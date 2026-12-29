/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The look a phone card takes from its record's row rules
 * (objectstack#44867): the tint class the table row wears (a host's `rowTint`,
 * else `rowColor`) and the inline style of the first matching
 * `conditionalFormatting` rule, which wins over the class as it does on the
 * row. The table row takes its text colours from here too
 * (`./objectGridRuleRow`).
 *
 * A card is not a row, so three things are the card's own:
 *
 * - Its small text is drawn in the theme's muted grey, chosen for the card's
 *   plain surface. On a tint that grey is too weak, and on a dark fill it is
 *   gone. So a card with a surface of its own redefines the two text tokens
 *   its cells read (`--color-foreground`, `--color-muted-foreground`), and
 *   what the card draws follows. A status chip keeps its own colours, a neutral one included.
 * - A rule may set a background and no text colour. The text then takes
 *   whichever of the two inks below reads better on that background, in both
 *   themes, instead of the theme's own.
 * - While selecting, the ticked card is marked by its border and a ring. An
 *   inline border or shadow of the rule would paint over them, so the ticked
 *   card leaves those out and keeps the rule's fill and text.
 */
import type { CSSProperties } from 'react';
import { contrastRatio } from '@object-ui/core';

/** The light theme's own foreground, and white. */
const DARK_INK = '#020817';
const LIGHT_INK = '#ffffff';

/** From this contrast on, the small text can be softened and still read. */
const SOFTEN_FROM = 7;

/** A fill this close to white is a pale one. */
const PALE_UP_TO = 1.4;

const soft = (ink: string): string => `color-mix(in oklab, ${ink} 75%, transparent)`;

/** The rule's fill. `transparent` and the like fill nothing. */
export function fillOf(style: CSSProperties | undefined): string | undefined {
  const fill = style?.backgroundColor ?? style?.background;
  if (typeof fill !== 'string') return undefined;
  const value = fill.trim();
  return value === '' || /^(?:none|transparent|inherit|initial|unset)$/i.test(value) ? undefined : value;
}

/** An opaque `rgb()` colour in hex, as `contrastRatio` reads it; anything else as it is. */
function hexOf(color: string): string {
  const rgb = /^rgb\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\s*\)$/i.exec(color);
  return rgb ? `#${rgb.slice(1).map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('')}` : color;
}

/** The ink for a fill whose rule names none, or `undefined` for a fill that is no opaque hex or `rgb()` colour. */
function inkFor(fill: string): string | undefined {
  if (!fill.startsWith('#')) return undefined;
  const dark = contrastRatio(DARK_INK, fill);
  const light = contrastRatio(LIGHT_INK, fill);
  if (dark === null || light === null) return undefined;
  return dark >= light ? DARK_INK : LIGHT_INK;
}

/**
 * A link's colour (the brand one, or the blue of an address) is chosen for the
 * theme's surface. It is kept on a pale fill in the light theme; on any other
 * fill the link takes the text's ink. So does an overdue date's red: a date or
 * a number that names no text colour of the theme.
 */
function linkInkOn(fill: string): string {
  const fromWhite = contrastRatio(LIGHT_INK, fill);
  return fromWhite !== null && fromWhite <= PALE_UP_TO
    ? 'dark:[&_:is(.text-primary,.text-blue-600)]:text-inherit'
    : '[&_:is(.text-primary,.text-blue-600)]:text-inherit [&_.tabular-nums:not(.text-foreground,.text-muted-foreground)]:text-inherit';
}

/**
 * A neutral chip paints the theme's muted surface, so its text keeps the
 * theme's own colours. Written on the chip, not as the two tokens: a plugin's
 * stylesheet declares no theme token. On a table row the table does it.
 */
const MUTED_CHIP_TEXT =
  '[&_.bg-muted.text-foreground]:text-[color:hsl(var(--foreground))] [&_.bg-muted.text-muted-foreground]:text-[color:hsl(var(--muted-foreground))]';

/** The style without what would paint over the ticked card's border and ring. */
function withoutOutline(style: CSSProperties): CSSProperties {
  return Object.fromEntries(
    Object.entries(style).filter(([key]) => !/^(?:border(?!.*Radius)|outline|boxShadow)/.test(key)),
  ) as CSSProperties;
}

export interface PhoneCardTint {
  className?: string;
  style?: CSSProperties;
}

/**
 * The class and style of one card. A record no rule matches answers nothing,
 * and its card is drawn exactly as before. A table row passes `ownChips` false:
 * the table keeps the theme's text on the chips in it.
 */
export function phoneCardTint(
  rowClass: string | undefined,
  ruleStyle: CSSProperties | undefined,
  selected: boolean,
  ownChips = true,
): PhoneCardTint {
  if (!rowClass && !ruleStyle) return {};
  const written = fillOf(ruleStyle);
  const fill = written === undefined ? undefined : hexOf(written);
  const style = ruleStyle && selected ? withoutOutline(ruleStyle) : ruleStyle;
  const ink = ruleStyle?.color ?? (fill === undefined ? undefined : inkFor(fill));
  if (ink === undefined) {
    // Only a border or a weight: the card keeps its plain surface and greys.
    if (fill === undefined && !rowClass) return { style };
    // A palette tint, or a translucent fill, lets the theme's surface through,
    // and the theme's foreground reads on it.
    return {
      className: rowClass,
      style: { ...style, '--color-muted-foreground': soft('var(--color-foreground)') } as CSSProperties,
    };
  }
  const contrast = fill === undefined ? null : contrastRatio(ink, fill);
  return {
    className: [rowClass, ownChips ? MUTED_CHIP_TEXT : undefined, fill === undefined ? undefined : linkInkOn(fill)].filter(Boolean).join(' ') || undefined,
    style: {
      ...style,
      color: ink,
      '--color-foreground': ink,
      '--color-muted-foreground': contrast !== null && contrast >= SOFTEN_FROM ? soft(ink) : ink,
    } as CSSProperties,
  };
}
