---
'@objectstack/spec': patch
'@objectstack/formula': patch
'@object-ui/core': patch
'@object-ui/data-objectstack': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-chatbot': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-grid': patch
'@object-ui/console': patch
---

feat(spec): more first-load names on `@objectstack/spec/browser-safe`; the formula engine and the console read them there, and the api answer schemas load when an answer arrives

Clause-②: yes (widening)
Metadata-protocol: none

- **New on `@objectstack/spec/browser-safe`.** `PACKAGE_SLOTTED_METADATA_TYPES`, `isPackageSlottedMetaType`, `RECORD_LOCKS_MAX_RECORD_IDS`, `RECORD_TIMELINE_FOLDED_ACTIVITY_TYPES`, `RECORD_TIMELINE_UPDATE_ACTIVITY_TYPE`, `FILTER_OPERATORS`, `RETIRED_FILTER_OPERATORS`, `asciiCaseInsensitiveContains`, `matchesLikePattern`, `crossFieldComparisonVerdict`, `nextUtcCalendarDay`, `wallClockToUtcMs`, `zonedWallClockToUtcMs`, the four work-calendar refusal codes and weekday fields, `OBJECT_PERMISSION_VERB_NAMES` and `resolveObjectPermissionVerb`, with their result types. Each is the same object its home subpath serves, and the entry's built graph still links no `zod`.
- **One declaration, moved.** The LIKE and case-folding text matchers and the filter operator vocabulary left `filter.zod.ts`, the object permission verbs left `permission.zod.ts`, and three api constants left `record-lock.zod.ts`, `record-page.zod.ts` and `protocol.zod.ts`. Each moved unchanged into a zod-free module beside it, and the old module re-exports it, so every existing import keeps working and gets the same object. The six new modules ship beside the `*.zod.ts` files that import them.
- **`@objectstack/formula`** reads its zod-free spec values from `@objectstack/spec/browser-safe`. `matchesFilter` names its `INVALID_FILTER` code as a typed constant instead of reading it off the error-code schema. Four parses still read a spec schema synchronously (`normalizeExpression`, the `Expression` checks, `toEvalPermissions`, and the currency read of `inferFormulaReturn`), so the engine still reaches zod.
- **The console.** Where an api answer is already awaited (the impersonation banner, stopping an AI turn, the metadata client's list, layered and references reads, the public form's thank-you fields and native push registration), the answer schema is loaded with `import()` at the parse, and the same schema still judges the answer. A small module per package holds those schemas, and only `import()` reaches it. The console build gives the `data-objectstack` one a chunk of its own, because the `data-adapter` group would otherwise place it in that eager chunk. Constants these modules read (feed vocabularies, sortability reasons, record lock and timeline constants, dashboard date-range presets, field key guidance) come from `@objectstack/spec/browser-safe`.
- A metadata list loads its schemas only when the answer carries flow registrations or change times to judge. If they cannot load, the list still answers with its items and leaves those two maps out, the same as an entry it cannot judge.
- No schema, parse, accepted value, default or refusal text changes. At every other site, a load that fails is handled the same way as a failed request.
