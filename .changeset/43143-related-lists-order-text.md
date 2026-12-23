---
'@objectstack/spec': patch
'@object-ui/i18n': patch
---

docs(spec): the `relatedLists` description states the order the record page draws

Clause-②: no
Metadata-protocol: none

The description of an object's `relatedLists` said that a page without the key shows its related lists in registration order. The record page draws the lists a field group of the object places first, then the rest, each part in registration order, and draws the lists at `'*'` in that same order. The description, the reference pages and the hint in Studio's object settings now say so. A list an entry names still sits at its entry. No page changes.
