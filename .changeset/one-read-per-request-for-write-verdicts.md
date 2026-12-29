---
'@objectstack/objectql': patch
'@objectstack/plugin-sharing': patch
---

perf(objectql,plugin-sharing): saving several lines under one record costs fewer database round trips

Clause-②: no
Metadata-protocol: none

- Inside one web request, the record that decides whether a person may edit it is read once for the lines saved under it, and the person's business units are read once. A change to the record, to the units, to positions or to memberships that goes through this server's engine is seen by the next line of the same request. A change made by another server process, or by a raw database command, is seen by the next request, or by the same one after at most 30 seconds.
- A new line with an amount writes the total of its parent at once, without first reading what the parent stores. A line without an amount, a filtered total, an update and a delete are looked at as before.
