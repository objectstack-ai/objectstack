---
'@objectstack/service-storage': patch
---

feat(service-storage): a file's preview PDF copy is deleted with its bytes, and `reconcilePreviewCopies` lists the copies whose source is gone

Clause-②: no
Metadata-protocol: none

⚠️ Ship in the same release as the Office preview door. That change writes PDF copies under `_derived/preview/`; this one deletes them. Either one alone is incomplete.

Every place the storage service deletes a file's bytes now deletes its preview PDF copy (`_derived/preview/<fileId>.pdf`) right after: the retention sweep reaping an attachment nothing references any more, a field file its record released, a pending upload nobody completed, or an upload link file no record took; and the rollback of a refused attach or a refused upload. A file that was never previewed has no copy, and its delete is unchanged. If the file's own bytes cannot be deleted, nothing changes from today: the row is kept and the next sweep tries again, the copy with it. If only the copy cannot be deleted, a warning names its key and the file is reaped anyway.

`reconcilePreviewCopies(storage, engine)` and `formatPreviewCopyReconciliation(report)` are new exports for an operator: they list every copy under the preview prefix whose `sys_file` row is gone, with counts and bytes. They read only and delete nothing. On a storage adapter that cannot list, the report says so (`listed: false`) instead of reporting a clean store.
