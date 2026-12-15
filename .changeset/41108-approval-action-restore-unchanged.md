---
'@objectstack/spec': patch
'@objectstack/plugin-approvals': patch
---

feat(approvals): a restore row on the actions route says whether it put back nothing (`restore_unchanged`)

Clause-②: yes (widening)
Metadata-protocol: none

`ApprovalActionRow` gains an optional `restore_unchanged?: boolean`. On a `restore` row, `GET /approvals/requests/:id/actions` now serves `true` when the restore put back no field (every field was skipped, or the write was refused) and `false` when it put back at least one. It is absent on every other kind, and on a restore row whose stored outcome could not be read ("not recorded", the same convention as `via_override`).

Before, a restore that put fields back and one that put back none were written alike, with no comment, and the actions route served nothing that told them apart; only the record's activity feed did (its `unchanged` entry). The flag is read off the whole stored outcome in the same batched read that already serves the row's `restore` member, so it costs no extra query, and the activity feed and the actions route now judge "nothing put back" by one shared rule. It names no field, so it is not narrowed to the reader as `restore` is: it is the fact the activity feed already tells every approval reader. Nothing to migrate.
