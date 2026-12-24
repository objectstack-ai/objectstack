---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
'@objectstack/runtime': patch
---

fix(security): an access adjustment on a field that a customer added to an app's object is judged against the object as it is served

Clause-②: yes (widening)
Metadata-protocol: none

An access adjustment on a field that a customer added to an app's object is judged against the object as it is served. What an app's nested plugins ship is read as the app's own, and `@objectstack/core` exports `fieldsBesideApp` and the type `FieldsBesideApp` for this reading.
