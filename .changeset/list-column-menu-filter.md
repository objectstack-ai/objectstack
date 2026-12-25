---
'@object-ui/components': patch
'@object-ui/i18n': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
'@object-ui/types': patch
---

feat(list): a column header's menu filters the list by that column

Clause-②: yes (widening)
Metadata-protocol: none

The menu a column header opens on an object's list page has a new entry, "Filter by this column". It opens the filter panel on the values of that column's field. A column that shows a field of the related record, such as "Account › Industry", has it, and so has a column of the list's own object; before, the menu could only sort and hide. The Records tab of an object in Studio has it too, and there the button that opens the menu is now called "Sort, filter and hide".

The entry is there where the filter panel offers the field. So it is left out for a formula field, for a field of an object the data API does not list, where a view turns the filter off (`userActions.filter: false`), and on a phone. Where the reader already filters by the column, it opens that condition, and no second one is added. A condition of the view's own, the chip with the lock, cannot be changed here: beside it the entry starts one of the reader's. Escape gives focus back to the column header.

The filter panel no longer offers a formula field of the list's own object; it already left out one of a related record. The server refuses such a condition, and the whole list with it, so every pick ended in a list that did not load. The advanced panel, the phone's panel and the filter of a related list on a record page do the same. A condition already held on such a field keeps its chip and can be removed.

A list whose filter the server refuses because of a computed field of a related record names the one condition that field is in. Before, it named every lookup that leads to the same object. Where the lookup leads back to the listed object, such as "Parent", the list now names that condition too; before, it said that the object does not have the field.

New for hosts: `ObjectGrid` takes `onColumnFilter`, which answers the action for a column or `undefined`, and hands it to `data-table` in the key of the same name on `DataTableSchema`. It is a function a host supplies, not metadata: the validated schema refuses it by name, as it does `onColumnHide`. `RelatedColumnFace` carries `offered` and `shortLabel`. Nothing to migrate.
