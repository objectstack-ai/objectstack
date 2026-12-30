---
'@objectstack/metadata-protocol': patch
'@objectstack/plugin-security': patch
'@objectstack/rest': patch
---

fix(metadata-protocol)!: a batch refuses a `matchFields` written where nothing reads it

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (already-registered batch-record-external-id-retired) that entry prescribes the one place a batch upsert names its key, `matchFields` on the request beside `operation` and `records`; this change refuses the same key written elsewhere and asks for no other rewrite, and no key of any schema is added, removed or renamed -->

**BREAKING** `POST /data/:object/batch` answers `400 INVALID_REQUEST`, and writes nothing, when `matchFields` is inside `options` or on a row of `records`, whatever the operation, and beside a `matchFields` in the right place too. The key was dropped without a word there: an upsert that had it nowhere else matched by `id`, so a row without one was created each time, and the same request sent twice made two records, answered `200` both times. A create, update or delete, and an upsert that also had the key in the right place, ignored the stray one and gave the right result; they are refused now as well. The message names the place it was found in and what to do with it. No switch restores the old behaviour.

**FROM → TO.** `{ "operation": "upsert", "records": [ … ], "options": { "matchFields": ["erp_ref"] } }` → `{ "operation": "upsert", "matchFields": ["erp_ref"], "records": [ … ] }`. Fix: on an upsert that has no `matchFields` beside `operation` and `records`, move the key there. On any other operation, or when the upsert already has it there, delete the stray one.

A `matchFields` on the request itself, with no stray one beside it, is judged as before, a batch without the key is unchanged, and any other key the request does not declare is still dropped.

`@objectstack/rest` and `@objectstack/plugin-security`: tests only, the refusal over the real route and its order against the read check. Nothing they ship changes.
