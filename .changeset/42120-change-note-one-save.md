---
'@objectstack/spec': minor
'@objectstack/metadata-protocol': patch
'@objectstack/runtime': patch
'@object-ui/app-shell': patch
---

feat(metadata): a save or delete request carries a change note; a Setup access adjustment leaves one history row

Clause-②: yes
Metadata-protocol: added

API callers can now say why a metadata item changed when they save or delete it. `SaveMetaItemRequestSchema` and `DeleteMetaItemRequestSchema` take an optional `message`, the same key the publish and rollback requests already take. A `PUT /api/v1/meta/TYPE/NAME` or `DELETE /api/v1/meta/TYPE/NAME` that sends one records it as the change note of the history row the write leaves (`sys_metadata_history.change_note`); without one the row records none, as before. A draft save leaves no history row, so a note on it is not recorded.

A Setup save of a permission-set adjustment or a position adjustment now leaves exactly one history row, carrying the administrator and the note. Before, the door saved a draft and then published it, which left two versions and put the note on only one. Restoring every cell removes the adjustment; that deletion's history row now carries the note too, and a deletion sent without a note records a sentence saying the permission set or position was restored to the app's own. The gates of the write are unchanged: a stale or missing version pin still answers `409`, and every check the save door asks still refuses with nothing written.

Setting an installed app's object to a wider default visibility than the app's (`PUT /api/v1/security/object-default-visibility/OBJECT`) now needs a `changeNote` saying why, beside `confirmWidening: true`. Without either, the door answers `400 VALIDATION_FAILED` naming each missing field, and nothing is written. A note sent with any value is the change note of that write's history row. In Setup → Access overview, confirming a widening sends a note naming the object and the old and new values.

No existing metadata changes, and nothing needs migrating.
