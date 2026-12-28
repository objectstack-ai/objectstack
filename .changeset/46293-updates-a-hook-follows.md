---
"@objectstack/objectql": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

fix(objectql): an update whose hook asks for a savepoint writes no row that the hook does not hear of

Both parts concern only an update of an object with a hook registered with `requireTransaction: 'savepoint'`, which nothing in the platform registers yet. Every other update is as it was.

- An update by condition reads the rows it matches, runs their hooks and then writes. Past 500 rows it wrote by the condition alone, so a row that came to match in between was written without its hooks. On a driver that locks rows (`supports.lockRows`) it now writes, of the rows it read, those that still match, and no other, whatever fields it carries. A driver without row locks writes by the condition as before.
- An update that a hook makes inside such a savepoint, in a transaction the engine did not open, asks for a savepoint of its own whatever fields it carries, as an update in that transaction does.

`inSeparateTransaction(engine)` is exported beside `runInSavepoint`: it answers whether the code runs in such a savepoint, where nothing tells the engine how the transaction around it ends. `openCommitGroup(engine)` answers one object for all the writes of a transaction whose work after its commit runs or is dropped together, their savepoints included, so that a hook can leave one piece of such work for all of them.
