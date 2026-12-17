---
'@objectstack/spec': patch
'@object-ui/core': patch
'@object-ui/fields': patch
'@object-ui/plugin-detail': patch
---

feat(spec): the last first-load `data` readers move off the field and object schemas

Clause-②: yes (widening)
Metadata-protocol: none

- **New on `@objectstack/spec/browser-safe`** (each the same object `@objectstack/spec/data` serves; the entry's built graph still links no `zod`):
  - `resolveCrudAffordances` and `MANAGED_BY_WRITE_LOCKED_BUCKETS`, with `CrudAffordances` and `RowCrudPredicates`. Their declarations move from `data/object.zod.ts` to the zod-free `data/crud-affordances.ts`, which `object.zod.ts` re-exports; nothing about them changes.
  - `relatedListsRemainderIndex`.
  - `FILE_REFERENCE_ID_PATTERN` and `isFileRefusedValueShape`. `FileReferenceIdValueSchema` is built from that pattern, and `isFileRefusedValueShape(v)` answers what `FileRefusedValueSchema.safeParse(v).success` answers, pinned over a corpus.
  - `FIELD_DECLARED_KEYS`: the keys `FieldSchema` declares, in order, pinned equal to `Object.keys(FieldSchema.shape)`. A key added to or removed from `FieldSchema` reds the pin until the list follows.
- **`@object-ui/core`**: the CRUD affordance resolver and the field-key fold read those names, so neither loads the object or field schema.
- **`@object-ui/fields`**: the refused-file check reads `isFileRefusedValueShape`. The location box and the location stored-value rule judge a value with the spec's own `LocationValueSchema` / `valueSchemaFor`, as before, but the module that holds them now loads on first need: the box starts it when it mounts, and the rule when a form carries a location field. A value that arrives before the load lands is judged when it does: the box emits or refuses it then (dropping the verdict of an edit a later edit replaced) and reports the waiting pair to the form as invalid input meanwhile, and the rule answers with a promise, which react-hook-form awaits on submit. Either way no submit passes a value nobody has judged. If the module cannot load, the box and the rule refuse the value rather than pass it unjudged, and the next edit or validation tries again.
- **`@object-ui/plugin-detail`**: the default record page reads its related-list and field-group helpers from `@objectstack/spec/browser-safe`.
- No schema, accepted value, default or refusal text changes.
