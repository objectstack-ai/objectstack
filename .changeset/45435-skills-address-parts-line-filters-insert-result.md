---
'@objectstack/skills': patch
---

docs(skills): the data skill teaches `requiredParts`, the line grid's `{ $record }` filters, and what an insert hook leaves as its result

Clause-②: no
Metadata-protocol: none

Three texts of `objectstack-data`:

- **`rules/field-types.md` § Enhanced Types.** `address` is no longer listed as a type with no config. It takes `requiredParts`: any of `street`, `city`, `state`, `postalCode` and `country`. A write that sends the address must fill each listed part once any part is filled, or when the field is `required`. `countryCode`, `formatted`, an empty list, a repeated part and the key on another type are refused.
- **`rules/field-types.md` § Lookup.** A field's own `{ $record }` lookup filters resolve in a record form and in a lookup cell of a line grid that edits child records in place. There the record is the line, with its unsaved cells. A path through the line's relationship to its parent reads the header as it stands on screen, unsaved values included. The page said "in a record form only".
- **`references/data-hooks.md` § `result`.** An `afterInsert` hook never sets `ctx.result` to empty or to anything but a record. To hide a field it deletes the key from the record.

Each file pays for its new text by deleting text it said twice. `field-types.md` ends three bytes shorter and its token ceiling goes down by one. `data-hooks.md` ends at the same size.
