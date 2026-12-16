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

feat(spec): two more first-load names on `@objectstack/spec/browser-safe`; the console's eager readers of `@objectstack/spec/ui` read zod-free names, or load the schema where they already wait

Clause-②: yes (widening)
Metadata-protocol: none

- **New on `@objectstack/spec/browser-safe`.** `DASHBOARD_DATE_RANGE_DEFAULT_RANGE`, the preset a dashboard's `dateRange` takes when it names none, and `matchesInlineLocaleMap`, the schema-free verdict of `InlineLocaleMapSchema`. Each is the same object `@objectstack/spec/ui` serves, and the entry's built graph still links no `zod`.
- **One declaration.** `DashboardSchema`'s `dateRange.defaultRange` default reads the new constant. `InlineLocaleMapSchema` is built from the key grammar declared beside `matchesInlineLocaleMap`, and a test holds the two verdicts equal over a corpus that covers every arm. Both new modules ship beside the `*.zod.ts` files that import them.
- **The console.** `isInlineLocaleMap` asks `matchesInlineLocaleMap`. The dashboard date-range default, the `action:group` location list (`PAGE_COMPONENT_ACTION_LOCATIONS`), `ACTION_LOCATIONS`, the AI chat component ref, the view round-trip keys, the view filter group test and the record highlights count are read from `@objectstack/spec/browser-safe`. A form's redirect verdict (`FormViewSchema`) and an action's declared `preflight` judgement (`ActionSchema`) load their schema with `import()` after the step they already wait on, so `checkSubmitRedirectUrl`, `resolveSubmitRedirect`, `judgeActionPreflight` and `resolveParamDialogCompanion` now return promises.
- No schema, parse, accepted value, default or refusal text changes, and no validation is dropped.
