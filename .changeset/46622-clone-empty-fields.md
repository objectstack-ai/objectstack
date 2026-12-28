---
'@objectstack/metadata-protocol': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

**A clone is no longer refused because of an empty field the caller may not edit.** `POST /data/:object/:id/clone` copied an empty field into the create as an explicit `null`, and a caller who may read the field but not edit it was answered `403 PERMISSION_DENIED`, although a plain create without the field succeeds.

- **An empty field** is left out of the copy. It takes its `defaultValue` when it declares one, as before. An empty list in a multi-value field, stored before the platform wrote `null` for it, counts as empty too.
- **A text field holding an empty string `""`** counts as empty too, so the copy holds `null` where the source held `""`. Two cases still carry the `""`: a field with a `defaultValue` or a default option, and a field that is `required` or declares `storage.notNull`. This holds for every caller. A formula or a validation rule that tells `""` from `null` reads `null` on the copy, so a rule that refuses `null` and accepts `""` now refuses such a clone with `400`.
- **A `beforeInsert` hook** receives a clone without the fields the source left empty, for every caller. Before, each arrived as an explicit `null`, or as the blank the source held.
- **A field that holds a value** still refuses the clone with the same `403`, naming only the fields that hold one.
- **A field named in `overrides`** is judged as before, `null` included.
