---
'@objectstack/runtime': patch
---

fix(runtime): `get_metadata_item` without `state` answers the `version` a following save takes

Clause-②: no
Metadata-protocol: none

The MCP authoring door's `get_metadata_item`, read without `state`, serves the pending draft where one exists and the published item otherwise, and answered no `version`. An agent that then saved the item had no token for `save_metadata_draft`'s `ifMatch`: it guessed, and the save was refused (`VALIDATION_ERROR` on `ifMatch`, or `409 METADATA_CONFLICT`) until it read again with `state`.

The answer now carries the `version` of what it served: the pending draft's when it says `draft: true`, the published item's otherwise, the same token a read with that `state` answers. A save pinned to it is written. The tokens are read before the item is served, so a change made while the item is read leaves the token older than what was served, and a save pinned to it is refused naming the current version rather than written over a change the caller never saw. A draft published, discarded or first saved while the item is read leaves the answer with no `version`; read it again. `version: null` means save without `ifMatch`. A read with `state` answers as before, and the protocol's `previewDrafts` read is unchanged.
