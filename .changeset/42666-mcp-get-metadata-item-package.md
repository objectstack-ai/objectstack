---
'@objectstack/runtime': patch
---

feat(runtime): the MCP `get_metadata_item` tool takes an optional `package`

Clause-②: yes (widening)
Metadata-protocol: none

`get_metadata_item` accepts `package`, a package id, and reads that package's item: every read the tool makes (the pending draft, the published version and the served item) names it, so the `version` answered is the token of the item served and a `save_metadata_draft` into the same package takes it as `ifMatch`.

A name two enabled packages hold, in drafts or published, still answers `409 RESOURCE_CONFLICT` naming them when `package` is omitted. That refusal now also says that passing one of those ids as `package` resolves it. Before, the tool had no way to name a package, so such a draft could be listed with `list_drafts` and not read.

The in-process authoring registry (`createInProcessAuthoringRegistry`) serves the same tool and takes the same input. A call without `package` reads as before.
