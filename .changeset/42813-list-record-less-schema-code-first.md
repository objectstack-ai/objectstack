---
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-detail': patch
'@object-ui/console': patch
---

Object lists and record pages download much less schema code before their first paint (objectstack#42813)

Clause-②: yes (widening)
Metadata-protocol: none

- **Console**: a list or record page no longer waits for the `zod` schemas that only a later step needs. A list waits for the schemas its address is checked with only when the address or its draft carries a filter, sort or grouping. The schema that checks a redirect after a form is submitted loads at the submit, and the one that reads a bulk action's per-row answer loads with that answer. Each check reads the same schema as before. The permission schema, and the view and expression schemas it reaches, still load on every page.
- **`@object-ui/plugin-form`**: if the schema that checks an authored redirect cannot load after a record was saved, the form reports the redirect as refused. The record stays saved.
- **`@object-ui/plugin-grid`**: if the schema that reads a bulk action's per-row answer cannot load, the result says the answer could not be read. It is never shown as a full success.
- **New on `@objectstack/spec/browser-safe`** (each the same object its home subpath serves; the entry still links no `zod`):
  - `headingsOf`, `stripBodyTags` and `BodyHeading`
  - `canServeApiOperation`, `resolveInjectedSystemColumns`, `isInlineRowFormOffered`, `platformProvisionsStorage` and `isAggregateCompatibleWithFieldType`
  - `resolveUserActionTransfer`, `expandViewContainer`, `deriveColumnSummary`, `isColumnSummaryCompatibleWithFieldType` and `listViewGroupOrderColumn`
  - `EXPLAIN_BATCH_MAX_RECORD_IDS`, `SECTION_HEADING_COUNT_HOLE`, `SECTION_GROUPS_REMAINDER`, `isSectionGroupsRemainder`, `bulkConfirmTemplateRoots` and `BULK_CONFIRM_COUNT_ROOT`
  - the types `InjectedSystemColumnName`, `InjectedSystemColumnPlan` and `UserActionTransferResolution`
- **New names**, on their home subpath and on `browser-safe`:
  - `CLOCK_TIME_VALUE_PATTERN` (`/data`), the pattern a `time` value is judged by
  - `isSnakeCaseIdentifier` (`/shared`), which answers what `SnakeCaseIdentifierSchema` answers
  - `LIST_VIEW_DECLARED_KEYS` (`/ui`), the keys `ListViewSchema` declares
  - `LIST_VIEW_DEFAULT_PAGE_SIZE` (`/ui`), the default of `pagination.pageSize`
  - `RECORD_QUICK_ACTIONS_LOCATIONS` (`/ui`), the values of `RecordQuickActionsLocationSchema`
- No schema, accepted value, default or refusal text changes.
