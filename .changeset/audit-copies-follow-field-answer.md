---
'@objectstack/plugin-audit': patch
---

fix(audit)!: the audit copies of a record are served only where the reader's field answer can be had

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, stored row or metadata shape changes; what narrows is what a read serves a reader, and a value withheld from a reader has no rewritten form -->

The values the activity stream and the compliance ledger hold of a record follow the record's own door. Where a field-visibility service is installed but cannot say which fields of the record a reader may see, none of them is served to that non-system reader: an activity row about the record (`GET /api/v1/data/sys_activity`) is served without its `summary`, `record_label`, `metadata`, `changed_fields` and `milestone_key`, an update row is withheld as a row (its count agrees), a text naming a record of such an object by its title is not served, a ledger row (`GET /api/v1/data/sys_audit_log`) is served without its `old_value` and `new_value`, and a query over any of those columns by that reader is refused (`403 PERMISSION_DENIED`). No sign is served on these rows.

**BREAKING**: FROM: the activity stream and the compliance ledger served a record's values whole to a reader no field answer could be had for. TO: they are withheld from a non-system reader when a field-visibility service is installed but cannot answer for that reader about the record's object.

Unchanged: a reader with a field answer is served the values narrowed to it, a system read is served them whole, and with no field-visibility service installed the values are served whole, as the record is, on every read the last release served them on.
