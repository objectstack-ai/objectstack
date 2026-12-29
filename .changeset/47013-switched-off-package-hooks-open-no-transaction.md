---
'@objectstack/objectql': patch
---

fix(objectql): with a package switched off, its hooks no longer make a save open a transaction, so a standalone MongoDB server stores the save

Clause-②: no
Metadata-protocol: none

A save of an object that a package puts a hook on runs in a database transaction, so that the hook can undo it. A standalone MongoDB server (one that is not part of a replica set) has no transactions and answers such a save with `501 NOT_IMPLEMENTED`.

- **Before.** An administrator who switched the package off, to have those records saved again, still got the `501`: the hooks no longer ran, but the save still opened the transaction for them. The ways out were another database deployment or removing the package.
- **Now.** With the package switched off, creating, changing and deleting those records works as it does without the package's hooks. With the package switched on, a standalone server refuses them as before.
- **A package switched on while a save is running.** If that save runs in no transaction, a hook that needs one to undo the save starts with the next save.
- **On a database with transactions.** While the package is off, its hooks give a save no transaction either. A hook that a plugin registers in code on the same object then behaves as it does with no package hook there. With `requireTransaction` it still has its transaction. Without it, a hook that throws after the record is written leaves the record stored, and a field named in another hook's `transactionFields` that a code hook sets late is refused before anything is written.
