---
'@objectstack/spec': patch
---

feat(spec): `@objectstack/spec/browser-safe` serves the helpers and constants a browser first load reads, with no zod behind them

Clause-②: yes (widening)
Metadata-protocol: none

- **New on `@objectstack/spec/browser-safe`.** The paired customization package and namespace-prefix helpers (`customizationPackageId`, `customizationBasePackageId`, `deriveNamespaceFromPackageId`, `validateObjectNamespacePrefix`), `objectPermissionGrants`, `isValueDomainMember`, `resolveCrudAffordances`, `createEvalUser`, `APPROVER_VALUE_SOURCES`, `checkPageRecordPlacesComponent`, `expressionBindableTextKeysFor`, `PAGE_TEMPLATE_SLOTS`, `OBJECT_COLORS`, `OBJECT_ACTION_LAYOUT_BUILTINS`, `OBJECT_ACTION_LAYOUT_PINNED_LIMIT`, `SCREEN_FIELD_RECORD_LINK_TYPE`, `RECORD_TIMELINE_UNDRAWN_ACTIVITY_TYPES`, `DATASET_QUERY_BATCH_MAX_QUERIES`, `AI_CHAT_COMPONENT_REF`, `RECORD_HIGHLIGHTS_MAX`, the three field sortability reasons, and twelve helpers that were already zod-free (`MULTI_OPTION_TYPES`, `REFERENCE_VALUE_TYPES`, `isEmptyFilterValue`, `normalizeUrlFieldValue`, `URL_FIELD_ACCEPTED_VALUE_RE`, `deriveRecordSurface`, `deriveRecordFlowSurface`, `RECORD_SURFACE_PAGE_THRESHOLD`, `WORK_CALENDAR_MAINTENANCE_LEAD_DAYS`, `isAggregatedViewContainer`, `navigationTargetRefusal`, `isPointerRelatedListChild`). Each is the same object its home subpath serves, and the entry's built graph still links no `zod`.
- **One declaration, moved.** Each of these was declared in a module that imports zod; it moved, unchanged, into a zod-free module beside it, and the old module re-exports it, so every existing import keeps working and gets the same object. `customizationNamespace` now judges a pair namespace with `NAMESPACE_PATTERN`, the one pattern `ManifestSchema.shape.namespace` refines with, instead of calling the schema; a test holds the two answers equal.
- **The moved sources ship.** The published package carries the sixteen new modules that a shipped `*.zod.ts` file imports or re-exports from (for example `src/security/object-permission-grants.ts`, `src/shared/value-domain-membership.ts`, `src/ui/page-template-slots.ts`), so the import a shipped `*.zod.ts` names resolves in `node_modules`, with the moved docblocks.
- No schema, parse, accepted value, default or refusal text changes.
