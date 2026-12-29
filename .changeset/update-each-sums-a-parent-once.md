---
"@objectstack/objectql": patch
---

Clause-②: no
Metadata-protocol: none

perf(objectql): `updateEach` adds up the lines of a parent once

When one `updateEach` call changes many lines of the same record, the record's roll-up fields (a customer's total, for example) are now added up once. Before, they were added up again for every line, although all lines had been written before the first time and the later ones found the same total. On PostgreSQL a call that changes 200 lines went from 947 to 81 milliseconds.

The totals, the errors and what each hook is given are the same as before. A hook that changes a line, a parent or a record above it during the call has the total added up again for the lines that follow. Three things to know:

- If the parent does not store the sum as it was added up, because the column rounds it or a `beforeUpdate` hook of the parent changes it, the parent used to be written again for every line. It is now written once, so its hooks and its history entry run once.
- If a hook changes a line through a database driver it holds itself, and not through the engine, a later line of the same call could notice by chance and correct the total. That no longer happens. `engine.execute` with the open transaction is still noticed.
- The same holds for a database trigger that runs when a parent is written and changes a line of another parent whose total was already added up.
