---
'@objectstack/skills': patch
---

docs(skills): the dataset authoring rule teaches the two existing ways to make an ambiguous business word ask back

Clause-②: no
Metadata-protocol: none

`skills/objectstack-ui/rules/dashboards.md`, the dataset example's vocabulary comment: a word with two readings (`overdue`) that the AI must ask about is written as a synonym of a measure in each of two datasets, and is then asked about whenever the asker can read both. Inside one dataset a repeated synonym is refused, so the word goes inside each reading's own label or synonym (`overdue invoices`, `overdue tasks`): it then equals neither, and the platform may offer both as candidates to ask about. That second way is taught as not guaranteed, because an exact match on any readable member suppresses the candidates.

No key, schema or behaviour changes: the text describes what `list_datasets` already does (ADR-0149 D1 and D3).

No token ceiling moved: the addition is paid by deletions in the same file (a restated sentence above the dataset envelope table, the date-granularity rule of thumb, three asides in the drilldown bullets).
