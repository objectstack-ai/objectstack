/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The look a table row takes from its record's row rules (objectstack#45049):
 * the tint class (a host's `rowTint`, else `rowColor`) and the inline style of
 * the first matching `conditionalFormatting` rule, which wins over the class.
 *
 * A rule's fill reaches the whole row the way `rowColor`'s does
 * (`./useRowColor`): as `--os-row-tint`, which the row paints and its sticky
 * cells layer over their own opaque surface. Three things differ:
 *
 * - The text is chosen with the fill: the rule's own colour, else the ink that
 *   reads on it, as on the phone's card (`./objectGridPhoneCardTint`). So the
 *   fill stays under the text while the row is hovered, selected or open
 *   beside the list, and each state shades it. `rowColor` gives way there,
 *   because the theme's own text reads on either surface.
 * - What paints the theme's surface over the row (a referenced record's chip,
 *   a cell's editor, the row's action buttons) keeps the theme's text.
 * - An unticked checkbox is outlined in the text's colour: the brand one is
 *   chosen for the theme's surface.
 *
 * A rule with no fill, or with one that is no single colour (a gradient, an
 * image), styles the row as it is written.
 */
import type { CSSProperties } from 'react';
import { fillOf, phoneCardTint, type PhoneCardTint } from './objectGridPhoneCardTint';

/** A hex colour, a colour name or a colour function: what a custom property can hand to a sticky cell. */
const ONE_COLOR = /^(?:#[\da-f]{3,8}|[a-z]+|(?!url|image|element|cross-fade|paint|.*gradient)[a-z-]+\(.*\))$/i;

/**
 * Complete literals (Tailwind builds from source text). The first is important
 * because the rule's own `background-color` is inline and names no state. The
 * states replace the ones `data-table` writes on every row.
 */
const RULE_ROW = [
  'bg-[color:var(--os-row-tint)]! [--os-row-tint:var(--os-rule-fill)]',
  'hover:[--os-row-tint:color-mix(in_oklab,var(--os-rule-fill)_95%,var(--color-foreground))]',
  'data-[state=selected]:[--os-row-tint:color-mix(in_oklab,var(--os-rule-fill)_90%,var(--color-primary))]',
  'data-[state=selected]:hover:[--os-row-tint:color-mix(in_oklab,var(--os-rule-fill)_85%,var(--color-primary))]',
  'data-[active-record]:[--os-row-tint:color-mix(in_oklab,var(--os-rule-fill)_90%,var(--color-primary))]',
  '[&_[role=checkbox][data-state=unchecked]]:border-current',
  // Zero specificity, so a surface that names its own text colour keeps it.
  '[:where(&_td_.bg-background)]:text-foreground',
  '[&_td_:is(a[data-record-link],.bg-background,.bg-popover)]:[--color-foreground:hsl(var(--foreground))]',
  '[&_td_:is(a[data-record-link],.bg-background,.bg-popover)]:[--color-muted-foreground:hsl(var(--muted-foreground))]',
].join(' ');

/** The class and style of one table row. A record no rule matches keeps its tint class alone. */
export function ruleRowLook(rowClass: string | undefined, ruleStyle: CSSProperties | undefined): PhoneCardTint {
  const fill = fillOf(ruleStyle);
  if (fill === undefined || !ONE_COLOR.test(fill)) return { className: rowClass, style: ruleStyle };
  const { className, style } = phoneCardTint(undefined, ruleStyle, false);
  return {
    className: className ? `${RULE_ROW} ${className}` : RULE_ROW,
    style: { ...style, '--os-rule-fill': fill } as CSSProperties,
  };
}
