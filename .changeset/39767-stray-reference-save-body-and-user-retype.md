---
'@object-ui/data-objectstack': patch
'@object-ui/app-shell': patch
---

fix(studio): an object-level save no longer re-sends a stray field `reference`, and a retype to `user` drops a target other than `sys_user`

Clause-②: no
Metadata-protocol: none

`dropServedPicklistOptions`, the served-to-authored conversion every object save path applies to its body, now also drops a `reference` from a field whose declared type reads none (every type but `lookup`, `master_detail`, `user`, `tree` and `summary`). Studio already dropped that key when a field edit wrote the object's fields back, but an object-level edit (sharing model, object label) re-sent the stored field as served, and the publish gate refused it with `field/reference-on-non-reference-type`, naming a key the designer does not show. On those types the key linked no record, so nothing is lost. A `user` field that names another object is left as it is: the spec leaves that repair to the author.

In the field inspector, retyping a field to `user` now also removes a `reference` other than `sys_user`. A `user` field's target is fixed to `sys_user`, the parse refuses any other name, and the inspector draws no target picker on `user`, so the old target could neither be seen nor cleared and the save was refused. Choosing `user` is the author choosing a person field, the second of the two repairs the spec names; a link to another object stays a `lookup`.
