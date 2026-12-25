---
'@object-ui/app-shell': patch
---

fix(ui): Duplicate on a line's own page reads the create condition against the line's parent

Clause-②: no
Metadata-protocol: none

A child object's `userActions.create.visibleWhen` was judged with no record on the child's own record page. Under `record.stage != 'closed'` Duplicate was missing under every parent, and under a condition guarded with `has(...)` it was offered under a closed one. It now reads the parent the copy goes under, as New on that parent's page does. `disabledWhen` greys it the same way.

- The parent is the record the `master_detail` field points at. An object without one is judged by the records its form's single-value lookups point at, and Duplicate is offered when one of them admits it and none refuses it. A record that lacks the field the condition reads has no say.
- The parent is read only when the object declares such a condition, and Duplicate is not offered until it has answered.
- With no parent set, or one this person cannot read, the condition binds no record, as before.
