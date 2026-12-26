---
'@objectstack/objectql': patch
---

perf(objectql): inserting many rows at once reads the records they reference in batches

Clause-②: no
Metadata-protocol: none

Every lookup, master-detail, user and tree value of a new record is checked: the record it names must exist, and the caller must be able to read it. A multi-row insert (`insertMany`, an array insert, an import, a flow that adds a list of records) made that check reference by reference, with two reads each, so 200 lines of one order read the order 400 times. The references of the whole insert are now read together, two reads per target object and 500 ids.

What is accepted and what is refused does not change: the same rows are refused, with the same field, code and message. A reference that is not found is still asked on its own, and so is one to an object in an external datasource, which is read once per record found.
