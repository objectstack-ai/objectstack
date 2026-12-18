---
'@objectstack/cli': patch
'@objectstack/driver-sql': patch
---

fix(cli, driver-sql): `os migrate organization-ownership --apply` finishes on a MySQL database created by 17.x

Clause-②: no
Metadata-protocol: none

On a MySQL database a 17.x release created, the ceremony stopped at its column-drops step with 13 of 14 drops done: `sys_metadata.organization_id` was refused with "Column 'organization_id' has a generated column dependency", and the server then refused to start because the ceremony had not finished. The 17.x schema carried the overlay uniqueness of `sys_metadata` (`idx_sys_metadata_overlay_active`) on a STORED generated hash column that hashed `organization_id`, and MySQL does not drop a column such a column reads. The blocker also told the operator to run `os migrate apply --allow-destructive`, which refuses that drop.

- **`@objectstack/cli`.** Before it drops a column, the column-drops step reads the generated columns that read it (MySQL) and applies the schema-drift entry for the index each one carries first, in its own call: the overlay index is rebuilt from today's declaration, `(type, name, package_id, bundle_member)`, with no `organization_id`. A column some generated column still reads is not dropped, and its blocker names that column. A failed drop's blocker no longer names `os migrate apply --allow-destructive`; it names the cause and says to re-run `--apply`. Re-running a stopped apply resumes it.
- **`@objectstack/driver-sql`.** Rebuilding a hash-shadow-carried index into a plain one (its new key fits MySQL's key length) now drops the old shadow column, which no index keys any more. It was left behind before, recomputed on every write and blocking the drop of every column it read.

Upgrading a MySQL database from 17.x: run `os migrate organization-ownership --out PLAN`, review it, then `os migrate organization-ownership --apply --plan-file PLAN --backup-taken`. A database a previous attempt left with an unkeyed `idx_sys_metadata_overlay_active__hash` column gets a blocker naming the `ALTER TABLE sys_metadata DROP COLUMN idx_sys_metadata_overlay_active__hash` that clears it; then re-run `--apply`.
