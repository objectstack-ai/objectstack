---
'@objectstack/objectql': patch
---

fix(objectql): a batch that writes to an object on another datasource answers 400 with the reason

Clause-②: no
Metadata-protocol: none

One transaction covers one datasource, so an atomic batch refuses a write to an object on another one, such as an external table. The refusal now says so to the caller:

- `POST /api/v1/batch` answers `400 ERR_CROSS_DATASOURCE_TRANSACTION_WRITE` with `failedOperation`. It answered a plain `500` (`DATABASE_ERROR` or `INTERNAL_ERROR`).
- `POST /api/v1/data/OBJECT/batch`, `/updateMany` and `/deleteMany` with `options.atomic: true` still answer `207`. The row's error carries the sentence and `httpStatus: 400` in place of "The reason is in the server log".
- The sentence says what to do: send the writes to that object in requests of their own, one record at a time or as a batch of that object without `options.atomic`.

`CrossDatasourceTransactionWriteError` declares `status: 400`, so every other door that meets it answers 400 too. Its `message` no longer names the two datasources: read them from its `datasource` and `transactionDatasource` fields.
