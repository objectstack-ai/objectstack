---
'@objectstack/objectql': patch
---

fix(objectql)!: an update by id judges a computed field on what the `beforeUpdate` hooks leave

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no page under `skills/**` states which writes judge a computed field's own limits; `content/docs/data-modeling/field-types.mdx` states it

A field with a column and an `expression` can declare its own `min`, `max`, `required`, length or options. An update by id judged the value computed before the `beforeUpdate` hooks and computed it again after them. When a hook, and not the caller, changed an input, the new value was stored without a word.

- **The value stored is now the one judged**, once, with the same error as before. An update by a condition already did this.
- **A value that never comes to be stored no longer refuses the update.** When a hook brings the value back within its limit or writes the computed field itself, or a `readonlyWhen` lock takes the input the caller sent back out, the update is now stored. It was refused over the value from before.
- **When another field of the request is wrong too**, that field is named first and the computed one once it is corrected, as in an update by a condition. Both were named together before.

**BREAKING**: an update by id that went through can now be refused.

- **FROM.** With a `fee` computed as four times the quantity and limited to 500, and a hook that sets the quantity to 200, an edit of the title answered with success and stored a `fee` of 800.
- **TO.** It is refused with `VALIDATION_FAILED`, with an error on `fee` (`max_value` here; `min_value`, `required`, a length or an option for the other limits), and nothing is written, the hook's other changes to the record included.
- **Fix.** The request has no other form: correct what the hook writes, or the field's limit if that is wrong.

A record that is over its limit already stays open to an update that does not move the computed value. No stored record is changed by the upgrade.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or public export changes and no stored row is rewritten; what narrows is the answer to one data write, an update by id where a hook makes a computed value break the field's own declared limit, and that request has no rewritten form -->
