---
'@objectstack/plugin-approvals': patch
---

fix(approvals): a late outcome of an approval does not change a record that a newer approval has closed

Clause-②: no
Metadata-protocol: none

Where more than one approval ran on a record, an outcome of an earlier one that lands late leaves the record as the newer approval closed it. Nothing changes for a record with one approval.
