---
'@objectstack/spec': minor
'@objectstack/rest': patch
'@objectstack/metadata-protocol': patch
'@object-ui/types': patch
'@object-ui/core': patch
'@object-ui/plugin-form': patch
---

fix(spec, rest, ui): a form with child rows no longer overwrites a newer save without a version check

Clause-②: yes (widening)
Metadata-protocol: added

An operation of the cross-object batch (`POST /api/v1/batch`) may now carry `expectedVersion`, the token the single-record door takes as `If-Match` or a body `expectedVersion` (typically the `updated_at` the client read). Update and delete only. Every token of the batch is compared the way that door compares it, before the first operation runs, against the record as it stood when the batch began, so a line write that recomputes its header's roll-up is never a conflict for the header written after it. A stale token refuses the whole batch with `409 CONCURRENT_UPDATE`, carrying `currentVersion`, `currentRecord` and `failedOperation`, and nothing in the batch is written. An empty or blank token, or one on an operation that addresses a record the same batch creates, is refused `400 VALIDATION_FAILED`, and a token on a create is refused by the schema. Each record the caller can read is locked from that comparison until the batch commits, so of concurrent batches holding the same version one commits and the others are refused; on a database without row locks (the in-memory and MongoDB drivers) the comparison is only a read before the write, and both may commit. Operations without a token run as before. A client that already sent an `expectedVersion` key on a batch operation, which the server used to strip and ignore, now has it judged; an older server still strips it and writes unguarded. A JSON `null` token is refused `400`, where the single-record door reads a body `null` as no token. The check is `ObjectStackProtocolImplementation.assertRecordVersion`, the version check of `updateData` / `deleteData` on its own; a protocol without it refuses a versioned batch `501` rather than write it unguarded.

The master-detail form (a record with child rows, in every form layout) now sends each update and delete with the version of the record as the form read it, and the version its own last save returned once it has saved. A stale save opens the same "Save conflict" dialog the other record forms open: Keep editing leaves the form and its draft as they were; Overwrite sends the batch again with the version the 409 named. Before, the stale save answered 200 and replaced the other user's change, with a success toast. `BatchTransactionOperation` gains the optional `expectedVersion`, and the client-side batch emulation forwards it as each write's `ifMatch`.
