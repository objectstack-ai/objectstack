---
'@objectstack/plugin-audit': patch
'@objectstack/objectql': patch
---

fix(audit): emptying a recycle bin that spans organizations leaves an audit row in each of them

Clause-②: yes (widening)
Metadata-protocol: none

Under the `group` tenancy posture, `DELETE /api/v1/data/OBJECT/recycle-bin` removes the entries of every organization the caller is a member of. It wrote one `sys_audit_log` row, under the caller's active organization, with the total, so the other organizations' ledgers never said that their entries were gone. It now writes one row per organization whose entries went, under that organization and with its own count. Where one organization's entries go, there is one row as before. An empty that fails part way now records what it had removed by then; before, it recorded nothing.

The action `purge` is labelled "Delete from Recycle Bin" in 11 languages. The label "Permanent Delete" named in the #42681 note of this same release never shipped: a permanent delete that skips the bin is a `delete` row, so a filter by that label would have missed it.

For a middleware author: `options.recycleBin` of an empty carries `removals`, a list of `{ organizationId?, removed }` filled as the removals land; read it after `next()`, also when `next()` threw. `@objectstack/objectql` exports the types `RecycleBinRemovalAct` and `RecycleBinOrganizationRemoval`. Nothing to migrate.
