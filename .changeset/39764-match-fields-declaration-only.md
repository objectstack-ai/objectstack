---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a batch upsert `matchFields` key is judged only by what the object declares

Clause-②: no
Metadata-protocol: none

Three request-level refusals of `POST /data/:object/batch` with `operation: 'upsert'` and `matchFields` change. Each answers `400 INVALID_REQUEST` before any row is read or written, as before; no response shape changes.

- A key naming `id` is refused, and the sentence says to send the batch without `matchFields` and give each row its `id`. A row is matched by its id through the by-id upsert. The uniqueness check no longer reads a `primaryKey` flag on a field, a key the field schema does not declare; on a parsed object it was never set, so `['id']` was already refused there, with a sentence that asked for `id` to be declared unique.
- When the object's declaration cannot be read (an engine with no registry, or a declaration with no field map), `matchFields` is refused. Before, the undeclared-field and uniqueness checks were skipped there. No shipped boot path reaches this: the batch door refuses an unregistered object first.
- A key naming a field that holds a list or a structured value (`multiselect`, `tags`, `json`, a `multiple: true` lookup, …) gets the import door's sentence again, even when the field is not declared unique. Before, the "not declared unique" sentence answered first.
