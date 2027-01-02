---
'@object-ui/plugin-detail': patch
---

fix(plugin-detail): a record's activity says that the record was restored, and its number is that of the entries shown

A record deleted and then restored from the recycle bin showed the deletion as the last thing that happened to it. The restore is now an entry of its own in the record's activity, with who restored it and when.

The number on the Activity tab and on the activity panel could differ from the number of entries listed. It is now the number of entries the reader is shown. What a reader may see has not changed.

Clause-②: no
Metadata-protocol: none
