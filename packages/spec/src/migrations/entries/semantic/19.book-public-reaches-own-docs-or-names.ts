// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Two narrowings of what a public book claims (ADR-0046 §6.7), one upgrade-guide
// entry: the resolver reads a `'public'` book's rules and a doc's own `group`
// placement as reaching only the docs owned as the book is owned, and the
// author-time rule `book-public-catch-all-include` refuses a public book whose
// group claims by the catch-all. No key is removed and no D2 conversion exists:
// which pages a public book publishes is a choice only its author can make. No
// relevance question beyond declaring books: the runtime save door judges a
// book written through Studio, REST `/meta` or MCP too.
export const entry: SemanticMigration = {
  id: 'book-public-reaches-own-docs-or-names',
  surface:
    'A book whose `audience` is `\'public\'`: its group rules (a name pattern, a tag, a `...` rest) and a doc\'s own '
    + '`group` placement now reach only the docs owned as the book is owned — the book\'s own package\'s docs, or, '
    + 'for a book bound to no package, the docs bound to none; a public book whose group claims by `include: \'*\'` '
    + 'is refused (`book-public-catch-all-include`, an error from `os validate` / `lint` / `build` and from the '
    + 'runtime publish gate)',
  replacement:
    'Claim the book\'s own pages by name: a namespace glob (`include: \'<namespace>_*\'`), a tag include or pinned '
    + '`pages`. A doc of another package, or bound to no package, enters a public book only where a group pins its '
    + 'exact name (a group\'s `pages`); keep `\'...\'` in that group\'s `pages` (add it when the group first gains '
    + '`pages`) to keep the group\'s rule members and the docs placed in it by their own `group` (a group with '
    + '`pages` keeps them only through `\'...\'`). The pin lists such a doc and does not publish it: its governing '
    + 'books decide who reads it (entry `doc-audience-decided-by-governing-books` names how to publish it)',
  reason:
    'What a public book carries is always its author\'s decision: a rule or a doc\'s own placement no longer adds a '
    + 'page the book does not own. A doc it stops carrying keeps the audience the other books that claim it give it, '
    + '`\'org\'` when none does, and the book-tree read names each such doc in the server log with the fix. Stored '
    + 'books are not rewritten or refused at boot; the next save or publish of a public catch-all book is refused '
    + 'with the fix named.',
  acceptanceCriteria:
    'os validate reports no `book-public-catch-all-include`; every page each public book is meant to list from '
    + 'outside its own package is pinned by name, and its tree lists it to signed-in readers.',
  relevantWhen: { kind: 'stack-declares', keys: ['books'] },
};
