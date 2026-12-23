---
'@objectstack/service-automation': minor
'@objectstack/spec': minor
'@objectstack/runtime': minor
'@objectstack/client': minor
'@objectstack/objectql': minor
'@objectstack/plugin-audit': minor
'@objectstack/plugin-auth': patch
---

feat(service-automation): remove the rows one mapping wrote into a synced object

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — no published skill teaches a synced object's rows; `content/docs/automation/jobs.mdx` carries the rule and is updated here

Nobody can delete a row of a `managedBy: 'synced'` object by hand, so an organization that held such rows could never be deleted. `POST /api/v1/automation/_sync-purge` (`client.automation.purgeSyncedRows`) removes the rows one mapping wrote into one object, in the caller's current organization. ADR-0153 D4.

- **It cannot be undone.** The rows are removed for good, with no copy in the recycle bin.
- It needs `setup.write`, from a signed-in person. An agent, an OAuth token and an API key are refused.
- An object with no organization column, and one bound to an external table, are refused: only the platform's own rows of one organization can be purged.
- `mapping` and `package` are the rows' `_sync_source` and `_sync_source_package` (`_env` for the environment's mapping), so it also removes the rows of an uninstalled package's mapping. `withoutPackage: true` in place of `package` removes the rows of that name with no package, whichever package's mapping wrote them.
- `{ object, withoutSource: true }` removes the rows that name no mapping (`_sync_source` empty): rows pulled before the platform stamped rows, and rows a script or another system write created on the object. Nothing tells the two apart, so both go, and a pull brings back only what its source still sends. The other two answers count these rows in `withoutSource`. It is refused while any pull or purge into the object is running, and drops every read position on the object in the organization.
- It answers `202` and removes the rows in the background; the `sys_sync_run` row it names says how it goes. It is refused, with nothing removed, while a pull of the mapping is running or when a record references a row through `deleteBehavior: 'restrict'`.
- The mapping's read position is dropped, so its next pull reads from the start.

**A pull is refused while a purge of its mapping runs**: `409 RESOURCE_CONFLICT`, reason `sync_purge_running`, before anything is read. The job's next run after the purge pulls again.

A pull that fails while it is marking deletes now leaves the number of rows it had marked in its `sys_sync_run` row's `marked_deleted_count`, which was 0, and counts the batch it had written.

The refusal to delete an organization that owns synced rows now says that a purge removes them, and which purge for each kind of row it counted.
