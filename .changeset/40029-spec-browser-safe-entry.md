---
'@objectstack/spec': patch
---

feat(spec): a zod-free entry, `@objectstack/spec/browser-safe`, for the helpers and constants a browser app's first load imports

Clause-②: yes (widening)
Metadata-protocol: none

Who it is for: a browser app (the console first) that imports plain helpers from `@objectstack/spec`. A bundler places a module in a chunk by static reachability, so importing one helper from a protocol subpath (`/ui`, `/data`, `/system`, …) puts that subpath's schema graph on the first load, even the parts only lazy pages use.

- **New subpath `@objectstack/spec/browser-safe`.** It re-exports 58 values that need no schema: `resolveI18nLabel`, the view filter-operator vocabulary (`VIEW_FILTER_OPERATORS`, `VIEW_FILTER_LIST_VALUE_OPERATORS`, `VIEW_FILTER_PAIR_VALUE_OPERATORS`, `VIEW_FILTER_OPERATOR_ALIASES`, `normalizeFilterOperator`, type `ViewFilterOperator`), the platform locale tags (`PLATFORM_LOCALES`, `PLATFORM_LOCALE_TAGS`, `PLATFORM_LOCALE_READ_ALIASES`, `platformLocaleTagOf`), the related-list, field-group and inline-grid helpers, the unit, scale and currency helpers, the date-range presets, the default-value tokens and others. Its built graph links no `zod` and no other package; `check:browser-reachable-entries` fails if one ever does.
- **Nothing moves away.** Every name is still exported from where it was, and is the same object through both paths. The view filter-operator vocabulary's declaration moved from `ui/view.zod.ts` to a new zod-free module that `ui/view.zod.ts` re-exports, so `@objectstack/spec/ui` serves it unchanged.
- No schema, parse, accepted value or default changes.
