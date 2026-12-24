/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The look a phone card takes from its record's row rules
 * (objectstack#44867): the tint class the table row wears (a host's `rowTint`,
 * else `rowColor`) and the inline style of the first matching
 * `conditionalFormatting` rule, which wins over the class as it does on the
 * row.
 *
 * A card is not a row, so three things are the card's own:
 *
 * - Its small text is drawn in the theme's muted grey, chosen for the card's
 *   plain surface. On a tint that grey is too weak, and on a dark fill it is
 *   gone. So a card with a surface of its own redefines the two text tokens
 *   its cells read (`--color-foreground`, `--color-muted-foreground`), and
 *   everything the card draws follows.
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

const soft = (ink: string): string => `color-mix(in oklab, ${ink} 75%, transparent)`;

/** The rule's fill. `transparent` and the like fill nothing. */
function fillOf(style: CSSProperties | undefined): string | undefined {
  const fill = style?.backgroundColor ?? style?.background;
  if (typeof fill !== 'string') return undefined;
  const value = fill.trim();
  return value === '' || /^(?:none|transparent|inherit|initial|unset)$/i.test(value) ? undefined : value;
}

/** The ink for a fill whose rule names none, or `undefined` for a fill that is no plain hex colour. */
function inkFor(fill: string): string | undefined {
  if (!fill.startsWith('#')) return undefined;
  const dark = contrastRatio(DARK_INK, fill);
  const light = contrastRatio(LIGHT_INK, fill);
  if (dark === null || light === null) return undefined;
  return dark >= light ? DARK_INK : LIGHT_INK;
}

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
 * and its card is drawn exactly as before.
 */
export function phoneCardTint(
  rowClass: string | undefined,
  ruleStyle: CSSProperties | undefined,
  selected: boolean,
): PhoneCardTint {
  if (!rowClass && !ruleStyle) return {};
  const fill = fillOf(ruleStyle);
  const base = ruleStyle && selected ? withoutOutline(ruleStyle) : ruleStyle;
  // Only text or a border: the card keeps its plain surface and its own greys.
  if (fill === undefined && !rowClass) return { style: base };

  const ink = ruleStyle?.color ?? (fill === undefined ? undefined : inkFor(fill));
  if (ink === undefined) {
    // A palette tint, or a translucent fill, lets the theme's surface through,
    // and the theme's foreground reads on it.
    return {
      className: rowClass,
      style: { ...base, '--color-muted-foreground': soft('var(--color-foreground)') } as CSSProperties,
    };
  }
  const contrast = fill === undefined ? null : contrastRatio(ink, fill);
  return {
    className: rowClass,
    style: {
      ...base,
      color: ink,
      '--color-foreground': ink,
      '--color-muted-foreground': contrast !== null && contrast >= SOFTEN_FROM ? soft(ink) : ink,
    } as CSSProperties,
  };
}
