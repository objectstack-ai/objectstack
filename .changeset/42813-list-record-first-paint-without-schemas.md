---
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-detail': patch
'@object-ui/console': patch
---

Object lists and record pages no longer download the spec's schemas before their first paint (objectstack#42813)

Clause-②: yes (widening)
Metadata-protocol: none

- **Console**: a list or record page now draws without the `zod` schemas of `@objectstack/spec`. They load when something needs them: a list address that carries a filter, sort or grouping, the first click or key press, a redirect after a form is submitted, or the answer of a bulk action that reports per row. Each check reads the same schema as before.
- **`@object-ui/plugin-form`**: if the schema that checks an authored redirect cannot load after a record was saved, the form reports the redirect as refused. The record stays saved.
- **`@object-ui/plugin-grid`**: if the schema that reads a bulk action's per-row answer cannot load, the result says the answer could not be read. It is never shown as a full success.
- **New on `@objectstack/spec/browser-safe`** (each the same object its home subpath serves; the entry still links no `zod`):
  - `headingsOf`, `stripBodyTags` and `BodyHeading`
  - `canServeApiOperation`, `resolveInjectedSystemColumns`, `isInlineRowFormOffered`, `platformProvisionsStorage` and `isAggregateCompatibleWithFieldType`
  - `resolveUserActionTransfer`, `expandViewContainer`, `deriveColumnSummary`, `isColumnSummaryCompatibleWithFieldType` and `listViewGroupOrderColumn`
  - `EXPLAIN_BATCH_MAX_RECORD_IDS`, `SECTION_HEADING_COUNT_HOLE`, `bulkConfirmTemplateRoots` and `BULK_CONFIRM_COUNT_ROOT`
- **New names**, on their home subpath and on `browser-safe`:
  - `CLOCK_TIME_VALUE_PATTERN` (`/data`), the pattern a `time` value is judged by
  - `isSnakeCaseIdentifier` (`/shared`), which answers what `SnakeCaseIdentifierSchema` answers
  - `LIST_VIEW_DECLARED_KEYS` (`/ui`), the keys `ListViewSchema` declares
  - `LIST_VIEW_DEFAULT_PAGE_SIZE` (`/ui`), the default of `pagination.pageSize`
  - `RECORD_QUICK_ACTIONS_LOCATIONS` (`/ui`), the values of `RecordQuickActionsLocationSchema`
- No schema, accepted value, default or refusal text changes.
