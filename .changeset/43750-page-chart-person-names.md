---
"@object-ui/plugin-charts": patch
"@object-ui/console": patch
"@objectstack/console": patch
---

fix(plugin-charts): a page chart bound to an object names the people it is grouped by.

Clause-②: no
Metadata-protocol: none

A chart placed on a page with `objectName` and `aggregate`, grouped by a person field (`user`), showed stored user ids, because the names were read for `lookup` and `master_detail` fields only. A `tree` field was skipped the same way. All four reference types are now named by the related record's title.
