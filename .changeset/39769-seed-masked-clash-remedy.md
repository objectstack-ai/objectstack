---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the seed refusal between two packages no longer offers "the same value" for a masked column

Clause-②: no
Metadata-protocol: none

Text only; no record that loaded is refused now, and none that was refused loads.

When two packages' seed data write one record and both set a masked column (`secret`, `password`) on it, the later record is refused without comparing the two values. The message still offered "gives it the same value" as a way out, and an author who followed it was refused again.

- **Only masked columns clash:** the message offers the two remedies that settle it: one of the two packages stops setting the column on this record, or makes its dataset `ignore`.
- **A masked and a plain column clash together:** the message offers the same two remedies, and says which plain columns the same value would settle.
- **Only plain columns clash:** the message is unchanged. So is the message for two datasets of one package, which never judges a masked column.
