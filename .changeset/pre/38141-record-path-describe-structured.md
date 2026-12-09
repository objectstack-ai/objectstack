---
'@objectstack/spec': patch
---

docs(spec): the `{ $record }` describes name the structured-field refusal too

Clause-②: no
Metadata-protocol: none

The descriptions of `LookupFilterRecordReferenceSchema` and of `lookupFilters[].value` (and the field reference generated from them) said only that a `{ $record }` path through a multi-valued field is not resolved. Lint also refuses a path whose first field, or whose leaf behind the hop, is a structured field (json, address, location, repeater and the like). Both describes now name both cases, in the words the relationships guide and `os lint --explain object-field-ref-unknown` use. Text only; nothing an author can write changes.
