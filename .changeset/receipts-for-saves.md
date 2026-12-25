---
'@objectstack/spec': patch
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/platform-objects': patch
'@objectstack/driver-turso': patch
'@objectstack/cli': patch
'@objectstack/service-datasource': patch
---

feat: a save on a remote Turso database is told apart from a lost one, and is not stored twice under one key

Clause-②: yes
Metadata-protocol: none

With `shortTransactions: true` (off by default), a save now stores a row of the new platform object `sys_write_receipt` in its own transaction.

- When the answer to `COMMIT` is lost, the driver asks that row. The save is answered as stored, and the work that waits for the commit runs, or as 409 `ERR_TRANSACTION_ENDED` with nothing stored. `ERR_TRANSACTION_OUTCOME_UNKNOWN` is left for a database that cannot be asked for 15 seconds.
- `IDataDriver.beginShortTransaction?()` takes a `receipt`: one save is stored per `receipt.id`. A second one with the same content throws, as a rule before it runs, with the records of the first (`SaveAlreadyStoredError` in `@objectstack/driver-turso`; the contract's types are `SaveReceipt` and `StoredSaveRecord`); other content is refused with 422 `ERR_IDEMPOTENCY_KEY_REUSED`.
- `sys_write_receipt` holds hashes, ids and actions, no field values. It has no API, and rows are deleted after 7 days. Every database gets the table with its next schema sync, empty unless short transactions are on. While they are on and it is missing, the driver does not declare `shortTransactions` and logs an error.
- The new `@objectstack/core` exports `receiptOfSave`, `saveReceiptFor` and `storedSaveRecordsOf` are for the platform's own batch doors, like `saveUnitOf`.
