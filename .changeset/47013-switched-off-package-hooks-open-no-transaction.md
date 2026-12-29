---
'@objectstack/objectql': patch
---

fix(objectql): with a package switched off, its hooks no longer make a save open a transaction, so a standalone MongoDB server stores the save

Clause-②: no
Metadata-protocol: none

A save of an object that a package puts a hook on runs in a database transaction, so that the hook can undo it. A standalone MongoDB server (one that is not part of a replica set) has no transactions and answers such a save with `501 NOT_IMPLEMENTED`.

- **Before.** An administrator who switched the package off, to have those records saved again, still got the `501`: the hooks no longer ran, but the save still opened the transaction for them. The ways out were another database deployment or removing the package.
- **Now.** With the package switched off, creating, changing and deleting those records works as it does without the package's hooks. With the package switched on, a standalone server refuses them as before.
- **A package switched on while a save is running.** Where that save runs in no transaction, a hook that needs one starts with the next save. Until now a hook could start in the middle of a save.
- **On a database with transactions.** While the package is off, a save no longer gets a transaction on its account. Code hooks beside it behave as they do with no package hook on the object: one registered with `requireTransaction` still has its transaction, and one that throws after the record is written, and never asked for a transaction, no longer has the save undone by that chance.
