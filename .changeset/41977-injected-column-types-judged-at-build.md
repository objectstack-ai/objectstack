---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: `os build` types the columns the platform injects, so date arithmetic on `created_at` / `updated_at` is refused before publish

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — `skills/objectstack-formula/SKILL.md` already teaches that the build refuses date arithmetic and a date ordered against a number, with no exception for the injected columns

<!-- adr-0087: registered injected-column-field-type-judged -->

**BREAKING** accept-set narrowing of CEL expressions over a system column the object does not declare itself (`created_at`, `updated_at`, `owner_id`, `created_by`, `updated_by`, `organization_id`, `owning_business_unit_id`, `queue`, and the `_sync_` columns of a synced object). `os validate` / `build` knew the names of these columns and not their types, so an expression no run can evaluate passed. They now carry the type the registry gives them, and a wrong use is `expression-invalid`, as on a declared field.

- **A flow condition or value expression, a hook condition, a standalone action's predicates.** Date arithmetic (`updated_at - created_at`, `created_at + 1`), a date ordered against a number (`created_at > 5`) and a date method (`created_at.getFullYear()`) are refused by `os build`. The publish gate already refused them, so this moves the error forward.
- **An object's own body, and a field or rule an `objectExtensions` entry adds.** The same expressions in a validation rule, a formula, `requiredWhen` / `readonlyWhen` / `visibleWhen` / `uiReadonlyWhen` / `settledWhen`, an option `visibleWhen`, `conditionalFormatting`, a field group's `visibleWhen` or an object action's predicates are refused by `os build` and by the publish gate. Both accepted them before; such a rule then refused every write, and such a formula read null on every row. A `requiredWhen`, `readonlyWhen` or option `visibleWhen` reading a related record through an injected reference (`record.owner_id.name`) is refused there too, as through a declared lookup.
- **Unchanged.** An ordering against a date (`created_at > daysAgo(7)`, `updated_at > created_at`), a column the author declares (the author's type wins), and sharing rules. Stored metadata is not rewritten or refused at boot.

FROM → TO: `updated_at - created_at > duration('48h')` → `daysBetween(created_at, updated_at) > 2`; `created_at + 7 > today()` → `addDays(created_at, 7) > today()`; `created_at > 5` → compare with a date, `created_at < daysAgo(5)`; `record.owner_id.name == 'Ann'` in a field rule → `record.owner_id == 'usr_1'`.

A validation rule that reads an injected reference both through it and as a value is now reported once by the MCP `validate_expression` tool, not twice.
