---
'@objectstack/cli': patch
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
---

feat(cli): `os migrate meta --stored` lists the stored permission sets whose View All / Modify All no longer read fields in 19

Clause-②: yes (widening)
Metadata-protocol: none

From protocol 19, View All (`viewAllRecords`) and Modify All (`modifyAllRecords`) widen records only and cast no field vote, and a permission set stored in a deployment (`sys_metadata`, for example saved in Studio) is read with that meaning and never rewritten on upgrade. The upgrade asks for a one-step check of which stored sets are affected; `os migrate meta --stored` now prints it.

On a preview and an `--apply` run alike, the command lists every stored permission set's `objects` entry, the `'*'` entry included, that carries `viewAllRecords: true` or `modifyAllRecords: true` and no `viewAllFields`, one line per entry with the set, its scope and the bits:

```text
◆ 2 object entry(ies) in 1 stored permission set row(s) hold View All or Modify All and no `viewAllFields` — since protocol 19 they read no field another set hides; listed for review, never rewritten:
  • permission/ops_auditor [env-wide] — objects entry 'ops_ticket' (viewAllRecords)
  • permission/ops_auditor [env-wide] — objects entry '*' (viewAllRecords, modifyAllRecords)
```

The fix, where the set's holders should still read every field of that object: add `viewAllFields: true` to the entry through the metadata API (Studio's permission matrix has no control for it). Beside Modify All the set's own `readable: false` rows now bind and no edit is restored; grant an edit with an explicit `editable: true` field row. Declaring `viewAllFields` either way, `true` or `false`, takes the entry off the list.

The list is read-only: it writes nothing, moves no count and does not change the exit code or the "already on protocol" verdict. `--type` narrows it like the rest of the report. It uses the same predicate as the source conversion `permission-view-all-fields-beside-record-bypass` (`os migrate meta --from 18`), so it names exactly the entries that conversion rewrites in a source.

- `@objectstack/metadata-protocol`: `StoredMigrationReport` gains `viewAllFieldsReview` (exported type `StoredViewAllFieldsReview`: `id`, `name`, `organizationId`, `packageId`, `state`, `object`, `bits`), and `formatStoredMigrationReport` prints it. `os migrate meta --stored --json` carries the same key, as an empty list on a database with no `sys_metadata` table yet, and so do the `POST /meta/_migrate-stored` response payload and `client.meta.migrateStored()`, which return the same report.
- `@objectstack/spec`: the upgrade text of the protocol-19 semantic entry `permission-view-all-modify-all-cast-no-field-vote` no longer says that no command lists the affected stored sets; its description and its one-step check now name `os migrate meta --stored`. Text only: no schema, key or behaviour changes.
