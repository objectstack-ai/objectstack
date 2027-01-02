---
'@objectstack/cli': patch
---

fix(cli): one `os migrate apply` finishes the upgrade of `sys_user_position`

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: follow-up #47945

**One run instead of two.** After an upgrade from 19.0.0, `os migrate apply` built the index `uniq_sys_user_position_unitless` but left the narrower unique index it supersedes, `uniq_sys_user_position_user_id_position_organization_id`. Until a second run dropped that one, a person could not hold the same position in two business units. The same run drops it now, once the new index stands. `os migrate plan` and the list shown before the confirmation name it beside the new index, and nothing that they did not name is dropped. Where the new index could not be built, the narrower one stays and the run says so. The same holds for the old keys of `sys_user_permission_set`, `sys_connector_connection` and `sys_metadata_activation`, where a database from an older version still has them. In the `--json` documents a `schemaSyncIndexes` step has `retires` with the name of that index, and `apply` lists what it dropped in `retiredIndexes`.
