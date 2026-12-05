---
'@objectstack/rest': patch
---

fix(rest): `GET /api/v1/meta/form?object=X` now lists only object X's forms

Clause-②: no
Metadata-protocol: none

Who sees it: any client that lists one object's forms through the metadata read, on protocol 19 where an object's forms are `form` items named `OBJECT.KEY`.

- **`?object=` now narrows the form list** to the forms bound to that object (the item's `object`), the way it narrows the view list. Before, the filter was ignored and every form came back with `200`.
- **An object no form names answers an empty list**, as the view list does.
- **Unchanged:** the form list with no `object` filter still lists every form you can see, and `?object=` on the view list answers as before.
