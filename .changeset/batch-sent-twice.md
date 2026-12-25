---
'@objectstack/spec': minor
'@objectstack/core': minor
'@objectstack/rest': minor
'@objectstack/client': minor
'@objectstack/metadata-protocol': minor
'@objectstack/runtime': patch
'@objectstack/objectql': patch
'@objectstack/driver-turso': patch
'@objectstack/platform-objects': patch
'@objectstack/plugin-hono-server': patch
---

feat: a batch can be sent twice under one `Idempotency-Key`, and discovery says where

Clause-②: yes
Metadata-protocol: added

- **A key for a save.** `POST /batch`, and `POST /data/:object/batch` with `options.atomic: true`, read the header `Idempotency-Key` (8 to 128 visible ASCII characters, else 400; a request without a user is answered 400 too, because a key belongs to the user who saves). A repeat stores nothing: it answers the `id` of each record of the first save, in order, with the header `Idempotent-Replayed: true`. This holds where the driver runs a save in a short transaction (`shortTransactions: true`, off by default). Everywhere else the header is not read, as before.
- **Discovery.** The new capability `idempotentBatch` is `true` only where that holds. A client may repeat a save by itself only then. `transactionalBatch` is now also `true` where the driver has only short transactions; `updateMany` and `deleteMany` with `options.atomic` still answer 501 there.
- **SDK.** `data.batchTransaction(operations, { idempotencyKey })`, on the client and on an environment's client.
- **Refusals.** At the two batch doors, `409 ERR_TRANSACTION_BUSY` and `409 ERR_TRANSACTION_ENDED` carry `retryable: true` and `retryAfterSeconds`, and name no operation. There, a batch in a short transaction takes at most 50 operations; more is the existing `400 BATCH_TOO_LARGE`. An operation of `POST /batch` that would be refused with 404, 405 or 501 is answered 422 there, with its own `code`: a page that read discovery earlier would take those three as "no transactions here" and save the records one by one.
- **Fixed:** a save that ran into the time limit could be answered with what a check inside made of a refused read, such as "no order record has this id". It is now answered with `ERR_TRANSACTION_TIME_LIMIT`, in `ctx.api.transaction` too.
- **Receipts.** A short transaction is refused with 501 while the table `sys_write_receipt` is missing, also when that is found out only at the first save.
- **CORS.** The default lists of `@objectstack/plugin-hono-server` allow `Idempotency-Key` and expose `Idempotent-Replayed`, on every server.
- The new `@objectstack/core` exports `engineStoresSaveOnce`, `SHORT_SAVE_MAX_OPERATIONS` and `refusedSaveRetryAfter` are for the platform's own batch doors, like `saveUnitOf`.
