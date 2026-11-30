---
'@objectstack/lint': patch
---

fix(lint): `os validate` and the publish gate refuse a knowledge source whose `documentBy` is not a single-valued parent link

Clause-②: no
Metadata-protocol: none

A knowledge source's `source.documentBy` (its document unit, new in this release) must name a `lookup` or `master_detail` field of the indexed object that points at each record's parent record: declared by the object, with a readable `reference`, not `multiple: true`, and neither credential-class nor `internal`. The metadata API's save door already refused any other field. New rule `knowledge-source-document-by-not-parent-link` (`error`) now refuses it in `os validate`, `os build` and `os lint`, and at the runtime publish gate, which is what judges a source a package ships or code registers. The message names the field, why it cannot be the document unit, and the fix: name the parent lookup, or remove `documentBy`.

A `documentBy` that `metadataFields` does not list is still refused by the schema, and a field the object does not have is still reported once, as `knowledge-source-field-unknown`. `os explain knowledge-source-document-by-not-parent-link` describes the rule.
