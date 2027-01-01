---
'@objectstack/service-analytics': patch
'@objectstack/plugin-auth': patch
'@objectstack/plugin-sharing': patch
---

A duration measure answers in a dataset that includes a person.

Clause-②: no
Metadata-protocol: none

- A dataset that joins `sys_user` (a lookup to a person in `include`) refused every duration measure with `400 INVALID_FIELD`, also in a query that did not use the person. It answers now, and can be grouped by a field of the person, such as the department of the owner: how long an approval takes, per department. The reader still sees only the records and people they may read.
- `@objectstack/plugin-auth`, `@objectstack/plugin-sharing`: the session read cache and the rule on `manager_id` are registered as middlewares of every object, because they watch writes only. Registered for `sys_user` and `sys_session` by name, they read as a gate on reading those objects, and datasets that join a person left the SQL path.
- `@objectstack/service-analytics`: an object in `include` that only the engine may read takes a query off the SQL path only when the query reads that object.
