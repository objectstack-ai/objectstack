---
'@object-ui/plugin-detail': patch
'@objectstack/spec': patch
---

fix(plugin-detail): the name of a record can be edited on its page while the record is edited in place

Clause-②: no
Metadata-protocol: none

The details body leaves out the field the page heading shows as the title, and it did so while the record was being edited too, so Edit opened every field but the name. While the record is edited in place, `record:details` now draws that field as an input where the layout puts it, and Save stores it. Read, the page shows the title once, as before. A person who may not edit the title is not offered it, and a title that is read-only, an auto-number or a formula stays in the heading only.

`@objectstack/spec` changes only the evidence of three liveness rows (a field's `uiReadonly` and `uiReadonlyWhen`, an object's `uiReadonlyWhen`), which name the file the details body now reads the lock in.
