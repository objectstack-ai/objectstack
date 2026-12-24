---
'@objectstack/lint': patch
---

fix(lint): a list column of the related record counts as a reader of its lookup and of the related field

Clause-②: no
Metadata-protocol: none

A list column written `<lookup>.<field>` (`account.industry` on a deal list) reads the lookup `account` on the listed object and `industry` on the object it points at. `os validate` still warned `field-no-consumers` on both when that column was their only use, and advised removing a field the column needs. It now credits both, in either spelling, wherever a list takes such a column: views, an object's `listViews` and `relatedLists`, a list page, the `object-grid`, `list-view` and `record:related_list` page blocks, and kanban and gallery cards.

Two list surfaces also credit their plain columns to the right object now: a list page's `interfaceConfig` reads its columns against its `source`, and a placing field group's `tableColumns` name fields of the child whose rows the table lists.

The warning can newly appear on a field that was only covered by accident: a related column used to credit a field of the same name on the listed object. A lookup or a field that nothing names is still reported. The rule stays a warning, and nothing new is refused.
