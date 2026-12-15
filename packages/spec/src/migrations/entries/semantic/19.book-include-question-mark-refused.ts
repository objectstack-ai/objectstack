// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing of the value a book group's `include` name pattern may hold
// (ADR-0046 §6.2.1): the pattern grammar is doc-name characters plus one
// wildcard, `*`, so a `?` is refused at publish. No key is removed and no D2
// conversion exists: what a `?` was meant to match is the author's call, and
// no `*` spelling says "one optional character". Refused at publish, not at
// load: an artifact already built loads past it with a finding
// (`AT_REST_TOLERATED_RULES`, whose id is this entry's). Same relevance
// question as the book entries beside it: a stack that declares books (the
// runtime save door judges a book written through Studio, REST `/meta` or MCP
// too).
export const entry: SemanticMigration = {
  id: 'book-include-question-mark-refused',
  surface:
    'A book group\'s `include` name pattern that holds a `?`: refused at publish (`os validate` / `lint` / '
    + '`build`, `defineStack`, and saving the book through Studio, REST `/meta` or MCP). `*` is the only '
    + 'wildcard of the pattern; every other character is matched as written',
  replacement:
    'Write the pattern with `*` (`crm_guide*` matches `crm_guide` and `crm_guides`), or pin each name in the '
    + 'group\'s `pages`; keep `\'...\'` in those `pages` to keep the group\'s rule members.',
  reason:
    '`?` is not part of the pattern grammar and is refused. Stored and published books still load; the next '
    + 'save or publish of such a book is refused with the fix named.',
  acceptanceCriteria:
    'os validate reports no `include` pattern holding a `?`; each group claims the docs it is meant to.',
  relevantWhen: { kind: 'stack-declares', keys: ['books'] },
};
