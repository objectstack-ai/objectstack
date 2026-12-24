---
'@objectstack/objectql': patch
---

fix(objectql): a conditional write to many records runs `after*` hooks and record-change flows only for the records it changed

Clause-②: no
Metadata-protocol: none

A `multi: true` update or delete read the matching rows, wrote by its condition, and then ran the `after*` hooks for every row it had read. A row that another writer changed or deleted in between was dispatched too. Two servers that ran the same conditional write, such as `update({ is_low: true }, { where: { id, is_low: false }, multi: true })`, each started the flow and wrote the audit row, although the returned counts named one winner.

- **A write that returns 0** runs no `after*` hook, on every driver.
- **One matching row:** the write names that row, so its hooks run exactly when it was changed.
- **Several matching rows:** on a driver with row locks (PostgreSQL, MySQL, local SQLite) the rows are locked just before the write, in the open transaction or a short one of their own, and the hooks run for those rows.
- **Not covered:** several matching rows of which another writer took some, on a driver without row locks (remote libSQL, MongoDB, memory) or on an external object. The hooks still run for every row that matched.

One change beside that: a row that starts to match only after the engine has read the matching rows used to be written with no hook and no validation. When one row matched, or up to 500 on a driver with row locks, that row is now left for the next call.
