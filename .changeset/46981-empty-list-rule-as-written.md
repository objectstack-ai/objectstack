---
'@object-ui/plugin-list': patch
---

fix(plugin-list): a list tab whose rule is "is any of" with an empty list no longer shows every record

Clause-②: no
Metadata-protocol: none

A preset tab of a list whose rule reads `{ field, operator: 'in', value: [] }` listed every record: the list dropped the rule before it asked the server. It now sends the rule as written, and the tab shows no record, as the same rule does in a view's own filter. `not_in` with an empty list is sent too, and matches every record. Inside an "any of" group (`{ or: [...] }`) either rule made the list fail to load with a 400; the group now loads.

On a field that holds several values, such as a tags field, the server refuses `in` and `not_in` whatever the list holds, so such a tab now shows "This view’s query was rejected" where it listed every record. Use `contains` there, one rule per value.

A filter a person empties, in a dropdown chip or in the Filter panel, still means no filter.

For code that calls the exported `normalizeFilterCondition` or `normalizeFilters`: a condition with an empty list comes back as it was given, where it was `[]` or left out.
