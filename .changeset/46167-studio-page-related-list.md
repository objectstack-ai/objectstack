---
'@object-ui/app-shell': patch
'@object-ui/plugin-detail': patch
'@object-ui/react': patch
---

Clause-②: no
Metadata-protocol: none

A related list on a record page now shows the sample record's rows in Studio's page editor, on the Design canvas and in Preview. It said "Couldn't load records" as soon as the object had a record, because the page's blocks were given the sample record without a source to read from. Tab counts, attachments, activity and the other blocks that read around the record now show that record's data too.

On a page composed of blocks, the page editor no longer hands the blocks a source they can write records through: a related list there offers no Add or Remove, attachments offer no upload, rename, delete or comment, and a form or line-item table that is saved from Preview says that nothing is saved from there. Before, a form on such a page could create a real record from Preview. The rows of a reference rail are plain text there, so a press on one does not leave the editor.

This covers pages composed of blocks only. An html page, a react page and an interface (list) page still write real records from the editor, as before. So does **Create new** in a lookup field, which opens a form of its own. Any action button still runs for real, and a file field in a form still uploads the file chosen there.
