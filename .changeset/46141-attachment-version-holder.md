---
'@objectstack/service-storage': patch
'@objectstack/platform-objects': patch
'@objectstack/spec': patch
'@objectstack/cli': patch
---

feat(storage): a file that an old version of an attachment names is kept, and read by whoever reads the record

Clause-②: yes (widening)
Metadata-protocol: none

This prepares attachment versions. Nothing writes a version yet, so upgrading changes nothing for existing attachments and there is nothing to migrate.

- A new platform object, `sys_attachment_version`, holds one row per version of an attachment. Only the storage service writes it, and the data API does not serve it. The schema sync creates its table. Until it does, every attachment is read as having no versions.
- A file that a version row names is in use. Moving the attachment to a new file does not put the old one on the way to deletion, and the cleanup sweep does not delete it.
- Whoever may read the record an attachment is on may open and preview the files of its versions. Anybody else is answered `403 ATTACHMENT_DOWNLOAD_DENIED`, as for the current file.
- A record file field that names such a file gets its own copy, as it does for an attached file.
- Deleting an attachment deletes its version rows, and every file that nothing else holds is then reclaimed.
- `sys_attachment` has a new read-only field, `version_number`, empty until an attachment has a second version. A value a caller sends for it is dropped.
- `os storage orphans` counts the files an attachment version holds, and the version rows whose attachment no longer exists. `os migrate organization-ownership` attributes both tables.
