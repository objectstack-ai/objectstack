---
'@objectstack/spec': minor
'@objectstack/service-knowledge': minor
'@objectstack/platform-objects': minor
'@objectstack/lint': minor
---

feat(knowledge): a knowledge source may declare `expand.follow`, so a hit brings the record each of its lookups points at

Clause-②: yes
Metadata-protocol: added

A knowledge source may now declare `source.expand.follow`, a list of its `lookup` or `master_detail` fields, each also listed in `metadataFields`: each hit of that source brings, for each field, the record it points at, so an answer names a meeting note's account without a second call. On a `search_knowledge` answer they ride on the hit as `related`, a list of `{ field, object, id, title? }`, the title being the related object's display field.

```ts
source: {
  kind: 'object',
  object: 'meeting_note',
  content: ['subject', 'body'],
  metadataFields: ['account'],
  expand: { follow: ['account'] },
},
```

The hop brings a name, not content: the id is read from the hit's record as it reads now, and the related record is read as the person asking, under the gates a read through the record tools passes (its package is not disabled, the API serves it for `get`, a system object opts into AI reads with `enable.aiReadable`, and their row-level security and sharing); the title is answered only where they may query the display field. A related record they may not read, one that no longer exists and an empty lookup all bring nothing, with no marker and no count. A multi-value lookup brings the first 10 records it names (`KNOWLEDGE_EXPAND_MAX_FOLLOW_RECORDS`), in the order it holds them. One hop only. Nothing of it is stored in an index.

A member is refused when it is written if it is not one of `metadataFields`, or names a field twice; and, at a save through Studio, the metadata API or MCP and by `os validate` and the publish gate (the new rule `knowledge-source-follow-brings-nothing`), if the hop could bring nothing through it: a field that is not a `lookup` or `master_detail` field (a `user` field names a person), one that declares no `reference`, or one whose target the record tools serve to no caller (an object the API does not serve for `get`, or a system object without `enable.aiReadable`). Each refusal names the member and the fix. `follow` enters neither the index fingerprint nor the recipe hash, so adding it rebuilds nothing. A source without it answers exactly as before. `KnowledgeHit` gains no member, `IKnowledgeService.search` keeps its signature, and the tool takes no new argument; `KnowledgeService.searchWithRefusals` answers the related records beside the hits in `expansions`, present only when a hit brings anything.

New exports from `@objectstack/spec/ai`: `KNOWLEDGE_EXPAND_MAX_FOLLOW_RECORDS`; from `@objectstack/service-knowledge`, the types `SearchKnowledgeRelated` and `KnowledgeRelated`. The knowledge source form in Studio offers the key as "Related records" under "Bring with a hit". Nothing to migrate.
