---
'@object-ui/react': patch
---

fix(ui): a file cancelled while it was uploading no longer comes back on the next edit

Clause-②: no
Metadata-protocol: none

On a record page, pressing Cancel while a file or picture was still uploading closed the edit, but the upload put its file into the page's changes when it ended. The next Edit opened with that file in the field, and Save stored it. A value that arrives after Cancel, or after a save, is now dropped, also when the next edit has already begun.
