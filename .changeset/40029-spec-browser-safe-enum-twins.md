---
'@objectstack/spec': patch
---

feat(spec): `@objectstack/spec/browser-safe` serves the values of the enums a browser first load reads, as plain arrays

Clause-②: yes (widening)
Metadata-protocol: none

- **New exports, each a plain `as const` array.** `FIELD_TYPES`, `FEED_ITEM_TYPES`, `FEED_FILTER_MODES` and `DROPPED_FIELDS_REASONS` on `@objectstack/spec/data`; `DATA_EVENT_TYPES`, `BULK_DATA_EVENT_TYPES` and `STANDARD_ERROR_CODES` on `@objectstack/spec/api`; `PAGE_COMPONENT_ACTION_LOCATIONS` on `@objectstack/spec/ui`. `@objectstack/spec/browser-safe` serves all of them, plus the existing `ACTION_LOCATIONS` and `INSTALL_MODES`, and its built graph still links no `zod`. A browser consumer can read `FIELD_TYPES` where it read `FieldType.options` without bringing the schema graph along.
- **One declaration of the values.** `FieldType`, `FeedItemType`, `FeedFilterMode`, `DroppedFieldsEventSchema`'s `reason`, `DataEventType`, `BulkDataEventType`, `StandardErrorCode`, `ActionLocationSchema`, `PageComponentActionLocationSchema` and `InstallModeSchema` are now built from those arrays (`z.enum(FIELD_TYPES)`). Each enum lists the same values in the same order, and its error messages are unchanged. `ACTION_LOCATIONS` and `INSTALL_MODES` moved, unchanged, into zod-free modules; their home entries serve the same objects as before.
- **The arrays' source files ship.** The published package carries the seven new modules beside the `*.zod.ts` sources (`src/data/field-types.ts`, `src/data/feed-vocabulary.ts`, `src/data/dropped-fields-reasons.ts`, `src/api/data-event-types.ts`, `src/api/standard-error-codes.ts`, `src/ui/action-locations.ts`, `src/kernel/install-modes.ts`), so the import a shipped `field.zod.ts` names resolves, and the per-value comments (`password` against `secret`, `composite`, the standard error codes) stay readable in `node_modules`.
- No schema, parse, accepted value or default changes.
