---
'@objectstack/metadata-protocol': patch
---

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) the change judges a query a caller sends at run time; no metadata an author writes changes, so there is no metadata to migrate -->

**BREAKING** A query whose `expand` entry names another object than the field refers to is refused with `400 INVALID_QUERY` at `expand.<field>.object`, and the message names the right object. The wrong name was ignored, and the record of the right object came back as if it had been asked for. Write the object the field refers to. The field's own name, which the list form of `expand` writes there, and a name that is no object of the environment are read as before.
