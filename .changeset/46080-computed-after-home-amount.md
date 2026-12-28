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

**BREAKING**: two kinds of write that went through can now be refused.

1. **An update of many records by condition** that moves an input of such a field.
   - **FROM.** The update went through, and the field kept or stored a value computed over the old home amount or base quantity.
   - **TO.** Where the field would get different values on different records, the update is refused with `VALIDATION_FAILED` before anything is written. This same refusal was published in c0803b0 for every other input of a computed field; an amount that reaches the field through its home amount or base quantity escaped it.
   - **Fix.** Update those records by id, one call for each record.
2. **A write whose stored value a check reads**: a validation rule or a `requiredWhen` over such a field, the field's own `min` or `max` on a create, its `min`, `max` or `required` on an update by id, the `check` of a row permission on an update, or a unique index on the field. It holds for a create, an update, a batch row and an import row, and the import's dry run answers the same. An update by condition still does not judge the field's own limits, as for every computed field. A rule of a parent record that sums the field judges the new sum too.
   - **FROM.** The check judged a blank value on a create and the value of the save before on an update, so a write that broke it could go through. With a rule that refuses a fee over 500, an amount that makes the fee 800 was saved.
   - **TO.** The check judges the value that is stored, and refuses the write where that value breaks it.
   - **Fix.** The request has no other form: correct the amount, or the rule if it is wrong.

Records saved before this release keep the wrong value until they are saved again. To correct them all, run `os migrate stored-expressions --changed` to see how many differ, then the same command with `--apply`. Run it after the upgrade: an earlier version writes the right value there too, but the next edit of the amount makes it wrong again.

An object where no computed field reads a home amount or a base quantity is written exactly as before.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and the upgrade rewrites no stored row; what narrows is the answer to two writes: an update by condition that has no single value for a computed field, and a write whose current computed value breaks a check that judged the old value before; neither request has a rewritten form -->
