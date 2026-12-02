---
'@objectstack/metadata-protocol': patch
'@objectstack/runtime': patch
---

fix(metadata-protocol): a `list_drafts` verdict no longer re-collects its package for every draft

Clause-②: yes (widening: the exported `ObjectStackProtocolImplementation#getMetaItem` request type gains one optional in-process member, `packageClosures`; a caller that omits it behaves exactly as before)
Metadata-protocol: none

The open MCP draft door's `list_drafts` judges each draft with a strict draft read and a publish judgement. The judgements already shared one publish closure per package (the package's other drafts), but the strict draft read folded its own publish verdict into `_diagnostics` without it, so it collected the whole package again for every draft. One verdict cost about 25 + P queries, where P is the number of drafts in the package, and a whole list P × (25 + P).

`ObjectStackProtocolImplementation#getMetaItem` now takes an in-process `packageClosures` map, the one `draftPublishJudgement` already takes, and hands it to the strict draft read's folded judgement. The door passes the map its judgements use, so the closure is collected once per package per `list_drafts` call. Measured on SQLite, one package: 10 drafts 352 → 242 queries, 50 drafts 3752 → 1202, 100 drafts (50 judged under the door's cap) 6302 → 1252; about 23 queries per verdict whatever the package's size, plus one collection of the package.

Nothing a caller can send over the wire changes. The key is not read from any HTTP or MCP request, and only a `Map` is taken, which no JSON body or query string decodes to. A `/meta` draft read names no map: it collects its own closure on every read and folds the same `_diagnostics` as before. A map lives for one `list_drafts` call; nothing is kept between calls.
