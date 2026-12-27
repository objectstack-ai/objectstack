---
'@objectstack/objectql': patch
---

fix(objectql)!: a computed field that reads a home amount or a base quantity stores the current value, not the one of the last save

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no page under `skills/**` or `content/docs/**` states the order of computed fields and home amounts, and `content/docs/data-modeling/field-types.mdx` already states the refusal

A field with a column and an `expression` was computed before the write converted amounts into the home currency and quantities into their base unit. So a field such as `record.amount_home * 2` was empty on a new record, and after every edit of the amount it kept the value of the save before. No error was shown.

- **Each value is now computed after the values it reads**, on a create, an update by id, an update of every record a condition matches, a batch and an import. This also holds for a chain: an amount that is itself computed from another home amount, its own home amount, and a total over both.
- **The import's dry run judges the same value.**
- **An amount computed from its own home amount** has no such order. It works as before: it reads the home amount of the last save.

**BREAKING** for an update of many records by condition that moves an input of such a field.

- **FROM.** The update went through, and the field kept or stored a value computed over the old home amount or base quantity.
- **TO.** Where the field would get different values on different records, the update is refused with `VALIDATION_FAILED` before anything is written. This same refusal was published in c0803b0 for every other input of a computed field; an amount that reaches the field through its home amount or base quantity escaped it.
- **Fix.** Update those records by id, one call for each record.

Records saved before this release keep the wrong value until they are saved again. To correct them all, run `os migrate stored-expressions --changed` to see how many differ, then the same command with `--apply`. Run it after the upgrade: an earlier version writes the right value there too, but the next edit of the amount makes it wrong again.

An object where no computed field reads a home amount or a base quantity is written exactly as before.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and the upgrade rewrites no stored row; what narrows is the answer to an update by condition that has no single value for a computed field, a request with no rewritten form -->
