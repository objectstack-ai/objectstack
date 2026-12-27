---
'@object-ui/core': patch
'@object-ui/plugin-form': patch
---

A field named `owning_business_unit_id` is the app's own: the platform adds no such column any more (ADR-0117). A form now sends the value the user entered in it, and a predicate that reads it on a record whose object does not declare it is judged as any undeclared field is.

FROM: `SERVER_OWNED_FIELD_NAMES` (`@object-ui/plugin-form`) and `PLATFORM_RECORD_COLUMNS` (`@object-ui/core`) named it, so a form dropped the value without a word. TO: neither does. Nothing to change: against an older server, the column's own `system` flag keeps it out of a form's write.

Clause-②: no
Metadata-protocol: none
