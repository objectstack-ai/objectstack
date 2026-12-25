---
"@objectstack/spec": minor
"@objectstack/rest": patch
---

fix(rest,spec): one save takes a record and 500 lines

Clause-②: yes (widening)
Metadata-protocol: semantic

A line table loads 500 lines and all of them can be changed, but one save took at most 200, so a person who changed more
had to split the work by hand. The default of `batch.maxBatchSize` is now 501: a record and 500 lines, stored as one unit.

The default is shared by every bulk route: `POST /batch`, and `batch`, `createMany`, `updateMany` and `deleteMany` of an
object. A request of 201 to 501 records, refused with `400 BATCH_TOO_LARGE` before, is now accepted.

- On SQLite, which has one connection, everybody else waits until such a save is done: about 7 seconds for 500 plain lines
  in our measurement, up to 13 for invoice lines with totals. On PostgreSQL others are not held up.
- A save in a short transaction on remote Turso still takes at most 50 operations.
- Only a host that constructs the REST server can write this key. To keep the old limit, pass
  `createRestApiPlugin({ api: { batch: { maxBatchSize: 200 } } })`.
