---
'@objectstack/skills': patch
---

docs(skills): the data skill says what `precision` counts

Clause-②: no
Metadata-protocol: none

`skills/objectstack-data/rules/field-types.md` listed `precision` on the `number` and `percent` rows with no explanation, and an author reading it wrote `precision: 0` to mean "no decimal places", which the spec now refuses. Both rows now say what the refusal says: `precision` is the total digit count, at least 1, and decimal places are `scale`. Nothing about `currency` changes: its row names neither key, and `scale` stays untaught there because a currency field refuses it.

Two restatements in the same file are cut to pay for most of it; the file goes from 18262 to 18304 bytes.
