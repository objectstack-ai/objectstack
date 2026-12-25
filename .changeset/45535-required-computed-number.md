---
"@objectstack/objectql": patch
---

A `required` stored field whose `expression` reads the record number no longer refuses every create with "… is required" (#45535).

Clause-②: no
Metadata-protocol: none

A row is validated before its `autonumber` is issued, so that a refused create uses no number. A stored field computed from the number, such as a title `record.quote_number + " " + record.subject`, was still empty at that point, and `required` refused the create for a value the engine was about to store. `os validate` accepts such an object, so nothing pointed at the cause.

Now `required` on such a field is judged on the value the record stores, right after the number is issued: the same for one record, a batch and a partial batch, and for a field that is required only under its `visibleWhen` or `requiredWhen`. A field that is still empty then is refused with the same error as before; that refusal has used its number. Every other refusal still comes before the number.

Unchanged: a record that brings its own number, a required field whose expression reads no number, and a driver that issues the number only inside `create()`, where the field would be stored empty and the create is still refused.
