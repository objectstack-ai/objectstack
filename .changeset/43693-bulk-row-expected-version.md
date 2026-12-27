---
'@objectstack/spec': minor
'@objectstack/rest': patch
'@objectstack/metadata-protocol': patch
'@objectstack/client': patch
---

fix(spec, rest, metadata-protocol, client): a bulk update or delete no longer overwrites a newer edit when the row names the version it read

Clause-②: yes (widening)
Metadata-protocol: added

A row of `POST /data/:object/batch` (update, upsert, delete) and of `POST /data/:object/updateMany` may now carry `expectedVersion`, the token the single-record door takes as `If-Match` or a body `expectedVersion` (typically the `updated_at` the client read). It is compared as that door compares it, in the write itself, so of concurrent requests holding one version one writes. A row whose token is stale is not written and fails with `errors[0].code` `CONCURRENT_UPDATE`, `httpStatus` 409 and the version it met in `errors[0].details.currentVersion`; the other rows follow `options.atomic` and `options.continueOnError` as for any failed row. A token is judged when its row is reached, so a second row on the same record with the same token conflicts with the first. An upsert that matches no record creates it with nothing to compare, a create ignores the token, and a row without the key runs as before. The `updateMany` types of `@objectstack/client` take the key.

A client that already sent `expectedVersion` on these rows had it stripped and the row written; it is now judged. An empty or blank token (except on a create) is refused `400 VALIDATION_FAILED` before any row runs, as `POST /api/v1/batch` refuses it. So is a value that is not a string, a JSON `null` included, on every operation: a create that carried one used to be written. To keep an unguarded write, leave the key out. An older server still strips the key and writes unguarded.

The single-record check is fixed for a caller inside a transaction too. On MySQL a stale `expectedVersion` could still overwrite the other user's edit when the transaction had read the record before that edit landed; it now answers `CONCURRENT_UPDATE`.
