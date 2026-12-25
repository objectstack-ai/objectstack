---
"@objectstack/plugin-approvals": patch
---

Deleting many records by a filter no longer asks for their approvals one record
at a time. The approvals plugin sent two reads for every deleted record of every
object, also where no approval was ever opened: 20,000 reads for 10,000 records.
It now asks twice for each 500 records. An approval that is pending, or between
two steps, on a deleted record ends as before, and so does one that is opened
while the delete runs.

Clause-②: no
Metadata-protocol: none
