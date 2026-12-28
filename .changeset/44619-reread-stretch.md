---
'@objectstack/spec': minor
'@objectstack/service-automation': minor
'@objectstack/lint': patch
---

feat(automation): a sync mapping can read the last stretch again, so a record that shows up late is not missed

Clause-②: yes (widening)
Metadata-protocol: added

An incremental sync reads on from the position the last run stored. A record that is stamped before that position and becomes visible only later was missed by every later run, and nothing said so: a long transaction that commits late, a sequence number handed out early, a source clock behind the server's.

`watermark` now takes one of two optional keys, on a `connectorSource` and on a `datasourceSource`:

- `rereadSeconds`, for a date or date-time position: `rereadSeconds: 600` starts each run ten minutes below the stored position (whole days on a date, rounded up).
- `rereadAmount`, for a position that is a number: `rereadAmount: 500` starts each run 500 of that number's own units below it.

The stored position never moves back, and a record read again updates its one copy through `upsertKey`. A run that wrote only rows below the position it resumed from stores none. `sys_sync_run.watermark_from` says where the read began. Each run then reads and writes every record of the stretch again and runs the target's automations for it, so set it no longer than the delay you expect. A full pull remains the repair for anything older.

A stretch no pull could honour is refused, by the build, at a save and by the pull (`reread_unhonourable`): both keys together, either beside `full: true`, the key of the other kind of position, or either on a position that is kept as text. A mapping that states neither key behaves as before.
