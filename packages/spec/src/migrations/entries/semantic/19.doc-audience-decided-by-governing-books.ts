// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing of whose `audience` counts for a doc (ADR-0046 §6.7), not of any
// key: a doc's readers are decided by its governing books, the books of its
// own package and the environment's own books. Every other book that lists the
// doc (a pinned page, a group scoped to another package, a name or tag rule, a
// doc's own `group`) is a pointer: it may restrict a doc its governing books
// leave unclaimed and never opens it, so a `'public'` book's exact-name pin
// lists the doc without publishing it. No key is added, removed or re-shaped
// and no stored row changes shape, so no tombstone and no D2 conversion: which
// book should publish a page is a choice only the page's owner can make. Same
// relevance question as the reach entry beside it: a stack that declares books.
export const entry: SemanticMigration = {
  id: 'doc-audience-decided-by-governing-books',
  surface:
    'A book that lists a doc it does not govern (a doc of another package; for a book of a package, also a doc '
    + 'bound to no package), by a pinned page, a group scoped to another package (`group.package`), a name or tag '
    + 'rule, or the doc\'s own `group`: the book\'s `audience` no longer decides who reads that doc. A doc\'s readers '
    + 'are decided by its governing books, the books of its own package and the environment\'s own books; where '
    + 'none of them claims the doc, another book may still restrict it but never opens it, and a `\'public\'` '
    + 'book\'s exact-name pin lists it without publishing it',
  replacement:
    'To publish such a page, or open it to every signed-in member, claim it with that audience from a book of the '
    + 'page\'s own package; for a page bound to no package, move it into a package you own (Studio\'s package menu) '
    + 'and claim it from that package\'s book; for a page of a package you customize, declare an override of that '
    + 'package\'s book in its customization package with the audience you mean. Pinning the page\'s exact name in '
    + 'another package\'s book still lists it there, read as its governing books say.',
  reason:
    'Who reads a page is its owner\'s decision, its package\'s or the tenant\'s, never another party\'s table of '
    + 'contents: a book that lists a page it does not govern is a pointer. Such a book opened another package\'s '
    + 'gated page to every member, and a public book\'s pin published it to anonymous visitors, without the '
    + 'owner\'s word. Nothing is rewritten and no book is refused: which book publishes a page is a choice only its '
    + 'owner can make. The book-tree read names each page a public or members book lists but does not open in the '
    + 'server log, with these routes.',
  acceptanceCriteria:
    'Every page a public book is meant to publish, or a members book to open to every member, is claimed with '
    + 'that audience by a book of its own package, an environment book, or a declared override of its package\'s '
    + 'book; the book-tree read logs no page that a book lists and does not open, other than ones meant that way.',
  relevantWhen: { kind: 'stack-declares', keys: ['books'] },
};
