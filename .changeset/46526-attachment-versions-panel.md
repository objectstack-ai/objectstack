---
'@object-ui/app-shell': patch
'@object-ui/data-objectstack': patch
'@object-ui/i18n': patch
---

feat(app-shell): the attachments panel uploads, shows and restores versions of an attachment

Clause-②: yes (widening)
Metadata-protocol: none

- A row's menu has **Upload new version**, with an optional note on what changed, and **Version history**, which lists every version and downloads or restores an old one. An attachment with more than one version shows its number beside its name.
- When somebody else changes the attachment while a file is uploading, nothing is replaced: the panel says who added which version and offers to upload as the next one, without sending the file again.
- A file with the name of an attachment the panel shows is asked about before it is uploaded: keep both, or upload as a new version.
- `createObjectStackUploadAdapter` takes `newVersionOf`, and `completeAttachmentVersion` completes an upload that is already with the server as the next version of an attachment.
- The dialogs' texts are in the `block-words` namespace of `@object-ui/i18n`, as `attachmentVersions.*`, and load when a dialog opens.
- These need a server that has the attachment version routes.
