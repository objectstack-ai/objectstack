---
'@objectstack/spec': patch
'@objectstack/rest': patch
'@object-ui/types': patch
'@object-ui/core': patch
'@object-ui/plugin-form': patch
---

fix(spec, rest, ui): a form with child rows no longer overwrites a newer save without a version check

Clause-②: yes (widening)
Metadata-protocol: none

An operation of the cross-object batch (`POST /api/v1/batch`) may now carry `expectedVersion`, the token the single-record door takes as `If-Match` or a body `expectedVersion` (typically the `updated_at` the client read). Update and delete only. The operation is then run through that door's own write, so a stale token refuses the whole batch with `409 CONCURRENT_UPDATE`, carrying `currentVersion`, `currentRecord` and `failedOperation`, and nothing in the batch is written. An empty or blank token is refused `400 VALIDATION_FAILED`, and a token on a create is refused by the schema. Operations without a token run as before.

The master-detail form (a record with child rows, in every form layout) now sends each update and delete with the version of the record as the form read it, and the version its own last save returned once it has saved. A stale save opens the same "Save conflict" dialog the other record forms open: Keep editing leaves the form and its draft as they were; Overwrite sends the batch again with the version the 409 named. Before, the stale save answered 200 and replaced the other user's change, with a success toast. `BatchTransactionOperation` gains the optional `expectedVersion`, and the client-side batch emulation forwards it as each write's `ifMatch`.
