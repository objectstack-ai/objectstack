---
"@objectstack/metadata-protocol": patch
---

Cloning a record through `POST /data/:object/:id/clone` no longer answers 403 over a text field that holds an empty string and that the caller may not edit.

Clause-②: yes (widening)
Metadata-protocol: none

The copy leaves that field out, so it stays empty or takes its declared default, as on a create that leaves it out. A caller who may edit the field still gets the empty string copied. A field that holds a value, and a field named in `overrides`, are refused as before.
