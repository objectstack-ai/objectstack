---
"@objectstack/cli": patch
---

fix(cli): `os push` says when a position gives a permission set that nobody has

Clause-②: no
Metadata-protocol: none

A misspelled name in a position's `permissionSets` was published without a word, and everybody who held the position lost those rights. `os push` now names the position and the set before it asks for a yes, when neither the files nor the server hold a set of that name. It is a warning, and the push goes on: the set may come later, with another package.
