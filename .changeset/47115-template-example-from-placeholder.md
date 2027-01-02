---
'@objectstack/rest': patch
'@objectstack/spec': patch
'@objectstack/metadata-protocol': patch
---

feat(rest): an app gives the example value of a text column in the import template

Clause-②: no
Metadata-protocol: none

In the import template (`GET /data/:object/export?template=true`), the example cell of a text, email, URL or phone column now shows the field's `placeholder`, in the caller's language. A field that holds an ISO week can show `2026-W46` there instead of the word "Sample".

- A field without a `placeholder` shows the same example as before.
- A `placeholder` that the import itself would refuse is not used: one outside the field's length, `valueDomain` or type format, or one that a `format` validation rule of the object refuses. So write a value, not "e.g. 2026-W46".
- It is shown only for a field the caller may read.
- In the template of an import mapping, a column that is joined into one field keeps the platform's example, and so does a part of a split column whose placeholder holds the separator.

A field's translated `placeholder` (`objects.OBJECT.fields.FIELD.placeholder` in a translation bundle) is now applied to the object the server answers, so forms show it too. Bundles could carry the key before, and nothing read it. A field that authors no `placeholder` gains none, and saving an object read in another language keeps the authored text.
