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

The menu a column header opens on an object's list page has a new entry, "Filter by this column". It opens the filter panel on the values of that column's field. A column that shows a field of the related record, such as "Account › Industry", has it, and so has a column of the list's own object; before, the menu could only sort and hide.

The entry is there where the filter panel offers the field. So it is left out for a formula field of the related record, for a field of an object the data API does not list, where a view turns the filter off (`userActions.filter: false`), and on a phone. A column that already filters the list opens its own condition, and no second one is added. Escape gives focus back to the column header.

A list whose filter the server refuses because of a computed field of a related record names the one condition that field is in. Before, it named every lookup that leads to the same object. Where the lookup leads back to the listed object, such as "Parent", the list now names that condition too; before, it said that the object does not have the field.

New for hosts: `ObjectGrid` takes `onColumnFilter`, which answers the action for a column or `undefined`, and hands it to `data-table` in the key of the same name on `DataTableSchema`. It is a function a host supplies, not metadata: the validated schema refuses it by name, as it does `onColumnHide`. `RelatedColumnFace` carries `offered` and `shortLabel`. Nothing to migrate.
