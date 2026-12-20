---
'@objectstack/core': patch
---

fix(core): a permission-set adjustment reads a field the app's set does not name as following its object, so a read-only restriction on it is stored

Clause-②: no
Metadata-protocol: none

The Setup adjustment door (`PUT /security/permission-sets/:name/adjustment`) compared each edited field entry with the app's set, but read a field the app's set does not name as readable and not editable. At runtime such a field has no row to restrict it and follows its object. So on an object the set lets its holders edit, marking an unnamed field read-only answered `unchanged` and stored nothing, and the holders could still edit the field.

`derivePermissionSetAdjustment` now reads an unnamed field the way authorization does: readable where the set grants read on its object, editable where it grants edit (the spec's `objectPermissionGrants`, over the set's own entry for the object or its `'*'` entry). What moves:

- On an object the set lets its holders edit, an unnamed field made read-only is a difference: `editable: false` is stored and the field is locked. Sent readable and editable, it is no difference and no widening.
- On an object the set lets its holders edit, an unnamed field hidden now stores both cells (`readable: false, editable: false`), where it stored `readable: false` alone. The composed set is the same.
- On an object the set grants no read, an unnamed field sent hidden is no difference, and one sent readable is stored and reported as a widening.
- Widening reads the set in force the same way: an unnamed field sent editable on an object the set in force lets its holders edit widens no edit cell.
- A first entry for an undeclared field that votes read is a readable widening and needs confirmation. Every stored field entry votes read unless it spells `readable: false`, so a read-only save on such a field asks for `confirmWidening: true`, like every other widening; a hidden one does not.

Unchanged: a field the set names is read from its entry; dropping a customer-added field entry still reports each cell it held `false` as lifted. Nothing an author can write changes.
