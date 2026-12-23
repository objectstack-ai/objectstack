/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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
  /** The `Card` root. */
  root: string;
  /** Added to the root while the list is empty. */
  emptyRoot: string;
  header: string;
  content: string;
  /** Added to the phone's card gallery, which brings an inset of its own. */
  gallery?: string;
}

const CARD_FACE: RelatedListFace = {
  root: 'shadow-none border-border/60 bg-transparent',
  emptyRoot: 'bg-muted/10',
  header: 'py-3 px-4 sm:py-3 min-h-12 sm:min-h-0',
  content: 'pt-0 pb-4 px-4',
};

const BARE_FACE: RelatedListFace = {
  root: 'rounded-none border-0 bg-transparent shadow-none',
  emptyRoot: '',
  header: 'py-3 px-0 sm:py-3 min-h-12 sm:min-h-0',
  // The surrounding card's own padding closes the block.
  content: 'p-0',
  gallery: 'p-0',
};

/** The classes `variant` draws with; anything but `bare` is the card. */
export function relatedListFace(variant: RelatedListVariant | undefined): RelatedListFace {
  return variant === 'bare' ? BARE_FACE : CARD_FACE;
}
