---
"@objectstack/objectql": patch
---

fix(objectql): a roll-up total no longer counts a line that two saves moved to different parents

When two people moved the same line at the same moment, one from parent X to Y and the other from X to Z, the line ended under Z and the stored total of Y still counted it, until a line under Y was saved again. Nobody was told. A save that moves a line now reads which parent the line really has right before it is written, under the lock the write takes, and recomputes that parent too. It holds for a save by id and by a condition, inside a transaction, in a deferred batch and through `updateEach`, on PostgreSQL, MySQL and SQLite. A driver without row locks reads it without one, which leaves only the moment between that read and the write.

A save that moves a line sends one read more, and a transaction around the read and the write where none is open. A save that changes no parent sends what it sent before.

Clause-②: no
Metadata-protocol: none
