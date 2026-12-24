---
'@objectstack/objectql': patch
'@objectstack/types': patch
'@object-ui/app-shell': patch
'@object-ui/core': patch
'@object-ui/i18n': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-view': patch
---

feat(list): a list can be filtered by a field of the related record, such as "Account › Industry is Technology"

Clause-②: yes (widening)
Metadata-protocol: none

The filter panel now offers the fields of the record a lookup points at, the ones "Add column" offers, under the lookup's name. Two kinds are left out, because the server does not filter by them: a formula field, and the fields of an object whose records the data API does not list. The operators and the values to pick are those of the related field. This holds for the list page, on a phone too, and for the related lists on a record page.

"Is not", "does not contain" and "is empty" leave out the records whose lookup is empty. The panel says so, and offers the records with no related record as a condition of its own.

The address of an object's list, and of its data page, carries such a condition, so an opened link, Back and a view a person saved for themselves show it as they do a condition on the list's own field, and it can be changed and saved again. Before, the address and the personal view dropped it.

Three answers of the server have words of their own now. When more than 1,000 related records match, the list says which lookup's condition to narrow. When the database cannot answer such a filter, it says to remove the condition. When the related object is closed to the data API, it says that, and names the lookup whose condition to remove; before, it said that the listed object was not available. The same goes for a condition on a formula field of the related record. In all of these the filter stays open to change.

When a condition uses a related field that was deleted, or that the reader may not see, the list opens without that condition, says so, and marks it so it can be removed. Before, the list showed an error. A view's own filter that reaches a related record through an operator is now shown in words.

An `object-view`, which Studio's preview of a view is drawn by, sends such a condition the same way. It waits for the object's fields before it asks for the records; a view without such a condition asks as before.

`@object-ui/core` exports the functions that read and write such a condition: `relatedConditionRow`, `lowerRelatedConditions`, `relatedConditionPaths`, `comparesDottedName` and `omitRelatedConditions`.

The server's `400 INVALID_FILTER` for those two answers carries `details` beside its sentence: `reason` (`relation_filter_limit` or `relation_filter_unsupported`), `field`, the reference field the request named, and `limit`. `@objectstack/types` exports the reader, `relationFilterRefusal`. Code, status and sentence are unchanged. Nothing to migrate.
