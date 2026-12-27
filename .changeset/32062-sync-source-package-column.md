---
'@objectstack/service-automation': patch
'@objectstack/spec': patch
---

fix(service-automation): a pull stamps which package's mapping wrote a row, so two packages' mappings of one name no longer mark each other's rows deleted

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — no published skill teaches the `_sync_` columns; `content/docs/automation/jobs.mdx` carries the rule and is updated here

Every `managedBy: 'synced'` object has a sixth provenance column, `_sync_source_package`: the id of the package that holds the mapping in `_sync_source`, or `_env` for a mapping the environment holds. `_sync_source` keeps the mapping's name, as before. Two packages may each have a mapping of one name on one object, and every full pull of one marked the other's rows deleted. ADR-0153 D4, ADR-0150 D8.

- **An existing table the platform provisions gets the column** by the schema sync that adds any new field. It is hidden and read-only, and only a pull writes it. A filter for one mapping's rows compares both columns where two packages hold the name.
- **Rows pulled before** have the column empty until a pull reads them again. Until then such a row belongs to the mapping whose holder ran the pull in its `_sync_run_id`, by that pull's `sys_sync_run` row. A pull that marks one fills the column.
- **Run records are kept 30 days.** After that, an old row the source has not sent again belongs to no mapping, and no pull marks it deleted. This reaches an incremental mapping most, also where one package holds the name: it stamps only the rows its source sends again, and an incremental pull stamps a row before it marks it, so the case shows when that mapping later runs in full. A full pull within 30 days of the upgrade fills the column on every row it reads.
- **`SyncRunLedger`** (`@objectstack/service-automation`) has a new optional method, `ownRuns`, which `ObjectStoreSyncRunLedger` has. Under a ledger without it, a row with no package belongs to no mapping until a pull reads it again.
