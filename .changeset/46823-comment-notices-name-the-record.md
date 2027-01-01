---
'@objectstack/plugin-audit': patch
---

feat(plugin-audit): a mention and a reply notice name the record

Clause-②: yes (widening)
Metadata-protocol: none

- The title of a mention notice and of a reply notice now ends with the title of the record: "Ann mentioned you: Acme renewal". The inbox, the desktop notification and the subject of the e-mail all show it.
- Each recipient reads only a title they may see. Without one (the title field is hidden or masked for them, the title is empty, or the check failed) the notice reads as before.
- The title is the one at the time of sending. It does not change afterwards.
- A comment on a file names the record the file is on. The new message key is `messages.commentNoticeOnRecord`, in all 11 languages; your own wording of the other notice titles stays in use.
