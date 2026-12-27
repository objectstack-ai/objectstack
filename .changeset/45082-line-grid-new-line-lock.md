---
"@object-ui/fields": patch
"@object-ui/plugin-form": patch
---

A field that is "set on create, then fixed" (`readonlyWhen` true) can be filled in on a new line of a line grid.

The grid judged `readonlyWhen` on every row, so the field was locked on a line that was not saved yet. If the field was also required, the line could not be saved at all. The grid now judges `readonlyWhen` on stored lines only, whatever the rule reads, the same way the server and the record form judge it. A line is new when it has no stored id, and a duplicated line is new. This holds in the parent's form and in the grid on a record page.

A stored line stays locked as before, also right after its first save. `requiredWhen` and `visibleWhen` are read as before. A column the person may not write stays locked on every line, a new one too, and so does a computed amount whose inputs the person may not read.

A rule that reads the parent, such as `parent.status == 'paid'`, no longer locks a line that is being added. To refuse new lines under a closed parent, use a validation on the child object, or `closedStates` on the parent.

Clause-②: no
Metadata-protocol: none
