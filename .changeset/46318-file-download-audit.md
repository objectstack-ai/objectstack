---
'@objectstack/plugin-audit': minor
'@objectstack/service-storage': minor
'@objectstack/lint': patch
'@object-ui/fields': minor
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

feat(plugin-audit,service-storage): the audit log records who downloaded which file, and when

Clause-②: yes (widening)
Metadata-protocol: none

Each download of a stored file leaves one `download` row in `sys_audit_log`: the person, the time, the file's name and the record that holds it, and whether an API key or an AI tool asked. Setup → Audit Log has a **Downloads** view of them. Opening a file to view it leaves no row, and neither does a refused download. A ledger that cannot be written never stops a download.

- `sys_audit_log` gains the action `download`, the field `file_name` and the list view `downloads`. The file name is withheld from a reader who may not read the field that holds the file.
- `GET /storage/files/:fileId/url` and `GET /storage/files/:fileId` take an optional `purpose` of `view`, `download` or `open`, which decides what is recorded and nothing about access. Any other value is refused with `VALIDATION_ERROR` (400). Without it, `/url` counts as a download.
- `FilePreviewDialog`'s `resolveUrl` receives the purpose as an optional third argument (`FileLinkPurpose`).
- A record's own history does not list downloads.
