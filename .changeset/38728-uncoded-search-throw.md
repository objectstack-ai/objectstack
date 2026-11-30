---
'@objectstack/service-knowledge': patch
'@objectstack/spec': patch
---

fix(service-knowledge)!: a source whose adapter's search throws without a code is refused, never answered as no hits

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: registered knowledge-search-uncoded-adapter-throw-refused -->

**BREAKING** for a caller of a knowledge search (the `search_knowledge` tool, its MCP HTTP and stdio faces, and in-process `KnowledgeService.search` / `searchWithRefusals`) when a source's adapter throws from `search` with an error that carries no ADR-0112 `code` and `status` (an embedder that cannot be reached, a timeout outside the store). The search now names that source in `refused`, coded `SERVICE_UNAVAILABLE` (503), with a platform sentence naming the source; before, the source read as if it had matched nothing. The thrown message is not shown to the caller (it can carry hosts, SQL or keys); the operator's `error` log line keeps it, as before. Sources that answer are still served beside the refusal. A coded refusal and a source that matches nothing are unchanged.

## FROM → TO

- The only searched source's adapter throws without a code. FROM: the search succeeded with `{ hits: [] }`. TO: the search is rejected `SERVICE_UNAVAILABLE` / 503 with `refused` naming the source (the `search_knowledge` executor rejects, MCP answers an error result with that envelope, in-process `search` rejects).
- A refill fails without a code. FROM: the source's round-one survivors were served. TO: they are dropped and the source is refused for the whole search, as a coded refusal of the refill already was.

A caller reads `refused` and the 503 instead of treating an empty answer as no match. An operator repairs the adapter or embedder the `error` line names.

`@objectstack/spec` adds only the upgrade-guide entry `knowledge-search-uncoded-adapter-throw-refused`.
