// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #38728 — a knowledge search (@objectstack/service-knowledge) whose source's
// adapter throws from `search` with an error that does not carry both an
// ADR-0112 `code` and `status` (an embedder that cannot be reached, a timeout
// outside the store) now refuses that source as SERVICE_UNAVAILABLE (503)
// instead of answering it as no hits. It narrows what a search answers with
// success; no metadata key or schema changes, so there is no tombstone and no
// stored row to rewrite. Not converted: what a caller does with a refused
// source is the caller's code, not metadata.
export const entry: SemanticMigration = {
  id: 'knowledge-search-uncoded-adapter-throw-refused',
  surface:
    'A knowledge search through the search_knowledge tool (its executor, and its MCP HTTP and stdio faces) or the '
    + 'in-process KnowledgeService.search / searchWithRefusals, when a searched source\'s adapter throws from search '
    + 'with an error that does not carry both an ADR-0112 code and status: (a) no searched source answers and at '
    + 'least one threw without a code, in two cells: (a1) every searched source throws without a code (one source, '
    + 'or several failing on the same embedder outage), which answered success with no hits; (a2) a source throws '
    + 'without a code beside a source refused with a code, none answering, which was rejected with the coded '
    + 'source\'s code and status and refused naming it alone; (b) a source that answered the first round throws on '
    + 'the refill, whose first-round survivors were served',
  replacement:
    'Read refused and the 503 instead of treating an empty answer as no match: (a1) the search is rejected '
    + 'SERVICE_UNAVAILABLE / 503 with refused naming each source (the search_knowledge executor and in-process '
    + 'search reject with refused; MCP answers an error result whose envelope is code, message and status, the '
    + 'sources named in the message); (a2) the search is rejected with refused naming both sources, and the '
    + 'rejection\'s own code and status are those of the first refusal in source order, so a 409 '
    + 'KNOWLEDGE_REBUILD_REQUIRED rejection may now read 503 SERVICE_UNAVAILABLE: read each source\'s code in '
    + 'refused, not only the top-level code. When any searched source answers, its hits are still served and the '
    + 'failing one is listed in refused. (b) the source\'s first-round hits are dropped and it is refused for the '
    + 'whole search, as a coded refusal of the refill already was. An operator repairs the adapter or embedder the '
    + 'service\'s error log line names.',
  reason:
    'An adapter that throws did not search its source, so answering it as no hits told the caller that nothing '
    + 'matched when nothing was looked at. A coded refusal was already named in refused; an uncoded throw now is '
    + 'too, under the code this service already answers for an adapter that cannot serve. The caller reads a '
    + 'platform sentence naming the source, never the thrown message, which can carry hosts, SQL or keys; the '
    + 'operator\'s error line keeps it. No stored metadata changes shape and nothing is refused at boot or at save.',
  acceptanceCriteria:
    'With every knowledge source\'s adapter and embedder reachable, a search answers as before: hits, and refused '
    + 'empty. A search whose adapter is made to throw answers refused naming that source with code '
    + 'SERVICE_UNAVAILABLE; when no searched source answers and at least one threw without a code, it rejects, with '
    + 'status 503 when every searched source threw without a code, and with refused naming every refused source.',
};
