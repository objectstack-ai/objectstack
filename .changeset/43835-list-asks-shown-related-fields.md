---
'@object-ui/types': patch
'@object-ui/core': patch
'@object-ui/data-objectstack': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-dashboard': patch
'@object-ui/console': patch
---

feat(ui): a list asks for the related fields it shows, not for whole related records

Clause-②: yes (widening)
Metadata-protocol: none

A list with a customer column brought the whole customer record for every row. The table now asks each related record for its id, its name, a person's picture, the currency code an amount takes from its parent, and the related columns the list shows. Names, pictures, currency signs and group headers stay as they are.

- **One read per object**: the fields are worked out per related object, not per column. An owner, a creator and an editor ask for the same fields, so the server still reads the user object once.
- **Whole records, as before**, until the related object's definition has loaded, when that definition does not say how a record is named, and when the server refuses one of the fields by name. The board, calendar, map, gallery, timeline, Gantt and tree views ask for whole records too; leaving the table for one that draws the same rows reads them once more.

New public surface, all additive: `QueryParams` takes `$expandFields` (`{ account: { object: 'account', fields: ['id', 'name'] } }`) beside `$expand`, and `DataSource` an optional `peekObjectSchema(objectName)`, the definition when it is in hand. A data source that knows neither is asked, and answers, as before. `ObjectStackAdapter` sends such a read to `POST /data/:object/query`. `@object-ui/types` exports `ExpandedRecordFields`; `@object-ui/core` exports `relatedReadFields`, `carriesRelatedFields` and `definitionsInHand`, and the type `RelatedReadFieldsInput`.
