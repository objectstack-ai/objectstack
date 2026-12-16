---
'@objectstack/spec': patch
'@object-ui/types': patch
'@object-ui/core': patch
'@object-ui/react': patch
'@object-ui/components': patch
'@object-ui/data-objectstack': patch
'@object-ui/plugin-detail': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

feat(spec): two more first-load names on `@objectstack/spec/browser-safe`; the console's eager readers of `@objectstack/spec/ui` read zod-free names, or load the schema where they already wait or before they render

Clause-②: yes (widening)
Metadata-protocol: none

- **New on `@objectstack/spec/browser-safe`.** `DASHBOARD_DATE_RANGE_DEFAULT_RANGE`, the preset a dashboard's `dateRange` takes when it names none, and `matchesInlineLocaleMap`, the schema-free verdict of `InlineLocaleMapSchema`. Each is the same object `@objectstack/spec/ui` serves, and the entry's built graph still links no `zod`.
- **One declaration.** `DashboardSchema`'s `dateRange.defaultRange` default reads the new constant. `InlineLocaleMapSchema` is built from the key grammar declared beside `matchesInlineLocaleMap`, and a test holds the two verdicts equal over a corpus that covers every arm. Both new modules ship beside the `*.zod.ts` files that import them.
- **The console.** `isInlineLocaleMap` asks `matchesInlineLocaleMap`. The dashboard date-range default, the `action:group` location list (`PAGE_COMPONENT_ACTION_LOCATIONS`), `ACTION_LOCATIONS`, the AI chat component ref, the view round-trip keys, the view filter group test and the record highlights count are read from `@objectstack/spec/browser-safe`. A form's redirect verdict (`FormViewSchema`) and an action's declared `preflight` judgement (`ActionSchema`) load their schema with `import()` after the step they already wait on, so `checkSubmitRedirectUrl`, `resolveSubmitRedirect`, `judgeActionPreflight` and `resolveParamDialogCompanion` now return promises.
- **Schemas a render parses with load at boot, off the first load.** A page element's and a navigation entry's API binding (`ElementApiDataSourceSchema`), the AI inquiry page's copy (`AiChatNavParamsSchema`) and the list state a URL carries (`ViewFilterRuleSchema`, `ListViewSchema`, `GroupingConfigSchema`) are judged while a component renders. Those schemas now sit behind one module of `@object-ui/react` loaded with `import()`, which the console starts loading at boot. New on `@object-ui/react`: `loadSpecUiRenderSchemas`, `loadedSpecUiRenderSchemas`, `useSpecUiRenderSchemas` and `useSpecUiRenderSchemasWhen`, the hooks suspending until the schemas have loaded, and `judgeElementApiDataSourceWith`, the API-binding verdict with the schema handed in (it replaces `judgeElementApiDataSource`, retired in its own changeset). A node without an API binding, navigation without one, and an AI inquiry entry without `params` never wait; a list page, and anything that does need a schema, may show its route's loading placeholder for one chunk load on a cold first visit. Each value is still judged by the same schema before anything is shown.
- No schema, parse, accepted value, default or refusal text changes, and no validation is dropped.
