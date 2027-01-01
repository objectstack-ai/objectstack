---
"@objectstack/driver-sql": patch
---

fix(driver-sql): on PostgreSQL a text a bit column cannot hold is refused with the field's name before the statement runs

Clause-②: yes (narrowing)
Metadata-protocol: none

**BREAKING** for a write to a `bit(n)` or `bit varying` column of an external table on PostgreSQL. PostgreSQL judges the text as MySQL does.

- **A write.** FROM: an empty text, `B1` or too many digits answered a server error that named no field, and `x05` or `b00000101` was stored as the digits it stands for. TO: a `bit(n)` takes exactly n characters of 0 and 1. A `bit varying` takes only 0s and 1s, at most as many as its length, and also an empty text. Anything else is refused with `400 VALIDATION_FAILED` and the field's name, and nothing is written. Send the digits: `00000101` in place of `x05`.
- **A record looked up by a `bit` key.** FROM: a text that is no value of the column, such as `5`, could answer a server error. TO: it finds no record, in a filter, an update and a delete.

<!-- adr-0087: not-required (no-migration-prescription) only values sent in a write change, no metadata key or stored definition does, so there is nothing a rewrite of the metadata could carry -->
