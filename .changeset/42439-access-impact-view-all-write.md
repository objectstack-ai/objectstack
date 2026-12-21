---
'@objectstack/core': patch
---

fix(core): the access-impact answer reports the write a View All holder loses or gains when a default-visibility change crosses public

Clause-②: no
Metadata-protocol: none

- **A default-visibility change** sent to `POST /api/v1/security/access-impact` now judges each person against the record baseline they actually meet. Modify All reads and writes every record, so its holder never changes. View All reads every record but never writes one, so its holder never drops below read, and still loses or gains write on records they do not own when the change crosses `public_read_write` (or `controlled_by_parent`).
- From `public_read_write` (or `controlled_by_parent`) to `public_read` or `private`, a holder with View All but not Modify All is now reported `changed: true` with `lost.records` `{ from: 'public', to: 'read' }`, and counted in `total`. Before, they were reported unchanged with an empty `lost`, so the Setup impact dialog under-counted the people the change affects.
- From `public_read` or `private` to `public_read_write`, the same holder is now reported with `gained.records` `{ from: 'read', to: 'public' }`. Before, the gained write was not shown.
