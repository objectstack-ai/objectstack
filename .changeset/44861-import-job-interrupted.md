---
"@objectstack/rest": patch
"@objectstack/core": patch
"@objectstack/spec": minor
"@objectstack/platform-objects": patch
---

Clause-②: yes (widening)
Metadata-protocol: added

fix(rest): a background import cut off by a server restart ends, and can be undone

A background import whose server restarted in mid-run read `running` for good, kept the rows it had written and could not be undone. Now the import routes end such a job once its worker has been silent for two minutes: `status` is `failed`, `error` says how far it got, and the new optional `code` is `IMPORT_JOB_INTERRUPTED`, for a client that words the reason itself. A job that another server is still running is not ended.

The undo log is written while the rows are, so an import that was interrupted, or that stopped on a fatal error, can be undone. After a hard stop, records updated since the job row was last written (fewer than 200 rows, at most about 15 seconds of work) are not in the undo log; created records always are, except in the batch of up to 200 rows being written at that moment, where a record whose id came from the file is left out. The limit of 5,000 rows for an import that can be undone is unchanged.

A cancelled job sets `completedAt`, and can be undone, once its worker has stopped, not at the moment of the cancel.

`runImport` takes two new options: `undoLog`, the log to fill in, and `onBeforeCreate`, called with the ids the import gives a batch of new records before it is written.
