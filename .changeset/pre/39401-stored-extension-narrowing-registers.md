---
'@objectstack/metadata-protocol': minor
'@objectstack/spec': minor
---

fix(metadata-protocol): a stored object extension row that a field rule narrowed after it was stored now registers at boot, and the boot names the upgrade entry to follow

Clause-②: no
Metadata-protocol: semantic
Skills-docs: none — no skill teaches what the boot does with a stored extension row; the two upgrade entries carry the new sentence

A stored `object_extension` row whose body the current `ObjectExtensionSchema` refuses (written in Studio before a `FieldSchema` narrowing such as `field-precision-zero-refused` or `field-option-value-repeated-refused`) was skipped at boot, so every field the extension adds disappeared from the object with only a `warn` that the row failed to hydrate. Such a row now registers, as a stored `object` row does: the refused field is kept as stored, every other field and the extension's own defaults (`priority`) as the schema parses them. The boot logs one `error`-level `[metadata_spec_invalid]` line naming the row and its package, each refused path with the upgrade entry that narrowed it, the consequence and the fix (Studio, or `PUT /api/v1/meta/object_extension/NAME`). Writes stay gated: the next save or publish of the row is refused with 422 until it is corrected. The two upgrade entries' text now says so. A row with no object to extend (no `extend`) is still refused.
