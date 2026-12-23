---
"@object-ui/plugin-charts": patch
"@object-ui/console": patch
"@objectstack/console": patch
---

fix(plugin-charts): a page chart bound to an object names the people it is grouped by, and a click opens the group that was clicked.

Clause-②: no
Metadata-protocol: none

A chart placed on a page with `objectName` and `aggregate`, grouped by a person field (`user`), showed stored user ids, because the names were read for `lookup` and `master_detail` fields only. A `tree` field was skipped the same way. All four reference types are now named by the related record's title.

A click on such a chart opens the records of the clicked group also when another group has the same name. It used to find the stored id by the name, so with two accounts of one name the first bar opened the second one's records. A treemap tile and a sankey node now tell a click handler which of two equal names was clicked (`categoryId`), as the other chart types did already.

A bar, line, area or combo chart of exactly two rows with the same label had no tooltip, and a click on it opened every record instead of the clicked group's. Both work now, on charts bound to a dataset too.
