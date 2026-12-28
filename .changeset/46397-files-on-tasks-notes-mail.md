---
'@objectstack/spec': minor
'@objectstack/service-storage': patch
'@objectstack/service-mailbox': patch
'@objectstack/plugin-approvals': patch
'@objectstack/platform-objects': patch
---

feat(storage): where downloads are restricted, files on tasks, notes and mail are downloaded by whoever may edit them

Clause-②: yes
Metadata-protocol: none

Nothing changes where originals may be downloaded, which is the default and the only behaviour of the open edition. Where an organization restricts downloads (#46121), the files of these three objects were left to whoever could read them, and so to everyone who may view the record they are about.

- **Tasks and notes**: a reader downloads when they may edit the task or note itself, or the record it names. About no record, only its editors do.
- **Inbound mail**: a reader downloads when they may edit one of the records the mail is linked to, own its mailbox, or hold `manage_mailboxes`.
- The uploader and the platform administrator download as everywhere. Everyone else who reads the row sees the file on screen, and a download is refused with `FILE_DOWNLOAD_NOT_PERMITTED` (403).
- **`IFileAccessDelegate`** (`@objectstack/spec/contracts`): the optional `downloadBasis(recordId, context)` answers the records a row is about and whether it is the caller's own. It takes the place of `recordOfFileOwner`, which no release has carried.
