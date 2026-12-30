---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: a batch refuses a `matchFields` written where nothing reads it

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable metadata key or stored row changes; what narrows is what one request door accepts, and each request refused now was answered without doing what it asked, so there is no rewritten form to prescribe -->

**BREAKING** `POST /data/:object/batch` answers `400 INVALID_REQUEST`, and writes nothing, when `matchFields` is inside `options` or on a row of `records`. The key was dropped without a word there: the upsert matched by `id`, so a row without one was created each time, and the same request sent twice made two records, answered `200` both times. The message names the place it was found in and where it belongs. No switch restores the old behaviour.

**FROM → TO.** `{ "operation": "upsert", "records": [ … ], "options": { "matchFields": ["erp_ref"] } }` → `{ "operation": "upsert", "matchFields": ["erp_ref"], "records": [ … ] }`. Fix: move the key beside `operation` and `records`. If you sent it there on purpose for no effect, delete it.

A `matchFields` on the request itself is judged as before, a batch without the key is unchanged, and any other key the request does not declare is still dropped.
