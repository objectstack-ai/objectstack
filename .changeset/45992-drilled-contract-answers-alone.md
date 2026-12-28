---
'@objectstack/runtime': patch
---

fix(runtime)!: the metadata draft door's answers no longer repeat the item listing, nor carry indentation (#45992)

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what narrows is one answer of an MCP tool, which no metadata and no metadata migration reads -->

**BREAKING** for an MCP client that reads the item listing off a drilled contract answer of `list_metadata_items`.

- FROM: a call with `contract: true` and a `contractPath` answers `type`, `count`, `items` and `contract`.
- TO: it answers `type` and `contract` alone.

Fix: read the listing with a `contract: true` call that has no `contractPath`. That answer still carries `count` and `items`, as before.

Every answer of the door is also JSON without indentation now. What it parses to, and which contracts fit under the reply cap, do not change.

On four large recorded builds this is 18% less tool output for the model to carry.
