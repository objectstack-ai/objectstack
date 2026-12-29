---
'@objectstack/skills': patch
---

docs(skills): the skills teach four keys that have shipped: a grid column's `visibleWhen`, a report's reader filters, `recordLink`, and `nullLabel`

Clause-②: no
Metadata-protocol: none

An agent that builds an app reads the skills, and none of them named these keys. It now learns:

- **A column that only some documents have** (`objectstack-data`, `rules/relationships.md`). A `formColumns` entry takes `visibleWhen`, a predicate over the parent record read as `parent`; what it may not read, and what becomes of a `required` child field while the column is hidden.
- **Filters for a report's reader** (`objectstack-ui`, `rules/dashboards.md`). `userFilters: { dimensions: [...] }` gives one record picker per dataset dimension, so one report serves every warehouse.
- **A row or a value that opens another record.** `recordLink: { recordId }` on a related list (`objectstack-data`, `rules/relationships.md`; `objectstack-ui`, `rules/pages.md`) and `recordLink: { object, recordId }` on a field or a table column of an action's `resultDialog` (`objectstack-ui`, `rules/actions.md`), with how the two shapes differ.
- **A word for an empty number** (`objectstack-data`, `rules/field-types.md`; the key map of `objectstack-i18n`). `nullLabel` on `number`, `currency`, `percent`, `formula` and `summary` fields, drawn in place of a dash.

One sentence is corrected: a line's position field (`position`, `sort_order`, `sequence`) is stamped on a drag only when its type is `number`.

Text that repeated another passage is cut to make room. Nothing an author can write changes.
