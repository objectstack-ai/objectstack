---
'@object-ui/core': patch
'@object-ui/i18n': patch
'@object-ui/plugin-list': patch
---

feat(list): a list can be filtered by a field of the related record, such as "Account › Industry is Technology"

Clause-②: yes (widening)
Metadata-protocol: none

The filter panel now offers the fields of the record a lookup points at, the same ones "Add column" offers, under the lookup's name. The operators and the values to pick are those of the related field. This holds for the list page, on a phone too, and for the related lists on a record page.

"Is not", "does not contain" and "is empty" leave out the records whose lookup is empty. The panel says so, and offers the records with no related record as a condition of its own.

When a condition uses a related field that was deleted, or that the reader may not see, the list opens without that condition, says so, and marks it so it can be removed. Before, the list showed an error. A view's own filter that reaches a related record through an operator is now shown in words.

`@object-ui/core` exports the functions that read and write such a condition: `relatedConditionRow`, `lowerRelatedConditions`, `relatedConditionPaths` and `omitRelatedConditions`. Nothing to migrate.
