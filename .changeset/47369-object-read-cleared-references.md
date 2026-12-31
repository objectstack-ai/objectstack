---
"@objectstack/spec": minor
"@objectstack/objectql": minor
"@objectstack/rest": minor
"@objectstack/runtime": minor
---

feat(metadata): the object read names the references a delete clears

Clause-②: yes
Metadata-protocol: added

`GET /meta/object/:name`, and an object in the app bundle, serve `clearedReferences` beside `cascadeDeleteObjects`: one `{ object, field }` for each field of another object that a delete of one of its records empties while the record holding it stays (a `lookup` or `tree` by default). A client can then say what a delete unlinks without a copy of the delete rule. A `restrict` relation and a required single-value field are not named, because they refuse the delete, and the list covers the deleted record only, not the records its cascade deletes.

The list is filtered for the caller. A reference held in an object or a field they may not read is left out, and when that cannot be evaluated the key is absent. So a list, `[]` included, is what that caller may be told, not everything the delete clears, and an absent key never means that nothing is cleared.

`IObjectQLEngine` gains the optional `getClearedReferences(objectName)`, which answers the unfiltered list. A door that serves it must filter it first. `MetaItemAnswerSources` in `@objectstack/rest` gains the optional `resolveClearedReferences`. A transport of your own that calls `createMetaItemAnswer` keeps compiling and serves no list until it supplies it.
