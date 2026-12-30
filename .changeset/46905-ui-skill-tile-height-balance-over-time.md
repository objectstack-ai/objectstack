---
'@objectstack/skills': patch
---

docs(skills): the UI skill says how tall a dashboard table is, and that a balance can be grouped by month

Clause-②: no
Metadata-protocol: none

An agent that builds an app reads `rules/dashboards.md` of the `objectstack-ui` skill. It now learns:

- **The height of a table on a dashboard.** `layout.h` is the real height of a `table` or `pivot` widget, whose rows scroll inside; for the other widgets it is a minimum. The text says about how many rows `h: 2`, `h: 4` and `h: 8` show, and that a larger `h` shows more, where a `limit` drops rows.
- **A balance over time.** A `balance` measure grouped by its own date with a `dateGranularity` gives one balance per bucket: the stock at the end of each month. The text said in two places that a dataset cannot do this. It names what is still refused: that date with no bucket size, that date in two dimensions at once, and a condition on it that is no plain bound.

It also no longer names `rowHeight`, which is not a key of a dashboard. Text that repeated another passage is cut in the same file, so its size does not grow. Nothing an author can write changes.
