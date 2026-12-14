---
'@objectstack/spec': minor
'@objectstack/service-knowledge': minor
'@objectstack/platform-objects': minor
---

feat(knowledge): a knowledge source may declare `expand.window`, so a hit brings its neighbouring passages

Clause-②: yes
Metadata-protocol: added

A knowledge source may now declare `source.expand.window`, a whole number from 1 to 9: each hit of that source brings the passages within that many places on each side of its own, in the same document, so an answer is not cut off mid-passage. On a `search_knowledge` answer they ride on the hit as `neighbours`, a list in document order of `{ offset, snippet, headingPath? }`, where `offset` is the signed distance from the hit's passage (`-1` the passage before, `1` the one after).

```ts
source: {
  kind: 'object',
  object: 'policy',
  content: ['title', 'body'],
  split: { strategy: 'markdown' },
  expand: { window: 1 },
},
```

Neighbours are not hits: `topK` does not count them, and a passage already in the answer, as a hit or beside an earlier hit, is not brought twice. Under `granularity: 'record'` they are the neighbours of the passage that stands for the record. They are cut again from the record as it reads now, and only when its document is the one the index holds and the hit's passage is found in that cut with the same text; otherwise, and on a store that does not take the service's passages (`capabilities.chunks`, logged once), the hit is answered as before, without them. A record found behind its index is repaired, as the record-level freshness check repairs one. No store is asked again and nothing is embedded.

`window` is refused when it is written on a source whose split is `whole` (a document is one passage there), and when it is not a whole number from 1 to 9; the bound keeps a hit with its neighbours within the 20 passages per answered hit a search may read. `expand` enters neither the index fingerprint nor the recipe hash, so adding it rebuilds nothing. A source without `expand` answers exactly as before. `KnowledgeHit` gains no member, `IKnowledgeService.search` keeps its signature, and the tool takes no new argument; `KnowledgeService.searchWithRefusals` answers the neighbours beside the hits as `expansions`, present only when a hit brings any.

New exports from `@objectstack/spec/ai`: `KnowledgeExpandSchema`, its `KnowledgeExpand` and `KnowledgeExpandParsed` types, and `KNOWLEDGE_EXPAND_MAX_WINDOW`; from `@objectstack/service-knowledge`, the types `SearchKnowledgeNeighbour`, `KnowledgeNeighbour` and `KnowledgeHitExpansion`. The knowledge source form in Studio offers the key under "Bring with a hit". Nothing to migrate.
