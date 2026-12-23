---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: `os build` types the columns the platform injects, so date arithmetic on `created_at` / `updated_at` is refused before publish

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — `skills/objectstack-formula/SKILL.md` already teaches that the build refuses date arithmetic and a date ordered against a number, with no exception for the injected columns

<!-- adr-0087: registered injected-column-field-type-judged -->

**BREAKING** accept-set narrowing of CEL expressions over a system column the object does not declare itself (`created_at`, `updated_at`, `owner_id`, `created_by`, `updated_by`, `organization_id`, `owning_business_unit_id`, `queue`, and the `_sync_` columns of a synced object). `os validate` / `build` knew the names of these columns and not their types. They now carry the type the registry gives them, and a use a declared field of that type is refused for is `expression-invalid` here too.

What is refused:

1. **Never evaluated.** Date arithmetic (`updated_at - created_at`, `created_at + 1`), a date ordered against a number (`created_at > 5`), a date method (`created_at.getFullYear()`).
2. **Evaluates today: a date column ordered against text that is computed or held in a field** (`created_at < isoDate(today())`, `created_at < record.name`). It compares the stored text. A quoted date (`created_at > '2026-01-01'`) stays accepted.
3. **Evaluates today on some rows: a text column (`queue`, `_sync_source`, `_sync_external_id`, `_sync_run_id`) in arithmetic or ordered against a number** (`queue > 5`, `_sync_external_id + 1`). It answers on a row whose text is numeric and fails on any other. At a validation rule, a field rule, a hook and a record-triggered flow it was already refused without a `!= null` guard; the guarded spelling is refused now too. At a time-relative flow that sweeps its own object, `os build` accepted both spellings and now refuses both.
4. **A `requiredWhen`, `readonlyWhen` or option `visibleWhen` that reads a related record through an injected reference** (`record.owner_id.name`).

Families 2 and 3 are an error where a fault refuses a write or fails a run (a validation rule, `requiredWhen` / `readonlyWhen`, an option `visibleWhen`, a hook condition, the condition of a record-triggered flow or of a time-relative flow that sweeps its own object) and a warning elsewhere (a formula, a field's `visibleWhen`, a display predicate, an action). A required field's own `visibleWhen` that reads through an injected reference gets a new warning.

Where:

- **A flow condition or value expression, a hook condition, a standalone action's predicates.** `os build` now gives the findings of families 1 to 3; the publish gate already gave them.
- **An object's own body, and a field or rule an `objectExtensions` entry adds** (a validation rule, a formula, a field rule, an option `visibleWhen`, `conditionalFormatting`, a field group's `visibleWhen`, an object action's predicates). `os build` **and the object and `object_extension` publish doors** now give them; both accepted these before. An object that already carries a refused expression cannot be saved again until it is rewritten. Stored metadata is not rewritten or refused at boot.

FROM → TO:

- `updated_at - created_at > duration('48h')` → `(datetime(updated_at) - datetime(created_at)).getHours() > 48`, which counts whole hours, or `datetime(updated_at) - datetime(created_at) > duration('48h')`. `daysBetween(created_at, updated_at)` rounds to whole days.
- `created_at + 7 > today()` → `addDays(created_at, 7) > today()`
- `created_at > 5` → compare with a date: `created_at < daysAgo(5)`
- `created_at.getFullYear() == 2026` → `date(created_at).getFullYear() == 2026`
- `created_at < isoDate(today())` → `created_at < today()`; where text is really wanted, `isoDate(date(created_at)) < isoDate(today())`
- `record._sync_external_id > 1000` → `record._sync_external_id != null && double(record._sync_external_id) > 1000`, only where every value is numeric: `double()` fails on other text
- `record.owner_id.name == 'Ann'` in a field rule → `record.owner_id == 'usr_1'`

A validation rule that reads an injected reference both through it and as a value is now reported once by the MCP `validate_expression` tool, not twice. On a column name two packages tie on, that conflict is no longer reported: which definition is served is not stated, so the name has no type.
