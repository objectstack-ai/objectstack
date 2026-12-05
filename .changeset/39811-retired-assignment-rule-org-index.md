---
'@objectstack/driver-sql': patch
---

fix(driver-sql): the leftover `idx_sys_assignment_rule_organization_id` index on a database created before 19.0 is now a safe drop, not a destructive one

Clause-②: no
Metadata-protocol: none

Upgrading to 19.0: a database created by an earlier release (on a deployment that does not wall organizations apart) still has the index `idx_sys_assignment_rule_organization_id`, which 19.0 no longer declares. Dropping it is expected and safe: it is a plain lookup index, it enforces no constraint, and no data is lost. `os migrate plan` now lists it as a **safe** `drop_index`, plain `os migrate apply` drops it (no `--allow-destructive` needed), and the boot stops warning about it once it is gone.

- **Before:** `os migrate plan` showed `1 destructive` change for it, every boot logged a `[schema-drift] … orphaned — "os migrate apply --allow-destructive" to drop it` line, only `os migrate apply --allow-destructive` cleared it, and an artifact-pinned boot refused to start until it was cleared.
- **Now:** the entry is `safe`, with a message that says why it is there and that the drop is expected. Dev `autoMigrate: 'safe'` and an artifact-pinned boot drop it on their own, as they apply every safe entry.
- Every other orphaned index with ObjectStack's generated naming is unchanged: still `destructive`, still dropped only with `--allow-destructive`. A UNIQUE index is never treated this way.
