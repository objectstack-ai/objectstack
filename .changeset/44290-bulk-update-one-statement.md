---
'@objectstack/driver-sql': patch
---

perf(driver-sql): `bulkUpdate` writes a batch in one statement on PostgreSQL

Clause-②: yes
Metadata-protocol: none

`SqlDriver.bulkUpdate` sent one UPDATE and one read for every entry. On PostgreSQL it now sends one UPDATE and one read for up to 500 entries that write the same columns, each entry still with its own values.

What it stores, answers and refuses is unchanged: values are converted by the same rules, `updated_at` is stamped, the organization scope applies to every row, a row that does not exist is left out of the answer, and the answer keeps the order of the batch. When the database refuses a value or a constraint, the batch is undone and run entry by entry, so the error is the one a single `update` gives.

A batch goes entry by entry as before on every other database, on an external or a rotated object, and when an id is named twice, is a number, or is changed by its own entry.

One batch may now be accepted that was refused: an entry that takes a unique value another entry of the same batch gives up later in the list. The unique index still holds for what is stored.

Inside an open transaction, the rows of a batch are now locked in the order the database reads them, where one by one they were locked in the order of the batch. Two transactions that change the same rows can no longer rely on naming them in the same order to avoid a deadlock; read the rows with `lockRows` in a fixed order first.
