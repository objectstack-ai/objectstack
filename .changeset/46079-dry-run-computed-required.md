---
'@objectstack/objectql': patch
---

fix(objectql): the import's dry run no longer refuses a row for a required field that the server computes

Clause-②: no
Metadata-protocol: none

A field with a column and an `expression` is computed by the server on every save. The write preview (`engine.validate()`, which the import's dry run asks) did not compute it. So where such a field is `required`, the dry run said on every row that the field is missing, and the import itself then stored all of them.

- **The preview now computes these fields as the write does**, for a create and for an update of one record, and then judges `required` and the validation rules on that value. This includes a value read from a linked record.
- **A row whose expression gives no value is still refused**, with the same field and code as the import.
- **A value sent for a computed field never counts.** The preview lists it in `droppedFields` with the reason `stored_expression`, as the write does.
- **A field that waits for the record number** does not refuse the row. The preview uses up no number.
- **An update whose expression reads a field that the caller may not see** does not judge the computed field. The answer would tell the caller about the hidden value. The save itself still computes it from the full record.

An object without such a field gets the same answers as before and costs no more reads.
