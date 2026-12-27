---
'@objectstack/objectql': patch
---

fix(objectql): a computed field that reads a home amount or a base quantity stores the current value, not the one of the last save

Clause-②: no
Metadata-protocol: none

A field with a column and an `expression` was computed before the write converted amounts into the home currency and quantities into their base unit. So a field such as `record.amount_home * 2` was empty on a new record, and after every edit of the amount it kept the value of the save before. No error was shown.

- **Each value is now computed after the values it reads**, on a create, an update by id, an update of every record a condition matches, a batch and an import. This also holds for a chain: an amount that is itself computed from another home amount, its own home amount, and a total over both.
- **The import's dry run judges the same value.**
- **An amount computed from its own home amount** has no such order. It works as before: it reads the home amount of the last save.
- **An update of many records at once** is refused with `VALIDATION_FAILED` where the field would get different values on different records, as it already was for every other input of the field. Before, it stored the old values. Update those records by id.

Records saved before this release keep the wrong value until they are saved again. To correct them all, run `os migrate stored-expressions --changed` to see how many differ, then the same command with `--apply`. Run it after the upgrade: an earlier version writes the right value there too, but the next edit of the amount makes it wrong again.

An object where no computed field reads a home amount or a base quantity is written exactly as before.
