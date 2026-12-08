---
'@objectstack/spec': patch
---

feat(spec): `@objectstack/spec/browser-safe` also serves the view helpers a browser first load reads

Clause-②: yes (widening)
Metadata-protocol: none

- **More names on `@objectstack/spec/browser-safe`.** It now also re-exports `expandServedViewContainer`, `isViewFilterOrGroup`, `thankYouRecordFieldNames`, `VIEW_CONSOLE_ROUND_TRIP_KEYS`, `compileListViewGroupQuery`, the membership-role constants (`BUILTIN_MEMBERSHIP_ROLES`, `MEMBERSHIP_ROLE_OWNER`, `MEMBERSHIP_ROLE_ADMIN`, `MEMBERSHIP_ROLE_MEMBER`, `MEMBERSHIP_ROLE_DELEGATED_ADMIN`, `MEMBERSHIP_ROLE_EXTERNAL`), and the types `ExpandedViewItem`, `ServedViewItem` and `FilterCondition` (the last because `compileListViewGroupQuery` returns a query that carries one). Its built graph still links no `zod`.
- **Nothing moves away.** The four view helpers' declarations moved, unchanged, from `ui/view.zod.ts` into zod-free modules that `ui/view.zod.ts` re-exports, together with the rest of the `defineView` container expansion (`expandViewContainer`, `expandViewContainerWithDiagnostics`, `isAggregatedViewContainer`, `isServedViewItem`). `@objectstack/spec/ui` and the root entry serve every one of these names as before, and each is the same object through both paths.
- No schema, parse, accepted value or default changes.
