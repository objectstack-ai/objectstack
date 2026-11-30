// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #38728 — a knowledge search (@objectstack/service-knowledge) whose source's
// adapter throws from `search` with an error that carries no ADR-0112 `code`
// and `status` (an embedder that cannot be reached, a timeout outside the
// store) now refuses that source as SERVICE_UNAVAILABLE (503) instead of
// answering it as no hits. It narrows what a search answers with success; no
// metadata key or schema changes, so there is no tombstone and no stored row
// to rewrite. Not converted: what a caller does with a refused source is the
// caller's code, not metadata.
export const entry: SemanticMigration = {
  id: 'knowledge-search-uncoded-adapter-throw-refused',
  surface:
    'A knowledge search through the search_knowledge tool (its executor, and its MCP HTTP and stdio faces) or the '
    + 'in-process KnowledgeService.search / searchWithRefusals, when a searched source\'s adapter throws from search '
    + 'with an error that carries no ADR-0112 code and status: (a) the only searched source throws, which answered '
    + 'success with no hits; (b) a source that answered the first round throws on the refill, whose first-round '
    + 'survivors were served',
  replacement:
    'Read refused and the 503 instead of treating an empty answer as no match: (a) the search is rejected '
    + 'SERVICE_UNAVAILABLE / 503 with refused naming the source (the search_knowledge executor rejects, MCP answers '
    + 'an error result with that envelope, in-process search rejects); with other sources searched too, those still '
    + 'answer and the failing one is listed in refused; (b) the source\'s first-round hits are dropped and it is '
    + 'refused for the whole search, as a coded refusal of the refill already was. An operator repairs the adapter '
    + 'or embedder the service\'s error log line names.',
  reason:
    'An adapter that throws did not search its source, so answering it as no hits told the caller that nothing '
    + 'matched when nothing was looked at. A coded refusal was already named in refused; an uncoded throw now is '
    + 'too, under the code this service already answers for an adapter that cannot serve. The caller reads a '
    + 'platform sentence naming the source, never the thrown message, which can carry hosts, SQL or keys; the '
    + 'operator\'s error line keeps it. No stored metadata changes shape and nothing is refused at boot or at save.',
  acceptanceCriteria:
    'With every knowledge source\'s adapter and embedder reachable, a search answers as before: hits, and refused '
    + 'empty. A search whose adapter is made to throw answers refused naming that source with code '
    + 'SERVICE_UNAVAILABLE, and, when it is the only source searched, rejects with status 503.',
};
