---
'@objectstack/skills': patch
---

docs(skills): the data-hooks reference lists the `afterFind` result shapes the engine passes and points masking to field-level configuration

Clause-②: no
Metadata-protocol: none

In `objectstack-data`'s `references/data-hooks.md`, the `result` listing shows what an `afterFind` hook receives: an array on `find`, one record or `null` on `findOne`. Common Pattern 4, "Data Masking on Read", is no longer on the page: the Common Patterns section opens by naming the field keys (`maskingRule` with `requiredPermissions`, `type: 'secret'`, `internal`) and linking `rules/security.md`, which teaches the first three, and "No two of mine overlap" is now pattern 4. The file shrinks, and nothing an author can write changes. Masking a value belongs in field-level configuration; if a hook of yours masks values on read, move the masking there.
