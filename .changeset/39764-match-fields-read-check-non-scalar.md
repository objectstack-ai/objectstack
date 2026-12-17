---
'@objectstack/spec': patch
'@objectstack/core': patch
'@objectstack/metadata-protocol': patch
---

fix(data): the batch upsert by `matchFields` runs its read check before match planning, and a match value that is an object or an array is refused at both doors

Clause-②: yes
Metadata-protocol: none

Three follow-ups to the batch upsert by `matchFields` (`POST /data/:object/batch`, `operation: 'upsert'`), before it ships in a stable release.

- **Read check before match planning.** A caller with no read access to the object now gets one `403 PERMISSION_DENIED` for the request, before any row runs and before the key is checked against the object, and nothing is written. It used to get a `403` on every row of a `200`/`207` report. A key field the caller cannot read is refused with `400 INVALID_REQUEST` before any row; a key field it reads only masked still fails the row. A batch without `matchFields` is unchanged.
- **A match value that is an object or an array.** At the batch door and at the import door (`POST /data/:object/import`, the import job, a connector pull), a row whose value for a `matchFields` field is an object or an array fails with the new row code `NON_SCALAR_MATCH_KEY` (`400` on a batch row). Such a value used to reach the lookup as a filter operator or a list. The row is never matched and never created, on an import dry run too, and it is not counted as a duplicate key. Its sentence is the new `import_non_scalar_match_key` entry of the validation message catalog, in all four platform locales, so a deployment can override it under `validation.field.import_non_scalar_match_key` for the import door's row message; a batch row carries the platform sentence in the caller's locale.
- **Error-code ledger.** `NON_SCALAR_MATCH_KEY` is registered under `@objectstack/core`. The notes on `AMBIGUOUS_MATCH`, `BLANK_MATCH_KEY` and `DUPLICATE_MATCH_KEY` now say they are the batch upsert's row codes too, with their statuses, and state the blank-key rule at each door. The note on `@objectstack/metadata-protocol`'s `INVALID_REQUEST` lists the `matchFields` planning refusals, the key set that is not declared unique among them.

Nothing an author writes in metadata changes. `ErrorCode` accepts one more value, and `@objectstack/core`'s `MatchVerdict` and `MatchRowRefusalCode` types each gain one member.
