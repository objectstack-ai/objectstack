---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): a locked record's refusal names it only by a field the writer may read

Clause-②: no
Metadata-protocol: none

The `RECORD_LOCKED` refusal raised while an approval holds a record names that record by its display field only when the field is one a caller can be served: a display field declared `internal: true`, or of a credential type (`secret`, `password`), never titles it. When the field-visibility source cannot answer, the refusal names no title. In both cases the refusal keeps its code (`RECORD_LOCKED`), its status (409) and its sentence, naming the object's label: "This Opportunity is locked while an approval is in progress, …". An ordinary display field still names the record as before.
