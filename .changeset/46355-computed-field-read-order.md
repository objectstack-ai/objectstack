---
'@objectstack/objectql': patch
---

fix(objectql)!: a stored computed field is computed after the computed fields it reads, whatever order the object declares them in

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no page under `skills/**` or `content/docs/**` states the order in which stored computed fields are computed

A field with a column and an `expression` can read another one: `sum` is `record.a + record.b`, and `doubled` is `record.sum * 2`. A write computed them in the order the object declares them. With `doubled` declared first, an update by condition stored the new `sum` beside the `doubled` of the old one. No error was shown.

- **Each computed field now follows the ones it reads**, on a create, an update by id, an update of every record a condition matches, `updateEach`, a batch, the dry run, a roll-up's write of its parent, and the recompute command.
- A create and an update by id were right for two such fields. They were wrong for a chain of three, and where a hook sets the input.
- **Fields that read each other in a circle, and a field that reads itself**, are accepted as before and computed in the order they are declared, so one of them reads the value from before of itself and of a field declared after it. A field that reads one of a circle follows all of it. A loop that closes through a home amount or a base quantity is not such a circle: with `amount` calculated from `half`, and `half` from the home amount of `amount`, `amount` now follows `half` wherever it is declared.
- **A field name that is worked out while the expression runs** (`record[record.pick]`) is not seen as a read. Such a field keeps its place in the declared order, so declare it after the fields it can read.

**BREAKING**: two kinds of write that went through can now be refused, where a computed field is declared before the one it reads.

1. **An update of many records by condition** that moves an input of such a field.
   - **FROM.** The update went through, and the field kept a value computed over the old one.
   - **TO.** Where the field would get different values on different records, the update is refused with `VALIDATION_FAILED` before anything is written, as it already is for every other input of a computed field.
   - **Fix.** Update those records by id, one call for each record.
2. **A write whose stored value a check reads.**
   - **Which checks, and what each answers.**
     - A validation rule, a state machine or a `requiredWhen` over such a field, and the field's own limits on a create or an update by id: `VALIDATION_FAILED`. An update by condition still judges no computed field's own limits.
     - A unique index that holds the field, where another record has the value: `DUPLICATE_RECORD`.
     - The `check` of a row permission that reads the field, on a create and on every update, and on a create its `using` where the policy declares no `check`: `PERMISSION_DENIED`.
     - A rule of a parent record over a roll-up of the field: `ERR_SUMMARY_RECOMPUTE`. A rule that reads the field through a parent record judges the new value too.
   - **FROM.** The check judged an empty value or a value computed over the save before, so a write that broke it could go through. Two records with the same input could both be stored under a unique index, both with an empty field.
   - **TO.** The check judges the value that is stored, and refuses the write where that value breaks it.
   - **Fix.** The request has no other form: correct the input, or the rule if it is wrong.

Records saved before this release keep the wrong value until they are saved again. To correct them all, run `os migrate stored-expressions --changed` to see how many values differ, then the same command with `--apply`. Run it after the upgrade. Where a unique index holds the field and two old records come to the same value, the run leaves the second one as it was and names it in a warning ("Duplicate record refused"): correct its input first, then run the command again.

An object where no computed field reads another one is written exactly as before.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and the upgrade rewrites no stored row; what narrows is the answer to two writes: an update by condition that has no single value for a computed field, and a write whose current computed value breaks a check that judged the old value before; neither request has a rewritten form -->
