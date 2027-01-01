---
"@objectstack/driver-sql": patch
---

fix(driver-sql): on PostgreSQL a text a bit column cannot hold is refused with the field's name before the statement runs

Clause-②: yes (narrowing)
Metadata-protocol: none

**BREAKING** for a write to a `bit(n)` or `bit varying` column of an external table on PostgreSQL. PostgreSQL judges the text as MySQL does. It concerns a column of more than one bit behind a field that is neither a yes/no nor a number, which before this release is a text field bound by hand. A `bit(1)` is left alone.

- **A write.** FROM: an empty text or `B1` on a `bit(n)`, and too many digits on a `bit varying(n)`, answered a server error that named no field. `x05` and `b00000101` were stored as the digits they stand for, and so was a number whose digits are 0s and 1s, such as `10000101`. TO: a `bit(n)` takes exactly n characters of 0 and 1. A `bit varying` takes only 0s and 1s, at most as many as its length, and also an empty text. Anything else is refused with the field's name, and nothing is written: the driver answers `400 VALIDATION_FAILED`, which over HTTP is `422 EXTERNAL_WRITE_REFUSED`. Send the digits as a text: `00000101` in place of `x05`, and `"10000101"` in place of the number.
- **A record looked up by a `bit` key.** FROM: a text that is no value of the column, such as `5`, could answer a server error, and an update or a delete by `x05` reached the record `00000101`. TO: both find no record, in a filter, an update and a delete.

<!-- adr-0087: not-required (no-migration-prescription) only values sent in a write change, no metadata key or stored definition does, so there is nothing a rewrite of the metadata could carry -->
