---
'@object-ui/fields': patch
---

fix(fields): two `lookupFilters` entries on one column both reach the picker's query

Clause-②: no
Metadata-protocol: none

A lookup limited to a range on one column (`close_date` from `2026-01-01` to `2026-12-31`, written as a `gte` and an `lte` entry) filtered by the last entry only, so the picker offered records outside the range. Every entry of `lookupFilters` now applies, whatever the operators, including two entries with the same operator. This holds in the lookup's dropdown, its table picker and the people picker. A filter with one entry per column is sent exactly as before.
