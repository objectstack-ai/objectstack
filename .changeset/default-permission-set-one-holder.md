---
'@objectstack/core': minor
'@objectstack/objectql': minor
'@objectstack/metadata-protocol': minor
'@objectstack/plugin-security': minor
'@objectstack/spec': minor
---

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered default-permission-set-second-holder-refused -->

A permission set every member receives by default has one holder. A permission-set name that is read with no package keeps one holder, whatever the namespaces (ADR-0150 D3): a set declared `isDefault: true`, a set the `everyone` or `guest` anchor names, and a name that grants (`sys_user_permission_set` rows) carry with no `permission_set_package`. Two packages of two namespaces may still each hold an ordinary permission set of one name (ADR-0150 D9), unchanged.

- The registry's package door and item seam, install-local, and the metadata save, publish and restore of a permission set refuse a second package declaring such a name, before anything registers or is stored, with `422 NAMESPACE_CONFLICT` (install-local: `422 PLUGIN_REGISTER_FAILED`) naming the name, the package that holds it and, for grants, their count and the ids of a handful of them.
- A deployment that already holds two packages for such a name still boots: the security plugin's catalog reference report names the name, its holders and why it keeps one, at every boot, until one is renamed or uninstalled.
- `@objectstack/core` adds `CallerlessPermissionSetUse`, `describeCallerlessPermissionSetUses`, `findCallerlessPermissionSetDoubleHolders` and the grant-row binding (`bindPackagelessGrantPermissionSets`, `notePackagelessGrantRow`, `packagelessGrantRowsNaming`, `packagelessGrantRowCount`), which keeps, per set name, a count and a bounded handful of row ids; `permissionSetHoldersMeet` takes an optional fourth argument. `SchemaRegistry` adds `callerlessPermissionSetUses(name)`.

**BREAKING** for a package that declares a permission set under a name another package of another namespace already holds, where either declares it `isDefault: true`, the `everyone` or `guest` anchor names it, or grants carry it with no package: its install, and a save, publish or restore of that set through the metadata door, answered 2xx and now answer 422, registering and storing nothing.

Migration — FROM: a second package's set named like a default set another package holds. TO: a set of its own name. Fix: rename the arriving set (prefix it with your package's namespace) and grant or suggest the new name, or uninstall the package that holds the name first; where only grants naming no package carry the name, bind each after review with `os migrate stored-references bind --table sys_user_permission_set --id ID --package PACKAGE`, then install again.
