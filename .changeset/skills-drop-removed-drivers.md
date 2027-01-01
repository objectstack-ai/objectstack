---
'@objectstack/skills': patch
---

docs(skills): `objectstack-query` and `objectstack-data` no longer describe how MongoDB and the in-memory driver behave

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

Text only. 19.2 removes both drivers, so the sentences about them go. What these files say about SQL databases, Turso and OData is unchanged.

- `objectstack-query`, `rules/aggregation.md` and `rules/filters.md`: `count_distinct`, `$like` / `$ilike` and relation filters name only the drivers that stay.
- `objectstack-data`, `rules/indexing.md` and `references/data-hooks.md`: the MongoDB notes on `unique: 'company'`, `increment`, a hook's transaction and `ctx.api.transaction` are gone.
