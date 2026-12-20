---
'@objectstack/spec': minor
'@objectstack/metadata-protocol': patch
'@objectstack/runtime': patch
'@object-ui/app-shell': patch
---

feat(metadata): a save or delete request carries a change note; a Setup access adjustment leaves one history row

Clause-②: yes
Metadata-protocol: added

`SaveMetaItemRequestSchema` and `DeleteMetaItemRequestSchema` take an optional `message`, the same key the publish and rollback requests already take: the change note of the history row the write leaves (`sys_metadata_history.change_note`, read back as the event's `message`). Only a caller of the metadata protocol in the same process can state it, as the Setup doors below do. The `PUT /api/v1/meta/TYPE/NAME` and `DELETE /api/v1/meta/TYPE/NAME` routes build their request member by member and read no note, so a note sent to them over HTTP is not recorded. Every save leaves a history row, a draft save's included, and a stated `message` is recorded on it in either mode; without one the row records none, as before.

A Setup save of a permission-set adjustment or a position adjustment now leaves exactly one history row, carrying the administrator and the note. Before, the door saved a draft and then published it, which left two versions and put the note on only one. Setup's change log of a permission set lists these one-write saves, and still reads the older rows (a draft and the publish that promoted it) as one save each. Restoring every cell removes the adjustment; that deletion's history row now carries the note too, and a deletion sent without a note records a sentence saying the permission set or position was restored to the app's own. The gates of the write are unchanged: a stale or missing version pin still answers `409`, and every check the save door asks still refuses with nothing written.

Setting an installed app's object to a wider default visibility than the app's (`PUT /api/v1/security/object-default-visibility/OBJECT`) now needs a `changeNote` saying why, beside `confirmWidening: true`. Without either, the door answers `400 VALIDATION_FAILED` naming each missing field, and nothing is written. A note sent with any value is the change note of each history row the write leaves, a pending draft's included. In Setup → Access overview, confirming a widening sends a note naming the object, the new value and the app's.

No existing metadata changes, and nothing needs migrating.
