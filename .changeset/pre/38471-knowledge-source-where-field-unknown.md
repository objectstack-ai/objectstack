---
'@objectstack/service-knowledge': minor
'@objectstack/spec': patch
'@objectstack/lint': minor
---

fix(service-knowledge,lint): a knowledge source whose `where` reads a field the object does not define is named as that mistake, at save and by `os validate`

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered knowledge-source-where-field-unknown-refused -->

A knowledge source's `where` selects the records it indexes. When it read a field its object does not define (a misspelt condition key such as `stauts`, a `{ $field }` comparand, or a key under `$and` / `$or` / `$not`), the metadata API's save door answered `403 PERMISSION_DENIED` "which you may not query (it is hidden from you ...)" where a security service is mounted, sending the author to look for a permission that does not exist, and admitted the source where none is. It is now refused `400 VALIDATION_ERROR`, naming the field, the object and the new rule `knowledge-source-where-field-unknown`, ahead of every permission arm, judged on the object's definition alone (declared fields, `id` and the system columns the platform injects), as the sibling `knowledge-source-field-unknown` arm is. A field that exists but is hidden from the author still answers `403` with the sentence it had.

`os validate`, `os build`, `os lint` and the runtime publish gate report the same mistake with the same words under the new rule (`error`), which they did not judge before: a stack whose knowledge source filters on a field its object does not have now fails validation. A `where` key that is neither a field nor a logical key (`$and`, `$or`, `$not`), such as an unsupported `$nor`, is reported the same way, at both doors, rather than passed. `os explain knowledge-source-where-field-unknown` describes the rule.
The ADR-0087 semantic entry `knowledge-source-where-field-unknown-refused` (`@objectstack/spec`, listed to a stack that declares `knowledgeSources`) tells `os migrate meta` upgraders to check their sources' `where` fields.
