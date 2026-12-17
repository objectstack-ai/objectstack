---
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/core': patch
'@object-ui/data-objectstack': patch
'@object-ui/fields': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-report': patch
'@object-ui/plugin-view': patch
'@object-ui/types': patch
---

feat(spec): more zod-free `data` helpers on `@objectstack/spec/browser-safe`; the console reads its `data` helpers there

Clause-②: yes (widening)
Metadata-protocol: none

- **New on `@objectstack/spec/browser-safe`.** `emptyGroupValueFor`, `CONTROLLED_BY_PARENT_MASTER_INVALID`, `controlledByParentMasterOf`, `provisionPrimary`, `EXTENSION_FIELD_SUFFIX`, `readFieldGroupMembership`, `isVirtualSearchField`, `PLAIN_TEXT_READING_OF_TYPE`, `fieldValuePlainText`, `htmlToPlainText` and `markdownToPlainText`, with their parameter and result types. Each is the same object `@objectstack/spec/data` serves, and the entry's built graph still links no `zod`.
- **`isAggregateCompatibleWithFieldType`** builds its "every field type" rows from `FIELD_TYPES`, the array `FieldType` is built from, instead of `FieldType.options`, so its module no longer imports the field schema. The rows list the same types. It is still served from `@objectstack/spec/data` only for now.
- **The console** reads those helpers, and the ones the entry already served, from `@objectstack/spec/browser-safe` wherever a first-load module imported them from `@objectstack/spec/data`. The field type lists in the picklist binding, the object field editor and `ACTION_PARAM_FIELD_TYPES` come from `FIELD_TYPES`; `ACTION_PARAM_FIELD_TYPES` is now that readonly array itself, with the same members.
- No schema, parse, accepted value, default or refusal text changes.
