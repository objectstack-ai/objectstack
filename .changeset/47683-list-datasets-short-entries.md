---
"@objectstack/spec": minor
"@objectstack/service-analytics": patch
---

perf(spec,service-analytics)!: with `terms`, `list_datasets` answers a dataset the terms lead to nothing in with a short entry

Clause-②: yes (narrowing)
Metadata-protocol: added
Skills-docs: none — what the published ask skill says of `list_datasets` still holds

<!-- adr-0087: not-required (no-migration-prescription) the two keys added are optional and in the answer of one AI tool, which nobody writes as metadata, and no key, accepted metadata value or stored row is removed or changed; what narrows is that answer, for a caller who sends search words, and the same call without them still lists every dataset whole -->

**BREAKING** for a client that reads the members of every dataset out of a `list_datasets` answer it asked for with `terms`. On an app with 35 datasets that answer was about 44,000 characters for every question, and nearly all of it was datasets the question had nothing to do with.

- **Whole, as before:** a dataset with a match or a candidate, or with a measure that aggregates the field a term names. A call without `terms` is unchanged.
- **Short:** every other dataset. It keeps `name`, `label`, `object`, `membersWithheld` and an empty `matches`, and carries `short: { measures: [...] }`, the labels of the measures the caller may read. `dimensions` and `measures` are empty and `description` is absent, because they are left out and not because the dataset has none.
- `shortNote` on the answer says so in the caller's language, beside `nextStep`. `candidates`, `nextStep` and every match are what they were.

To read the members of a dataset the terms do not lead to, call `list_datasets` without `terms`. No switch brings the old answer back.

`DatasetToolCatalogEntry` gains the optional `short` and `ListDatasetsOutput` the optional `shortNote`. No key is removed and every answer still parses against the schema of the release before.
