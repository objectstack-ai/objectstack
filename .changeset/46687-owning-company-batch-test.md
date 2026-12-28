---
'@objectstack/objectql': patch
---

test(objectql): the cases that fill more old records than one batch holds no longer depend on the load of the machine

Internal only. The run behind `os migrate owning-companies` takes its batch size
as an argument inside the package, so its tests cross the border between two
batches with 12 and 14 records instead of 1,201 and 700. The run itself still reads and writes
500 records at a time, and nothing the package exports changed.

Clause-②: no
Metadata-protocol: none
