---
"@objectstack/docs": patch
---

The docs app's version test runs under vitest, like the tests of every other package

Clause-②: no
Metadata-protocol: none

The test ran under `node --test`, whose output the test completeness check in CI does not count. The five tests and their assertions are the same. Nothing on the docs site changes.
