---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): withdrawing a rule's grants finishes when a row was already removed by another writer

Clause-②: no
Metadata-protocol: none

A share row that another writer has already removed counts as withdrawn. Every other failure is reported as before.

If you see a grant of a deleted rule, restart the server.
