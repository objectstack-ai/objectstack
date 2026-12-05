---
'@objectstack/service-knowledge': patch
'@objectstack/knowledge-turso': patch
---

feat(knowledge): one timing line per knowledge search

Clause-②: no
Metadata-protocol: none

Every knowledge search (each `search_knowledge` call, on every door) now logs one structured line when it ends: message `[knowledge] search timing`, its object under the meta field `knowledgeSearchTiming`. It goes out at `info` on a cloud-hosted runtime (`OS_CLOUD_MANAGED=1`) and at `debug` everywhere else; there is no switch.

The line carries numbers, flags and source ids only, never the question, a record id or a passage: each source searched (its id as an answer names it, the retrieval mode, and its record scope counted as kind, term count and id count), `topK`, whether the search grouped, the hits answered, the sources refused, whether the refill round ran, whether the search threw, the store's database request count, and milliseconds for `total`, `embed` (the query's one embedding), `queue_wait`, `statements` (the store's requests, summed), `visible_ids` (the caller's readable records, read before ranking) and `permission_recheck`. Each segment is a sum over the search; one that did not run is `null`.

`queue_wait` and `statements` come from the store. `@objectstack/knowledge-turso` reports them: the time each of a search's calls waited on the client's in-process queue before its work started, and its requests to the database. No adapter contract field carries them; the store publishes them per search call on a Node diagnostics channel the service reads, and publishes nothing while no service listens. A store that reports nothing (today `@objectstack/knowledge-pgvector`) leaves those two `null`; every other segment is measured by the service for any store. The line costs a few clock reads per search, no database read and no embedding call.

Nothing a caller is answered changes, and the turso store's queue keeps its order.
