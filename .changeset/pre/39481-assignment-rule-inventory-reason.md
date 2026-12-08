---
'@objectstack/cli': patch
---

chore(cli): the organization-ownership inventory row for `sys_assignment_rule` gives the reason that still holds

Clause-②: no
Metadata-protocol: none

The row's citation said the object's organization column is required. The object no longer declares that column: the organization is the platform's tenant column, stamped on insert with the caller's active organization, and the assignment-rule save guard refuses a row that would land in none. The conclusion (no NULL row has a producer) and the row's fate are unchanged.
