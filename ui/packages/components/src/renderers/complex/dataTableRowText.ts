/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The text on what paints a surface of its own inside a row
 * (objectstack#45049): a record chip, a neutral chip, a cell's editor, the
 * row's floating buttons.
 *
 * A host's `rowStyle` may fill a row and give the text tokens its cells read
 * the colours that read on that fill (`ObjectGrid`'s `conditionalFormatting`).
 * The surfaces named here keep the theme's fill, so they keep the theme's text
 * too. The class is this package's, beside the row and the surfaces it draws,
 * and so is its rule: a plugin's own stylesheet declares no theme token
 * (`scripts/build-plugin-stylesheet.mjs`).
 *
 * A neutral chip follows its row where only the small text is softened: the
 * row's surface is then still the theme's, seen through a tint.
 *
 * Complete literals (Tailwind builds from source text). The first has no
 * specificity, so a surface that names its own text colour keeps it.
 */
const ROW_SURFACE_TEXT = [
  '[:where(&_td_.bg-background)]:text-foreground',
  '[&_td_:is(a[data-record-link],.bg-background,.bg-popover)]:[--color-foreground:hsl(var(--foreground))]',
  '[&_td_:is(a[data-record-link],.bg-background,.bg-popover)]:[--color-muted-foreground:hsl(var(--muted-foreground))]',
].join(' ');

const NEUTRAL_CHIP_TEXT =
  '[&_td_.bg-muted]:[--color-foreground:hsl(var(--foreground))] [&_td_.bg-muted]:[--color-muted-foreground:hsl(var(--muted-foreground))]';

/** The class of a row whose inline style replaces a text token, or none. */
export function rowSurfaceText(style: object | undefined): string | undefined {
  if (!style) return undefined;
  if ('--color-foreground' in style) return `${ROW_SURFACE_TEXT} ${NEUTRAL_CHIP_TEXT}`;
  return '--color-muted-foreground' in style ? ROW_SURFACE_TEXT : undefined;
}
