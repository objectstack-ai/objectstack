---
'@objectstack/spec': patch
---

fix(spec): `sys_sharing_rule_backfill` is listed as a platform object of `@objectstack/plugin-sharing`

Clause-②: no
Metadata-protocol: none

`PLATFORM_OBJECTS_BY_PACKAGE['plugin-sharing']` and `PLATFORM_PROVIDED_OBJECT_NAMES` now include `sys_sharing_rule_backfill`, the object where plugin-sharing records which version of each declared sharing rule it has backfilled. A stack that names this object in a reference now resolves it as a platform object instead of reporting an unknown name. Nothing an author writes changes.
