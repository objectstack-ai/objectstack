---
'@object-ui/app-shell': patch
'@object-ui/fields': patch
'@object-ui/plugin-detail': patch
'@object-ui/i18n': patch
---

feat(app-shell): the file preview switches between the versions of an attachment

Clause-②: yes (widening)
Metadata-protocol: none

- The preview of an attachment with more than one version has a menu of its versions beside the name. An old version opens in place, with a line over it that says it is not the latest and offers to go back; restoring it is in the menu. An attachment with one version looks as before, and its versions are not asked for.
- In the attachment's comments, one written before a newer version was added names the version that was current then. A comment written while an old version is open belongs to the current one.
- A record page that knows its reader may not edit the record no longer offers **Upload**, **Upload new version** or **Restore** in its attachments panel. The panel asks for no answer of its own.
- `FilePreviewDialog` takes `fileControl`, a host's control beside the file's name, and `fileNotice`, a host's line over the file.
- `CommentMarkContext` of `@object-ui/plugin-detail` puts a mark beside a comment's time.
