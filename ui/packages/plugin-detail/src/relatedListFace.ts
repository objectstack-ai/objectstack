/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A related list's own surface (`RecordRelatedListProps.variant`), in the two
 * words `object-metric` already uses for the same choice:
 *
 *  - `card` (default) draws the list as a card: outline, fill, side inset.
 *  - `bare` drops all three, for a list already sitting inside a card
 *    (`page:card`), so its title and its table start on that card's own edge.
 *
 * The list's content is the same in both. Two faces have no card of this
 * list's own to drop and do not read it: a panel of the record page's related
 * column, and the enlarged tab.
 */
export type RelatedListVariant = 'card' | 'bare';

export interface RelatedListFace {
  /**
   * The root draws an outline. Whatever sits inside a framed list draws none
   * of its own, so a list never has a box in a box (objectstack#46172).
   */
  framed: boolean;
  /** The `Card` root. */
  root: string;
  /** Added to the root while the list is empty. */
  emptyRoot: string;
  header: string;
  content: string;
  /** Padding for what is not the table (the filter, a message, the pager) where the table runs edge to edge. */
  inset: string;
  /** Added to the phone's card gallery, which brings an inset of its own. */
  gallery?: string;
}

const CARD_FACE: RelatedListFace = {
  framed: true,
  // Clipped: the table runs to the card's edges and corners.
  root: 'overflow-hidden shadow-none border-border/60 bg-transparent',
  emptyRoot: 'bg-muted/10',
  header: 'py-3 px-4 sm:py-3 min-h-12 sm:min-h-0',
  content: 'p-0',
  inset: 'px-4 pb-4',
};

const BARE_FACE: RelatedListFace = {
  framed: false,
  root: 'rounded-none border-0 bg-transparent shadow-none',
  emptyRoot: '',
  header: 'py-3 px-0 sm:py-3 min-h-12 sm:min-h-0',
  // The surrounding card's own padding closes the block.
  content: 'p-0',
  inset: '',
  gallery: 'p-0',
};

/**
 * The lines of a document (a master-detail child of the page's record, or a
 * list a field group places in the record's body), drawn as the editor draws
 * them (objectstack#46172): a heading, then one frame round the table.
 */
const LINES_FACE: RelatedListFace = {
  ...BARE_FACE,
  header: 'pt-0 pb-2 px-0 sm:pt-0 min-h-11 sm:min-h-0 justify-center',
};

/** The one frame round a document's lines: the edit grid's. */
export const LINES_FRAME = 'overflow-hidden rounded-lg border border-border';

/**
 * The table inside {@link LINES_FRAME}, in the measures of the edit grid
 * (`GridFieldWidget` in `@object-ui/fields`): a 32px shaded header, 37px rows
 * with their line, column lines, and a shaded total row. On the table's
 * root, so it reaches every cell, the row-actions cell included.
 *
 * The shade is a flat gradient over the cell's own background: a pinned
 * header cell stays opaque, so nothing shows through it while the table
 * scrolls under it.
 */
export const LINES_TABLE = [
  '[&_thead_th]:h-8 [&_thead_th]:px-3 [&_thead_th]:py-0 [&_thead_th]:text-xs',
  // The sort mark stands before an end-aligned name, so the name ends where
  // the figures under it end. Selected by place: a column with a width of its
  // own carries no `data-auto-width-key`.
  '[&_thead_th.text-right>div>div:first-child]:flex-row-reverse rtl:[&_thead_th.text-right>div>div:first-child]:flex-row',
  '[&_thead_th]:bg-linear-to-r [&_thead_th]:from-muted/60 [&_thead_th]:to-muted/60',
  '[&_tbody_td]:h-9.25 [&_tbody_td]:px-3 [&_tbody_td]:py-0 [&_tbody_td]:text-sm [&_tbody_td]:leading-tight',
  '[&_tbody_td]:border-e [&_tbody_td]:border-e-border/40 [&_tbody_td:last-child]:border-e-0',
  '[&_tfoot_td]:h-9 [&_tfoot_td]:text-sm [&_tfoot_td]:text-foreground',
  '[&_tfoot_td]:bg-linear-to-r [&_tfoot_td]:from-muted/40 [&_tfoot_td]:to-muted/40',
].join(' ');

/**
 * The classes a list draws with. A document's `lines` take their own face
 * whatever card the page would give them; `bare` keeps its own. On a phone the
 * rows are cards themselves, so the list draws no card round them.
 */
export function relatedListFace(
  variant: RelatedListVariant | undefined,
  { lines = false, phoneCards = false }: { lines?: boolean; phoneCards?: boolean } = {},
): RelatedListFace {
  if (variant === 'bare') return BARE_FACE;
  if (lines) return LINES_FACE;
  return phoneCards ? BARE_FACE : CARD_FACE;
}
