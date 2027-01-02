---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): a new database is recorded as new before its first boot ends, so stopping that boot early no longer makes the next one announce an upgrade

Clause-②: no
Metadata-protocol: none

- The first boot on a new database writes the `sharing-record-depths-apply` row of `sys_migration` before the boot ends. It was written after the boot, and a server stopped at once never wrote it: the next boot took the database for one an earlier release had made, and could log that the record depths `unit`, `unit_and_below` and `own_and_reports` "apply on this deployment from now on".
- When that row cannot be written, one warning names the row, the store's reason and what follows from it. Only the engine's own line about a failed insert was logged before. A row another replica wrote first is not such a failure.
