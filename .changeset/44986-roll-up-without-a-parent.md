---
'@objectstack/objectql': patch
'@objectstack/cli': patch
---

fix(objectql): a roll-up without a parent record does not fail the child's write

Clause-②: no
Metadata-protocol: none

Deleting a record could answer `500 ERR_SUMMARY_RECOMPUTE` and delete nothing. It happened when the delete also removed a roll-up's parent and that parent's children, and reached the parent first: an account whose contracts total the account's orders could not be deleted. The delete now goes through.

A child whose link names no parent record met the same error on every create, update and delete, although the child was stored. It is now written with no error, and no total is computed for it. `os db orphans --delete` no longer notes a total that was not recomputed for the master that does not exist.

A parent that exists but cannot be written still fails the child's write, as before. Nothing to migrate.
