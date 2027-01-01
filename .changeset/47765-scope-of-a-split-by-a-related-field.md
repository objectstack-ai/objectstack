---
"@objectstack/service-analytics": patch
"@objectstack/spec": patch
---

Clause-②: no
Metadata-protocol: none

A figure split by a field of a related record is no longer called partial when nothing was kept from the reader.

`query_dataset` states what its figures cover in `provenance.scope` and at the end of `sourceLine`. Split by department through the owner of a record, a complete company-wide answer read `visible_to_you` and "only records visible to you", for somebody who reads every record and for the administrator alike, because the related user has read rules of its own. Such a rule leaves no record out of the sum. It can only hide which group a record belongs to.

The scope now says `all_records` when the records themselves are unrestricted and the read found a readable related record behind every group. It still says `visible_to_you` when a related record was hidden, when a limit cut the groups before that could be seen, when a filter, a measure or a date window reads the related record, and when the records themselves are restricted.

The published description of `provenance.scope` now states that rule. Its two values are unchanged.
