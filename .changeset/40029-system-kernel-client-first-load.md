---
'@objectstack/spec': patch
'@objectstack/client': patch
'@object-ui/console': patch
'@object-ui/data-objectstack': patch
'@object-ui/i18n': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-list': patch
---

perf(ui): the console's first load reads the `system` and `kernel` names and the client's value imports through `@objectstack/spec/browser-safe`

Clause-②: yes (widening)
Metadata-protocol: none

- **`system/i18n-resolver.ts` is zod-free.** Its page-component walk now reads `PAGE_COMPONENT_SLOT_POSITIONS`, a frozen list in the new `ui/page-component-slot-positions.ts` that a test pins equal to `pageComponentSlotPositions()` (the zod derivation stays the authority; `conversions/walk.ts` reads the same list). The resolver's first-load names (`translateFlow`, `resolveMetadataFormLabels`, `resolveBundleLocale`, `resolveLocaleAmong`, `resolveFlowApprovalStepLabel`, `resolveFlowScreenFieldOptions`, `FLOW_SCREEN_FIELD_COPY_KEYS`, `TRANSLATABLE_METADATA_TYPES`, with the `FlowScreenFieldLike` and `FlowScreenFieldOptionLike` types) are re-exported on `./browser-safe`.
- **Kernel names on `./browser-safe`:** the address grammar (`ENVIRONMENT_ADDRESS_SEGMENT`, `NAMESPACE_PATTERN`, `NAMESPACE_POSITION_LITERALS`), `customizationNamespace`, `isOverridableMetadataType`, `FIELD_SUMMARY_WITHOUT_OPERATIONS`, `checkFieldCompleteness`, `listMetadataCreateSeedTypes`, and three new zod-free names: `isManifestPackageId` (the manifest `id` pattern as a predicate, pinned to `ManifestSchema.shape.id` over a corpus), and `METADATA_PROTECTION_FIELD_KEYS` / `OVERRIDE_DECLARATION_FIELD_KEYS` (frozen key lists, each pinned equal to its zod shape's keys).
- **`WELL_KNOWN_CAPABILITY_KEYS`** now lives in the zod-free `api/well-known-capability-keys.ts` (pinned to `WellKnownCapabilitiesSchema.shape`); `./api` re-exports the same object, and `./browser-safe` serves it too.
- **`@objectstack/client`** takes its spec values (`isFilterAST`, `WELL_KNOWN_CAPABILITY_KEYS`, the address grammar, the data-event type lists) from `./browser-safe`; its other spec imports are `import type`. The realtime event schemas stay a static `./api` import for now.
- **ui:** first-load readers of `./system` and `./kernel` take those values from `./browser-safe`. The override-declaration parse in the Studio loads `OverrideDeclarationSchema` on demand, so `overrideDraftBody` and the in-place metadata save body are now async (every caller awaits them).
- No schema, parse, accepted value, default or refusal text changes.
