---
'@objectstack/service-knowledge': patch
---

fix(service-knowledge): the knowledge-source save door names an absent object or field as such

Clause-②: no
Metadata-protocol: none

Saving a `knowledge_source` whose `source.object` names no object, or whose `source.content` /
`source.metadataFields` names no field of its object, is now refused `400 VALIDATION_ERROR` with the rule
`os validate` reports: `knowledge-source-object-unknown` or `knowledge-source-field-unknown`. The refusal names
the object, and the field. Before, the same save was answered `503 SERVICE_UNAVAILABLE` ("could not be judged ...
try again") for an absent object, `403` "is a system object that does not opt into AI reads" for an absent `sys_`
object, and `403` "you may not query field ... hidden from you" for an absent field. With no security service, it
was admitted.

The check reads only the object's registered definition. `id` and the system columns the registry injects count
as fields of the object. Every door that asks it admits only a `manage_metadata` holder, and that caller is already
served every object definition whole. So for an object or a field that exists, every refusal stays as it was: a
hidden field, a system object without `enable.aiReadable`, a disabled package, a security service that cannot
answer, and a registry that throws. The fields a `where` reads are not checked for existence, as in `os validate`.
