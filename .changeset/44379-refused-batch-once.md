---
'@objectstack/metadata-protocol': patch
---

fix(seed): a batch the database refuses in the middle does not store its earlier rows twice

Clause-②: no
Metadata-protocol: none

Sample data is inserted in batches. A remote Turso database writes a batch one row at a time, without a transaction. When it refused a row in the middle, the rows before that one were already stored, and the loader inserted every row of the batch again. Rows of an object without a unique key ended up in the database twice. On an object with another unique column, the loader took the rows it had just stored for older ones and reported them as skipped, and a refused row could go unreported.

Each row is now stored once and counted as inserted, and the refused row is reported with its reason. The totals of the parent records are right at the end of the load.

The `afterInsert` hooks of the rows that were stored before the refused one do not run, because the insert ended there. The log now says how many rows this is about, and what to do if those hooks matter: delete these rows and load the sample data again.

To tell its own rows apart, the loader now gives the rows of a batch their `id` itself, in the same form as before. A `beforeInsert` hook can see it as `ctx.input.data.id`; `ctx.input.id` stays empty on an insert. Nothing changes for a record that names its own `id`, for an object that declares an `id` field, and for a table that belongs to another system. On the in-memory driver the ids of sample rows look like those of the other databases now, not like `task-1766534400000-1`.
