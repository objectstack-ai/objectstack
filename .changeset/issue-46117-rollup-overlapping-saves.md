---
'@objectstack/objectql': patch
---

A roll-up total on a parent record now agrees with its lines after two people save lines of it at the same moment.

Clause-②: no
Metadata-protocol: none

**What was wrong.** The engine reads the total of the lines and then stores it on the parent. A second save could land between the two, and the older total was stored last. It stayed until the next save of a line.

- Lines added or deleted at the same moment, each in a transaction, always left a wrong total, on every datasource that has transactions and more than one connection. On MySQL a changed or moved line did too.
- Lines saved at the same moment without a transaction left one now and then. Every datasource other than the default one works this way.

**What happens now.** After it stores a total, the engine reads it once more. If it moved, and no other save has stored a total since, the engine stores the new one and reads again. This also holds between several servers of one deployment.

**What it costs.** One more aggregate for each roll-up field, per write or per batch. A save that met no other still writes the parent once. When a second write of the parent is needed, its hooks, its validation, its audit entry and its event run for that write too.

If the total still moves after 20 more writes, or cannot be read again, the save answers `ERR_SUMMARY_RECOMPUTE`, as for any total that could not be stored. The line itself is written.

A total that is already wrong is corrected by the next save of one of its lines.
