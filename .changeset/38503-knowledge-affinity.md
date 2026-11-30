---
'@objectstack/spec': minor
'@objectstack/service-knowledge': minor
'@objectstack/platform-objects': minor
'@objectstack/core': minor
'@objectstack/runtime': patch
---

feat(knowledge): a knowledge source orders its hits for the person asking, `source.affinity` (`nearest` by business unit, `boost` by places)

Clause-②: yes (widening)
Metadata-protocol: added

A `knowledge_source` may now declare how its hits are ordered for the caller: `affinity: [{ field: 'business_unit', caller: 'business_unit', mode: 'nearest' }, { field: 'owner', caller: 'user', mode: 'boost', places: 3 }]`. `nearest` puts the hits of the caller's own primary business unit first, then those of each parent unit in order, then every other hit. `boost` lets a hit whose field holds the caller's user id (`caller: 'user'`) or one of their units (`caller: 'business_unit'`) pass up to `places` hits that match nothing; `places` is a whole number from 1 to 20 (`KNOWLEDGE_AFFINITY_MAX_PLACES`, the most hits one `search_knowledge` answer carries). Several entries add.

It re-orders by position and never by score: each hit keeps the `score` its store answered, only that source's hits move among the places they hold, nothing is dropped or added, and the move happens before the cut to `topK` (inside the refill cap, under chunk and record granularity alike). A source without `affinity`, and every search by the system identity, answers exactly as before. The caller's facts are resolved at most once per search, only when a hit in the list belongs to a source that declares an entry, and only the facts its entries read: `user` is the search's own user id and reads no row; `business_unit` reads the caller's user row and each unit up the chain as the caller may read them (a unit they may not read ends the chain), and no organization row. A fault reading the units leaves them out and keeps the `user` fact. A fact is never a tool argument or a value a client supplies. `affinity` enters neither the index fingerprint nor the recipe hash, so it rebuilds nothing (listing a new field in `metadataFields` for it does).

The parse refuses, each with the fix: a `field` not listed in `metadataFields`; a `mode` other than `boost` or `nearest` (`filter` is answered that narrowing is the search scope and who may read a record is sharing); a `caller` other than `user` or `business_unit`; a second `nearest`; `nearest` with `caller: 'user'`; `places` missing on a `boost`, present on a `nearest`, or outside 1 to 20. Saving a source through Studio, the metadata API or MCP also refuses a `field` that does not point at `sys_user` (for `user`) or `sys_business_unit` (for `business_unit`). Studio's knowledge source form offers the key as an "Order for the asker" JSON field.

`@objectstack/core` now exports `resolveCallerIdentity` (with `CallerIdentity`, `CallerBusinessUnit`, `CallerRecordReader` and `CALLER_UNIT_CHAIN_MAX_DEPTH`), the one resolver of the caller's own user, organization and business-unit chain that the MCP door's `get_current_user` already used; `@objectstack/runtime` now imports it from there, with no change in behaviour; through the runtime's wildcard re-export of `@objectstack/core`, the same five names are now also reachable from the root of `@objectstack/runtime`.
