---
'@objectstack/spec': minor
'@object-ui/types': minor
---

feat(spec)!: `{data}` in a menu entry's `filters` or a page entry's `params` is refused, and so is a context selector named after a session variable

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

**BREAKING**: two inputs that parsed before are refused now.

1. An `object` navigation entry whose `filters` value contains `{data}`, and a `page` navigation entry whose top-level string `params` value does. Nothing fills `{data}` there, with or without a `dataSource` on the entry: the console dropped the condition and opened the list without it (every record, when it was the only one), or opened the page without the parameter.
2. A context selector whose `id` is `current_user_id` or `current_org_id`. Navigation entries read those names from the session, so the selector was shown and its choice never used.

FROM → TO:

- `filters: { owner_id: '{data}' }` → a literal value, `{current_user_id}`, `{current_org_id}`, or a context selector's `{ID}`; or remove the key. Adding a `dataSource` does not help: only `recordId` reads `{data}`.
- `contextSelectors: [{ id: 'current_org_id', … }]` → another id, for example `active_org`, written as `{active_org}` in the entries that were meant to read the selector.

`component` and `action` params are not judged. `@object-ui/types` chains the same rule, exported from `@objectstack/spec/ui` as `navItemFiltersParamsReadNoData`.

<!-- adr-0087: registered nav-item-filters-params-data-refused, app-context-selector-id-session-variable-reserved -->
