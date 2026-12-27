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

Rows that share a label are now told apart on the category axis of every bar, line, area, combo and radar chart, also of charts bound to a dataset:

- The tooltip shows the hovered row's own number. It used to show the first row's number for every row of that label.
- A chart of exactly two rows with the same label has a tooltip, and a click on it opens the clicked group. It had no tooltip, and a click opened every record.
- A radar draws one spoke for each of them, not one for all.

With `interaction.brush`, a click reports the identity and the value of the clicked row also after the start of the range was moved.
