---
'@object-ui/app-shell': patch
'@object-ui/plugin-detail': patch
'@object-ui/react': patch
---

Clause-②: no
Metadata-protocol: none

A related list on a record page now shows the sample record's rows in Studio's page editor, on the Design canvas and in Preview. It said "Couldn't load records" as soon as the object had a record, because the page's blocks were given the sample record without a source to read from. Tab counts, attachments, activity and the other blocks that read around the record now show that record's data too.

A page in Studio saves nothing through its blocks: a related list there offers no Add or Remove, attachments offer no upload, rename, delete or comment, and a form or line-item table that is saved from Preview says that nothing is saved from there. Before, a form on a page could create a real record from Preview.
