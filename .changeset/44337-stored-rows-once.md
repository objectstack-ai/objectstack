---
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
---

fix(seed): a sample row that is already stored is not inserted a second time

Clause-②: no
Metadata-protocol: none

When an `afterInsert` hook threw while sample data was loaded, the rows of that batch could end up in the database twice. The loader took the whole batch for refused and inserted its rows again one by one, although they were already stored. This happened where nothing took the rows back: on a remote Turso database, with a hook registered in code on any database, and when the sample data is loaded inside a transaction that is already open.

A stored row now stays stored once. It is reported as an error with the hook's own message, one error for each row of the batch. That includes the rows before the one the hook failed on: the hooks of the rows after it did not run, and no parent total was computed for the batch. A row inserted alone was already reported this way.

A hook that throws a text like "network" or "timeout" used to look like a lost connection. The insert was tried again, and the load could then report the rows as inserted without a word about the hook. It is now reported at once.

An import of a file gets the same answer: each line whose row is stored before the hook fails says what the hook said, where it could say "unique constraint" or even "created" before.

Nothing changes for a hook that an app declares on a database with transactions: its batch is rolled back, each row is tried alone, and the good ones are stored.
