---
'@object-ui/plugin-detail': patch
'@object-ui/fields': patch
'@object-ui/plugin-form': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

Adding or removing one file of a list on the record page was refused with "invalid file value". The page sent the files it kept as they were read, with their name and size, where the server stores a file's id alone. The page now sends the ids, in the editor opened on the field, in the edit of the whole record and in the record overlay. Copying a line that holds a file, in the edit form of a stored record, was refused the same way and is saved now.

`@object-ui/fields` exports the function that does it, `withStoredFiles`, and the record forms use the same one.
