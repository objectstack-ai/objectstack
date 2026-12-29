---
"@objectstack/objectql": patch
---

Clause-②: no
Metadata-protocol: none

perf(objectql): `updateEach` adds up the lines of a parent once

When one `updateEach` call changes many lines of the same record, the record's roll-up fields (a customer's total, for example) are now added up once. Before, they were added up again for every line, although all lines had been written before the first time and the later ones found the same total. On PostgreSQL a call that changes 200 lines went from 947 to 81 milliseconds.

The result is the same as before: the same totals, the same hooks in the same order with the same values, the same errors. A hook that changes a line, a parent or a record above it during the call has the total added up again for the lines that follow.
