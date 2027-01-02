---
'@objectstack/metadata-core': patch
'@objectstack/lint': patch
---

refactor(metadata-core, lint): the reading of a hook or action body's code moves to `@objectstack/metadata-core`

Clause-②: no
Metadata-protocol: none

- The functions that read a body's code as text, `bodyHoldsRecords` among them, moved from `@objectstack/lint` to `@objectstack/metadata-core`, so that the engine can ask whether a hook holds the records it reads. The rules judge with the same code and answer as before.
