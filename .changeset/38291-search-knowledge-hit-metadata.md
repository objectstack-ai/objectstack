---
'@objectstack/service-knowledge': patch
---

feat(service-knowledge): a `search_knowledge` hit carries the values of its source's `metadataFields`

Clause-②: yes (widening) — each `search_knowledge` hit gains the values of its source's declared `metadataFields`
Metadata-protocol: none

Each `search_knowledge` hit of an indexed record gains `metadata`: the values, keyed by field name, of the fields its knowledge source lists in `metadataFields` now, read from the metadata the index already stores with the passage. A hit of a clause therefore names its policy (or status, or owning unit) directly, and the model no longer needs a `query_records` round on the clause ids to find the parent record.

- Only fields the source lists now are answered: a key the index still stores for a field the source no longer lists is not.
- A listed field whose stored value is absent or `null` is left out; a hit with no such value carries no `metadata` member. A file or web source's hit carries none.
- No new argument and no live record read. Source admission (ADR-0161 K8, `admitSourceFields`) already requires every listed `metadataFields` member to be queryable by the caller before the source is searched, so no value the caller could not query is served.
- `groupValue` under `groupBy` is unchanged. The tool's description now tells the model that a hit carries these values.
