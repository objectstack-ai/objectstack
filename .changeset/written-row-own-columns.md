---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/rest': patch
---

fix(core,objectql,rest): a check judges the row that is written

An import now builds each row, and hands each row to the engine, as its own
columns. The engine's write checks and the record the driver stores therefore
read one and the same image of the row: a value a check reads is a value the
written record carries, on the import path exactly as on a plain create.

An import refuses every column the object does not declare, whatever the column is called, as a plain create does. An import that succeeds with declared columns only answers as before.

Clause-②: yes (narrowing)
Metadata-protocol: none
