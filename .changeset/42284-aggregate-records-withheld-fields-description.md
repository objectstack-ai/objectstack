---
'@objectstack/mcp': patch
---

fix(mcp): `aggregate_records` says in its description what `withheldFields` means

Clause-②: no
Metadata-protocol: none

A forbidden `aggregate_records` refusal can name `withheldFields`: the fields the call named that field-level security hides from the caller. `query_records` and `get_record` already say in their descriptions that such a field is hidden from the caller, not empty; `aggregate_records` now says it too, in the same sentence.

To keep the open door's `tools/list` the same size, the description no longer lists the date buckets (`day` / `week` / `month` / `quarter` / `year`) or says "over an object". The input schema still lists the buckets as `groupBy`'s `dateGranularity` values. The tool's behaviour and its input schema do not change.
