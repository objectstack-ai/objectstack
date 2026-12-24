---
'@objectstack/spec': minor
'@objectstack/core': minor
'@objectstack/objectql': minor
'@objectstack/metadata-protocol': minor
'@objectstack/rest': minor
'@objectstack/driver-turso': minor
---

feat: a document and its lines are saved whole or not at all on a remote Turso database

Clause-②: yes
Metadata-protocol: added

`new TursoDriver({ url, authToken, shortTransactions: true })` lets the engine open a short write transaction for three kinds of save on a remote database: `POST /batch`, `POST /data/:object/batch` with `options.atomic`, and `ctx.api.transaction()` in an action, a hook or a job. The option is off by default, and with it off nothing changes.

Everything else keeps its answer on such a database: `engine.transaction()` still runs without a transaction or refuses, and `updateMany` and `deleteMany` with `options.atomic` still answer 501.

- `DriverCapabilities.shortTransactions`, `IDataDriver.beginShortTransaction?()` and `driverSupportsShortTransactions()` are how a driver offers it. A driver that offers nothing is unaffected.
- A save that did not get its turn, took more than 5 seconds or lost its transaction answers 409 with `ERR_TRANSACTION_BUSY`, `ERR_TRANSACTION_TIME_LIMIT` or `ERR_TRANSACTION_ENDED`. Nothing was stored, and it can be sent again.
- When the answer to `COMMIT` is lost, the save answers 500 with `ERR_TRANSACTION_OUTCOME_UNKNOWN`: it may be stored.
- `RemoteUnitError` of `@objectstack/driver-turso` carries these four codes instead of `SERVICE_UNAVAILABLE`, `LOCK_CONFLICT` and `TIMEOUT`.
- The `@objectstack/core` exports `saveUnitOf`, `isForOneSave`, `engineCanSaveWhole` and `isSaveUnitOver` are for the platform's own batch doors. A plugin keeps calling `engine.transaction()`, which never opens a short transaction.
- Discovery (`capabilities.transactionalBatch`) does not announce it yet.
