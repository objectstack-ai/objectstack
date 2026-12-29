---
'@objectstack/objectql': patch
---

fix(objectql)!: an update of many records by a condition judges a computed field's own limits

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no page under `skills/**` states which writes judge a computed field's own limits; `content/docs/data-modeling/field-types.mdx` states it now

A field with a column and an `expression` can declare its own `min`, `max`, `required` or length. An edit by id refused a computed value that breaks one. An update of many records by a condition (`multi: true`) stored it without a word.

- **The value such an update would store is now judged by the field's own limits**, with the same error an edit by id gives. As by id, the limits of a computed field that is also `readonly` are not judged.
- **A value the caller sent for the computed field is no longer judged there.** It never stands, so an update that brings the value back under the limit and also carries the old one is now stored, as it is by id. The documentation already promised this ("the write still succeeds and reports the field as dropped"). The sent value is still reported as dropped, or refused under `strictReadonlyWrites`.

**BREAKING**: an update by a condition that went through can now be refused.

- **FROM.** With a `fee` computed as four times the quantity and limited to 500, setting the quantity of all matched records to 200 answered with success and stored a `fee` of 800 on each.
- **TO.** It is refused with `VALIDATION_FAILED`, with an error on `fee` (`max_value` here; `min_value`, `required`, a length, or whatever else an edit by id answers for that field), and no record is written.
- **Fix.** The request has no other form: correct the value it writes, or the field's limit if that is wrong. In a flow, this is the `update_record` step that matches many records. It holds for every `multi: true` update, one whose condition matches a single record included.

A record that is over its limit already stays open to an update by a condition that does not move the computed value. No stored record is changed by the upgrade.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or public export changes and no stored row is rewritten; what narrows is the answer to one data write, an update by condition whose computed value breaks the field's own declared limit, and that request has no rewritten form -->
