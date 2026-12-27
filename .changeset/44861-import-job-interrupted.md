---
"@objectstack/rest": patch
"@objectstack/core": patch
"@objectstack/spec": minor
"@objectstack/platform-objects": patch
"@objectstack/plugin-audit": patch
"@object-ui/plugin-grid": patch
"@object-ui/i18n": patch
---

Clause-②: yes (widening)
Metadata-protocol: added

fix(rest): a background import cut off by a server restart ends, and can be undone

A background import whose server restarted in mid-run read `running` for good, kept the rows it had written and could not be undone. Now the import routes end such a job once a server has seen its row stand still for two minutes, or at the first read when it was last written 15 minutes ago: `status` is `failed`, `error` says how far it got, and the new optional `code` is `IMPORT_JOB_INTERRUPTED`, for a client that words the reason itself. A job that another server is still running is not ended, as long as the clocks of the two servers are less than 15 minutes apart. A worker whose write of the job row fails repeats it and imports no further row until it is stored, and stops by itself after 90 seconds.

The undo log is written while the rows are, so an import that was interrupted, or that stopped on a fatal error, can be undone. After a hard stop, what the import changed in the up to 200 rows being written at that moment may be missing from the log, when it updates records or creates them under ids from the file. The undo then reverts what it knows, answers `success: false` with the new optional `unrecorded` (`fromRow`, `toRow`), and does not mark the job as undone; the import dialog names those rows. Records created under new ids are always in the log. The limit of 5,000 rows for an import that can be undone is unchanged.

A cancelled job sets `completedAt`, and can be undone, once its worker has stopped, not at the moment of the cancel.

`runImport` takes three new options: `undoLog`, the log to fill in, `onBeforeCreate`, called with the ids the import gives a batch of new records before it is written, and `shouldStop`, asked before each row.

The audit log leaves out the changes of an import job's `undo_log`: the worker stores it again at every batch. The records an import writes, and the job's status and counts, are recorded as before.
