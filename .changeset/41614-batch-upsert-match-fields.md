---
'@objectstack/spec': minor
'@objectstack/core': minor
'@objectstack/metadata-protocol': minor
'@objectstack/skills': patch
'@objectstack/plugin-security': patch
'@objectstack/rest': patch
---

feat(data)!: batch upsert matches rows by the request's `matchFields`; the unread `records[].externalId` is retired

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered batch-record-external-id-retired -->

**BREAKING** `POST /data/:object/batch` refuses a row that carries `externalId` (`400`, at `records[N].externalId`, naming `matchFields`). The key was accepted and never read: an `upsert` row without an `id` was always created, so a sync sending the same row twice made two records.

**FROM → TO.** `{ "operation": "upsert", "records": [{ "externalId": "INV-0042", "data": { … } }] }` → `{ "operation": "upsert", "matchFields": ["erp_ref"], "records": [{ "data": { "erp_ref": "INV-0042", … } }] }`. Fix: delete the per-row key, name the field that identifies the record once on the request, and carry that field's value in each row's `data`.

What `matchFields` does. A batch `upsert` with `matchFields` (the import door's shape: one list of fields forming a key, or a list of such lists tried in order) looks each row up by its key values, in the caller's organization and with the caller's own read access, inside the batch's transaction when `options.atomic` is set. One visible match is updated, no match is created; the create or the update is the engine's ordinary `insert` / `update` as the caller, so create and edit permission, field security and validation judge it as on the single-record routes, and the row's result is what that write returned. The match rule is the import's, now one shared module in `@objectstack/core` (`matchKeySetsOf`, `keySetOf`, `matchScopeOf`, `findExisting`, `rowsSharingKey`, `multiValueMatchKeyRefusal`, `matchRowRefusal`), and the import's behaviour is unchanged. In the batch, a row matching more than one visible record fails `409 AMBIGUOUS_MATCH`; rows of one request sharing a key fail `DUPLICATE_MATCH_KEY` and none of them is written (under `continueOnError` each fails; otherwise the first fails, naming the others, and the run stops); a row with an empty key fails `BLANK_MATCH_KEY`, with one key set as well, where the import creates such a row. Each key set must be declared unique on the object (a field with `unique` set, or exactly the fields of a unique index, in any order), or the request is refused `400 INVALID_REQUEST` before any row is written; the import does not require this, so a retried row can never create a second record. Matching needs read access to the object: a caller without it gets one `403 PERMISSION_DENIED` for the request, before the key is checked against the object and before any row runs, and nothing is written. The request is refused `400` when `matchFields` comes with any other operation, is empty, names a field the object does not declare or a field holding several values, and a row carrying both `matchFields` and an `id` is refused. An `upsert` without `matchFields` is keyed by `id` exactly as before.

`MatchFieldsSchema` (and its type `MatchFields`) is exported from `@objectstack/spec/api`; `ImportRequestSchema.matchFields` reads the same schema, unchanged in shape.

`@objectstack/skills`: `objectstack-api`'s derived-`upsert` sentence now names `/batch` `upsert` keyed by `matchFields`, where it said to query by the external ID and then create or update.

`@objectstack/plugin-security` and `@objectstack/rest`: tests only. `plugin-security` gains the batch upsert's permission, row-level and field-level pins on a real engine; `rest`'s canonical-query pin follows the import's lookup, now built by the shared match rule. Nothing they ship changes.
