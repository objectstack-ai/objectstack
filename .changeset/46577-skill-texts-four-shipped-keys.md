---
'@objectstack/skills': patch
---

docs(skills): the skills teach four keys that have shipped: a grid column's `visibleWhen`, a report's reader filters, `recordLink`, and `nullLabel`

Clause-②: no
Metadata-protocol: none

An agent that builds an app reads the skills, and none of them showed these uses of the keys. It now learns:

- **A column that only some documents have** (`objectstack-data`, `rules/relationships.md`). A `formColumns` entry takes `visibleWhen`, a predicate over the parent record read as `parent`; what it may not read, and what becomes of a `required` child field while the column is hidden.
- **Filters for a report's reader** (`objectstack-ui`, `rules/dashboards.md`). `userFilters: { dimensions: [...] }` gives one record picker per dataset dimension, so one report serves every warehouse.
- **A row or a value that opens another record.** `recordLink: { recordId }` on a related list (`objectstack-data`, `rules/relationships.md`; `objectstack-ui`, `rules/pages.md`) and `recordLink: { object, recordId }` on a field or a table column of an action's `resultDialog` (`objectstack-ui`, `rules/actions.md`), with how the two shapes differ.
- **A word for an empty number** (`objectstack-data`, `rules/field-types.md`; the key map of `objectstack-i18n`). `nullLabel` on `number`, `currency`, `percent`, `formula` and `summary` fields, drawn in place of a dash.

Two sentences are corrected. The line grid keeps the line order in the child's first `number` field named `position`, `sort_order`, `sequence`, `line_no`, `line_number` or `sort`, hides it unless `formColumns` lists it, and renumbers it 0, 1, 2 … on add, remove and drag, except in a column people can type in, where their numbers (10, 20, 30) stay. The field types with no `Field.*` factory are listed in full, and `vector` is not one of them.

Text that repeated another passage is cut first. Three token ceilings then rise by the measured remainder, 420 tokens in all (`relationships.md` 4466 to 4728, `actions.md` 4563 to 4601, `dashboards.md` 6314 to 6434), on the standing ruling recorded as 6513306068. Nothing an author can write changes.
