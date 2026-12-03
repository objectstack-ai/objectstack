---
'@objectstack/metadata-core': patch
---

**Shipped in 19.0.0-next.3**, whose CHANGELOG missed this entry; listed here one prerelease late.

feat(metadata-core): the field-level-security scrub serves an object's closed states without the fields a caller cannot read

Clause-②: yes (widening: one new optional authorable key, `ObjectSchema.closedStates`)
Metadata-protocol: added

`closedStates` (ADR-0162 D1) is classified in the object-schema FLS reference table as a map keyed by this object's fields: an entry whose field is denied to the caller is left out of the served definition, and a map left empty is deleted. The listed values are option codes, never field references, so a value spelled like a denied field is served as written. The stored declaration is untouched.
